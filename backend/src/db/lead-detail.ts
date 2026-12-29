/**
 * The lead card behind `GET /api/leads/:id`: who the lead is, what they
 * answered, what they scored and why, and the flags that change what an agent
 * may do.
 *
 * AGENT-WORKSPACE.md, "Endpoints"; DESIGN-PROMPT.md section 3.
 */

import { pool } from './pool';
import { textGrantedSql } from './permissions';
import { recordActivity } from './activity';
import { detailsChanged, type LeadDetails, type LeadDetailsField } from '../core/lead-details';
import { leadFill, type Heard } from '../core/heard-details';
import type { PoolClient } from 'pg';
import { questionShort } from '../core/questions';
import { CLOSED_SQL, MISSED_CALL_SQL, MISSED_YES_SQL, newestConversation, phoneStoppedQuestionsAtSql, RECEIVED_SQL, SOURCE_SQL } from './lead-state';
import { answerChips, scoreBreakdown, type SavedAnswer } from '../core/score-breakdown';
import type { AnswerChip, BreakdownLine } from '../core/score-breakdown';
import type { CloseReason } from '../core/dispositions';

export interface LeadDetail {
  id: number;
  phone: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  source: string | null;
  /** When the lead reached us: what the card's ticking age counts from. */
  receivedAt: string | null;

  conversation: {
    id: number;
    status: string;
    step: number | null;
    score: number;
    tier: string | null;
    expiresAt: string | null;
    /** Set once an agent takes the conversation over - STATE-MACHINE.md 2b. */
    agentTookOverAt: string | null;
    /**
     * When a phone call stopped the questions - the lead answered the robot's
     * call, or rang us (STATE-MACHINE.md 2d) - while they were still running.
     */
    phoneTookOverAt: string | null;
    /**
     * The question the lead is on, or stopped at, as the screens say it: "Q2",
     * "Q1-a" - `core/questions.ts`. Null once the questions are finished.
     */
    question: string | null;
    /** Which flow the lead is in: 'antibiotics'. */
    flow: string | null;
    /** How the flow ended: completed, offers, wants_contact, declined - or null. */
    endOutcome: string | null;
  } | null;

  chips: AnswerChip[];
  breakdown: BreakdownLine[];

  /**
   * Every bucket the person arrived in (B30) - from `bucket_arrivals` - with the
   * bucket of their newest conversation, the current one, first, then the rest,
   * newest arrival first. `held`: their newest arrival there was held - active in
   * another bucket, so nothing started (BUCKETS.md, "One person, one lead"). The
   * current bucket is listed even without an arrival of its own.
   */
  buckets: { key: string; name: string; current: boolean; held: boolean }[];
  /** How many buckets there are: a screen names buckets only with more than one (B27). */
  bucketCount: number;

  /** Who is working it, if anyone active. */
  claimedBy: { id: number; name: string; at: string } | null;
  /**
   * Set while the lead is closed - by the same rule the queue and Admin > Leads
   * use, `db/lead-state.ts` - with who closed it, when and why: Sold, Not
   * interested or Wrong number (B04), null for an outcome from before it was
   * asked. Null once a text or a later callback reopens it. Without it the
   * screen could not say a lead was closed, and an agent pressed Closed twice.
   */
  closed: { by: string | null; at: string; reason: CloseReason | null } | null;

  /**
   * The call back Seri booked, while it is open - A15, AI-AGENT.md section 4:
   * when, her one-line reason, and whose it is - null while it is open to
   * everyone. The earliest, should there be more than one.
   */
  aiCallback: { at: string; note: string | null; agentName: string | null } | null;

  flags: {
    /** A live dnc_list row: no text and no call, ours or the robot's; a note, a call back and picking it up still work. */
    dnc: boolean;
    /** Two unclear replies; the raw messages are worth reading. */
    needsReview: boolean;
    /** An inbound reply nobody has opened yet. */
    unread: boolean;
    /** Went quiet past its deadline. */
    expired: boolean;
    /** The lead rang us, nobody answered, and nobody has called or texted back. */
    missedCall: boolean;
    /**
     * The lead said yes on the robot's call, nobody took it, and nobody has
     * called or texted back - T22. The queue's "Wants a call", kept on the
     * card once the lead is picked up and the queue says Working.
     */
    missedYes: boolean;
    /**
     * A permission to be texted - a lead from EZ Texting has one, one who called
     * us none (F03, docs/PERMISSIONS.md). The DNC list is `dnc`, apart: a lead may
     * have the permission and be blocked.
     */
    mayText: boolean;
  };
}

/**
 * The lead's newest conversation, the agent holding it, and whether the number
 * is blocked. Lateral join for the conversation so history cannot multiply
 * rows; the `dnc_list` join ignores released rows, because a number that opted
 * out and later texted START is contactable again - migration 002.
 */
const SQL = `
  SELECT
    l.id, l.phone, l.first_name, l.last_name, l.email,
    ${SOURCE_SQL} AS source,
    ${RECEIVED_SQL} AS received_at,
    l.has_unread_inbound,
    c.id   AS conversation_id,
    c.status, c.step, c.score, c.tier, c.end_outcome,
    c.expires_at, c.agent_took_over_at,
    ${phoneStoppedQuestionsAtSql('c')} AS phone_took_over_at,
    f.key AS flow_key, f.responded_points, f.completed_points,
    cq.key AS question_key, cq.heading AS question_heading,
    -- What they answered, as it was saved - docs/FLOWS.md.
    (SELECT COALESCE(jsonb_agg(jsonb_build_object(
              'questionKey', a.question_key, 'position', a.position, 'heading', a.heading,
              'choice', a.choice, 'label', a.label, 'points', a.points) ORDER BY a.position), '[]'::jsonb)
     FROM conversation_answers a WHERE a.conversation_id = c.id) AS answers,
    u.id   AS holder_id,
    u.name AS holder_name,
    l.assigned_at,
    (d.id IS NOT NULL) AS on_dnc,
    ${textGrantedSql('l.phone')} AS text_granted,
    ${CLOSED_SQL} AS is_closed,
    ${MISSED_CALL_SQL} AS missed_call,
    ${MISSED_YES_SQL} AS missed_yes,
    od.created_at AS outcome_at,
    od.reason AS outcome_reason,
    ou.name AS outcome_by,
    ac.scheduled_at AS ai_callback_at,
    ac.note AS ai_callback_note,
    ac.agent_name AS ai_callback_agent,
    -- The person's buckets (B30): each one's newest arrival, and the current one - the newest conversation's.
    (SELECT COALESCE(jsonb_agg(jsonb_build_object(
              'key', b.key, 'name', b.name, 'current', b.id IS NOT DISTINCT FROM f.bucket_id, 'held', ba.result IS NOT DISTINCT FROM 'held')
              ORDER BY b.id IS NOT DISTINCT FROM f.bucket_id DESC, ba.arrived_at DESC NULLS LAST, b.id), '[]'::jsonb)
     FROM buckets b
     LEFT JOIN LATERAL (
       SELECT a.result, a.arrived_at FROM bucket_arrivals a
       WHERE a.lead_id = l.id AND a.bucket_id = b.id
       ORDER BY a.arrived_at DESC, a.id DESC
       LIMIT 1
     ) ba ON true
     WHERE ba.result IS NOT NULL OR b.id = f.bucket_id) AS buckets,
    (SELECT count(*)::int FROM buckets) AS bucket_count
  FROM leads l
  LEFT JOIN ${newestConversation(
    `c.id, c.lead_id, c.status, c.step, c.flow_id, c.current_question_id, c.end_outcome,
           c.score, c.tier, c.expires_at, c.agent_took_over_at, c.created_at`
  )}
  LEFT JOIN flows f ON f.id = c.flow_id
  -- The question it is on: by id, or for a row that names none, by its flow and position.
  LEFT JOIN LATERAL (
    SELECT q.key, q.heading FROM flow_questions q
    WHERE q.id = c.current_question_id
       OR (c.current_question_id IS NULL AND q.flow_id = c.flow_id AND q.position = c.step)
    LIMIT 1
  ) cq ON true
  LEFT JOIN users u ON u.id = l.assigned_to AND u.is_active
  LEFT JOIN dnc_list d ON d.phone = l.phone AND d.released_at IS NULL
  LEFT JOIN LATERAL (
    SELECT od.agent_id, od.created_at, od.reason FROM dispositions od
    WHERE od.lead_id = l.id
    ORDER BY od.created_at DESC, od.id DESC
    LIMIT 1
  ) od ON true
  LEFT JOIN users ou ON ou.id = od.agent_id
  LEFT JOIN LATERAL (
    SELECT acb.scheduled_at, acb.note, au.name AS agent_name FROM callbacks acb
    -- Taken by someone since deactivated: open to everyone again (D2).
    LEFT JOIN users au ON au.id = acb.agent_id AND au.is_active
    WHERE acb.lead_id = l.id AND acb.reason = 'ai_booked' AND acb.done_at IS NULL
    ORDER BY acb.scheduled_at, acb.id
    LIMIT 1
  ) ac ON true
  WHERE l.id = $1
`;

/**
 * The question a conversation is on, or stopped at, by its own name. Null once
 * the questions are finished, and for a row whose question cannot be found -
 * never worked out from the bare position, which is not a question number
 * (positions go in tens, and a sub-question sits between two of them).
 */
function questionLabel(r: { question_key: string | null; question_heading: string | null; status: string }): string | null {
  if (r.status === 'completed' || r.status === 'suppressed') return null;
  if (r.question_key && r.question_heading) return questionShort({ key: r.question_key, heading: r.question_heading });
  return null;
}

/** Null when there is no such lead. */
export async function getLeadDetail(leadId: number): Promise<LeadDetail | null> {
  const { rows } = await pool.query(SQL, [leadId]);
  if (rows.length === 0) return null;

  const r = rows[0];
  // A lead with no conversation has nothing to score or chip. That happens
  // today only in test data, but the card must not fall over on it.
  const answers: SavedAnswer[] = r.conversation_id ? (r.answers ?? []) : [];
  const scored = r.conversation_id
    ? {
        score: r.score,
        endOutcome: r.end_outcome,
        respondedPoints: r.responded_points ?? 0,
        completedPoints: r.completed_points ?? 0,
      }
    : null;

  return {
    id: r.id,
    phone: r.phone,
    firstName: r.first_name,
    lastName: r.last_name,
    email: r.email,
    source: r.source,
    receivedAt: r.received_at?.toISOString() ?? null,

    conversation: r.conversation_id
      ? {
          id: r.conversation_id,
          status: r.status,
          step: r.step,
          score: r.score,
          tier: r.tier,
          expiresAt: r.expires_at?.toISOString() ?? null,
          agentTookOverAt: r.agent_took_over_at?.toISOString() ?? null,
          phoneTookOverAt: r.phone_took_over_at?.toISOString() ?? null,
          question: questionLabel(r),
          flow: r.flow_key ?? null,
          endOutcome: r.end_outcome ?? null,
        }
      : null,

    chips: answerChips(answers),
    breakdown: scored ? scoreBreakdown(scored, answers) : [],

    buckets: r.buckets,
    bucketCount: r.bucket_count,

    claimedBy: r.holder_id
      ? { id: r.holder_id, name: r.holder_name, at: r.assigned_at?.toISOString() ?? '' }
      : null,

    closed: r.is_closed
      ? { by: r.outcome_by ?? null, at: r.outcome_at?.toISOString() ?? '', reason: r.outcome_reason ?? null }
      : null,

    aiCallback: r.ai_callback_at
      ? { at: r.ai_callback_at.toISOString(), note: r.ai_callback_note ?? null, agentName: r.ai_callback_agent ?? null }
      : null,

    flags: {
      dnc: r.on_dnc,
      needsReview: r.status === 'review',
      unread: r.has_unread_inbound,
      expired: r.status === 'expired',
      missedCall: r.missed_call,
      missedYes: r.missed_yes,
      mayText: r.text_granted,
    },
  };
}

export type SaveLeadDetailsResult =
  | { ok: true; details: LeadDetails; changed: LeadDetailsField[] }
  | { ok: false; why: 'not_found' };

/**
 * Saves what an agent typed of the lead's name and email - E06, PAY-PER-CALL.md,
 * "Name and email". The lead locked; nothing written when nothing changes;
 * otherwise the lead's row and its `lead.details_saved` record - each changed
 * field from and to - in one transaction, so the value replaced is never lost
 * (AUDIT.md). The caller has checked the body (`checkLeadDetails`) and that the
 * lead is the agent's.
 */
export async function saveLeadDetails(leadId: number, agentId: number, sent: Partial<LeadDetails>): Promise<SaveLeadDetailsResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ first_name: string | null; last_name: string | null; email: string | null }>(
      `SELECT first_name, last_name, email FROM leads WHERE id = $1 FOR UPDATE`,
      [leadId]
    );
    if (!rows[0]) {
      await client.query('ROLLBACK');
      return { ok: false, why: 'not_found' };
    }
    const was: LeadDetails = { firstName: rows[0].first_name, lastName: rows[0].last_name, email: rows[0].email };
    const changed = detailsChanged(was, sent);
    const now: LeadDetails = { ...was, ...sent };
    if (Object.keys(changed).length > 0) {
      await client.query(`UPDATE leads SET first_name = $2, last_name = $3, email = $4 WHERE id = $1`, [leadId, now.firstName, now.lastName, now.email]);
      await recordActivity(client, { action: 'lead.details_saved', actorId: agentId, leadId, detail: { changed } });
    }
    await client.query('COMMIT');
    return { ok: true, details: now, changed: Object.keys(changed) as LeadDetailsField[] };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Fills a lead's empty field from a detail Seri heard on the call `callId` - F15,
 * MISSED-CALLS.md, "What is saved" - in the caller's transaction, the one that kept
 * the detail (`saveHeard`). The lead locked; what fills is `leadFill`'s - never a
 * field that holds a value; when one does, the lead's row and `lead.details_saved`,
 * by nobody, `by: 'seri'`, naming the call, each changed field from and to - as an
 * agent's save is recorded. `heardFirst`: the newest first name heard on the call.
 * The fields filled; none for no such lead.
 */
export async function fillLeadFromHeard(
  q: PoolClient,
  leadId: number,
  callId: number,
  heard: Heard,
  heardFirst: string | null
): Promise<LeadDetailsField[]> {
  const { rows } = await q.query<{ first_name: string | null; last_name: string | null; email: string | null }>(
    `SELECT first_name, last_name, email FROM leads WHERE id = $1 FOR UPDATE`,
    [leadId]
  );
  if (!rows[0]) return [];
  const was: LeadDetails = { firstName: rows[0].first_name, lastName: rows[0].last_name, email: rows[0].email };
  const changed = detailsChanged(was, leadFill(was, heard, heardFirst));
  if (Object.keys(changed).length === 0) return [];
  const now: LeadDetails = { ...was, ...Object.fromEntries(Object.entries(changed).map(([field, c]) => [field, c.to])) };
  await q.query(`UPDATE leads SET first_name = $2, last_name = $3, email = $4 WHERE id = $1`, [leadId, now.firstName, now.lastName, now.email]);
  await recordActivity(q, { action: 'lead.details_saved', actorId: null, leadId, detail: { changed, by: 'seri', callId } });
  return Object.keys(changed) as LeadDetailsField[];
}
