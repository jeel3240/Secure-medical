/**
 * Taking a person in - B23, docs/POLLER.md, "A cycle"; the rules are B22's
 * (`decideArrival`, core/arrivals.ts; docs/BUCKETS.md). One transaction per
 * contact, so a person is never half taken in:
 *
 *   1. the lead, by phone, locked - or saved, a new person - so two takes of one
 *      phone wait for each other and never both start a conversation;
 *   2. skipped when they already have an arrival in this bucket not yet moved: a
 *      contact read again before its move to the bucket's "- In app" group took
 *      (B24) must not arrive twice, as `bucket_arrivals_one_unmoved` would refuse;
 *   3. every fact `decideArrival` needs, in one query (`arrivalFacts`);
 *   4. what it decides: their open conversation expired when past its deadline,
 *      the conversation started - open, or a new blocked person's suppressed - the
 *      arrival written, and the number blocked when the contact opted out.
 *
 * The first question is the caller's to send, once committed (`openerOwed`), as
 * the poller always has. Expiring here is the sweep's own change, recorded as the
 * sweep's is - by the conversation row (AUDIT.md); the arrival and a block record
 * themselves (`bucket_arrivals`, `dnc.blocked`).
 */

import type { PoolClient } from 'pg';
import { decideArrival, type ArrivalFacts, type ArrivalResult } from '../core/arrivals';
import type { CloseReason } from '../core/dispositions';
import { recordArrival } from './arrivals';
import { blockNumber, DNC_REASONS } from './dnc';
import { startConversation } from './flows';
import { newestConversation } from './lead-state';
import { pool } from './pool';
import { pastExpirySql, readExpiryDays } from './sql';

/** A contact as EZ Texting lists it, as much as taking it in needs. */
export interface ArrivingContact {
  /** E.164 - `+15551234567`. */
  phone: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  /** How it was added to EZ Texting - `API`, `WebInterface` - kept on its arrival. */
  source: string | null;
  /** Its `createdAt` at EZ Texting, kept on its arrival. */
  createdAt: string;
  /** EZ Texting has it opted out. */
  optOut: boolean;
}

/** What taking a contact in did. */
export type TakeInResult =
  /** Already arrived in this bucket, not yet moved: nothing written. */
  | { taken: false; leadId: number }
  | {
      taken: true;
      leadId: number;
      /** No lead held the phone: one was saved. */
      newPerson: boolean;
      result: ArrivalResult;
      /** A conversation was started open: its first question is owed, sent once committed. */
      openerOwed: boolean;
    };

/**
 * Everything `decideArrival` needs of the lead `leadId` arriving in `bucketId`,
 * as the database has it now - in the caller's transaction, the lead locked. An
 * open conversation is past its deadline by the sweep's rule (`pastExpirySql`).
 * The review is their newest conversation's: an older one in review, followed by
 * others, is history, as every screen reads the newest. A wrong number is in force
 * while the conversation it was saved against is still their newest - or, saved
 * with none, begun at or before it (B19, `CLOSED_SQL`'s rule).
 */
export async function arrivalFacts(
  q: PoolClient,
  leadId: number,
  bucketId: number,
  contact: { optOut: boolean; newPerson: boolean },
  /** `expiry_days`, as the transaction read it. */
  days: number
): Promise<ArrivalFacts> {
  const { rows } = await q.query(
    `SELECT EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone = l.phone AND d.released_at IS NULL) AS blocked,
            c.id IS NOT NULL AS has_newest,
            cf.bucket_id = $2 AS newest_here,
            c.status AS newest_status,
            o.id IS NOT NULL AS has_open,
            o.here AS open_here,
            o.past AS open_past,
            EXISTS (SELECT 1 FROM users hu WHERE hu.id = l.assigned_to AND hu.is_active) AS agent_holds,
            EXISTS (SELECT 1 FROM callbacks cb WHERE cb.lead_id = l.id AND cb.done_at IS NULL) AS open_callback,
            nd.value AS disposition_value,
            nd.reason AS disposition_reason,
            (nd.conversation_id = c.id OR (nd.conversation_id IS NULL AND (c.id IS NULL OR nd.created_at >= c.created_at))) AS disposition_in_force
     FROM leads l
     LEFT JOIN ${newestConversation('c.id, c.status, c.flow_id, c.created_at')}
     LEFT JOIN flows cf ON cf.id = c.flow_id
     LEFT JOIN LATERAL (
       SELECT oc.id, ofl.bucket_id = $2 AS here, ${pastExpirySql('oc.', '$3')} AS past
       FROM conversations oc JOIN flows ofl ON ofl.id = oc.flow_id
       WHERE oc.lead_id = l.id AND oc.status = 'open'
       LIMIT 1
     ) o ON true
     LEFT JOIN LATERAL (
       SELECT d.value, d.reason, d.conversation_id, d.created_at FROM dispositions d
       WHERE d.lead_id = l.id
       ORDER BY d.created_at DESC, d.id DESC
       LIMIT 1
     ) nd ON true
     WHERE l.id = $1`,
    [leadId, bucketId, String(days)]
  );
  const r = rows[0];
  return {
    newPerson: contact.newPerson,
    blocked: r.blocked,
    optedOut: contact.optOut,
    newest: r.has_newest ? { here: r.newest_here, suppressed: r.newest_status === 'suppressed' } : null,
    open: r.has_open ? { here: r.open_here, pastExpiry: r.open_past } : null,
    review: r.newest_status === 'review' ? { here: r.newest_here } : null,
    agentHolds: r.agent_holds,
    openCallback: r.open_callback,
    disposition:
      r.disposition_value === null
        ? null
        : { value: r.disposition_value, reason: (r.disposition_reason as CloseReason | null) ?? null, inForce: r.disposition_in_force === true },
  };
}

/**
 * The lead holding `phone`, locked to this transaction - or a new one saved.
 * Shared with a call from someone we do not know (E04, `startIncomingCall`), so a
 * call and the poller taking the same phone wait for each other and save it once.
 */
export async function lockOrSaveLead(
  client: PoolClient,
  contact: Pick<ArrivingContact, 'phone' | 'firstName' | 'lastName' | 'email'>
): Promise<{ leadId: number; newPerson: boolean }> {
  const lock = () => client.query(`SELECT id FROM leads WHERE phone = $1 FOR UPDATE`, [contact.phone]);
  const held = await lock();
  if (held.rows[0]) return { leadId: held.rows[0].id, newPerson: false };
  const saved = await client.query(
    // Only the person: their source and createdAt are each arrival's, the group
    // read in is the arrival's bucket's (B13).
    `INSERT INTO leads (phone, first_name, last_name, email)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (phone) DO NOTHING
     RETURNING id`,
    [contact.phone, contact.firstName, contact.lastName, contact.email]
  );
  if (saved.rows[0]) return { leadId: saved.rows[0].id, newPerson: true };
  // Another take saved it a moment ago, and has committed - the insert waited for it: theirs, locked.
  const after = await lock();
  return { leadId: after.rows[0].id, newPerson: false };
}

/** Takes one contact into a bucket, in one transaction - the steps above. Throws when the database does, everything taken back. */
export async function takeIn(contact: ArrivingContact, bucketId: number): Promise<TakeInResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { leadId, newPerson } = await lockOrSaveLead(client, contact);

    const arrived = await client.query(`SELECT 1 FROM bucket_arrivals WHERE lead_id = $1 AND bucket_id = $2 AND moved_at IS NULL`, [leadId, bucketId]);
    if (arrived.rows.length > 0) {
      await client.query('ROLLBACK');
      return { taken: false, leadId };
    }

    const days = await readExpiryDays(client);
    const decision = decideArrival(await arrivalFacts(client, leadId, bucketId, { optOut: contact.optOut, newPerson }, days));

    if (decision.expireOpen) {
      await client.query(
        `UPDATE conversations SET status = 'expired', updated_at = now()
         WHERE lead_id = $1 AND status = 'open' AND ${pastExpirySql('', '$2')}`,
        [leadId, String(days)]
      );
    }
    const conversationId = decision.conversation ? await startConversation(client, leadId, decision.conversation, bucketId) : null;
    await recordArrival(client, {
      leadId,
      bucketId,
      eztAddedAt: contact.createdAt,
      source: contact.source,
      result: decision.result,
      conversationId,
    });
    // Through db/dnc.ts, as every block - its `dnc.blocked` record in the same statement.
    if (decision.blockNumber) await blockNumber(client, contact.phone, DNC_REASONS.eztOptOut);

    await client.query('COMMIT');
    return { taken: true, leadId, newPerson, result: decision.result, openerOwed: decision.conversation === 'open' };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
