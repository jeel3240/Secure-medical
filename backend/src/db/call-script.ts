/**
 * What an automated call reads from the database around Seri's words -
 * docs/AUTO-CALLS.md: its bucket's call lines (B50, B53) and the call settings
 * (how long a transfer rings, how long a lead holds, the calling hours).
 *
 * Read on every call, never cached, as the SMS flow is (db/flows.ts): a change
 * should apply to the next call rather than after a restart. The robot's script
 * was read here until B54 (`core/call-script.ts`).
 */

import { DEFAULT_CALL_HOURS, parseClock, parseDays, type CallHours } from '../core/auto-dial';
import type { CallLines } from '../core/call-script';
import type { Db } from './flows';
import { isTimeZone } from './sql';

/** How long a transfer rings people - `auto_call_ring_seconds`, T15a. */
export const DEFAULT_RING_SECONDS = 25;

/**
 * `settings.auto_call_ring_seconds`, read on every transfer: 25 when it is
 * missing or not between 5 and 60 seconds.
 */
export async function readRingSeconds(q: Db): Promise<number> {
  const { rows } = await q.query(`SELECT value FROM settings WHERE key = 'auto_call_ring_seconds'`);
  const value = Number(rows[0]?.value);
  return Number.isInteger(value) && value >= 5 && value <= 60 ? value : DEFAULT_RING_SECONDS;
}

/** How long a lead on hold rings the person who came free - `auto_call_offer_ring_seconds`, T17. */
export const DEFAULT_OFFER_RING_SECONDS = 20;
/** The longest that setting may be. */
export const MAX_OFFER_RING_SECONDS = 60;

/**
 * `settings.auto_call_offer_ring_seconds`, read on every offer: 20 when it is
 * missing or not between 5 and 60 seconds.
 */
export async function readOfferRingSeconds(q: Db): Promise<number> {
  const { rows } = await q.query(`SELECT value FROM settings WHERE key = 'auto_call_offer_ring_seconds'`);
  const value = Number(rows[0]?.value);
  return Number.isInteger(value) && value >= 5 && value <= MAX_OFFER_RING_SECONDS ? value : DEFAULT_OFFER_RING_SECONDS;
}

/** The hold line's safety stop - `auto_call_hold_max_minutes`, T16. */
export const DEFAULT_HOLD_MAX_MINUTES = 10;

/**
 * `settings.auto_call_hold_max_minutes`, in seconds, read on every hold check:
 * 10 minutes when it is missing or not 1-60.
 */
export async function readHoldMaxSeconds(q: Db): Promise<number> {
  const { rows } = await q.query(`SELECT value FROM settings WHERE key = 'auto_call_hold_max_minutes'`);
  const value = Number(rows[0]?.value);
  return (Number.isInteger(value) && value >= 1 && value <= 60 ? value : DEFAULT_HOLD_MAX_MINUTES) * 60;
}

/**
 * The server's switch for list calls - `settings.call_lists_on` (C01): on only
 * when it is the word `true`; anything else, or no row, is off. Off until Phase
 * 9's deploy (C29), so no list starts and no list call is placed before then.
 */
export async function readCallListsOn(q: Db): Promise<boolean> {
  const { rows } = await q.query(`SELECT value FROM settings WHERE key = 'call_lists_on'`);
  return rows[0]?.value === 'true';
}

/** Tries per list customer (C01's `list_call_tries`). */
export const DEFAULT_LIST_CALL_TRIES = 5;

/**
 * `settings.list_call_tries`, read on every look and every settling (C10): 5 when
 * it is not a whole number from 1 to 10, as `readCallsPerPerson` reads its own.
 */
export async function readListCallTries(q: Db): Promise<number> {
  const { rows } = await q.query(`SELECT value FROM settings WHERE key = 'list_call_tries'`);
  const value = Number(rows[0]?.value);
  return Number.isInteger(value) && value >= 1 && value <= 10 ? value : DEFAULT_LIST_CALL_TRIES;
}

/** Calls going at once for each person free to take a "yes" - `auto_call_calls_per_person`, T29. */
export const DEFAULT_CALLS_PER_PERSON = 5;

/**
 * `settings.auto_call_calls_per_person`, read on every look: 5 when it is
 * missing or not a whole number from 1 to 10.
 */
export async function readCallsPerPerson(q: Db): Promise<number> {
  const { rows } = await q.query(`SELECT value FROM settings WHERE key = 'auto_call_calls_per_person'`);
  const value = Number(rows[0]?.value);
  return Number.isInteger(value) && value >= 1 && value <= 10 ? value : DEFAULT_CALLS_PER_PERSON;
}

/**
 * When the robot calls - T20: `auto_call_hours_start`, `_hours_end`,
 * `_time_zone`, `_days` and `_wait_minutes`, read on every look so a change by
 * migration applies at once. Each one missing or malformed is migration 015's
 * value (`DEFAULT_CALL_HOURS`) - a typo is never a reason to call at another
 * time - and so is a window that ends before it starts.
 */
export async function readCallHours(q: Db): Promise<CallHours> {
  const { rows } = await q.query(
    `SELECT key, value FROM settings
     WHERE key IN ('auto_call_hours_start', 'auto_call_hours_end', 'auto_call_time_zone', 'auto_call_days', 'auto_call_wait_minutes')`
  );
  const value = (key: string) => rows.find((r) => r.key === key)?.value as string | undefined;
  const start = parseClock(value('auto_call_hours_start'));
  const end = parseClock(value('auto_call_hours_end'));
  const window = start !== null && end !== null && start < end;
  const zone = value('auto_call_time_zone');
  const wait = Number(value('auto_call_wait_minutes'));
  return {
    startMinute: window ? start : DEFAULT_CALL_HOURS.startMinute,
    endMinute: window ? end : DEFAULT_CALL_HOURS.endMinute,
    timeZone: isTimeZone(zone) ? zone : DEFAULT_CALL_HOURS.timeZone,
    days: parseDays(value('auto_call_days')) ?? DEFAULT_CALL_HOURS.days,
    waitMinutes: Number.isInteger(wait) && wait >= 1 && wait <= 7 * 24 * 60 ? wait : DEFAULT_CALL_HOURS.waitMinutes,
  };
}

/** A bucket's call lines as `CallLines`, from `b`, its row. */
const LINES_SQL = `b.voice, b.opt_out_words AS "optOutWords", b.opt_out_body AS "optOutBody",
                   b.voicemail_body AS "voicemailBody", b.link_text AS "linkText",
                   b.busy_body AS "busyBody", b.hold_body AS "holdBody",
                   b.hold_next_body AS "holdNextBody", b.hold_place_body AS "holdPlaceBody"`;

/**
 * The call lines of the automated call `callId` - its conversation's bucket's
 * (B50, B53), or a list customer's call's, its list's bucket's (C13): the voice
 * everything is said in, what it says on a stop, leaves as a voicemail, texts as
 * the link, says on hold and when nobody is coming - read fresh on every webhook.
 * Null when the row is not an automated call.
 */
export async function loadCallLines(q: Db, callId: number): Promise<CallLines | null> {
  const { rows } = await q.query(
    `SELECT ${LINES_SQL}
     FROM calls k
     LEFT JOIN conversations v ON v.id = k.conversation_id
     LEFT JOIN flows f ON f.id = v.flow_id
     LEFT JOIN list_customers lc ON lc.id = k.list_customer_id
     LEFT JOIN call_lists cl ON cl.id = lc.list_id
     JOIN buckets b ON b.id = COALESCE(f.bucket_id, cl.bucket_id)
     WHERE k.id = $1 AND k.direction = 'automated'`,
    [callId]
  );
  return rows[0] ?? null;
}

/** A bucket's call lines (B50, B53) - null when there is no such bucket. */
export async function loadBucketLines(q: Db, bucketId: number): Promise<CallLines | null> {
  const { rows } = await q.query(`SELECT ${LINES_SQL} FROM buckets b WHERE b.id = $1`, [bucketId]);
  return rows[0] ?? null;
}
