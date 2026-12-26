/**
 * Arrivals: each time a person is taken into a bucket - docs/BUCKETS.md; the
 * table is migration 028 (B09), `docs/SCHEMA.md`, `bucket_arrivals`.
 *
 * Add-only, like the activity log (docs/AUDIT.md): written once, never changed,
 * but for `moved_at`, filled in once when the person is moved to the bucket's
 * "- In app" group (B24). The database refuses anything else.
 */
import type { ArrivalResult } from '../core/arrivals';
import { arrivalGrants } from '../core/permissions';
import type { Db } from './flows';

/**
 * What taking a person in did - the check `bucket_arrivals_result_known`, and
 * which one is `decideArrival`'s (core/arrivals.ts, B22): `started` and `blocked`,
 * and for a returning person `held`, `wrong_number` or `mid_flow` (B23, B24).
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
  /**
   * Moved as it is written (E04): a lead its own call made never came from an EZ
   * Texting group, so the poller has nothing to move, and an unmoved arrival
   * would make it skip the same person arriving from the group later
   * (`bucket_arrivals_one_unmoved`).
   */
  moved?: boolean;
}

/**
 * Writes one arrival, dated now - when we took them in - unless it says
 * otherwise, with the permissions it gives the lead's phone (F01,
 * `arrivalGrants`): from EZ Texting a call and a text, from a call to us a call.
 * In the caller's transaction, so a person is never in the database without the
 * arrival that brought them, nor the arrival without the person or its grants.
 * Returns its id.
 */
export async function recordArrival(q: Db, arrival: Arrival): Promise<number> {
  const grants = arrivalGrants(arrival.source);
  const { rows } = await q.query(
    `WITH arrived AS (
       INSERT INTO bucket_arrivals (lead_id, bucket_id, ezt_added_at, source, result, conversation_id, arrived_at, moved_at)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, now()), CASE WHEN $8::boolean THEN COALESCE($7::timestamptz, now()) END)
       RETURNING id, lead_id, arrived_at
     ), granted AS (
       INSERT INTO contact_permissions (phone, kind, source, arrival_id, granted_at)
       SELECT l.phone, k.kind, $9, arrived.id, arrived.arrived_at
       FROM arrived JOIN leads l ON l.id = arrived.lead_id CROSS JOIN unnest($10::text[]) AS k(kind)
     )
     SELECT id FROM arrived`,
    [
      arrival.leadId,
      arrival.bucketId,
      arrival.eztAddedAt,
      arrival.source,
      arrival.result,
      arrival.conversationId,
      arrival.arrivedAt ?? null,
      arrival.moved ?? false,
      grants.source,
      grants.kinds,
    ]
  );
  return Number(rows[0].id);
}

/**
 * Marks the person's unmoved arrival in the bucket moved, now - once they are in
 * its in-app group (B24). False when there was none. The trigger
 * `bucket_arrivals_moved_once` refuses any other change.
 */
export async function markArrivalMoved(q: Db, leadId: number, bucketId: number): Promise<boolean> {
  const { rowCount } = await q.query(
    `UPDATE bucket_arrivals SET moved_at = now() WHERE lead_id = $1 AND bucket_id = $2 AND moved_at IS NULL`,
    [leadId, bucketId]
  );
  return (rowCount ?? 0) > 0;
}

/**
 * Settles every unmoved arrival in the bucket whose person is not among
 * `phones` (E.164) - everyone in its main group, as a whole read of it just
 * listed them (B24). Someone no longer in the main group is not waiting to be
 * moved: moved by a move whose own mark failed, or taken out of the group by
 * hand. Left unmoved, their arrival would make the poller take a later return
 * for a move to retry - moved, never taken in, never texted
 * (`bucket_arrivals_one_unmoved`). Only after a whole read: a person missed by
 * a partial one would be settled while still waiting. Returns how many.
 */
export async function settleArrivals(q: Db, bucketId: number, phones: readonly string[]): Promise<number> {
  const { rowCount } = await q.query(
    `UPDATE bucket_arrivals a SET moved_at = now()
     FROM leads l
     WHERE l.id = a.lead_id AND a.bucket_id = $1 AND a.moved_at IS NULL AND l.phone <> ALL($2::text[])`,
    [bucketId, phones]
  );
  return rowCount ?? 0;
}
