/**
 * A list call's end turned into its customer's try - C10, docs/CALL-LISTS.md,
 * "Tries". Its own module since C16: `settleAutomatedCall` (`db/auto-calls.ts`)
 * settles the try in the call's own transaction, and `db/list-dial.ts` reads
 * `db/auto-calls.ts` - kept apart, neither imports the other in a circle.
 */
import type { PoolClient } from 'pg';
import { afterTry, type ListResult, type TryOut } from '../core/list-tries';
import { recordActivity } from './activity';
import { readCallHours, readListCallTries } from './call-script';

/**
 * Settles the list call `callId`'s try - in the caller's transaction, the call and
 * its customer locked, as `failFormText` (`db/list-texts.ts`) locks them; only once the call has an outcome, and only once:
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
    text_failed: boolean;
    tried_at: Date;
    tries: number;
    not_placed: number;
    result: ListResult | null;
  }>(
    `SELECT c.list_customer_id, lc.list_id, c.script_result, c.key_pressed, COALESCE(c.started_at, c.created_at) AS tried_at,
            lc.tries, lc.not_placed, lc.result,
            -- This call's 2's text, refused (C17): the newest text since the press - an
            -- older call's refused text is not this one's.
            COALESCE((SELECT t.state = 'failed' FROM list_texts t
                      WHERE t.list_customer_id = lc.id AND t.created_at >= c.pressed_at
                      ORDER BY t.id DESC LIMIT 1), false) AS text_failed
     FROM calls c JOIN list_customers lc ON lc.id = c.list_customer_id
     -- The robot's calls alone: a customer calling back (E09) is no try, nor Seri's next-day call (F26).
     WHERE c.id = $1 AND c.direction = 'automated' AND c.call_back_of IS NULL AND c.outcome IS NOT NULL AND c.try_settled_at IS NULL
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
    textFailed: call.text_failed,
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
