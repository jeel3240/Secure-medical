import { onlyBucket } from '../db/buckets';
import { openingQuestion } from '../db/flows';
import { EZT_CHECKPOINT_KEY, markEztRead } from '../db/poll-state';
import { pool } from '../db/pool';
import { takeIn } from '../db/take-in';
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
  /** New people, their questions started. */
  inserted: number;
  /** People we hold, taken into a bucket again - a new conversation started (B23). */
  returned: number;
  /** An arrival recorded and nothing else: held, a wrong number, mid-flow (B23). */
  noted: number;
  skipped: number;
  /** Blocked - on the DNC list, opted out, or suppressed before: nothing sent. A new one saved with a suppressed conversation. */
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
 * One contact of the group, taken into the bucket (`takeIn`, db/take-in.ts,
 * B23): what happens to it is `decideArrival`'s (B22) - a new person started or
 * blocked, someone we hold started again, held, a wrong number or mid-flow - and
 * one already arrived here, not yet moved, skipped, as the overlap re-reads it.
 * Its first question, when owed, is sent once that is committed.
 * Throws when the database does - the caller counts it and goes on.
 *
 * Exported for the end-to-end script (B43), which hands it a second bucket's
 * contacts: `pollOnce` reads one group, and refuses with a second bucket, until
 * the two-group read (B24) hands this each bucket's contacts.
 */
export async function takeInContact(contact: EztContact, groupName: string, bucketId: number, stats: PollStats): Promise<void> {
  // `like` also matches "weightloss - sent", so confirm real membership.
  if (!isInGroup(contact, groupName)) {
    stats.skipped += 1;
    return;
  }

  const phone = toE164(contact.phoneNumber);
  const group = findGroup(contact, groupName);
  const taken = await takeIn(
    {
      phone,
      firstName: contact.firstName ?? null,
      lastName: contact.lastName ?? null,
      email: contact.email ?? null,
      source: contact.source ?? null,
      createdAt: contact.createdAt,
      optOut: Boolean(contact.optOut),
      group: group ? { id: String(group.id), name: group.name } : null,
    },
    bucketId
  );
  if (!taken.taken) {
    stats.skipped += 1;
    return;
  }
  if (taken.result === 'started') {
    if (taken.newPerson) stats.inserted += 1;
    else stats.returned += 1;
  } else if (taken.result === 'blocked') {
    stats.suppressed += 1;
  } else {
    stats.noted += 1;
  }
  if (taken.openerOwed && (await openLead(taken.leadId, phone, contact.firstName ?? null))) {
    stats.openersSent += 1;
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
    returned: 0,
    noted: 0,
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
        await takeInContact(contact, groupName, bucketId, stats);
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
