import type { CallResult } from '../core/call-script';
import { questionShort } from '../core/questions';
import {
  CLOSED_SQL,
  HELD_SQL,
  isNewestConversationSql,
  JOINED_RECEIVED_SQL,
  JOINED_SOURCE_SQL,
  newestConversation,
  RECEIVED_JOIN,
  receivedSinceSql,
  TWO_BUCKETS_SQL,
  WORKED_IN_NEWEST_CONVERSATION_SQL,
} from './lead-state';
import { leadSearchSql, pollIntervalSeconds } from './sql';
import { LAST_READ_AT_SQL } from './poll-state';
import { pool } from './pool';

/**
 * Status tabs on Admin > Leads, from DESIGN-PROMPT.md section 6g. Derived, not
 * stored, so a status stays true as the conversation advances and agents work
 * the lead.
 *
 * A lead's whole life, in order - Jeel, 2026-09-28:
 *
 *   awaiting_reply -> answering -> ready -> working -> closed
 *
 * with needs_review, expired and opted_out as the ways the SMS part can end
 * otherwise. `answering` was called `in_progress` and `ready` was
 * `completed`, renamed the same day (briefly `ready_to_call`, which read as an
 * instruction): "In progress" also means an agent holding
 * a lead on the queue, and "Completed" read as finished when the calling had
 * not started. ADMIN-LEADS.md, "Status".
 */
export type LeadStatus =
  | 'awaiting_reply'
  | 'answering'
  | 'ready'
  /** Asked for special offers only - not a call to make. docs/FLOWS.md. */
  | 'offers'
  /** Said No to the offers and to a rep: wants neither. Nothing to do. */
  | 'declined'
  | 'working'
  | 'closed'
  | 'needs_review'
  | 'opted_out'
  | 'expired';

/**
 * The Call column - T23, `AUTO-CALLS.md`: where the robot's call to the lead
 * stands. How its script ended (`calls.script_result`); `calling` while it has
 * no result yet; `unknown` for one with no result an hour on - its end never
 * reached us, as no robot call lasts that long. Null for a lead the robot has
 * not called.
 */
export type LeadCall = CallResult | 'calling' | 'unknown';

/** What `?call=` may ask for: a value of the column, or `none` - not called. */
export type LeadCallFilter = LeadCall | 'none';

/** A bucket as the page names it (B29): its key, what the filter takes, and its name. */
export interface AdminLeadBucket {
  key: string;
  name: string;
}

export interface AdminLeadRow {
  id: number;
  phone: string;
  firstName: string | null;
  lastName: string | null;
  source: string | null;
  receivedAt: string | null;
  status: LeadStatus | null;
  /**
   * The question the lead is on now, or stopped at, as the screens say it -
   * "Q2", "Q1-a" (`core/questions.ts`) - or `done` once the questions are
   * finished. Null for an opted-out conversation: blocked on arrival, or
   * ended by STOP or a DNC outcome.
   */
  step: string | null;
  score: number | null;
  tier: string | null;
  lastActivityAt: string | null;
  lastActivityDirection: 'inbound' | 'outbound' | null;
  /** The robot's call, or null when it has not called the lead. */
  call: LeadCall | null;
  /**
   * The bucket of the lead's newest conversation, by its flow (B29) - the
   * queue's rule (B27), so the two screens put a person in the same bucket. Null
   * for a lead with no conversation.
   */
  bucket: AdminLeadBucket | null;
}

export interface AdminLeadQuery {
  status?: LeadStatus | 'all';
  source?: string[];
  /** Absent: every lead, called or not. */
  call?: LeadCallFilter;
  /** Bucket keys (B29): leads whose newest conversation is in one of them. Absent: every lead. */
  bucket?: string[];
  since?: Date;
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface AdminLeadPage {
  leads: AdminLeadRow[];
  total: number;
  counts: Record<string, number>;
  page: number;
  pageSize: number;
}

/**
 * A lead and its newest conversation - a lateral join, so the row count stays
 * one per lead however much history accumulates. Everything a status or a
 * filter is worked out from, and nothing else: the last message is joined
 * later, for the page's rows only (`listAdminLeads`).
 *
 * opted_out is checked against dnc_list as well as the conversation, because
 * the poller adds a suppressed contact to both and a lead can reach the list
 * without ever holding a conversation.
 */
const BASE = `
  FROM leads l
  LEFT JOIN ${newestConversation('c.id, c.status, c.step, c.score, c.tier, c.end_outcome, c.flow_id, c.current_question_id, c.created_at')}
  LEFT JOIN dnc_list d ON d.phone = l.phone AND d.released_at IS NULL
`;


/**
 * The first match wins, so the order is the rule:
 *
 * 1. opted_out - a blocked number overrides everything.
 * 2. needs_review for a person held for a second bucket (B29, decision 1;
 *    `TWO_BUCKETS_SQL`, B28) - they arrived in a new bucket while active in
 *    another, nothing was sent for it, and nobody has picked them up since -
 *    unless someone holds them now, when they read Working, below. Before
 *    Closed and Working because the arrival is newer than both: the queue lets
 *    them in, closed or worked, tagged Needs review · 2 buckets, and this page
 *    agrees with it. The Closed or the work was their first bucket's.
 * 3. closed - an agent pressed Closed.
 * 4. working - an agent has done something with it since its newest
 *    conversation began (B19): a person back for a new bucket reads by that
 *    bucket's conversation, as a new lead. This outranks every SMS status: once
 *    a person is on a lead, what the conversation says matters less than that
 *    someone is handling it - a needs-review or expired lead an agent is
 *    working reads Working. A lead with no conversation: worked ever.
 * 5. the conversation: needs_review, offers (asked for offers only, so not
 *    Ready for an agent), ready - a called-in one too (E02) - expired, then an open one
 *    split on whether any question has been answered.
 *
 * `db/lead-state.ts` defines held, closed and working, shared with the queue.
 */
const STATUS_SQL = `
  CASE
    WHEN d.id IS NOT NULL OR c.status = 'suppressed' THEN 'opted_out'
    WHEN ${TWO_BUCKETS_SQL} AND NOT ${HELD_SQL} THEN 'needs_review'
    WHEN ${CLOSED_SQL} THEN 'closed'
    WHEN ${WORKED_IN_NEWEST_CONVERSATION_SQL} THEN 'working'
    WHEN c.status = 'review' THEN 'needs_review'
    WHEN c.status = 'completed' AND c.end_outcome = 'offers' THEN 'offers'
    WHEN c.status = 'completed' AND c.end_outcome = 'declined' THEN 'declined'
    WHEN c.status = 'completed' THEN 'ready'
    -- A stranger who rang a pay-per-call number (E02): no questions, and they
    -- asked for us by calling - ready for an agent, until one touches them.
    WHEN c.status = 'called_in' THEN 'ready'
    WHEN c.status = 'expired' THEN 'expired'
    -- One look-up for this conversation. Written as EXISTS it was planned as a
    -- read of every answer ever given, once per statement.
    WHEN c.status = 'open'
      AND (SELECT 1 FROM conversation_answers ca WHERE ca.conversation_id = c.id LIMIT 1) IS NOT NULL
      THEN 'answering'
    WHEN c.status = 'open' THEN 'awaiting_reply'
    ELSE NULL
  END
`;

/**
 * The robot's calls that are a lead's Call column, named `ac`: each placed for
 * its lead's newest conversation (`calls.conversation_id`, B15) - B16 - so a
 * second bucket's row never shows the first's call, and with none yet the lead
 * reads Not called. A conversation's call is newest when none of its lead's
 * conversations began after it (`isNewestConversationSql`). A call Twilio never
 * placed (`not_placed` - our account's problem) is not the conversation's: with
 * only those, the lead reads Not called. One per conversation
 * (`calls_one_automated_per_conversation`). Through the conversation, so a list
 * customer's call - which has none - is never a lead's Call column (C05). Said
 * again as `conversation_id IS NOT NULL`, which the join cannot tell the
 * planner: that index holds every robot call placed, a list's too, and with
 * 100,000 list customers' calls beside 50,000 leads a call result's filter read
 * them all before the join dropped them - Seri's call backs from 10 ms to 16 (C26).
 */
const CALL_COLUMN_CALLS = `calls ac
    JOIN conversations cc ON cc.id = ac.conversation_id
    WHERE ac.direction = 'automated' AND ac.script_result IS DISTINCT FROM 'not_placed'
      AND ac.conversation_id IS NOT NULL
      AND ${isNewestConversationSql('cc')}`;

/**
 * What the Call column says of the call `ac`. A call ends with a result:
 * settled at its end if it had none yet (`settleAutomatedCall`),
 * or `unanswered` when Twilio refused the lead's number. One without is still
 * going - ringing, asking, putting a "yes" through, on hold - never for long:
 * the hold line's own safety stop is 10 minutes. An hour on, its end never
 * reached us.
 */
const CALL_WORD = `CASE
    WHEN ac.script_result IS NOT NULL THEN ac.script_result
    WHEN ac.created_at > now() - interval '1 hour' THEN 'calling'
    ELSE 'unknown'
  END`;

/** The Call column for the lead whose id is `leadId`, or null - Not called. The newest, should a second try ever be allowed. */
function robotCallSql(leadId: string): string {
  return `(SELECT ${CALL_WORD} FROM ${CALL_COLUMN_CALLS} AND ac.lead_id = ${leadId} ORDER BY ac.id DESC LIMIT 1)`;
}

/**
 * The Call filter, for `l`, its value appended to `values`. **A result** is the
 * leads among those calls with it - the calls looked through once, not each
 * lead's looked up: with the conversation check added (B16), a look-up per lead
 * took one call result from 35 ms to 47 at 50,000 leads; this takes it to 17
 * (`ADMIN-LEADS.md`, "How fast it is"). **Not called** has no call to look
 * through, so it is the look-up per lead.
 */
function callFilterSql(values: unknown[], call: LeadCallFilter): string {
  if (call === 'none') return `${robotCallSql('l.id')} IS NULL`;
  values.push(call);
  return `l.id IN (SELECT ac.lead_id FROM ${CALL_COLUMN_CALLS} AND ${CALL_WORD} = $${values.length})`;
}

/**
 * Every filter but the status - the tab counts are counted without it, so
 * switching tabs does not change the numbers next to them. The status is
 * applied to the page alone (`listAdminLeads`). Written for `BASE` with
 * `RECEIVED_JOIN`.
 */
function buildFilters(query: AdminLeadQuery, values: unknown[]): string {
  const clauses: string[] = [];

  if (query.source?.length) {
    values.push(query.source);
    clauses.push(`${JOINED_SOURCE_SQL} = ANY($${values.length}::text[])`);
  }

  if (query.since) {
    values.push(query.since);
    clauses.push(receivedSinceSql(`$${values.length}::timestamptz`));
  }

  if (query.call) clauses.push(callFilterSql(values, query.call));

  // The newest conversation's bucket (B29): its flow among the buckets' flows -
  // a handful, looked up once - not each lead's bucket looked up.
  if (query.bucket?.length) {
    values.push(query.bucket);
    clauses.push(`c.flow_id IN (SELECT bf.id FROM flows bf JOIN buckets bb ON bb.id = bf.bucket_id WHERE bb.key = ANY($${values.length}::text[]))`);
  }

  if (query.q) clauses.push(leadSearchSql(values, query.q));

  return clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
}

/** How many leads under the filters have this status - one row per status, what the tabs are counted from. */
interface StatusGroup {
  status: LeadStatus | null;
  n: number;
}

/**
 * One page of leads, and the count under every tab - one statement, each lead
 * looked at once.
 *
 * - `s` is every lead under the filters, the status aside, with its status
 *   and its "Received" and source - every lead's at once, `RECEIVED_JOIN`
 *   (`MATERIALIZED`, so neither use works them out again).
 * - `grouped` counts `s` by status - the tabs, and the total, which is the
 *   chosen tab's count or all of them.
 * - `page` takes its rows from `s` - the status, the order, the limit - and
 *   only then reads what each row shows: its name and source, its
 *   conversation, last message, question, the robot's call (T23) and its
 *   bucket (B29). Fifty look-ups, not one per lead.
 *
 * `grouped` is one row, so the page hangs off it with a left join: an empty
 * page still returns the counts, on a row with no lead.
 *
 * **Why one statement** - B11, 2026-11-28. There were two since 2026-10-06 -
 * the counts, then the page - and the page ran in the order of
 * `idx_leads_received` (013), so with no filter it read only its own fifty
 * leads. "Received" is an arrival now (`RECEIVED_SQL`), which no index on the
 * lead row can order: every page had to work it out for every lead, the first
 * page went from 83 ms to 145 at 50,000 leads, and a filtered one worked out
 * its filter twice, once per statement. In one pass with the counts, which
 * already looked at every lead, it is worked out once. Timed against 50,000
 * leads: docs/ADMIN-LEADS.md, "How fast it is".
 */
export async function listAdminLeads(query: AdminLeadQuery): Promise<AdminLeadPage> {
  const page = Math.max(1, Math.trunc(query.page ?? 1) || 1);
  const pageSize = Math.min(200, Math.max(1, query.pageSize ?? 50));

  const values: unknown[] = [];
  const where = buildFilters(query, values);
  const wanted = query.status && query.status !== 'all' ? query.status : null;
  let onPage = '';
  if (wanted) {
    values.push(wanted);
    onPage = `WHERE s.status = $${values.length}`;
  }

  const { rows } = await pool.query(
    `WITH s AS MATERIALIZED (
       SELECT l.id, ${STATUS_SQL} AS status, ${JOINED_RECEIVED_SQL} AS received_at, ${JOINED_SOURCE_SQL} AS source
       ${BASE}
       ${RECEIVED_JOIN}
       ${where}
     ),
     grouped AS (
       SELECT COALESCE(jsonb_agg(jsonb_build_object('status', g.status, 'n', g.n)), '[]'::jsonb) AS groups
       FROM (SELECT s.status, count(*)::int AS n FROM s GROUP BY s.status) g
     )
     SELECT grouped.groups, page.*
     FROM grouped
     LEFT JOIN LATERAL (
       SELECT p.id, l.phone, l.first_name, l.last_name, p.source, p.received_at, p.status,
              c.status AS conversation_status, c.step, c.score, c.tier, c.flow_id, c.current_question_id,
              COALESCE(m.received_at, m.created_at) AS last_activity_at,
              m.direction AS last_activity_direction,
              fq.key AS question_key, fq.heading AS question_heading,
              ${robotCallSql('p.id')} AS robot_call,
              -- Its newest conversation's bucket, by its flow (B29): fifty look-ups.
              (SELECT jsonb_build_object('key', pb.key, 'name', pb.name)
               FROM flows pf JOIN buckets pb ON pb.id = pf.bucket_id WHERE pf.id = c.flow_id) AS bucket
       FROM (
         SELECT s.id, s.status, s.received_at, s.source FROM s
         ${onPage}
         ORDER BY s.received_at DESC, s.id DESC
         LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
       ) p
       JOIN leads l ON l.id = p.id
       LEFT JOIN ${newestConversation('c.status, c.step, c.score, c.tier, c.flow_id, c.current_question_id')}
       LEFT JOIN LATERAL (
         SELECT m.created_at, m.received_at, m.direction
         FROM messages m
         -- A send EZ Texting refused is not activity: nothing reached anyone.
         WHERE m.lead_id = p.id AND m.delivery_status IS DISTINCT FROM 'failed'
         ORDER BY COALESCE(m.received_at, m.created_at) DESC, m.id DESC
         LIMIT 1
       ) m ON true
       -- By id, or for a row that names no question, by its flow and position.
       LEFT JOIN LATERAL (
         SELECT q.key, q.heading FROM flow_questions q
         WHERE q.id = c.current_question_id
            OR (c.current_question_id IS NULL AND q.flow_id = c.flow_id AND q.position = c.step)
         LIMIT 1
       ) fq ON true
     ) page ON true
     ORDER BY page.received_at DESC, page.id DESC`,
    values
  );

  // Every status the filters let through, the status filter aside; a lead with
  // no status - no conversation, not blocked - counts under All only.
  const groups: StatusGroup[] = rows[0]?.groups ?? [];
  const counts: Record<string, number> = { all: 0 };
  for (const group of groups) {
    if (group.status) counts[group.status] = group.n;
    counts.all += group.n;
  }
  const total = wanted ? (counts[wanted] ?? 0) : counts.all;
  const leads = rows.filter((r) => r.id !== null);

  return {
    leads: leads.map((r) => ({
      id: r.id,
      phone: r.phone,
      firstName: r.first_name,
      lastName: r.last_name,
      source: r.source,
      receivedAt: r.received_at?.toISOString() ?? null,
      status: r.status,
      step: stepLabel(r),
      // The running score, not only the final one. Scoring starts at the first
      // reply, so a lead part-way through has a real score and tier worth
      // seeing. A score of 0 means no reply yet and shows as blank rather than
      // "0", which would read as a judgement rather than an absence.
      score: r.score > 0 ? r.score : null,
      tier: r.score > 0 ? r.tier : null,
      lastActivityAt: r.last_activity_at?.toISOString() ?? null,
      lastActivityDirection: r.last_activity_direction,
      call: r.robot_call ?? null,
      bucket: r.bucket ?? null,
    })),
    total,
    counts,
    page,
    pageSize,
  };
}

/**
 * The Step column: the question the lead is on now - which the state machine
 * moves on after each valid answer - or `done` once the questions are
 * finished. A lead that went quiet reads the question it never answered,
 * which is where it dropped off.
 *
 * By the question's own name - "Q2", "Q1-a" - since 2026-10-06; it was the
 * bare position, and the antibiotics flow's offers question, asked second of
 * a lead who said No, read "Q4". Never worked out from the position: that is
 * an order, not a question number.
 */
function stepLabel(r: {
  conversation_status: string | null;
  question_key: string | null;
  question_heading: string | null;
}): string | null {
  if (r.conversation_status === 'completed') return 'done';
  if (r.conversation_status === 'suppressed') return null;
  if (r.question_key && r.question_heading) return questionShort({ key: r.question_key, heading: r.question_heading });
  return null;
}

/**
 * The sources the list shows, for the filter dropdown: each lead's, from its
 * "Received" arrival (`SOURCE_SQL`, B11) - so every choice finds the leads it
 * names, and none is left over from a delivery a newer one replaced.
 */
export async function listLeadSources(): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT DISTINCT ${JOINED_SOURCE_SQL} AS source FROM leads l ${RECEIVED_JOIN}
     WHERE ${JOINED_SOURCE_SQL} IS NOT NULL ORDER BY 1`
  );
  return rows.map((r) => r.source);
}

/**
 * Every bucket, in the order they were made - the Bucket filter's choices, and
 * what the route checks a bucket asked for against (B29). Every bucket, not only
 * those a lead is in now: the screen names buckets only with more than one, and a
 * list of those in view would make the column come and go.
 */
export async function listLeadBuckets(): Promise<AdminLeadBucket[]> {
  const { rows } = await pool.query<AdminLeadBucket>(`SELECT key, name FROM buckets ORDER BY id`);
  return rows;
}

/**
 * When the poller last read EZ Texting (`db/poll-state.ts`, B06). The page
 * warns when this is older than three poll intervals, which is the spec's
 * signal that the worker has stopped.
 */
export async function lastPollAt(): Promise<{ at: string | null; intervalSeconds: number }> {
  const { rows } = await pool.query<{ at: Date | null; interval: string | null }>(
    `SELECT ${LAST_READ_AT_SQL} AS at,
            (SELECT value FROM settings WHERE key = 'poll_interval_seconds') AS interval`
  );

  return {
    at: rows[0]?.at?.toISOString() ?? null,
    intervalSeconds: pollIntervalSeconds(rows[0]?.interval),
  };
}
