/**
 * Who on the call lists is due, and each list call's end turned into its
 * customer's try - C10, docs/CALL-LISTS.md, "Tries" and "Set aside".
 *
 * The rules are `core/list-tries.ts`'s; this reads and writes them. Every
 * customer is stopped, tried or settled exactly once: a customer no longer due -
 * now on the DNC list, now a lead, out of tries - is given a result here, or its
 * list would never be done (C11); a call's try is settled once, whichever path
 * ends it (`calls.try_settled_at`).
 */
import type { PoolClient } from 'pg';
import { afterTry, type ListResult, type TryOut } from '../core/list-tries';
import { LEFT_OPEN_MINUTES } from '../core/calls';
import { activityInsertWithCustomerSql, recordActivity } from './activity';
import { settleAutomatedCall } from './auto-calls';
import { finishDoneLists } from './call-lists';
import { readCallHours, readListCallTries } from './call-script';
import { pool } from './pool';

/** A list customer due a call now. */
export interface DueListCustomer {
  listCustomerId: number;
  listId: number;
  phone: string;
}

/**
 * The customer `lc` may be called now: waiting in a list that is calling - not
 * set aside, no result, fewer tries than the setting ($1), due (`next_try_at`
 * empty or past) - with no call under way to them or to their phone from any
 * list, the phone on no live DNC row and no lead's, and, with `only` ($2) given,
 * one of those phones: the test numbers outside production, as `leadsToCall`
 * takes them.
 */
/**
 * The customer `lc`'s reasons not to be called, one by one - the pick reads them
 * together (`DUE_SQL`), the start one at a time, to say which (`startListCall`,
 * C12). `waiting` takes the tries setting as an SQL expression.
 */
export const LIST_DUE_PARTS = {
  /** Their phone on a live DNC row. */
  blocked: `EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone = lc.phone AND d.released_at IS NULL)`,
  /** Their phone a lead's. */
  lead: `EXISTS (SELECT 1 FROM leads ld WHERE ld.phone = lc.phone)`,
  /** A call under way to them, or to their phone from any list. */
  underWay: `EXISTS (SELECT 1 FROM list_customers pc JOIN calls uc ON uc.list_customer_id = pc.id
                     WHERE pc.phone = lc.phone AND uc.outcome IS NULL)`,
  /** Still to call, and due: not set aside, no result, fewer tries than the setting, `next_try_at` empty or past. */
  waiting: (max: string) =>
    `(lc.set_aside IS NULL AND lc.result IS NULL AND lc.tries < ${max} AND (lc.next_try_at IS NULL OR lc.next_try_at <= now()))`,
};

const DUE_SQL = `
  l.state = 'calling' AND ${LIST_DUE_PARTS.waiting('$1')}
  AND NOT ${LIST_DUE_PARTS.underWay}
  AND NOT ${LIST_DUE_PARTS.blocked}
  AND NOT ${LIST_DUE_PARTS.lead}
  AND ($2::text[] IS NULL OR lc.phone = ANY($2::text[]))`;

/** The pick: $1 the tries setting, $2 the test numbers or none, $3 how many. Exported for the live check's `EXPLAIN`. */
export const LIST_PICK_SQL = `
  SELECT lc.id AS "listCustomerId", lc.list_id AS "listId", lc.phone
  FROM call_lists l
  JOIN list_customers lc ON lc.list_id = l.id
  WHERE ${DUE_SQL}
  ORDER BY l.started_at, l.id, lc.not_placed, lc.tries, lc.row_number
  LIMIT $3`;

/**
 * The customers due now, at most `limit`, in order: the list started first, then
 * the list, then fewest calls not placed, fewest tries, the file's order - read
 * on `list_customers_due_idx`. And `stuck`: list calls still open past
 * `LEFT_OPEN_MINUTES`, each holding its customer until the left-open sweep closes
 * it (`calls_one_list_call_under_way`) - for the worker to log (C11).
 */
export async function listCustomersToCall(limit: number, only: readonly string[] | null): Promise<{ due: DueListCustomer[]; stuck: number }> {
  const max = await readListCallTries(pool);
  const [due, stuck] = await Promise.all([
    limit <= 0 ? Promise.resolve({ rows: [] as DueListCustomer[] }) : pool.query<DueListCustomer>(LIST_PICK_SQL, [max, only, limit]),
    pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM calls
       WHERE list_customer_id IS NOT NULL AND outcome IS NULL AND started_at < now() - make_interval(mins => $1)`,
      [LEFT_OPEN_MINUTES]
    ),
  ]);
  return { due: due.rows, stuck: stuck.rows[0].n };
}

/** Why a waiting customer is stopped, and the result it is given. */
const STOPS: { why: 'dnc' | 'lead' | 'tries'; result: ListResult; join: string }[] = [
  { why: 'dnc', result: 'stopped_dnc', join: `JOIN dnc_list d ON d.phone = w.phone AND d.released_at IS NULL` },
  { why: 'lead', result: 'stopped_lead', join: `JOIN leads ld ON ld.phone = w.phone` },
  { why: 'tries', result: 'not_reached', join: `` },
];

/**
 * Gives a result to every waiting customer of a list calling or paused who will
 * not be called again: the phone now on the DNC list (`stopped_dnc`), now a lead's
 * (`stopped_lead`), or the tries setting used up, even after it was lowered
 * (`not_reached`) - in that order, each with `list_customer.stopped` and `why`, in
 * the same statement. A customer with a call under way is left to that call's
 * settling. Returns how many each way.
 */
export async function stopUnreachableListCustomers(q: PoolClient): Promise<Record<'dnc' | 'lead' | 'tries', number>> {
  const max = await readListCallTries(q);
  const counts = { dnc: 0, lead: 0, tries: 0 };
  for (const stop of STOPS) {
    const { rowCount } = await q.query(
      `WITH waiting AS (
         SELECT lc.id, lc.list_id, lc.phone, lc.tries FROM list_customers lc JOIN call_lists l ON l.id = lc.list_id
         WHERE l.state IN ('calling', 'paused') AND lc.set_aside IS NULL AND lc.result IS NULL
           AND NOT EXISTS (SELECT 1 FROM calls uc WHERE uc.list_customer_id = lc.id AND uc.outcome IS NULL)
       ),
       stopped AS (
         UPDATE list_customers lc SET result = $1
         FROM (SELECT w.id FROM waiting w ${stop.join}${stop.why === 'tries' ? ' WHERE w.tries >= $3' : ''}) s
         WHERE lc.id = s.id
         RETURNING lc.id, lc.list_id
       )
       ${activityInsertWithCustomerSql}
       SELECT NULL::int, 'list_customer.stopped', NULL::int, NULL::int, jsonb_build_object('listId', list_id, 'why', $2::text), id
       FROM stopped`,
      stop.why === 'tries' ? [stop.result, stop.why, max] : [stop.result, stop.why]
    );
    counts[stop.why] = rowCount ?? 0;
  }
  return counts;
}

/**
 * Settles the list call `callId`'s try - in the caller's transaction, the call and
 * its customer locked; only once the call has an outcome, and only once:
 * `try_settled_at` empty. Writes `afterTry`'s tries, calls not placed, next due
 * time and result - a final result written while the call was open kept - sets
 * `try_settled_at`, and records `list_customer.settled`. Null when there is
 * nothing to settle: not a list call, not ended, or settled already.
 */
export async function settleListTry(q: PoolClient, callId: number): Promise<TryOut | null> {
  const { rows } = await q.query<{
    list_customer_id: number;
    list_id: number;
    script_result: string | null;
    key_pressed: '1' | '2' | null;
    tried_at: Date;
    tries: number;
    not_placed: number;
    result: ListResult | null;
  }>(
    `SELECT c.list_customer_id, lc.list_id, c.script_result, c.key_pressed, COALESCE(c.started_at, c.created_at) AS tried_at,
            lc.tries, lc.not_placed, lc.result
     FROM calls c JOIN list_customers lc ON lc.id = c.list_customer_id
     WHERE c.id = $1 AND c.outcome IS NOT NULL AND c.try_settled_at IS NULL
     FOR UPDATE OF c, lc`,
    [callId]
  );
  const call = rows[0];
  if (!call) return null;
  const [max, hours] = await Promise.all([readListCallTries(q), readCallHours(q)]);
  const out = afterTry({
    tries: call.tries,
    notPlaced: call.not_placed,
    max,
    result: call.result,
    scriptResult: call.script_result,
    keyPressed: call.key_pressed,
    triedAt: call.tried_at,
    hours,
  });
  await q.query(`UPDATE list_customers SET tries = $2, not_placed = $3, next_try_at = $4, result = $5 WHERE id = $1`, [
    call.list_customer_id,
    out.tries,
    out.notPlaced,
    out.nextTryAt,
    out.result,
  ]);
  await q.query(`UPDATE calls SET try_settled_at = now() WHERE id = $1`, [callId]);
  await recordActivity(q, {
    action: 'list_customer.settled',
    actorId: null,
    listCustomerId: call.list_customer_id,
    detail: {
      listId: call.list_id,
      callId,
      tries: out.tries,
      notPlaced: out.notPlaced,
      result: out.result,
      nextTryAt: out.nextTryAt?.toISOString() ?? null,
    },
  });
  return out;
}

/** Runs `fn` in one transaction on its own connection: committed, or rolled back and thrown. */
async function inTransaction<T>(fn: (q: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** How long after a list call ends the sweep may settle it: `/auto/status` writes the end and the result in two statements. */
export const SETTLE_AFTER_SECONDS = 60;

/**
 * Settles every list call that ended over a minute ago with its try never
 * settled - the net under every path that ends a call (C11): each given its
 * result first, as `/auto/status` gives it (`settleAutomatedCall`), then its try
 * (`settleListTry`). The minute keeps the sweep off a call `/auto/status` is
 * settling. C16 makes the two one transaction. Returns how many it settled.
 */
export async function settleOpenListTries(): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `SELECT id FROM calls
     WHERE list_customer_id IS NOT NULL AND outcome IS NOT NULL AND try_settled_at IS NULL
       AND ended_at < now() - make_interval(secs => $1)
     ORDER BY id
     LIMIT 500`,
    [SETTLE_AFTER_SECONDS]
  );
  let settled = 0;
  for (const { id } of rows) {
    await settleAutomatedCall(id);
    if (await inTransaction((q) => settleListTry(q, id))) settled += 1;
  }
  return settled;
}

/** What one look's tidying of the lists did. */
export interface ListTidy {
  settled: number;
  stopped: number;
  done: number;
}

/**
 * The lists' tidying, every look whatever the hour or the room (C11): list calls
 * left unsettled settled, the customers no longer due stopped, then the lists with
 * nobody left finished - in that order, so a stop or a settling can finish a list
 * in the same look.
 */
export async function tidyLists(): Promise<ListTidy> {
  const settled = await settleOpenListTries();
  return inTransaction(async (q) => {
    const stops = await stopUnreachableListCustomers(q);
    const done = await finishDoneLists(q);
    return { settled, stopped: stops.dnc + stops.lead + stops.tries, done };
  });
}

/**
 * Stops one waiting customer - found on the DNC list or a lead's just before
 * their call (C12) - with `stopped_dnc` or `stopped_lead` and its record, in the
 * caller's transaction. False when they were not waiting.
 */
export async function stopListCustomer(q: PoolClient, listCustomerId: number, why: 'dnc' | 'lead'): Promise<boolean> {
  const { rows } = await q.query(
    `WITH stopped AS (
       UPDATE list_customers SET result = $2 WHERE id = $1 AND set_aside IS NULL AND result IS NULL
       RETURNING id, list_id
     )
     ${activityInsertWithCustomerSql}
     SELECT NULL::int, 'list_customer.stopped', NULL::int, NULL::int, jsonb_build_object('listId', list_id, 'why', $3::text), id
     FROM stopped
     RETURNING id`,
    [listCustomerId, why === 'dnc' ? 'stopped_dnc' : 'stopped_lead', why]
  );
  return rows.length > 0;
}
