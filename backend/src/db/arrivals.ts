/**
 * Arrivals: each time a person is taken into a bucket - docs/BUCKETS.md; the
 * table is migration 028 (B09), `docs/SCHEMA.md`, `bucket_arrivals`.
 *
 * Add-only, like the activity log (docs/AUDIT.md): written once, never changed,
 * but for `moved_at`, filled in once when the person is moved to the bucket's
 * "- In app" group (B24). The database refuses anything else.
 */
import type { ArrivalResult } from '../core/arrivals';
import type { Db } from './flows';

/**
 * What taking a person in did - the check `bucket_arrivals_result_known`, and
 * which one is `decideArrival`'s (core/arrivals.ts, B22). Today's poller writes
 * `started` and `blocked`; the rest come with returning people (B23).
 */
export { ARRIVAL_RESULTS, type ArrivalResult } from '../core/arrivals';

/**
 * The results that make a person new: their "Received" is the newest arrival
 * with one of these (`RECEIVED_SQL`, B11). A re-delivery to someone mid-flow, a
 * blocked number or a wrong number records the delivery; it does not make the
 * person new. Written out in `bucket_arrivals_received_idx` (migration 029) as
 * well: a change here needs a migration that rebuilds that index.
 */
export const MAKES_NEW: readonly ArrivalResult[] = ['started', 'held'];

export interface Arrival {
  leadId: number;
  bucketId: number;
  /** The contact's `createdAt` in EZ Texting. */
  eztAddedAt: string | null;
  /** The contact's `source` in EZ Texting. */
  source: string | null;
  result: ArrivalResult;
  /**
   * The conversation it started: required for `started`, and a new blocked
   * lead's suppressed one. It must be this lead's, in this bucket.
   */
  conversationId: number | null;
  /**
   * When we took them in. The poller leaves it out: the database's now. A seeded
   * lead gives its own (`scripts/seed.ts`), since an arrival cannot be re-dated
   * once written.
   */
  arrivedAt?: Date;
}

/**
 * Writes one arrival, dated now - when we took them in - unless it says
 * otherwise. In the caller's transaction, so a person is never in the database
 * without the arrival that brought them, nor the arrival without the person.
 * Returns its id.
 */
export async function recordArrival(q: Db, arrival: Arrival): Promise<number> {
  const { rows } = await q.query(
    `INSERT INTO bucket_arrivals (lead_id, bucket_id, ezt_added_at, source, result, conversation_id, arrived_at)
     VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, now()))
     RETURNING id`,
    [arrival.leadId, arrival.bucketId, arrival.eztAddedAt, arrival.source, arrival.result, arrival.conversationId, arrival.arrivedAt ?? null]
  );
  return Number(rows[0].id);
}
