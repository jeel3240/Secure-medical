/**
 * When the robot places its calls, and how many at once - T20,
 * docs/AUTO-CALLS.md "When a lead is called" and "Traffic". Pure: the worker's
 * job (`worker/auto-calls.ts`) reads the settings and the database, and asks
 * these.
 */

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

/** The week as the settings write it and the screens say it, Monday first - the one list (review Q3, 2026-11-23). */
export const WEEKDAYS: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** The day JavaScript numbers `jsDay` - 0 is Sunday, as `getUTCDay()` counts. */
export function weekdayOfIndex(jsDay: number): Weekday {
  return WEEKDAYS[(jsDay + 6) % 7];
}

/** `weekdayOfIndex` the other way: Sunday 0, Monday 1. */
export function indexOfWeekday(day: Weekday): number {
  return (WEEKDAYS.indexOf(day) + 1) % 7;
}

/**
 * How long a call of the robot's counts as still going with nobody on it - for
 * the room, for a transfer still ringing (`TRANSFER_RINGING_SQL`), and before
 * a row that never reached Twilio is closed. Ten minutes: far longer than any
 * call that is ringing or asking. One number since review Q4, 2026-11-23.
 */
export const UNDER_WAY_MINUTES = 10;

/**
 * How many times Twilio may refuse a call for our account's reasons, or never
 * confirm it (`not_placed`), before it counts as used all the same - so a refusal
 * of the number's own that we take for ours cannot hold the robot on one person
 * for ever. A lead's counts per conversation (B17): a person back for a new bucket
 * starts again from none (`automatedCallUsedSql`, `db/auto-calls.ts`); a list
 * customer's, in a row, the third counting as a try (`afterTry`,
 * `core/list-tries.ts`, C10). Here, not in `db/`, so `core/` never imports the
 * pool (C10).
 */
export const NOT_PLACED_LIMIT = 3;

/** The `auto_call_*` settings a call's timing reads, parsed. */
export interface CallHours {
  /** Minutes after midnight, local: from (inclusive), to (exclusive). */
  startMinute: number;
  endMinute: number;
  /** IANA - the hours are this zone's. */
  timeZone: string;
  days: ReadonlySet<Weekday>;
  /** How long after the first text a lead who has not replied is called. */
  waitMinutes: number;
}

/** Migration 015's values: 11am-5pm Arizona time, Monday to Friday, an hour after the first text. */
export const DEFAULT_CALL_HOURS: CallHours = {
  startMinute: 11 * 60,
  endMinute: 17 * 60,
  timeZone: 'America/Phoenix',
  days: new Set<Weekday>(['mon', 'tue', 'wed', 'thu', 'fri']),
  waitMinutes: 60,
};

/** "11:00" -> 660. Null for anything that is not a time of day. */
export function parseClock(raw: string | undefined): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((raw ?? '').trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** 660 -> "11:00" - `parseClock` the other way. */
export function formatClock(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** "mon,tue,wed" -> those days. Null when empty, or when any entry is not a day. */
export function parseDays(raw: string | undefined): Set<Weekday> | null {
  const entries = (raw ?? '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  if (entries.length === 0 || !entries.every((d) => (WEEKDAYS as readonly string[]).includes(d))) return null;
  return new Set(entries as Weekday[]);
}

/**
 * Whether `now` is inside the calling hours, in their own time zone: one of
 * the days, at or after the start, before the end.
 */
export function insideCallHours(now: Date, hours: CallHours): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: hours.timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const day = part('weekday').toLowerCase() as Weekday;
  const minute = Number(part('hour')) * 60 + Number(part('minute'));
  return hours.days.has(day) && minute >= hours.startMinute && minute < hours.endMinute;
}

/**
 * A robot call that is due: the lead, and the conversation it is for - the
 * lead's newest, whose first question went out unanswered. The call records the
 * conversation (`calls.conversation_id`, B15), so each conversation gets its own
 * call and its bucket's script.
 */
export interface DueCall {
  leadId: number;
  conversationId: number;
}

/** How many calls the robot may place now, from who can take a "yes" - `callsToPlace`. */
export interface DialRoom {
  /** People free to take a transfer (`FREE_SQL`). */
  free: number;
  /** Calls going at once for each of them - `auto_call_calls_per_person`, 5 (T29). */
  perPerson: number;
  /** Its own calls still going with nobody on them yet - any may need one of those people. */
  underway: number;
  /** A lead is waiting on hold: everyone free is spoken for (T16). */
  onHold: boolean;
  /**
   * Its calls placed a while ago that Twilio has said nothing about since - no
   * end, no verdict: Twilio's reports are not reaching us (T20 review).
   */
  silent: number;
  /**
   * Some bucket has its robot calls switched on (B34). None is a decision, not a
   * fault - the stop it gives is said quietly (`worker/auto-calls.ts`).
   */
  callsOn: boolean;
  /**
   * One of those buckets can be answered - Seri on for it (B53, B54); without
   * her, nobody would answer - so never while `callsOn` is false. Each call is
   * then held to its own bucket's (`startAutomatedCall`, B34, B35).
   */
  callable: boolean;
  /**
   * Twilio refused one of its calls for our account's reasons, or never
   * confirmed placing it, a short while ago (`not_placed`): every call now
   * would go the same way. A lead's call: a list call refused is `listRefused`
   * (C05, C11).
   */
  refused: boolean;
  /**
   * Some list is calling, and list calls are on on this server (`call_lists_on`,
   * C08): list customers may take the room Seri's leads leave (C11).
   */
  listsCalling: boolean;
  /**
   * Twilio refused a list call for our account's reasons, or never confirmed
   * placing it, a short while ago: list calls pause, Seri's leads go on - a
   * list's old numbers are refused more often than new leads' (C11).
   */
  listRefused: boolean;
}

/**
 * How many calls the robot may place now, whoever's - "Traffic": never more
 * going at once than `perPerson` for each person free to take a "yes" - most
 * calls end without one (T29) - none while a lead waits on hold, and none when
 * nobody is free. None either while Twilio's reports are not reaching us - each
 * call would reach a lead as Twilio's error, and use up the one call they get -
 * nor a while after Twilio refused one of a lead's for our account's reasons.
 *
 * Whether Seri can call does not change it (C11): her stops - every bucket's
 * calls off (B34), nobody to answer (B53, B54) - keep her leads out of it, and
 * leave it to the list customers (`listRoom`).
 */
export function callsToPlace(room: DialRoom): number {
  if (room.onHold || room.silent > 0 || room.refused) return 0;
  return Math.max(0, room.free * room.perPerson - room.underway);
}

/**
 * The room left for list calls after the leads placed this look (C11) - Seri's
 * leads first (Jeel, 2026-12-14). The worker also caps it at
 * `auto_call_calls_per_person` a look.
 */
export function listRoom(room: number, placed: number): number {
  return Math.max(0, room - placed);
}

/**
 * Twilio's error codes, when it refuses to place a call, that are about the
 * lead's own number: not a valid number (13223, 13224, 21211, 21217), not
 * reachable (21214), or one Twilio will not call (21216). Such a refusal is
 * the lead's - their one call, used; trying again would only be refused
 * again. Any other refusal - the key, the account, too many requests, a
 * setting - is ours, and must not use up the call of every lead tried while
 * it lasts (`not_placed`).
 */
const NUMBER_REFUSALS: ReadonlySet<number> = new Set([13223, 13224, 21211, 21214, 21216, 21217]);

/** Whether a refusal by Twilio, with this error code, is about the lead's number. */
export function refusedForTheNumber(code: number | null): boolean {
  return code !== null && NUMBER_REFUSALS.has(code);
}
