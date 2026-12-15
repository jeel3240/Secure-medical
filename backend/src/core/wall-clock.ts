/**
 * Wall clocks and instants in a time zone - pure, the `Intl` the runtime carries
 * and no library. Seri's call-back times (`ai/callback-time.ts`, A06) and a list
 * customer's next try (`core/list-tries.ts`, C10) both read a zone's calendar
 * this way; moved here from `ai/callback-time.ts` for the second (C10).
 */

import { weekdayOfIndex, type Weekday } from './auto-dial';

const MINUTE = 60_000;

export interface LocalDate {
  year: number;
  month: number; // 1-12
  day: number;
}

export interface LocalTime extends LocalDate {
  /** Minutes after midnight. */
  minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** What a wall clock in `zone` reads at `instant`. */
export function localTime(instant: number, zone: string): LocalTime {
  let format = formatters.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    });
    formatters.set(zone, format);
  }
  const parts = format.formatToParts(new Date(instant));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: part('year'), month: part('month'), day: part('day'), minute: part('hour') * 60 + part('minute') };
}

/** How far `zone` is ahead of UTC at `instant`, to the minute. */
function offset(instant: number, zone: string): number {
  const t = localTime(instant, zone);
  return Date.UTC(t.year, t.month - 1, t.day, 0, t.minute) - Math.floor(instant / MINUTE) * MINUTE;
}

/**
 * The instant a wall clock in `zone` reads `time`. A time the clocks skip
 * (2:30 AM the night they go forward) comes out an hour off - never inside
 * the agents' hours, so it is refused either way.
 */
export function instantAt(time: LocalTime, zone: string): number {
  const asUtc = Date.UTC(time.year, time.month - 1, time.day, 0, time.minute);
  const first = asUtc - offset(asUtc, zone);
  return asUtc - offset(first, zone);
}

/** The calendar day `days` after `date`. */
export function addDays(date: LocalDate, days: number): LocalDate {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** The day of the week a calendar day is. */
export function weekday(date: LocalDate): Weekday {
  return weekdayOfIndex(new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay());
}
