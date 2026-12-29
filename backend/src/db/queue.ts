/**
 * The agents' priority queue: who to call next.
 *
 * Deliberately not the same list as Admin > Leads (`db/leads.ts`). That one
 * shows every lead the poller pulled in, for a superadmin watching the
 * pipeline. This one shows only leads worth an agent's time - people who
 * replied - ordered so the best one is at the top. DESIGN-PROMPT.md section 2
 * is the screen; QUEUE.md explains the rules.
 */

import { queueTag, type QueueTag } from '../core/queue-tags';
import { NOT_FOR_AGENTS, type ConversationStatus } from '../core/state-machine';
import {
  CALLED_US_CALLBACK_SQL,
  calledUsCallback,
  CLOSED_SQL,
  MISSED_CALL_AT_SQL,
  MISSED_CALL_SQL,
  MISSED_YES_AT_SQL,
  MISSED_YES_SQL,
  newestConversation,
  PROMISED_CALLBACK_DUE_AT_SQL,
  PROMISED_CALLBACK_DUE_SQL,
  promisedCallbackDue,
  RECEIVED_SQL,
  receivedSinceSql,
  SOURCE_SQL,
  TWO_BUCKETS_SQL,
} from './lead-state';
import { leadSearchSql, wordList } from './sql';
import { pool } from './pool';

/** One answer on a queue row. */
export interface QueueAnswer {
  /** 'q1', 'q1-a'. */
  key: string;
  /** What the screens call the question: 'Next step'. */
  heading: string;
  /** What they chose: 'Talk to an agent'. */
  label: string;
}

/** A bucket, as the queue names it (B27). */
export interface QueueBucketName {
  /** Stable, for the filter: `antibiotics`. */
  key: string;
  /** What the screen shows: `Antibiotics`. */
  name: string;
}

export interface QueueRow {
  id: number;
  phone: string;
  firstName: string | null;
  lastName: string | null;
  source: string | null;
  /** The bucket of the lead's newest conversation - its flow's (B27). */
  bucket: QueueBucketName;
  /** When the lead reached us: what the screen's ticking age counts from. */
  receivedAt: string | null;
  score: number;
  tier: string | null;
  /**
   * What the lead answered, in the flow's order - as many as their flow asked
   * and they answered. The word is the one saved with the answer.
   */
  answers: QueueAnswer[];
  /** `suppressed`: a lead who sent STOP, then START, and has written again. */
  conversationStatus: ConversationStatus;
  /** `null` when there is nothing to say: the lead is waiting to be picked up. */
  tag: QueueTag | null;
}

export interface QueueQuery {
  tier?: string[];
  source?: string[];
  /** Bucket keys (B27). */
  bucket?: string[];
  since?: Date;
  /** Name or phone. */
  q?: string;
  limit?: number;
}

export interface QueuePage {
  leads: QueueRow[];
  /** Per tier plus `all`, ignoring the tier filter, so the header pills keep
   *  their numbers however the tiers are filtered. */
  counts: Record<string, number>;
  /** Every source in view, for the dropdown, ignoring the source filter. */
  sources: string[];
  /**
   * Every bucket, in the order they were made, each with how many queued leads
   * are in it - ignoring the bucket filter, as the source list ignores its own
   * (B27). The screen shows the Bucket column and filter only with more than one.
   */
  buckets: (QueueBucketName & { n: number })[];
  /** Matching every filter - more than `leads.length` when the limit cut in. */
  total: number;
  limit: number;
}

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

/**
 * One row per lead: the newest conversation and the agent holding it. A
 * lateral join rather than a group-by, so history cannot multiply rows.
 */
const BASE = `
  FROM leads l
  JOIN ${newestConversation('c.id, c.status, c.step, c.score, c.tier, c.end_outcome, c.created_at, c.flow_id')}
  LEFT JOIN users u ON u.id = l.assigned_to AND u.is_active
`;

/**
 * The order, after `q`'s columns: a promised call first, then the tier, then
 * the newest, then id. Written once and used twice in `listQueue` - the page's
 * lateral picks the rows with it and the outer statement orders them with it -
 * so the two cannot drift apart. `t` is `q` or `page`.
 */
function queueOrder(t: string): string {
  return `${t}.promised_at ASC NULLS LAST, ${t}.tier_rank ASC NULLS LAST, ${t}.received_at DESC, ${t}.id DESC`;
}

/**
 * Who belongs in the queue: only leads that need a person - Jeel, 2026-09-28.
 *
 * It used to hold every responder, including a lead halfway through the
 * questions. But question 3 asks how they want to be contacted, so a lead who
 * has not reached it has not asked for a call - and one still answering would
 * be interrupted by it. A lead is in when it has replied (a score above 0, or
 * an unread message - below), its number is not blocked (a live `dnc_list`
 * row, whatever the conversation says), and one of these holds:
 *
 * - **Completed** - finished their flow's questions, except by asking only
 *   for offers, or for nothing (`NOT_FOR_AGENTS`).
 * - **Needs review** - replied, and we could not understand it.
 * - **Inbound reply** - texted something the questions cannot handle: after
 *   the conversation ended, or to an agent who took it over. Since the same day
 *   that is exactly what `has_unread_inbound` means - STATE-MACHINE.md, rules 2
 *   and 2b - so the flag can stand on its own here.
 * - **Being worked** - an active agent holds it, which stands on its own; or
 *   a callback is open, on a lead that has replied and is not closed, like
 *   the two above. A lead must never vanish from under the agent working it,
 *   whatever its conversation says.
 *
 * **A closed lead leaves** - Jeel, 2026-09-28. Once an agent has pressed
 * Closed (`db/lead-state.ts`), completing the questions, needing review or an
 * older callback no longer keeps it here. Three things still do: an agent
 * holding it, so it does not vanish while they save and move on; a new
 * message from the lead, which a person must read; and a call from them
 * that nobody answered (2026-10-01). A callback booked after closing reopens
 * the lead altogether.
 *
 * A lead partway through the questions is on Admin > Leads only - unless one
 * of the reasons that stand on their own, below, holds.
 *
 * **An unread message counts as having replied** - 2026-09-28, from review. A
 * lead who never answered a question has a score of 0, so one who texts "please
 * call me" on day 9 - or STOPs, STARTs, then writes - was flagged for a person
 * and then kept out of the queue by `score > 0`, where no person would ever see
 * it.
 *
 * **A lead someone holds is always here** - Jeel, 2026-09-29. `score > 0` used
 * to come first, so a lead picked up before it answered anything - possible
 * from Admin > Leads - read Working there but was missing from the queue,
 * including for the person holding it. Holding now stands on its own; the
 * score test applies to everything else.
 *
 * **So does a missed "yes"** - T22, 2026-10-24 (`MISSED_YES_SQL`). The lead
 * said yes on the robot's call and nobody took it. The robot calls only leads
 * who never replied, so such a lead has no score, and it is never closed: an
 * outcome saved after the call is what clears it.
 *
 * **And a call back Seri booked, once it is due** - A16 (`PROMISED_CALLBACK_DUE_SQL`).
 * The lead picked a time with her on the robot's call; at that time a person
 * must call. No score for the same reason, and an outcome finishes it. **So
 * does one whose agent was deactivated** (D2, 2026-11-23): nobody's now, and
 * nobody else would make it.
 *
 * **And someone their own call made a lead, until closed** - E03, E08,
 * `PAY-PER-CALL.md`. Their conversation is `called_in`: never asked anything, so
 * no score; they asked for us by dialling. Missed, they are first, with the
 * promised calls - as every lead whose call nobody took is (`MISSED_CALL_AT_SQL`,
 * F16).
 *
 * **And a call back Seri booked on a call to us, while it is open** - F16
 * (`CALLED_US_CALLBACK_SQL`). They rang, nobody took it, and they gave her a time:
 * "Wants a call · Tue 10 AM" until then, first at it. No score for the same reason
 * as a new caller's.
 *
 * **And a person held for a second bucket, until someone picks them up** - B28,
 * decision 1 (`TWO_BUCKETS_SQL`). They arrived in a new bucket while active in
 * another, so nothing was sent for it, and only a person can take it on. Often
 * partway through the first bucket's questions, so no score or finish can be
 * asked of them; nor is a closed lead kept out - the arrival came after.
 */
/** Safe to inline: a constant from this codebase, each value checked (`wordList`). */
const notForAgents = wordList(NOT_FOR_AGENTS);

const INCLUDED = `
  NOT EXISTS (
    SELECT 1 FROM dnc_list d WHERE d.phone = l.phone AND d.released_at IS NULL
  )
  AND (
    u.id IS NOT NULL
    OR l.has_unread_inbound
    OR ${MISSED_CALL_SQL}
    OR ${MISSED_YES_SQL}
    OR ${PROMISED_CALLBACK_DUE_SQL}
    OR ${CALLED_US_CALLBACK_SQL}
    OR ${TWO_BUCKETS_SQL}
    -- Someone their own call made a lead (E03, E08): asked for us by calling,
    -- with no score to earn - in until closed.
    OR (c.status = 'called_in' AND NOT ${CLOSED_SQL})
    OR (
      c.score > 0
      AND NOT ${CLOSED_SQL}
      AND (
        -- Finished the questions - except a lead who asked only for offers
        -- (a list for the client's campaigns) or for nothing at all: neither
        -- is a call to make.
        (c.status = 'completed' AND (c.end_outcome IS NULL OR c.end_outcome NOT IN (${notForAgents})))
        OR c.status = 'review'
        OR EXISTS (
          SELECT 1 FROM callbacks cb WHERE cb.lead_id = l.id AND cb.done_at IS NULL
        )
      )
    )
  )
`;


/**
 * The filters every part of the answer shares: who is in the queue, the time
 * window and the search. Tier and source are applied after - the tier counts
 * ignore the tier filter and the source list ignores the source filter, so
 * they are left out of the set those are counted from.
 */
function buildSetFilters(query: QueueQuery, values: unknown[]): string {
  const clauses: string[] = [INCLUDED];

  if (query.since) {
    values.push(query.since);
    clauses.push(receivedSinceSql(`$${values.length}::timestamptz`));
  }

  if (query.q) clauses.push(leadSearchSql(values, query.q));

  return `WHERE ${clauses.join(' AND ')}`;
}

/** Tier, source and bucket, on the rows of the page. `q` is the set built above. */
function buildPageFilters(query: QueueQuery, values: unknown[]): string {
  const clauses: string[] = [];

  if (query.tier?.length) {
    values.push(query.tier.map((t) => t.toUpperCase()));
    clauses.push(`q.tier = ANY($${values.length}::text[])`);
  }

  if (query.source?.length) {
    values.push(query.source);
    clauses.push(`q.source = ANY($${values.length}::text[])`);
  }

  if (query.bucket?.length) {
    values.push(query.bucket);
    clauses.push(`q.bucket_key = ANY($${values.length}::text[])`);
  }

  return clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
}

/** How many queued leads have this tier, source and bucket - what the pills and the dropdowns are built from. */
interface QueueGroup {
  tier: string | null;
  source: string | null;
  bucket: string;
  n: number;
}

interface QueueDbRow {
  /** On every row, the same: the whole queue, counted by tier, source and bucket. */
  groups: QueueGroup[];
  /** On every row, the same: every bucket, in the order they were made. */
  all_buckets: QueueBucketName[];
  /** Null on the one row that comes back when the page is empty. */
  id: number | null;
  phone: string;
  first_name: string | null;
  last_name: string | null;
  source: string | null;
  bucket_key: string;
  bucket_name: string;
  received_at: Date | null;
  score: number;
  tier: string | null;
  /** The tier's `sort_order` - what the rows are ordered by; null with no tier. */
  tier_rank: number | null;
  status: QueueRow['conversationStatus'];
  end_outcome: string | null;
  answers: QueueAnswer[] | null;
  agent_id: number | null;
  agent_name: string | null;
  has_unread_inbound: boolean;
  missed_call: boolean;
  /** When the robot's call that ended in a missed "yes" was made; null for none. */
  missed_yes_at: Date | null;
  /** The earliest promised call: a missed "yes", a call back Seri booked that is due, or a missed call nobody got back to (F16). */
  promised_at: Date | null;
  callback_agent_id: number | null;
  callback_agent_name: string | null;
  callback_at: Date | null;
  /** A call back Seri booked that is due (A16): when, and whose - null while it is nobody's. */
  due_callback_at: Date | null;
  due_callback_agent_id: number | null;
  due_callback_agent_name: string | null;
  /** Held for a second bucket, nobody has picked them up since (B28). */
  two_buckets: boolean;
  /** Seri's call back from a call to us, the earliest open (F16): when, and whether its time has come. */
  wants_call_at: Date | null;
  wants_call_due: boolean | null;
}

/**
 * The queue, best lead first.
 *
 * Sorted by tier - HOT, then WARM, then LOW, in `tiers.sort_order` - and
 * within a tier the newest first (QUEUE.md, "The order"). The tier says how
 * strong the lead is; inside it, speed to contact is what matters, so a HOT 85
 * that arrived two minutes ago comes before a HOT 90 that has waited five days.
 * Score alone once came first, and kept that 90 on top (B01, Jeel 2026-11-27).
 * The rank is the table's `sort_order`, never the tier's text, which would put
 * LOW before WARM. A lead with no tier - held before it answered, or one who
 * rang us and was missed - goes after LOW (`NULLS LAST`). Score is still on
 * every row; it no longer orders them.
 *
 * **A promised call comes before all of it.** A missed "yes" (T22): the lead
 * said yes to a person on the robot's call and was told an agent would call
 * them back shortly. A call back Seri booked, once it is due (A16): the lead
 * was promised a person's call at that time. Nothing outranks either, and with
 * no tier each would otherwise sink to the bottom. Both are sorted together on
 * when the call was promised for (`promised_at`), the longest waiting first, as
 * on the hold line.
 *
 * **One statement, and one pass over the leads** - 2026-10-06. Whether a lead
 * belongs in the queue is worked out from several tables, for every lead we
 * hold, and this is asked every five seconds by every open browser. There
 * were three statements - the page, the tier counts, the source list - and
 * each worked that out from scratch. Now:
 *
 * - `q` is the queue, built once (`MATERIALIZED`, so it is not folded back
 *   into each use of it).
 * - `grouped` counts it by tier, source and bucket - a handful of rows, from
 *   which the tier pills and the source and bucket dropdowns are read below -
 *   and lists every bucket, for the bucket dropdown (B27).
 * - `page` takes the rows to show and only then looks up what each needs: its
 *   answers, its next callback, whether it is a missed call, whether it is held
 *   for a second bucket.
 *
 * `grouped` is one row, so the page hangs off it with a left join: an empty
 * page still returns the counts, on a row with no lead.
 *
 * Timed against 50,000 leads: docs/QUEUE.md, "How fast it is".
 */
/** Every bucket's key, in the order they were made - what the bucket filter takes (B27). */
export async function bucketKeys(): Promise<string[]> {
  const { rows } = await pool.query<{ key: string }>(`SELECT key FROM buckets ORDER BY id`);
  return rows.map((r) => r.key);
}

export async function listQueue(query: QueueQuery = {}): Promise<QueuePage> {
  const limit = Math.min(MAX_LIMIT, Math.max(1, query.limit ?? DEFAULT_LIMIT));

  const values: unknown[] = [];
  const inQueue = buildSetFilters(query, values);
  const onPage = buildPageFilters(query, values);

  const { rows } = await pool.query<QueueDbRow>(
    `WITH q AS MATERIALIZED (
       SELECT l.id, l.phone, l.first_name, l.last_name,
              ${SOURCE_SQL} AS source,
              -- Its newest conversation's bucket, by its flow (B27): looked up for
              -- each queued lead, as the tier's place is, not joined in BASE.
              (SELECT b.key FROM flows f JOIN buckets b ON b.id = f.bucket_id WHERE f.id = c.flow_id) AS bucket_key,
              ${RECEIVED_SQL} AS received_at,
              c.id AS conversation_id, c.score, c.tier,
              -- The tier's place, looked up for each queued lead. Not a join on
              -- tiers in BASE: that changed Postgres's plan for the whole
              -- statement and took the queue from 84 ms to 293 ms (B01).
              (SELECT t.sort_order FROM tiers t WHERE t.name = c.tier) AS tier_rank,
              c.status, c.end_outcome,
              u.id AS agent_id, u.name AS agent_name, l.has_unread_inbound,
              ${MISSED_YES_AT_SQL} AS missed_yes_at,
              -- LEAST skips a null: whichever promised call came first - a missed
              -- call nobody got back to too, every lead's (F16).
              LEAST(${MISSED_YES_AT_SQL}, ${PROMISED_CALLBACK_DUE_AT_SQL}, ${MISSED_CALL_AT_SQL}) AS promised_at
       ${BASE}
       ${inQueue}
     ),
     grouped AS (
       SELECT COALESCE(jsonb_agg(jsonb_build_object('tier', g.tier, 'source', g.source, 'bucket', g.bucket_key, 'n', g.n)), '[]'::jsonb) AS groups,
              (SELECT jsonb_agg(jsonb_build_object('key', b.key, 'name', b.name) ORDER BY b.id) FROM buckets b) AS all_buckets
       FROM (SELECT q.tier, q.source, q.bucket_key, count(*)::int AS n FROM q GROUP BY q.tier, q.source, q.bucket_key) g
     )
     SELECT grouped.groups, grouped.all_buckets, page.*
     FROM grouped
     LEFT JOIN LATERAL (
       SELECT l.id, l.phone, l.first_name, l.last_name, l.source, l.received_at,
              l.bucket_key, (SELECT b.name FROM buckets b WHERE b.key = l.bucket_key) AS bucket_name,
              l.score, l.tier, l.tier_rank, l.status, l.end_outcome,
              -- What they answered, as saved, in the flow's order.
              (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                        'key', a.question_key, 'heading', a.heading, 'label', a.label) ORDER BY a.position), '[]'::jsonb)
               FROM conversation_answers a WHERE a.conversation_id = l.conversation_id) AS answers,
              l.agent_id, l.agent_name, l.has_unread_inbound,
              ${MISSED_CALL_SQL} AS missed_call,
              ${TWO_BUCKETS_SQL} AS two_buckets,
              l.missed_yes_at, l.promised_at,
              ncb.agent_id AS callback_agent_id, ncb.agent_name AS callback_agent_name,
              ncb.scheduled_at AS callback_at,
              dcb.scheduled_at AS due_callback_at, dcb.agent_id AS due_callback_agent_id,
              dcb.agent_name AS due_callback_agent_name,
              wcb.scheduled_at AS wants_call_at, wcb.scheduled_at <= now() AS wants_call_due
       -- Named l, as the lead is everywhere else: the missed-call rule reads l.id.
       FROM (
         SELECT q.* FROM q
         ${onPage}
         ORDER BY ${queueOrder('q')}
         LIMIT ${limit}
       ) l
       -- The next callback - Seri's included, which has no agent until someone
       -- takes it (A16). One whose agent was deactivated names nobody (D2).
       LEFT JOIN LATERAL (
         SELECT cu.id AS agent_id, cu.name AS agent_name, cb.scheduled_at
         FROM callbacks cb LEFT JOIN users cu ON cu.id = cb.agent_id AND cu.is_active
         WHERE cb.lead_id = l.id AND cb.done_at IS NULL
         ORDER BY cb.scheduled_at, cb.id
         LIMIT 1
       ) ncb ON true
       -- A promised one, due - Seri's, or one nobody has any more: what puts the lead at the top.
       LEFT JOIN LATERAL (
         SELECT du.id AS agent_id, du.name AS agent_name, dc.scheduled_at
         FROM callbacks dc LEFT JOIN users du ON du.id = dc.agent_id AND du.is_active
         WHERE dc.lead_id = l.id AND ${promisedCallbackDue('dc')}
         ORDER BY dc.scheduled_at, dc.id
         LIMIT 1
       ) dcb ON true
       -- Seri's from a call to us (F16): the time they gave - "Wants a call · Tue 10 AM".
       LEFT JOIN LATERAL (
         SELECT wc.scheduled_at FROM callbacks wc
         WHERE wc.lead_id = l.id AND ${calledUsCallback('wc')}
         ORDER BY wc.scheduled_at, wc.id
         LIMIT 1
       ) wcb ON true
     ) page ON true
     ORDER BY ${queueOrder('page')}`,
    values
  );

  const groups: QueueGroup[] = rows[0]?.groups ?? [];
  const leads = rows.filter((r): r is QueueDbRow & { id: number } => r.id !== null);

  // The option lists are each counted without the filter they drive: the
  // tier pills would zero each other out, and picking a source or a bucket
  // would leave it alone in its dropdown with no way back.
  const wantedSources = query.source?.length ? new Set(query.source) : null;
  const wantedTiers = query.tier?.length ? new Set(query.tier.map((t) => t.toUpperCase())) : null;
  const wantedBuckets = query.bucket?.length ? new Set(query.bucket) : null;
  const sourceKept = (g: QueueGroup) => !wantedSources || (g.source !== null && wantedSources.has(g.source));
  const tierKept = (g: QueueGroup) => !wantedTiers || (g.tier !== null && wantedTiers.has(g.tier));
  const bucketKept = (g: QueueGroup) => !wantedBuckets || wantedBuckets.has(g.bucket);

  const byTier: Record<string, number> = { all: 0 };
  const sources = new Set<string>();
  const byBucket = new Map<string, number>();
  for (const group of groups) {
    if (sourceKept(group) && bucketKept(group)) {
      if (group.tier) byTier[group.tier] = (byTier[group.tier] ?? 0) + group.n;
      byTier.all += group.n;
    }
    if (group.source !== null && tierKept(group) && bucketKept(group)) sources.add(group.source);
    if (sourceKept(group) && tierKept(group)) byBucket.set(group.bucket, (byBucket.get(group.bucket) ?? 0) + group.n);
  }
  const allBuckets: QueueBucketName[] = rows[0]?.all_buckets ?? [];

  // How many match everything asked for, which is what the limit truncated.
  // The tier counts already have every other filter applied, so the selected
  // tiers add up to it.
  const total = wantedTiers
    ? [...wantedTiers].reduce((sum, t) => sum + (byTier[t] ?? 0), 0)
    : byTier.all;

  return {
    leads: leads.map((r) => ({
      id: r.id,
      phone: r.phone,
      firstName: r.first_name,
      lastName: r.last_name,
      source: r.source,
      bucket: { key: r.bucket_key, name: r.bucket_name },
      receivedAt: r.received_at?.toISOString() ?? null,
      score: r.score,
      tier: r.tier,
      answers: r.answers ?? [],
      conversationStatus: r.status,
      tag: queueTag({
        conversationStatus: r.status,
        holder: r.agent_id === null ? null : { id: r.agent_id, name: r.agent_name ?? 'Another agent' },
        hasUnreadInbound: r.has_unread_inbound,
        missedCall: r.missed_call,
        missedYes: r.missed_yes_at !== null,
        wantsContact: r.end_outcome === 'wants_contact',
        twoBuckets: r.two_buckets,
        wantsCall: r.wants_call_at ? { at: r.wants_call_at.toISOString(), due: r.wants_call_due === true } : null,
        dueCallback: r.due_callback_at
          ? { agentId: r.due_callback_agent_id, agentName: r.due_callback_agent_name, at: r.due_callback_at.toISOString() }
          : null,
        nextCallback: r.callback_at
          ? {
              agentId: r.callback_agent_id,
              agentName: r.callback_agent_id === null ? null : (r.callback_agent_name ?? 'Another agent'),
              at: r.callback_at.toISOString(),
            }
          : null,
      }),
    })),
    counts: byTier,
    sources: [...sources].sort((a, b) => a.localeCompare(b)),
    buckets: allBuckets.map((b) => ({ key: b.key, name: b.name, n: byBucket.get(b.key) ?? 0 })),
    total,
    limit,
  };
}

/** One bucket's part of the queue right now, for the dashboard's "Queue right now" card (DASHBOARD.md, "How it works"). */
export interface QueueBucketNow extends QueueBucketName {
  /** Every lead the queue shows for it - held ones and those with no tier included. */
  total: number;
  /** How many of them have each tier, in `tiers.sort_order` - every tier, 0 where none. */
  tiers: { name: string; n: number }[];
  /** When the lead waiting longest for someone to pick it up arrived - held ones left out; null when none waits. */
  waitingSince: string | null;
}

/**
 * The queue counted by bucket and tier - the dashboard's "Queue right now".
 *
 * The same set the queue page lists - `BASE` and `INCLUDED`, so the two can
 * never disagree - built once, then counted for each bucket. A lead's bucket is
 * its newest conversation's, by its flow, as on the queue (B27). Every bucket
 * is listed, in the order they were made, one with nobody queued with zeros.
 *
 * "Waiting longest" counts only leads nobody holds: a lead an agent is working
 * is not waiting for anyone.
 */
export async function queueByBucket(): Promise<QueueBucketNow[]> {
  const { rows } = await pool.query<{
    key: string;
    name: string;
    total: number;
    tiers: { name: string; n: number }[] | null;
    waiting_since: Date | null;
  }>(
    `WITH q AS MATERIALIZED (
       SELECT (SELECT f.bucket_id FROM flows f WHERE f.id = c.flow_id) AS bucket_id,
              c.tier, u.id AS agent_id, ${RECEIVED_SQL} AS received_at
       ${BASE}
       WHERE ${INCLUDED}
     )
     SELECT b.key, b.name,
            (SELECT count(*)::int FROM q WHERE q.bucket_id = b.id) AS total,
            (SELECT jsonb_agg(jsonb_build_object(
                      'name', t.name,
                      'n', (SELECT count(*) FROM q WHERE q.bucket_id = b.id AND q.tier = t.name)
                    ) ORDER BY t.sort_order)
             FROM tiers t) AS tiers,
            (SELECT min(q.received_at) FROM q WHERE q.bucket_id = b.id AND q.agent_id IS NULL) AS waiting_since
     FROM buckets b
     ORDER BY b.id`
  );
  return rows.map((r) => ({
    key: r.key,
    name: r.name,
    total: r.total,
    tiers: (r.tiers ?? []).map((t) => ({ name: t.name, n: Number(t.n) })),
    waitingSince: r.waiting_since?.toISOString() ?? null,
  }));
}
