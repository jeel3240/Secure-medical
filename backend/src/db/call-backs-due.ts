/**
 * Who is due Seri's next-day call - F25, docs/MISSED-CALLS.md, "The next-day call";
 * when, by `nextDayCallFrom` (`core/call-back-day.ts`). Placing it is F26's.
 *
 * A person whose call Seri could take (`seri_ready_at` - so never a call from
 * before Phase 11) and who gave no time to call back - they hung up on her, or
 * before she answered:
 *
 * - **their newest such call**, one per person however many times they rang: a call
 *   to us missed, a list customer's 1 handed to her (F22), her own yes nobody took
 *   that she came back to (F23) - ended, no person took it, no callback booked from
 *   it, and no result but a hang-up (`hung_up`, `transfer_missed`, or none): a stop
 *   or a "not interested" is no call to return;
 * - **nobody has got back to them since** - a lead: `nobodyGotBackSince`, as the
 *   queue's Missed call; a list customer: the Missed calls card's rule;
 * - **a call permission, and not on the DNC list** (`mayCallSql`);
 * - **no next-day call for it yet** (`calls.call_back_of`, once per missed call), and
 *   none of theirs under way;
 * - **a list customer with no robot try due** - the robot calls them anyway;
 * - **Seri able to take it for its bucket** - a pack, not held back for her (B41),
 *   whatever the bucket's calls switch: they called us, so it is no call to its
 *   leads (F48) - and, outside production, a test number: so a look never refuses,
 *   and records, the same call every half minute (F26);
 * - **its time come**: from the next calling day, at about the time of day they
 *   called (`nextDayCallFrom`).
 *
 * Oldest first. The candidates read on `calls_seri_ready` (065); the time is
 * decided in code, on the few that are left.
 */

import { nextDayCallFrom } from '../core/call-back-day';
import { callBucketIdSql } from './buckets';
import { readCallHours, readListCallTries } from './call-script';
import { listNobodyGotBackSince, nobodyGotBackSince } from './lead-state';
import { LIST_DUE_PARTS } from './list-dial';
import { mayCallSql } from './permissions';
import { pool } from './pool';

/** A next-day call due: the call it returns, and whom. */
export interface CallBackDue {
  /** The call it returns (`calls.call_back_of`). */
  callId: number;
  leadId: number | null;
  listCustomerId: number | null;
  phone: string;
  /** When they called. */
  calledAt: Date;
  /** When it came due. */
  dueFrom: Date;
}

/** The candidates, the time aside: $1 the list call tries setting, $2 the test numbers or none, $3 the buckets held back. Exported for the live check's `EXPLAIN`. */
export const CALL_BACKS_DUE_SQL = `
  WITH newest AS (
    SELECT DISTINCT ON (c.lead_id, c.list_customer_id)
           c.id, c.lead_id, c.list_customer_id, c.created_at, c.ended_at, c.agent_id, c.script_result
    FROM calls c
    WHERE c.seri_ready_at IS NOT NULL AND c.call_back_of IS NULL
      AND (c.lead_id IS NOT NULL OR c.list_customer_id IS NOT NULL)
    ORDER BY c.lead_id, c.list_customer_id, c.id DESC
  )
  SELECT c.id AS "callId", c.lead_id AS "leadId", c.list_customer_id AS "listCustomerId",
         COALESCE(l.phone, lc.phone) AS phone, c.created_at AS "calledAt"
  FROM newest c
  LEFT JOIN leads l ON l.id = c.lead_id
  LEFT JOIN list_customers lc ON lc.id = c.list_customer_id
  WHERE c.ended_at IS NOT NULL AND c.agent_id IS NULL
    AND (c.script_result IS NULL OR c.script_result IN ('hung_up', 'transfer_missed'))
    AND NOT EXISTS (SELECT 1 FROM callbacks cb WHERE cb.booked_by_call_id = c.id)
    AND NOT EXISTS (SELECT 1 FROM calls nd WHERE nd.call_back_of = c.id)
    AND NOT EXISTS (
      SELECT 1 FROM calls nu
      WHERE nu.call_back_of IS NOT NULL AND nu.outcome IS NULL
        AND (nu.lead_id = c.lead_id OR nu.list_customer_id = c.list_customer_id)
    )
    AND COALESCE(l.phone, lc.phone) IS NOT NULL
    AND ($2::text[] IS NULL OR COALESCE(l.phone, lc.phone) = ANY($2::text[]))
    AND ${mayCallSql('COALESCE(l.phone, lc.phone)')}
    AND COALESCE((SELECT b.knowledge_key IS NOT NULL FROM buckets b WHERE b.id = ${callBucketIdSql('c.id')}), false)
    AND NOT COALESCE(${callBucketIdSql('c.id')} = ANY($3::int[]), false)
    AND CASE
      WHEN c.lead_id IS NOT NULL THEN ${nobodyGotBackSince('c')}
      ELSE ${listNobodyGotBackSince('c')} AND NOT ${LIST_DUE_PARTS.waiting('$1')}
    END
  ORDER BY c.created_at, c.id`;

/**
 * Everyone due a next-day call now, oldest first, at most `limit`. `only`: the test
 * numbers outside production; `held`: the buckets held back for Seri (B41).
 */
export async function callBacksDue(
  limit: number,
  now = new Date(),
  opts: { only?: readonly string[] | null; held?: readonly number[] } = {}
): Promise<CallBackDue[]> {
  const [hours, tries] = await Promise.all([readCallHours(pool), readListCallTries(pool)]);
  const { rows } = await pool.query<Omit<CallBackDue, 'dueFrom'>>(CALL_BACKS_DUE_SQL, [tries, opts.only ?? null, opts.held ?? []]);
  return rows
    .map((r) => ({ ...r, dueFrom: nextDayCallFrom(r.calledAt, hours) }))
    .filter((r) => r.dueFrom.getTime() <= now.getTime())
    .slice(0, limit);
}
