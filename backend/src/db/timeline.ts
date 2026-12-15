/**
 * The lead timeline: one ordered list built from `messages`, `calls`, `notes`,
 * `callbacks` and `dispositions`, plus system events that are derived rather
 * than stored.
 *
 * Oldest first, as the screen renders it. Each entry carries a `kind`, a
 * timestamp, an author where there is one, and its own fields; the screen
 * decides icons and wording, the way it does for queue tags.
 *
 * AGENT-WORKSPACE.md, "The timeline"; DESIGN-PROMPT.md section 3.
 */

import { fallbackHandoff, fromHandoff, type Handoff } from '../ai/actions';
import type { CallDirection } from '../core/calls';
import type { ActivityAction } from '../core/activity';
import { questionShort } from '../core/questions';
import { phoneStoppedQuestionsAtSql, RECEIVED_SQL } from './lead-state';
import { wordList } from './sql';
import { pool } from './pool';

export type TimelineKind =
  | 'system'
  | 'sms'
  | 'inbound'
  | 'agent_sms'
  | 'call'
  | 'note'
  | 'callback'
  | 'disposition'
  /** From the activity log: an action with no row of its own - AUDIT.md. */
  | 'activity';

export interface TimelineEntry {
  kind: TimelineKind;
  at: string;
  /** The agent, where one acted. Null for automated and inbound entries. */
  author: string | null;
  /** Free-form per kind; the screen knows what to read. */
  detail: Record<string, unknown>;
}

/**
 * The activity-log actions the timeline shows: the ones that leave no row in
 * any other table, so the log is the only place they can come from.
 */
const TIMELINE_ACTIONS: ActivityAction[] = [
  'lead.picked_up',
  'lead.released',
  'callback.taken',
  'callback.rescheduled',
  'callback.reopened',
  'sms.blocked',
  'call.refused',
];

/**
 * Rows from the five tables. Each query returns the same shape so they can be
 * merged without special-casing, and each is indexed on `lead_id`.
 */
const QUERIES: { kind: TimelineKind; sql: string }[] = [
  {
    // Outbound splits on sent_by: null is automated, an id is an agent's own
    // text (db/agent-sms.ts) and comes out as `agent_sms` below.
    kind: 'sms',
    sql: `
      SELECT m.created_at AS at,
             u.name AS author,
             m.direction, m.body, m.delivery_status, m.sent_by,
             -- The answer this very text was read as, if it was one - kept
             -- with the answer since migration 012, so nothing is guessed.
             a.label AS answer_label
      FROM messages m
      LEFT JOIN users u ON u.id = m.sent_by
      LEFT JOIN conversation_answers a ON a.lead_id = m.lead_id AND a.message_id = m.id
      WHERE m.lead_id = $1
    `,
  },
  {
    kind: 'call',
    sql: `
      SELECT COALESCE(c.started_at, c.created_at) AS at,
             u.name AS author, c.agent_id,
             c.outcome, c.duration_sec, c.direction, c.script_result,
             t.status AS transcript_status, t.sentences AS transcript_lines,
             ans.answers,
             c.ai_started_at IS NOT NULL AS seri, c.ai_ended_with, seri.turns AS seri_turns,
             kb.name AS bucket
      FROM calls c
      LEFT JOIN users u ON u.id = c.agent_id
      -- A robot call's bucket: its conversation's flow's (B15, B16). None on a
      -- person's call, which is about the person.
      LEFT JOIN conversations kc ON kc.id = c.conversation_id
      LEFT JOIN flows kf ON kf.id = kc.flow_id
      LEFT JOIN buckets kb ON kb.id = kf.bucket_id
      -- Its transcript, if the call was recorded - TWILIO.md, "Recordings and
      -- transcripts". One per recording; the newest if a call ever had two.
      LEFT JOIN LATERAL (
        SELECT ct.status, ct.sentences FROM call_transcripts ct
        WHERE ct.call_id = c.id ORDER BY ct.id DESC LIMIT 1
      ) t ON true
      -- The robot's call: what the lead said to each question, in the order
      -- it was said (T21, AUTO-CALLS.md). Empty for every other call.
      LEFT JOIN LATERAL (
        SELECT json_agg(json_build_object(
                 'stepKey', a.step_key, 'heading', s.heading, 'attempt', a.attempt,
                 'heard', a.heard, 'keys', a.digits, 'result', a.result, 'choice', a.choice_label
               ) ORDER BY a.id) AS answers
        FROM call_answers a
        LEFT JOIN call_steps s ON s.id = a.step_id
        WHERE a.call_id = c.id
      ) ans ON true
      -- A call Seri took: her conversation, in the order it was said, and the
      -- action she ended with (A19, AI-AGENT.md, "Data"). Empty otherwise.
      LEFT JOIN LATERAL (
        SELECT json_agg(json_build_object('who', at.who, 'text', at.text) ORDER BY at.id) AS turns
        FROM call_ai_turns at
        WHERE at.call_id = c.id AND at.who IN ('lead', 'seri', 'action')
      ) seri ON true
      -- Not a robot call Twilio never placed (not_placed): it never reached
      -- the lead - AUTO-CALLS.md, "When Twilio refuses". The lead's calls only:
      -- a list customer's has no lead (C05).
      WHERE c.lead_id = $1 AND c.script_result IS DISTINCT FROM 'not_placed'
    `,
  },
  {
    kind: 'note',
    sql: `
      SELECT n.created_at AS at, u.name AS author, n.body
      FROM notes n
      LEFT JOIN users u ON u.id = n.agent_id
      WHERE n.lead_id = $1
    `,
  },
  {
    kind: 'callback',
    sql: `
      SELECT cb.created_at AS at, u.name AS author,
             cb.scheduled_at, cb.done_at, cb.reason, cb.note
      FROM callbacks cb
      LEFT JOIN users u ON u.id = cb.agent_id
      WHERE cb.lead_id = $1
    `,
  },
  {
    kind: 'disposition',
    sql: `
      SELECT d.created_at AS at, u.name AS author, d.value, d.reason
      FROM dispositions d
      LEFT JOIN users u ON u.id = d.agent_id
      WHERE d.lead_id = $1
    `,
  },
  {
    // Only the actions that appear nowhere else. A note, an outcome, a call and
    // a booked callback are already here from their own tables; listing them
    // again from the log would say everything twice.
    kind: 'activity',
    sql: `
      SELECT a.at, u.name AS author, a.action, a.detail, s.name AS subject_name
      FROM activity_log a
      LEFT JOIN users u ON u.id = a.actor_id
      LEFT JOIN users s ON s.id = a.subject_user_id
      WHERE a.lead_id = $1
        AND a.action IN (${wordList(TIMELINE_ACTIONS)})
    `,
  },
];

const iso = (v: Date | null | undefined): string | null => v?.toISOString() ?? null;

/**
 * The events that have no table of their own - B12 for every bucket.
 *
 * **Each arrival** (`bucket_arrivals`, B09) is one: when the person was taken
 * into a bucket, what came of it - `started`, `held`, `blocked`, `wrong_number`,
 * `mid_flow` - and the contact's source then. A held person is shown with the
 * bucket they were active in: the bucket of their newest conversation before
 * that arrival, as the arrival does not record it. A lead with no arrival - the
 * old code took it in while 028 was deploying, or a script made it - shows
 * "Lead received" at its "Received", which for it is when its row was made.
 *
 * **Every conversation's markers**, not only the newest's: scored, taken over
 * by an agent or a phone call, expired. Each is placed at the moment that
 * caused it: a conversation carries its score and status but no record of when
 * it reached them, and `updated_at` moves on every change, so it cannot be
 * used. The last inbound reply is what earned the final points, and
 * `expires_at` is when the conversation lapsed - both are accurate and already
 * recorded. Once a person has been in more than one bucket, each marker names
 * its bucket (its flow's); with one, the line would only repeat it.
 *
 * An event with no timestamp to stand on is left out rather than guessed at.
 *
 * Returns, beside the events, whether the person has been in more than one
 * bucket - when a robot call names its bucket too (B16).
 *
 * **A finished conversation is placed at `completed_at`** (migration 004).
 * Placing it at the last inbound reply was only right until the lead texted
 * again: every later "Hi" moved "Scored 60 · completed" down to sit under it -
 * found testing with a real lead, 2026-09-29. The last reply is still used for
 * a conversation that has not finished, where it is what earned the points -
 * the last before the next conversation began, so a later bucket's replies do
 * not move an earlier one's score.
 */
async function systemEvents(leadId: number): Promise<{ events: TimelineEntry[]; named: boolean }> {
  const { rows: arrivals } = await pool.query(
    `SELECT a.arrived_at, a.result, a.source, b.name AS bucket,
            CASE WHEN a.result = 'held' THEN (
              SELECT pb.name FROM conversations pc
              JOIN flows pf ON pf.id = pc.flow_id JOIN buckets pb ON pb.id = pf.bucket_id
              WHERE pc.lead_id = a.lead_id AND pc.created_at <= a.arrived_at
              ORDER BY pc.created_at DESC, pc.id DESC LIMIT 1
            ) END AS active_in
     FROM bucket_arrivals a JOIN buckets b ON b.id = a.bucket_id
     WHERE a.lead_id = $1
     ORDER BY a.arrived_at, a.id`,
    [leadId]
  );

  const { rows: conversations } = await pool.query(
    `SELECT c.status, c.end_outcome, c.score, c.tier, c.expires_at, c.agent_took_over_at, c.completed_at,
            b.name AS bucket,
            ${phoneStoppedQuestionsAtSql('c')} AS phone_took_over_at,
            (SELECT max(m.received_at) FROM messages m
             WHERE m.lead_id = c.lead_id AND m.direction = 'inbound'
               AND (nx.created_at IS NULL OR m.received_at < nx.created_at)) AS last_reply_at
     FROM conversations c
     JOIN flows f ON f.id = c.flow_id
     JOIN buckets b ON b.id = f.bucket_id
     -- The conversation after it, whose start ends this one's replies.
     LEFT JOIN LATERAL (
       SELECT n.created_at FROM conversations n
       WHERE n.lead_id = c.lead_id AND (n.created_at, n.id) > (c.created_at, c.id)
       ORDER BY n.created_at, n.id LIMIT 1
     ) nx ON true
     WHERE c.lead_id = $1
     ORDER BY c.created_at, c.id`,
    [leadId]
  );

  const events: TimelineEntry[] = [];
  const system = (at: Date, detail: Record<string, unknown>) =>
    events.push({ kind: 'system', at: at.toISOString(), author: null, detail });

  for (const a of arrivals) {
    system(a.arrived_at, { event: 'arrived', bucket: a.bucket, result: a.result, source: a.source, activeIn: a.active_in ?? null });
  }
  if (arrivals.length === 0) {
    const { rows } = await pool.query(`SELECT ${RECEIVED_SQL} AS received_at FROM leads l WHERE l.id = $1`, [leadId]);
    if (rows[0]?.received_at) system(rows[0].received_at, { event: 'lead_received', source: null });
  }

  const buckets = new Set([...arrivals.map((a) => a.bucket), ...conversations.map((c) => c.bucket)]);
  const named = buckets.size > 1;

  for (const c of conversations) {
    const bucket = named ? c.bucket : null;

    // When the flow finished, if it has; otherwise the reply that earned the
    // points so far.
    const scoredAt: Date | null = c.completed_at ?? c.last_reply_at;
    if (c.score > 0 && c.tier && scoredAt) {
      // endOutcome: a lead who only asked for offers "completed" too, and the
      // line should not read as if the questions were answered.
      system(scoredAt, { event: 'scored', score: c.score, tier: c.tier, status: c.status, endOutcome: c.end_outcome ?? null, bucket });
    }

    if (c.agent_took_over_at) system(c.agent_took_over_at, { event: 'agent_took_over', bucket });

    // Rule 2d: a phone call stopped the questions - unless an agent's text
    // already had, which says so above.
    if (c.phone_took_over_at && !(c.agent_took_over_at && c.agent_took_over_at <= c.phone_took_over_at)) {
      system(c.phone_took_over_at, { event: 'phone_took_over', bucket });
    }

    // Only when it actually expired: expires_at is set on every send, so a live
    // conversation has a future one that has not happened yet.
    if (c.status === 'expired' && c.expires_at) system(c.expires_at, { event: 'conversation_expired', bucket });
  }

  return { events, named };
}

/**
 * A row from any of the five timeline queries. Each fills the columns it has;
 * `at` is always there.
 */
interface TimelineRow {
  at: Date;
  /** Every query selects it: the agent, or null for our own and the lead's. */
  author: string | null;
  /** A call's: who was on it, by id - names can be shared (review M32). */
  agent_id?: number | null;
  /** Messages and calls: which way it went. A call can also be `automated` (T4). */
  direction?: CallDirection;
  sent_by?: number | null;
  body?: string;
  /** Inbound only: the choice this text was recorded as - "Yes". */
  answer_label?: string | null;
  delivery_status?: string | null;
  outcome?: string | null;
  duration_sec?: number | null;
  scheduled_at?: Date | null;
  reason?: string | null;
  /** Seri's one-line reason, on a call back she booked (A15). */
  note?: string | null;
  transcript_status?: string | null;
  transcript_lines?: unknown[] | null;
  /** The robot's call: how its script ended, and what the lead said (T21). */
  script_result?: string | null;
  answers?: CallAnswerRow[] | null;
  /** A call Seri took (A19): her conversation, and how her part ended. */
  seri?: boolean;
  ai_ended_with?: string | null;
  seri_turns?: { who: 'lead' | 'seri' | 'action'; text: string }[] | null;
  /** A robot call's bucket - its conversation's (B16). */
  bucket?: string | null;
  done_at?: Date | null;
  value?: string;
  action?: string;
  detail?: Record<string, unknown>;
  subject_name?: string | null;
}

/** One answer on the robot's call, as the query builds it. */
interface CallAnswerRow {
  stepKey: string;
  heading: string | null;
  attempt: number;
  heard: string | null;
  keys: string | null;
  /** `choice`, `unclear`, `silence` or `opt_out` - `call_answers.result`. */
  result: string;
  choice: string | null;
}

/**
 * What the lead said on the robot's call, for the screen: each answer with its
 * question named as every screen names one ("Q1" - `questionShort`), which
 * asking it was, what was heard and any key pressed, and what it was taken
 * to mean - the choice ("Yes"), or `unclear`, `silence`, `opt_out`.
 */
function callAnswers(rows: CallAnswerRow[]) {
  return rows.map((a) => ({
    question: questionShort({ key: a.stepKey, heading: a.heading ?? a.stepKey }),
    attempt: a.attempt,
    heard: a.heard,
    keys: a.keys,
    result: a.result,
    choice: a.choice,
  }));
}

/**
 * Seri's part of a call, for the screen (A19): the lead's words and hers in
 * the order said, and how her part ended - the action she ended with, as she
 * chose it (a call back with its time), or null when she ended with none: the
 * lead hung up, or the voicemail message took the call. `ai_ended_with` is the
 * record: an action she chose but never carried out is not shown as how it
 * ended. A fallback Twilio's side caused has no action turn of hers.
 */
function seriPart(turns: { who: string; text: string }[], endedWith: string | null) {
  const actions = turns.filter((t) => t.who === 'action').map((t) => fromHandoff(t.text));
  const chosen = actions.at(-1);
  const ended: Handoff | null = endedWith
    ? chosen?.action === endedWith
      ? chosen
      : endedWith === 'fallback'
        ? fallbackHandoff('twilio_failed')
        : ({ action: endedWith } as Handoff)
    : null;
  return {
    turns: turns.filter((t) => t.who === 'lead' || t.who === 'seri').map((t) => ({ who: t.who, text: t.text })),
    ended,
  };
}

/**
 * One row as an entry. `named`: the person has been in more than one bucket, so
 * a robot call says whose it was, as the markers do (B12, B16).
 */
function toEntry(kind: TimelineKind, row: TimelineRow, named: boolean): TimelineEntry {
  const at: string = row.at.toISOString();

  switch (kind) {
    case 'sms': {
      const inbound = row.direction === 'inbound';
      return {
        // Three kinds come out of one table: a reply, one of our automated
        // sends, or an agent's manual message.
        kind: inbound ? 'inbound' : row.sent_by ? 'agent_sms' : 'sms',
        at,
        author: inbound ? null : row.author,
        detail: inbound
          ? { body: row.body, ...(row.answer_label ? { answer: row.answer_label } : {}) }
          : { body: row.body, deliveryStatus: row.delivery_status },
      };
    }
    case 'call':
      return {
        kind,
        at,
        author: row.author,
        detail: {
          outcome: row.outcome,
          durationSec: row.duration_sec,
          direction: row.direction,
          // Who was on it, by id: the caller's card says "you tried 2× today" by it, not by a name two people can share
          // (review M32, 2026-11-22).
          agentId: row.agent_id ?? null,
          // The robot's call: how its script ended - null while it is going -
          // and what the lead said (T21).
          ...(row.direction === 'automated'
            ? {
                scriptResult: row.script_result ?? null,
                answers: callAnswers(row.answers ?? []),
                bucket: named ? (row.bucket ?? null) : null,
              }
            : {}),
          // A call Seri took (A19): what was said, and how her part ended.
          ...(row.seri ? { seri: seriPart(row.seri_turns ?? [], row.ai_ended_with ?? null) } : {}),
          // Absent when the call was not recorded.
          ...(row.transcript_status
            ? { transcript: { status: row.transcript_status, lines: row.transcript_lines ?? [] } }
            : {}),
        },
      };
    case 'note':
      return { kind, at, author: row.author, detail: { body: row.body } };
    case 'activity':
      return {
        kind,
        at,
        author: row.author,
        // `subject`: whose claim was released or whose callback was moved, when
        // that is not the person who did it.
        detail: { ...row.detail, action: row.action, subject: row.subject_name ?? null },
      };
    case 'callback':
      return {
        kind,
        at,
        author: row.author,
        detail: {
          scheduledAt: iso(row.scheduled_at),
          doneAt: iso(row.done_at),
          reason: row.reason ?? 'booked',
          // Seri's one-line reason, on a call back she booked (A15).
          ...(row.note ? { note: row.note } : {}),
        },
      };
    case 'disposition':
      // Why it was closed, when it was asked (B04): an outcome from before has none.
      return { kind, at, author: row.author, detail: { value: row.value, ...(row.reason ? { reason: row.reason } : {}) } };
    default:
      return { kind, at, author: null, detail: {} };
  }
}

/**
 * Null when there is no such lead, so the route can tell that apart from a lead
 * with no history yet - both would otherwise be an empty list.
 */
export async function getTimeline(leadId: number): Promise<TimelineEntry[] | null> {
  const { rowCount } = await pool.query(`SELECT 1 FROM leads WHERE id = $1`, [leadId]);
  if (rowCount === 0) return null;

  return buildTimeline(leadId);
}

async function buildTimeline(leadId: number): Promise<TimelineEntry[]> {
  // One query at a time: each is quick, and seven at once took seven of the pool's ten connections on a screen
  // polled every 5 seconds - a few people on it, and everything else waited (review M18, 2026-11-22).
  const { events: system, named } = await systemEvents(leadId);
  const tables: TimelineEntry[][] = [];
  for (const { kind, sql } of QUERIES) {
    const { rows } = await pool.query<TimelineRow>(sql, [leadId]);
    tables.push(rows.map((r) => toEntry(kind, r, named)));
  }

  const all = [...system, ...tables.flat()];

  // Ties are common and the order within them matters to how the story reads.
  // An arrival - or "Lead received" - comes before the opener it triggered; a
  // reply comes before the score it earned, which shares its timestamp.
  const rank = (e: TimelineEntry): number => {
    if (e.kind === 'system') return e.detail.event === 'arrived' || e.detail.event === 'lead_received' ? -1 : 6;
    return { inbound: 0, sms: 1, agent_sms: 1, call: 2, note: 3, callback: 4, disposition: 5, activity: 5 }[
      e.kind
    ]!;
  };

  return all.sort((a, b) => {
    const diff = Date.parse(a.at) - Date.parse(b.at);
    return diff !== 0 ? diff : rank(a) - rank(b);
  });
}
