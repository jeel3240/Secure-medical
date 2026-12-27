/** The next-day call's day and words - F25, docs/MISSED-CALLS.md, "The next-day call". */
import { DEFAULT_CALL_HOURS } from './auto-dial';
import { dayWords, nextDayCallFrom } from './call-back-day';

// The agents' hours: 9 to 5, Monday to Friday, in Phoenix (no daylight saving), unless a test says otherwise.
const hours = { ...DEFAULT_CALL_HOURS, startMinute: 9 * 60, endMinute: 17 * 60, timeZone: 'America/Phoenix', days: new Set(['mon', 'tue', 'wed', 'thu', 'fri'] as const) };
/** An instant from Phoenix's wall clock (UTC-7). */
const phx = (date: string, time: string) => new Date(`${date}T${time}:00-07:00`);

describe('when the next-day call comes due (F25)', () => {
  it("Monday's call: Tuesday, at the same time of day", () => {
    expect(nextDayCallFrom(phx('2026-12-28', '10:15'), hours)).toEqual(phx('2026-12-29', '10:15'));
  });

  it("Friday's: Monday - the next calling day", () => {
    expect(nextDayCallFrom(phx('2027-01-01', '14:30'), hours)).toEqual(phx('2027-01-04', '14:30'));
  });

  it("Saturday's and Sunday's: Monday", () => {
    expect(nextDayCallFrom(phx('2027-01-02', '11:00'), hours)).toEqual(phx('2027-01-04', '11:00'));
    expect(nextDayCallFrom(phx('2027-01-03', '11:00'), hours)).toEqual(phx('2027-01-04', '11:00'));
  });

  it('after hours: the next calling day\'s first hour; before them, the opening', () => {
    expect(nextDayCallFrom(phx('2026-12-28', '21:00'), hours)).toEqual(phx('2026-12-29', '09:00'));
    expect(nextDayCallFrom(phx('2026-12-28', '17:00'), hours)).toEqual(phx('2026-12-29', '09:00'));
    expect(nextDayCallFrom(phx('2026-12-28', '06:30'), hours)).toEqual(phx('2026-12-29', '09:00'));
  });

  it('a call just after midnight is that day\'s, in the hours\' zone', () => {
    // 00:30 Tuesday is Tuesday's call, before the hours open: Wednesday's opening, not Tuesday's.
    expect(nextDayCallFrom(phx('2026-12-29', '00:30'), hours)).toEqual(phx('2026-12-30', '09:00'));
  });
});

describe('the day they called, in their words (F25)', () => {
  it('the day before: "yesterday"', () => {
    expect(dayWords(phx('2026-12-28', '10:15'), phx('2026-12-29', '10:15'), 'America/Phoenix')).toBe('yesterday');
  });

  it('further back: "on Friday" - never the time', () => {
    expect(dayWords(phx('2027-01-01', '14:30'), phx('2027-01-04', '14:30'), 'America/Phoenix')).toBe('on Friday');
  });

  it('in their own zone, across midnight', () => {
    // 11:30 PM Monday in Phoenix is 1:30 AM Tuesday in New York: called "yesterday" on Wednesday there, "on Monday" in Phoenix.
    const called = phx('2026-12-28', '23:30');
    const now = phx('2026-12-30', '09:00');
    expect(dayWords(called, now, 'America/New_York')).toBe('yesterday');
    expect(dayWords(called, now, 'America/Phoenix')).toBe('on Monday');
  });
});
