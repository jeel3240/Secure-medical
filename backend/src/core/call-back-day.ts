/**
 * When Seri's next-day call comes due, and how she says which day they called - F25,
 * docs/MISSED-CALLS.md, "The next-day call". Pure: the due read
 * (`db/call-backs-due.ts`) and her words (F27) ask this.
 *
 * - **From when** (`nextDayCallFrom`): the next calling day after the day they
 *   called - Friday's, Monday - at about the time of day they called, moved inside
 *   the calling hours: before they open, the opening; at or after they close, that
 *   day's first hour. In the hours' own zone (`auto_call_time_zone`), as the
 *   robot's days are.
 * - **The day they called** (`dayWords`): "yesterday", or "on Friday", in the
 *   person's own zone - never the time, which is theirs to remember.
 */

import type { CallHours } from './auto-dial';
import { addDays, instantAt, localTime, weekday, type LocalDate } from './wall-clock';

/** The day after a calling day can be at most two weeks on, should the settings hold almost none. */
const MAX_DAYS_AHEAD = 14;

/** When the next-day call for a call made at `calledAt` comes due. */
export function nextDayCallFrom(calledAt: Date, hours: Pick<CallHours, 'startMinute' | 'endMinute' | 'days' | 'timeZone'>): Date {
  const called = localTime(calledAt.getTime(), hours.timeZone);
  const minute = called.minute < hours.startMinute || called.minute >= hours.endMinute ? hours.startMinute : called.minute;
  for (let ahead = 1; ahead <= MAX_DAYS_AHEAD; ahead++) {
    const day = addDays(called, ahead);
    if (hours.days.has(weekday(day))) return new Date(instantAt({ ...day, minute }, hours.timeZone));
  }
  // No calling day at all cannot be read from the settings (`parseDays`); two weeks on, then.
  return new Date(instantAt({ ...addDays(called, MAX_DAYS_AHEAD), minute }, hours.timeZone));
}

const WEEKDAY_NAMES = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' } as const;

/** Days from `a` to `b`, both calendar days. */
const daysBetween = (a: LocalDate, b: LocalDate) =>
  Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000);

/** The day they called, as Seri says it on the call `now`: "yesterday", else "on Friday" - in `timeZone`, theirs. */
export function dayWords(calledAt: Date, now: Date, timeZone: string): string {
  const called = localTime(calledAt.getTime(), timeZone);
  const today = localTime(now.getTime(), timeZone);
  if (daysBetween(called, today) === 1) return 'yesterday';
  return `on ${WEEKDAY_NAMES[weekday(called)]}`;
}
