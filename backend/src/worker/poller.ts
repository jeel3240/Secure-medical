import { recordArrival } from '../db/arrivals';
import { onlyBucket } from '../db/buckets';
import { blockNumber, DNC_REASONS } from '../db/dnc';
import { openingQuestion, startConversation } from '../db/flows';
import { EZT_CHECKPOINT_KEY, markEztRead } from '../db/poll-state';
import { pool } from '../db/pool';
import { config } from '../config';
import {
  EztContact,
  findGroup,
  isInGroup,
  listContacts,
  toE164,
} from '../integrations/ezt-client';
import { errText, log } from '../lib/log';
import { sendOpener } from './opener';

const CHECKPOINT_KEY = EZT_CHECKPOINT_KEY;
const PAGE_SIZE = 50;
const DEFAULT_LOOKBACK_MS = 60 * 60 * 1000;

export interface PollStats {
  fetched: number;
  inserted: number;
  skipped: number;
  suppressed: number;
  openersSent: number;
  /** Contacts that could not be taken in this poll - each read again next time (B06). */
  failed: number;
  durationMs: number;
}

async function readCheckpoint(): Promise<Date> {
  const { rows } = await pool.query('SELECT value FROM settings WHERE key = $1', [CHECKPOINT_KEY]);
  const stored = rows.length > 0 ? new Date(rows[0].value) : null;
  // Absent, or not a date: look back an hour. Every poll now writes the
  // checkpoint back, so an unreadable one must not stop the poller cold.
  if (!stored || Number.isNaN(stored.getTime())) {
    return new Date(Date.now() - DEFAULT_LOOKBACK_MS);
  }
  return stored;
}

async function writeCheckpoint(at: Date): Promise<void> {
  await pool.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [CHECKPOINT_KEY, at.toISOString()]
  );
}

async function readSetting(key: string): Promise<string | null> {
  const { rows } = await pool.query('SELECT value FROM settings WHERE key = $1', [key]);
  return rows.length > 0 ? rows[0].value : null;
}

async function readOverlapMs(): Promise<number> {
  return overlapMinutes(await readSetting('poll_overlap_minutes')) * 60 * 1000;
}

/**
 * `poll_overlap_minutes` as used: 5 when missing, not a number, or not above
 * 0 - none, or less, and a contact listed a moment late was never ingested
 * (review M16, 2026-11-22), as the interval and expiry readers already refuse.
 */
export function overlapMinutes(raw: string | null): number {
  const minutes = raw === null ? NaN : Number(raw);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : 5;
}

function assertNewestFirst(contacts: EztContact[]): void {
  for (let i = 1; i < contacts.length; i++) {
    const prev = Date.parse(contacts[i - 1].createdAt);
    const curr = Date.parse(contacts[i].createdAt);
    if (curr > prev) {
      throw new Error(
        'EZ Texting returned contacts oldest-first; expected sort=createdAt,desc. ' +
          'Refusing to poll, since the checkpoint logic depends on newest-first order.'
      );
    }
  }
}

async function isOnDnc(phone: string): Promise<boolean> {
  // Released rows are history, not a block - see 002_dnc_release.sql.
  const { rowCount } = await pool.query(
    'SELECT 1 FROM dnc_list WHERE phone = $1 AND released_at IS NULL',
    [phone]
  );
  return rowCount! > 0;
}

/**
 * Inserts the lead and its conversation together. Returns null when the phone
 * is already known, which is how a re-poll of the overlap window stays a no-op.
 *
 * Returning leads - planned in docs/BUCKETS.md ("Finding people") and built
 * by tickets B22-B24; until then a known phone is skipped. The note below is the
 * first plan, kept for its reasoning.
 *
 * Was TODO (Phase 2): returning leads. Dropping every known phone is wrong for a
 * lead that comes back months later. The poller should instead decide per
 * contact:
 *
 *   a. optOut, or phone on dnc_list  -> save as suppressed, send nothing, stop
 *   b. phone not in our DB           -> create lead + conversation (open,
 *                                       step 1), send opener
 *   c. phone already in our DB       -> look at its newest conversation:
 *        open       -> already in the pipeline, do nothing
 *        completed  -> new conversation, send opener
 *        expired    -> new conversation, send opener
 *        suppressed -> never text, whatever else is true
 *
 * That means keeping leads.phone unique, allowing many conversations per lead,
 * and dropping previous_lead_id - "seen before" in the queue is then derived
 * from the prior conversations. Blocked on confirming whether a
 * re-delivered phone arrives as a new EZ Texting contact or an update to the
 * existing one, since that decides whether createdAt moves and the poller sees
 * it at all. Wire it with the state machine.
 *
 * expires_at is set by sendOpener (worker/opener.ts) rather than here, because it is the window
 * the lead has to reply to a message - a conversation whose opener failed has
 * not started one. The expiry sweep falls back to created_at for those.
 */
async function insertLead(
  contact: EztContact,
  phone: string,
  /** The bucket the lead arrived for - its flow is the one they get (B08). */
  bucketId: number,
  status: 'open' | 'suppressed',
  /** EZ Texting has the contact opted out and we hold no live block for it: block it. */
  blockAsOptedOut = false
): Promise<number | null> {
  const group = findGroup(contact, config.ezt.group);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const lead = await client.query(
      `INSERT INTO leads (phone, first_name, last_name, email, source, group_id, group_name, ezt_added_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (phone) DO NOTHING
       RETURNING id`,
      [
        phone,
        contact.firstName ?? null,
        contact.lastName ?? null,
        contact.email ?? null,
        contact.source ?? null,
        group?.id ?? null,
        group?.name ?? null,
        contact.createdAt,
      ]
    );

    if (lead.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    const leadId: number = lead.rows[0].id;

    // In the flow the bucket's new leads get, on its first question - db/flows.ts.
    const conversationId = await startConversation(client, leadId, status, bucketId);

    // Its arrival, in the same transaction: a lead is never saved without the
    // record of taking it in (B09, db/arrivals.ts). A blocked number's arrival
    // is `blocked`, and names the suppressed conversation that keeps it visible.
    await recordArrival(client, {
      leadId,
      bucketId,
      eztAddedAt: contact.createdAt,
      source: contact.source ?? null,
      result: status === 'suppressed' ? 'blocked' : 'started',
      conversationId,
    });

    // Through db/dnc.ts, like every other block - Jeel, 2026-10-01. Until then
    // this was the poller's own insert, `ON CONFLICT DO NOTHING`, which wrote no
    // `dnc.blocked` record (docs/AUDIT.md: nothing may be lost) and left a
    // number released by START unblocked when EZ Texting delivered it opted out
    // again. In the lead's own transaction, so the lead, its suppressed
    // conversation, the block and its record commit together.
    //
    // Only when the number is not already blocked: a live block has its own
    // reason and record, and re-blocking would overwrite the reason with ours.
    if (blockAsOptedOut) {
      await blockNumber(client, phone, DNC_REASONS.eztOptOut);
    }

    await client.query('COMMIT');
    return leadId;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Sends question 1 to a newly created lead and records it - `worker/opener.ts`.
 *
 * The returned id goes in messages.ezt_message_id, which is what an inbound
 * reply's `id` field points back at - that is how a reply is tied to the
 * question it answers.
 *
 * A failure here is logged and swallowed: the lead is already committed, and
 * throwing would abandon the rest of the page and leave the checkpoint behind,
 * so every later contact would be re-polled because one send failed. The
 * refused opener is kept as a failed message, so the lead's thread shows it
 * with a red "!" - `db/failed-sends.ts`.
 */
async function openLead(leadId: number, phone: string, firstName: string | null): Promise<boolean> {
  try {
    // The first question of the lead's flow - docs/FLOWS.md.
    const template = await openingQuestion(pool, leadId);
    if (!template) {
      log.error('sms.no_template', { leadId, key: 'question_1' });
      return false;
    }

    const result = await sendOpener({ id: leadId, phone, firstName }, template);
    if (!result.sent) {
      // Timed out, it may have gone - `sms.unconfirmed` said so (db/outbound.ts); not a failure (review M15).
      if (!result.unconfirmed) log.error('sms.failed', { leadId, key: 'question_1', blocked: result.blocked, err: errText(result.err) });
      return false;
    }

    log.info('sms.sent', { leadId, key: 'question_1', eztMessageId: result.eztMessageId });
    return true;
  } catch (err) {
    // Before the send, or after it went out (the reply window). Either way
    // nothing is marked refused, so the retry cannot send the opener twice.
    log.error('sms.failed', { leadId, key: 'question_1', err: errText(err) });
    return false;
  }
}

/**
 * One contact of the group: blocked, new, or a phone we hold already.
 * Throws when the database does - the caller counts it and goes on.
 */
async function takeIn(contact: EztContact, groupName: string, bucketId: number, stats: PollStats): Promise<void> {
  // `like` also matches "weightloss - sent", so confirm real membership.
  if (!isInGroup(contact, groupName)) {
    stats.skipped += 1;
    return;
  }

  const phone = toE164(contact.phoneNumber);

  // A phone we already hold gets no third case here yet: decideArrival
  // (docs/bucket-tickets B22, B23) replaces this branch.
  const alreadyBlocked = await isOnDnc(phone);
  if (contact.optOut || alreadyBlocked) {
    const leadId = await insertLead(contact, phone, bucketId, 'suppressed', Boolean(contact.optOut) && !alreadyBlocked);
    if (leadId === null) {
      stats.skipped += 1;
    } else {
      stats.suppressed += 1;
    }
    return;
  }

  const leadId = await insertLead(contact, phone, bucketId, 'open');
  if (leadId === null) {
    stats.skipped += 1;
  } else {
    stats.inserted += 1;
    if (await openLead(leadId, phone, contact.firstName ?? null)) {
      stats.openersSent += 1;
    }
  }
}

/**
 * One poll cycle: page through the group newest-first, stopping once contacts
 * predate the checkpoint's overlap window.
 *
 * **One contact never stops the rest - B06.** Each is taken in on its own;
 * one the database refuses is logged (`poll.contact_failed`), counted
 * (`failed`) and passed, and the walk goes on. The checkpoint then advances to
 * the newest createdAt seen, but never past a failed contact: to just before
 * the oldest one, so the next poll reads it again. Those after it that were
 * taken in are skipped then as phones we hold (`ON CONFLICT DO NOTHING`).
 *
 * A fetch that fails, or a page listed oldest first, throws: the checkpoint is
 * left untouched, so the next run re-covers the same ground, and the poll is
 * not recorded as a read.
 *
 * **Every lead it takes in is in the one bucket - B08.** It reads one group, so
 * it cannot tell which bucket a contact arrived for; with a second bucket it
 * throws `MoreThanOneBucket` before reading anything, rather than give that
 * bucket's leads antibiotics' questions. Each arrival gets its own bucket in
 * B23 and B24.
 */
export async function pollOnce(): Promise<PollStats> {
  const startedAt = Date.now();
  const groupName = config.ezt.group;
  const bucketId = await onlyBucket(pool);

  const checkpoint = await readCheckpoint();
  const cutoff = new Date(checkpoint.getTime() - (await readOverlapMs()));

  const stats: PollStats = {
    fetched: 0,
    inserted: 0,
    skipped: 0,
    suppressed: 0,
    openersSent: 0,
    failed: 0,
    durationMs: 0,
  };
  let newest: Date | null = null;
  let oldestFailed: Date | null = null;
  let page = 0;
  let reachedCutoff = false;

  while (!reachedCutoff) {
    const result = await listContacts({
      groupName,
      page,
      size: PAGE_SIZE,
      source: config.ezt.source,
    });
    stats.fetched += result.content.length;

    // An unrecognised sort field is ignored rather than rejected, and the
    // default order is oldest-first - which would make the loop below break on
    // the first contact every tick and never see anything new. Fail loudly
    // instead: the checkpoint is not advanced, so nothing is lost.
    assertNewestFirst(result.content);

    for (const contact of result.content) {
      const addedAt = new Date(contact.createdAt);

      if (addedAt <= cutoff) {
        reachedCutoff = true;
        break;
      }
      if (!newest || addedAt > newest) {
        newest = addedAt;
      }

      try {
        await takeIn(contact, groupName, bucketId, stats);
      } catch (err) {
        // No phone or name: the error's message only (`errText`), and when
        // EZ Texting listed the contact, which finds it there.
        stats.failed += 1;
        if (!oldestFailed || addedAt < oldestFailed) oldestFailed = addedAt;
        log.error('poll.contact_failed', { createdAt: contact.createdAt, err: errText(err) });
      }
    }

    if (result.last) break;
    page += 1;
  }

  // Never past a contact that failed: just before the oldest, so it is read
  // again next poll - which may be earlier than the checkpoint read at the
  // start, when it failed inside the overlap.
  const reached = newest ?? checkpoint;
  await writeCheckpoint(
    oldestFailed && oldestFailed.getTime() - 1 < reached.getTime() ? new Date(oldestFailed.getTime() - 1) : reached
  );
  // That EZ Texting was read, failures or not - what health and Admin > Leads'
  // "Synced" read as the last poll (`db/poll-state.ts`). A quiet poll writes it
  // too: a time that moved only when a contact arrived called a healthy worker
  // stopped on a quiet account (Jeel, 2026-09-28).
  await markEztRead();

  stats.durationMs = Date.now() - startedAt;
  return stats;
}
