/**
 * A list customer's tries - C10, docs/CALL-LISTS.md, "Tries". Pure: no database.
 *
 * At most `list_call_tries` tries (5), one a calling day. A rep taking the call
 * (`reached`) or a 2 (`form_sent`) ends them; the last without either is
 * `not_reached`. A call Twilio never placed for our own reasons is not a try, up to
 * three in a row; the third counts, so one customer can never hold the robot.
 */

import { NOT_PLACED_LIMIT, type CallHours } from './auto-dial';
import { addDays, instantAt, localTime, weekday } from './wall-clock';

/** A list customer's results (`list_customers_result_known`). */
export const LIST_RESULTS = ['reached', 'form_sent', 'form_filled', 'not_reached', 'stopped_dnc', 'stopped_lead'] as const;
export type ListResult = (typeof LIST_RESULTS)[number];

/** Results a later settling never writes over: the form filled in, or a stop - each written while a call may be open. */
export const FINAL_RESULTS: readonly ListResult[] = ['form_filled', 'stopped_dnc', 'stopped_lead'];

/**
 * When a customer tried at `triedAt` is due again: the start of the calling hours
 * on the next calling day after that day, in the hours' own zone - one try a
 * calling day.
 */
export function nextTryAt(triedAt: Date, hours: Pick<CallHours, 'startMinute' | 'days' | 'timeZone'>): Date {
  const today = localTime(triedAt.getTime(), hours.timeZone);
  for (let ahead = 1; ahead <= 7; ahead++) {
    const day = addDays(today, ahead);
    if (hours.days.has(weekday(day))) return new Date(instantAt({ ...day, minute: hours.startMinute }, hours.timeZone));
  }
  // No calling day at all cannot be read from the settings (`parseDays`); a week on, then.
  return new Date(instantAt({ ...addDays(today, 7), minute: hours.startMinute }, hours.timeZone));
}

/** A customer's tries before a call settles, and the call. */
export interface TryIn {
  tries: number;
  notPlaced: number;
  /** `list_call_tries`. */
  max: number;
  /** The customer's result now - one written while the call was open is kept if final. */
  result: ListResult | null;
  /** How the call ended (`calls.script_result`); none yet reads as `unanswered`. */
  scriptResult: string | null;
  keyPressed: '1' | '2' | null;
  /**
   * A 2's text refused by EZ Texting (C17): no form went, so the 2 is a try like
   * any other - due the next calling day, `not_reached` after the last.
   */
  textFailed: boolean;
  /** When the call was placed: the day it was tried. */
  triedAt: Date;
  hours: Pick<CallHours, 'startMinute' | 'days' | 'timeZone'>;
}

/** A customer's tries after the call. `nextTryAt` none: due at once, or done. */
export interface TryOut {
  tries: number;
  notPlaced: number;
  nextTryAt: Date | null;
  result: ListResult | null;
}

/**
 * What one ended call does to its customer: `transferred` is `reached`; a 2 is
 * `form_sent`, unless its text was refused (C17); `not_placed` adds to the calls not placed and is due again at once,
 * until the `NOT_PLACED_LIMIT`th in a row, which counts as a try; any other
 * result counts, and sets the calls not placed back to none; the last try's is
 * `not_reached`. A result already final (`FINAL_RESULTS`) is kept, the try
 * counted.
 */
export function afterTry(t: TryIn): TryOut {
  const scriptResult = t.scriptResult ?? 'unanswered';
  const final = t.result !== null && FINAL_RESULTS.includes(t.result);
  if (scriptResult === 'not_placed') {
    // Not a try - unless it is the third in a row.
    if (final) return { tries: t.tries, notPlaced: t.notPlaced, nextTryAt: null, result: t.result };
    if (t.notPlaced + 1 < NOT_PLACED_LIMIT) return { tries: t.tries, notPlaced: t.notPlaced + 1, nextTryAt: null, result: t.result };
  }
  const tries = t.tries + 1;
  if (final) return { tries, notPlaced: 0, nextTryAt: null, result: t.result };
  if (scriptResult === 'transferred') return { tries, notPlaced: 0, nextTryAt: null, result: 'reached' };
  // Their 1 went to Seri, and she booked their time (F22): reached - a person calls them then, the robot never again.
  if (scriptResult === 'callback_booked') return { tries, notPlaced: 0, nextTryAt: null, result: 'reached' };
  if (t.keyPressed === '2' && !t.textFailed) return { tries, notPlaced: 0, nextTryAt: null, result: 'form_sent' };
  if (tries >= t.max) return { tries, notPlaced: 0, nextTryAt: null, result: 'not_reached' };
  return { tries, notPlaced: 0, nextTryAt: nextTryAt(t.triedAt, t.hours), result: null };
}

/**
 * A 2's text refused after its call's try was settled as `form_sent` (C17): the
 * try stays counted, and the customer is due again as after any try - the next
 * calling day, or `not_reached` after the last. `tries` is the count with that
 * try in it. The same as `afterTry` would have given had the refusal come first.
 */
export function afterFailedText(t: Pick<TryIn, 'tries' | 'max' | 'triedAt' | 'hours'>): { result: ListResult | null; nextTryAt: Date | null } {
  if (t.tries >= t.max) return { result: 'not_reached', nextTryAt: null };
  return { result: null, nextTryAt: nextTryAt(t.triedAt, t.hours) };
}
