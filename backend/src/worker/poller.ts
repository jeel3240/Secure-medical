/**
 * The poller - docs/POLLER.md. Each bucket's main EZ Texting group read whole,
 * everyone in it taken in, then moved to the bucket's in-app group - B24, the
 * two-group read (docs/BUCKETS.md, "Finding people: two groups per bucket").
 *
 * People are found by group membership, never by date: a contact already on the
 * account keeps its `createdAt` when it joins another group, so a date could
 * never show a returning person. Whoever is in a main group has not been taken
 * in there yet - the rest were moved out. But the list lags behind a move by a
 * minute or more (B56), so each person it lists is read alone before they are
 * taken in (`takeInAndMove`).
 *
 * But for a bucket's switch-over, once, before its first such read (B25,
 * `switchOverBucket`): its group holds, from before, everyone the date-based
 * read took in and never moved out.
 */
import { ensureInAppGroup, readBucketGroups, type BucketGroups } from '../db/bucket-groups';
import { markArrivalMoved, settleArrivals } from '../db/arrivals';
import { bucketsWithTextsOff } from '../db/buckets';
import { bucketsSwitchingOver, finishSwitchOver, markMovedFromBefore, readOldCheckpoint, recordSwitchOverCycle, type SwitchOverDone } from '../db/switch-over';
import { checkpointTime, fromBefore, movedLately, SWITCH_OVER_BATCH } from '../core/switch-over';
import { openingQuestion } from '../db/flows';
import { markEztRead } from '../db/poll-state';
import { pool } from '../db/pool';
import { takeIn } from '../db/take-in';
import { config } from '../config';
import { EztRateLimitError, groupWithId, listContacts, moveContact, readContact, toE164, type EztContact } from '../integrations/ezt-client';
import { errText, log } from '../lib/log';
import { sendOpener } from './opener';

/** Contacts a page - the most EZ Texting gives. */
const PAGE_SIZE = 200;

/**
 * A stop for one group's paging: 10,000 contacts. Past it the read is cut short -
 * not whole, so nobody is settled - and those not read wait in the group for a
 * later cycle.
 */
const MAX_PAGES = 50;

/** One bucket's part of a poll - `poll.tick`, one line a bucket. */
export interface BucketPoll {
  bucketId: number;
  /** Contacts EZ Texting listed for the main group's name. */
  fetched: number;
  /** New people, their questions started. */
  inserted: number;
  /** People we hold, taken into the bucket again - a new conversation started (B23). */
  returned: number;
  /** An arrival recorded and nothing else: held, a wrong number, mid-flow (B23). */
  noted: number;
  /** Listed but not in the group by its id, or listed twice. */
  skipped: number;
  /**
   * Listed in the main group, but moved out of it - the list lags behind a move
   * (B56): out of it by the contact read alone, or, in a switch-over, moved from
   * before in the last ten minutes. Left alone.
   */
  lagging: number;
  /** Blocked - on the DNC list, opted out, or suppressed before: nothing sent. */
  suppressed: number;
  openersSent: number;
  /** Moved to the in-app group - just taken in, or a move retried. */
  moved: number;
  /** Unmoved arrivals of people no longer in the main group, settled (`settleArrivals`). */
  settled: number;
  /** Contacts not taken in, or not moved, this poll - each read again next time (B06). */
  failed: number;
  /** Every page read: a whole read, so the settling ran. */
  whole: boolean;
  /** This read was the bucket's switch-over (B25): people from before moved, not taken in. */
  switchingOver: boolean;
  /** People from before the two-group read, moved to the in-app group without a text (B25). */
  fromBefore: number;
  /** The switch-over finished in this read: its totals, as `bucket.switched_over` keeps them. Else null. */
  switchedOver: Omit<SwitchOverDone, 'finished'> | null;
  /** How long the bucket took. */
  durationMs: number;
}

export interface PollStats {
  /** One for each bucket read, in bucket id order - none with no bucket to read. */
  buckets: BucketPoll[];
  /** EZ Texting refused a request as one too many for the minute: the poll stopped there, the rest next cycle. */
  rateLimited: boolean;
  durationMs: number;
}

const emptyBucketPoll = (bucketId: number): BucketPoll => ({
  bucketId,
  fetched: 0,
  inserted: 0,
  returned: 0,
  noted: 0,
  skipped: 0,
  lagging: 0,
  suppressed: 0,
  openersSent: 0,
  moved: 0,
  settled: 0,
  failed: 0,
  whole: false,
  switchingOver: false,
  fromBefore: 0,
  switchedOver: null,
  durationMs: 0,
});

/**
 * Sends question 1 to a newly created lead and records it - `worker/opener.ts`.
 *
 * The returned id goes in messages.ezt_message_id, which is what an inbound
 * reply's `id` field points back at - that is how a reply is tied to the
 * question it answers.
 *
 * A failure here is logged and swallowed: the lead is already committed, and
 * throwing would leave them unmoved and stop nobody else's text - the retry
 * sends it (`worker/retry-openers.ts`). A 429 is a refused send like any other.
 * The refused opener is kept as a failed message, so the lead's thread shows it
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
 * Every contact EZ Texting lists for a group's name, all pages - read before
 * anyone is moved: moving people out while paging would shift the pages under
 * the read. `whole` is false when the paging stop was reached.
 */
async function readGroup(groupName: string): Promise<{ contacts: EztContact[]; whole: boolean }> {
  const contacts: EztContact[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await listContacts({ groupName, page, size: PAGE_SIZE, source: config.ezt.source });
    contacts.push(...result.content);
    if (result.last || result.content.length === 0) return { contacts, whole: true };
  }
  return { contacts, whole: false };
}

/** What became of a person listed in a main group: moved out; out of it already - the list lagging; or still in it, the move failed. */
type TakenAndMoved = 'moved' | 'lagging' | 'unmoved';

/**
 * One person of a bucket's main group: read alone, then taken in (`takeIn`,
 * db/take-in.ts, B23 - what happens is `decideArrival`'s, B22), their first
 * question sent when owed once that is committed, then moved to the in-app group
 * and their arrival marked moved. Someone already arrived here, not yet moved - a
 * move that failed before - is only moved: never a second arrival, never a
 * second text.
 *
 * **Read alone first** (`readContact`, B56): the contacts list lags behind a
 * move by a minute or more, so whoever a cycle just moved out is listed in the
 * main group again by the next. Taken in from that, someone whose questions had
 * ended - a "2" to the first - would be started again and texted again, and in
 * a switch-over someone from before taken in as new. Read alone, the contact is
 * where it is now: out of the main group, or no contact at all, they are left
 * alone - `lagging`, nothing taken in, sent or moved. Else taken in as that read
 * gave them.
 *
 * The move comes after the text, and the mark after the move: a move that fails
 * leaves them in the main group with their arrival unmoved, so the next read
 * retries the move alone. A 429 is thrown, to stop the poll; a move that fails
 * otherwise is logged and counted. A failure to read them or take them in is
 * thrown, for the caller to count.
 */
async function takeInAndMove(listed: EztContact, bucket: BucketGroups, inAppGroupId: string, stats: BucketPoll): Promise<TakenAndMoved> {
  const main = bucket.main!;
  const phone = toE164(listed.phoneNumber);
  const contact = await readContact(phone);
  if (!contact || !groupWithId(contact, main.id)) {
    stats.lagging += 1;
    return 'lagging';
  }
  const taken = await takeIn(
    {
      phone,
      firstName: contact.firstName ?? null,
      lastName: contact.lastName ?? null,
      email: contact.email ?? null,
      source: contact.source ?? null,
      createdAt: contact.createdAt,
      optOut: Boolean(contact.optOut),
      group: { id: main.id, name: main.name },
    },
    bucket.bucketId
  );
  if (taken.taken) {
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

  try {
    await moveContact(phone, main.id, inAppGroupId);
  } catch (err) {
    if (err instanceof EztRateLimitError) throw err;
    stats.failed += 1;
    log.error('poll.move_failed', { bucketId: bucket.bucketId, leadId: taken.leadId, err: errText(err) });
    return 'unmoved';
  }
  await markArrivalMoved(pool, taken.leadId, bucket.bucketId);
  stats.moved += 1;
  return 'moved';
}

/**
 * One bucket's read: its main group whole; the settling, after a whole read; its
 * in-app group, found or created once, before the first move (`ensureInAppGroup`,
 * B21); then each person, on their own, read alone first (B56) - one that fails
 * is logged, counted and passed (B06), and read again next cycle, still in the
 * group. A 429 is thrown.
 */
async function pollBucket(bucket: BucketGroups, stats: BucketPoll): Promise<void> {
  const main = bucket.main!;
  const { contacts, whole } = await readGroup(main.name);
  stats.fetched = contacts.length;

  // Confirmed by the group's id - the name filter is `like` - and each phone once.
  const members: EztContact[] = [];
  const seen = new Set<string>();
  for (const contact of contacts) {
    if (!groupWithId(contact, main.id) || seen.has(contact.phoneNumber)) {
      stats.skipped += 1;
      continue;
    }
    seen.add(contact.phoneNumber);
    members.push(contact);
  }

  stats.whole = whole;
  if (whole) stats.settled = await settleArrivals(pool, bucket.bucketId, members.map((c) => toE164(c.phoneNumber)));
  if (members.length === 0) return;

  const inApp = await ensureInAppGroup(pool, bucket.bucketId);
  for (const contact of members) {
    try {
      await takeInAndMove(contact, bucket, inApp.group.id, stats);
    } catch (err) {
      if (err instanceof EztRateLimitError) throw err;
      // No phone or name: the error's message only (`errText`), and when EZ
      // Texting listed the contact, which finds it there.
      stats.failed += 1;
      log.error('poll.contact_failed', { bucketId: bucket.bucketId, createdAt: contact.createdAt, err: errText(err) });
    }
  }
}

/**
 * Who each bucket's switch-over moved from before, by bucket and phone as
 * listed, and when (B56) - the worker's own memory, so its next cycles pass over
 * them while the list still shows them in the main group, and go on to the next
 * 25. Each forgotten once ten minutes old (`movedLately`). Lost on a restart: a
 * cycle soon after one may move up to 25 people a second time, and count them
 * again in `bucket.switch_over_moved` - two requests each, never a text.
 */
const movedFromBefore = new Map<string, number>();
const movedKey = (bucketId: number, phoneNumber: string) => `${bucketId} ${phoneNumber}`;

/** Forgets every move from before, as a worker starting does - for the tests, which run many switch-overs in one process. */
export function forgetMovesFromBefore(): void {
  movedFromBefore.clear();
}

/**
 * One cycle of a bucket's switch-over - B25, in place of its read while
 * `buckets.switched_over_at` is empty: antibiotics, on a database the date-based
 * read ran on (migration 042; docs/POLLER.md, "The switch-over").
 *
 * Its main group is read a page at a time, newest first, until more people from
 * before are found than one cycle moves (`SWITCH_OVER_BATCH`), or the group ends.
 * A contact created after the old checkpoint is one the date-based read had not
 * read: taken in and moved as on any read (`takeInAndMove`), texted when owed -
 * nobody arriving at the switch-over is lost. Everyone else is from before: up
 * to `SWITCH_OVER_BATCH` of them moved to the in-app group without a text, and
 * the arrival of each the app holds marked moved. What the cycle did is recorded
 * (`bucket.switch_over_moved`), a 429 or not.
 *
 * Someone from before it moved in the last ten minutes is passed over
 * (`movedFromBefore`, B56): the list lags behind a move, so the next cycles
 * would list the 25 just moved, move them again and get no further.
 *
 * Finished (`finishSwitchOver`) when the read reached the group's end and
 * everyone from before it found was moved: the rest of the bucket's old arrivals
 * settled, `switched_over_at` filled, `bucket.switched_over` recorded. From the
 * next cycle, the bucket's read is `pollBucket`'s. A 429 is thrown, as on any read.
 */
async function switchOverBucket(bucket: BucketGroups, stats: BucketPoll, checkpointValue: string | null): Promise<void> {
  const main = bucket.main!;
  const checkpoint = checkpointTime(checkpointValue);
  stats.switchingOver = true;

  const newer: EztContact[] = [];
  const before: EztContact[] = [];
  const seen = new Set<string>();
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await listContacts({ groupName: main.name, page, size: PAGE_SIZE, source: config.ezt.source });
    stats.fetched += result.content.length;
    for (const contact of result.content) {
      // Confirmed by the group's id, and each phone once - as `pollBucket`.
      if (!groupWithId(contact, main.id) || seen.has(contact.phoneNumber)) {
        stats.skipped += 1;
        continue;
      }
      seen.add(contact.phoneNumber);
      if (movedFromBefore.has(movedKey(bucket.bucketId, contact.phoneNumber))) {
        stats.lagging += 1;
        continue;
      }
      (fromBefore(contact.createdAt, checkpoint) ? before : newer).push(contact);
    }
    if (result.last || result.content.length === 0) {
      stats.whole = true;
      break;
    }
    if (before.length > SWITCH_OVER_BATCH) break;
  }

  /** Read in the group, and still there: taken in, but not moved. Their arrivals stay unmoved, for the next read to retry. */
  const stillInGroup: string[] = [];
  let beforeFailed = 0;
  if (newer.length + before.length > 0) {
    const inApp = await ensureInAppGroup(pool, bucket.bucketId);
    const moved: string[] = [];
    try {
      for (const contact of newer) {
        let became: TakenAndMoved = 'unmoved';
        try {
          became = await takeInAndMove(contact, bucket, inApp.group.id, stats);
        } catch (err) {
          if (err instanceof EztRateLimitError) throw err;
          stats.failed += 1;
          log.error('poll.contact_failed', { bucketId: bucket.bucketId, createdAt: contact.createdAt, err: errText(err) });
        }
        if (became === 'unmoved') stillInGroup.push(toE164(contact.phoneNumber));
      }
      for (const contact of before.slice(0, SWITCH_OVER_BATCH)) {
        const phone = toE164(contact.phoneNumber);
        try {
          await moveContact(phone, main.id, inApp.group.id);
          moved.push(phone);
          movedFromBefore.set(movedKey(bucket.bucketId, contact.phoneNumber), Date.now());
        } catch (err) {
          if (err instanceof EztRateLimitError) throw err;
          beforeFailed += 1;
          stats.failed += 1;
          log.error('poll.move_failed', { bucketId: bucket.bucketId, createdAt: contact.createdAt, err: errText(err) });
        }
      }
    } finally {
      // Whoever was moved is marked and recorded, though a 429 stopped the rest.
      stats.fromBefore = moved.length;
      await markMovedFromBefore(pool, bucket.bucketId, moved);
      await recordSwitchOverCycle(pool, {
        bucketId: bucket.bucketId,
        moved: moved.length,
        takenIn: stats.inserted + stats.returned + stats.noted + stats.suppressed,
        fromGroupId: main.id,
        toGroupId: inApp.group.id,
      });
    }
  }

  if (!stats.whole || before.length > SWITCH_OVER_BATCH || beforeFailed > 0) return;
  const done = await finishSwitchOver(pool, bucket.bucketId, { checkpoint: checkpointValue, stillInGroup });
  if (done.finished) {
    stats.settled = done.settled;
    stats.switchedOver = { moved: done.moved, takenIn: done.takenIn, settled: done.settled };
  }
}

/**
 * One poll: every bucket whose texts are on (B26) and whose main group is set and
 * on the account (B21 - the cycle's look at the groups runs first, so its name is
 * the account's now), in bucket id order - when one person arrives in two buckets in one read, the
 * lower id takes them and the other holds them, the first `takeIn` having started
 * a conversation (BUCKETS.md, decision 6).
 *
 * **One bucket never stops the rest.** A read that fails, or an in-app group that
 * cannot be had, is logged (`poll.bucket_failed`) and the next bucket read; its
 * people wait in its group. **A 429 stops the poll**: the account's requests
 * for the minute are spent, for every bucket - the rest are read next cycle,
 * where they still are.
 *
 * **A bucket with its texts off is not read at all**: its people wait in its
 * group, and the read after it is switched on takes them all in, however long
 * they waited (BUCKETS.md, "Switching a bucket on").
 *
 * A bucket whose switch-over is to run or running (B25) has that in place of its
 * read: `switchOverBucket`, the old checkpoint read once for the poll.
 *
 * Recorded as a read of EZ Texting (`markEztRead`, what health and "Synced" call
 * the last poll) when a bucket's group was read, or there was no bucket to read -
 * the worker is alive either way, and health's `groups` check says why nobody is
 * read. Not when every read failed.
 */
export async function pollOnce(): Promise<PollStats> {
  const startedAt = Date.now();
  const stats: PollStats = { buckets: [], rateLimited: false, durationMs: 0 };
  for (const [key, at] of movedFromBefore) if (!movedLately(at, startedAt)) movedFromBefore.delete(key);
  const textsOff = await bucketsWithTextsOff(pool);
  const buckets = (await readBucketGroups(pool)).filter((b) => b.main !== null && b.main.missingSince === null && !textsOff.has(b.bucketId));
  const switching = await bucketsSwitchingOver(pool);
  const checkpoint = buckets.some((b) => switching.has(b.bucketId)) ? await readOldCheckpoint(pool) : null;

  for (const bucket of buckets) {
    const b = emptyBucketPoll(bucket.bucketId);
    stats.buckets.push(b);
    const bucketStarted = Date.now();
    try {
      if (switching.has(bucket.bucketId)) await switchOverBucket(bucket, b, checkpoint);
      else await pollBucket(bucket, b);
    } catch (err) {
      if (err instanceof EztRateLimitError) stats.rateLimited = true;
      else log.error('poll.bucket_failed', { bucketId: bucket.bucketId, err: errText(err) });
    } finally {
      b.durationMs = Date.now() - bucketStarted;
    }
    if (stats.rateLimited) break;
  }

  // A group read: wholly, or cut short with contacts listed - a read that failed lists none.
  const read = stats.buckets.some((b) => b.whole || b.fetched > 0);
  if (read || buckets.length === 0) await markEztRead();
  stats.durationMs = Date.now() - startedAt;
  return stats;
}
