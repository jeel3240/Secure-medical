/**
 * When the robot calls, and how many at once - T20, AUTO-CALLS.md "When a lead
 * is called" and "Traffic".
 */
import {
  callsToPlace,
  listRoom,
  DEFAULT_CALL_HOURS,
  formatClock,
  indexOfWeekday,
  insideCallHours,
  parseClock,
  parseDays,
  refusedForTheNumber,
  weekdayOfIndex,
  WEEKDAYS,
} from './auto-dial';

// Arizona is UTC-7 all year - no daylight saving - so 18:00Z is 11:00 there.
// 2026-10-26 is a Monday; 2026-10-24 a Saturday.
const at = (iso: string) => new Date(iso);

describe('the calling hours - 11am to 5pm, Arizona time, Monday to Friday', () => {
  it('from 11:00 on the dot, to just before 17:00', () => {
    expect(insideCallHours(at('2026-10-26T17:59:59Z'), DEFAULT_CALL_HOURS)).toBe(false); // 10:59:59
    expect(insideCallHours(at('2026-10-26T18:00:00Z'), DEFAULT_CALL_HOURS)).toBe(true); // 11:00
    expect(insideCallHours(at('2026-10-26T23:59:00Z'), DEFAULT_CALL_HOURS)).toBe(true); // 16:59
    expect(insideCallHours(at('2026-10-27T00:00:00Z'), DEFAULT_CALL_HOURS)).toBe(false); // 17:00
  });

  it('Monday to Friday only - Arizona\'s day, not UTC\'s', () => {
    expect(insideCallHours(at('2026-10-24T19:00:00Z'), DEFAULT_CALL_HOURS)).toBe(false); // Saturday noon
    expect(insideCallHours(at('2026-10-25T19:00:00Z'), DEFAULT_CALL_HOURS)).toBe(false); // Sunday noon
    expect(insideCallHours(at('2026-10-30T23:30:00Z'), DEFAULT_CALL_HOURS)).toBe(true); // Friday 16:30
    // Saturday in UTC already, still Friday 16:30 in Arizona.
    expect(insideCallHours(at('2026-10-31T00:30:00Z'), { ...DEFAULT_CALL_HOURS, endMinute: 18 * 60 })).toBe(true);
  });

  it('in whatever zone the settings name', () => {
    const newYork = { ...DEFAULT_CALL_HOURS, timeZone: 'America/New_York' };
    expect(insideCallHours(at('2026-10-26T15:00:00Z'), newYork)).toBe(true); // 11:00 EDT
    expect(insideCallHours(at('2026-10-26T15:00:00Z'), DEFAULT_CALL_HOURS)).toBe(false); // 08:00 in Arizona
  });

  it('reads the settings\' words, or says it cannot', () => {
    expect(parseClock('11:00')).toBe(660);
    expect(parseClock(' 17:30 ')).toBe(1050);
    expect(parseClock('24:00')).toBeNull();
    expect(parseClock('11am')).toBeNull();
    expect(parseClock(undefined)).toBeNull();
    expect(parseDays('mon,tue, WED')).toEqual(new Set(['mon', 'tue', 'wed']));
    expect(parseDays('mon,funday')).toBeNull();
    expect(parseDays('')).toBeNull();
  });
});

describe('how many calls at once - Traffic', () => {
  const room = { free: 3, perPerson: 5, underway: 0, onHold: false, silent: 0, callsOn: true, callable: true, refused: false, listsCalling: false, listRefused: false };

  it('five for each person free, less the robot\'s calls still going with nobody on them (T29)', () => {
    expect(callsToPlace(room)).toBe(15);
    expect(callsToPlace({ ...room, underway: 12 })).toBe(3);
    expect(callsToPlace({ ...room, free: 2, underway: 11 })).toBe(0);
  });

  it('as many for each person as the setting says - one, as before T29', () => {
    expect(callsToPlace({ ...room, perPerson: 1 })).toBe(3);
    expect(callsToPlace({ ...room, perPerson: 1, underway: 2 })).toBe(1);
    expect(callsToPlace({ ...room, perPerson: 2, underway: 2 })).toBe(4);
  });

  it('nobody free: none', () => {
    expect(callsToPlace({ ...room, free: 0 })).toBe(0);
  });

  it('a lead waiting on hold: none, however many are free', () => {
    expect(callsToPlace({ ...room, free: 5, onHold: true })).toBe(0);
  });

  it('Twilio\'s reports not reaching us: none - each call would reach a lead as an error, and use up their one call', () => {
    expect(callsToPlace({ ...room, silent: 1 })).toBe(0);
  });

  it('Seri off, or every bucket\'s calls off: the room as the traffic allows - her leads stay out of it, the lists may have it (C11)', () => {
    expect(callsToPlace({ ...room, callable: false })).toBe(15);
    expect(callsToPlace({ ...room, callsOn: false, callable: false })).toBe(15);
  });

  it('Seri off still stops for a lead on hold, Twilio silent, Twilio refusing a lead\'s call', () => {
    expect(callsToPlace({ ...room, callable: false, onHold: true })).toBe(0);
    expect(callsToPlace({ ...room, callable: false, silent: 1 })).toBe(0);
    expect(callsToPlace({ ...room, callable: false, refused: true })).toBe(0);
  });

  it('Twilio refused one for our account a short while ago: none - every call now would go the same way', () => {
    expect(callsToPlace({ ...room, refused: true })).toBe(0);
  });

  it('a list call refused does not stop the room: it stops the lists alone (C11)', () => {
    expect(callsToPlace({ ...room, listRefused: true })).toBe(15);
  });
});

describe('listRoom - what the leads leave the lists (C11)', () => {
  it('the room less the leads placed this look', () => {
    expect(listRoom(15, 0)).toBe(15);
    expect(listRoom(15, 4)).toBe(11);
  });

  it('never below none', () => {
    expect(listRoom(3, 3)).toBe(0);
    expect(listRoom(3, 5)).toBe(0);
  });
});

describe('whose refusal it is - When Twilio refuses', () => {
  it('a bad or unreachable number, or one Twilio will not call: the lead\'s - their call used', () => {
    for (const code of [21211, 21214, 21216, 21217, 13223, 13224]) expect(refusedForTheNumber(code)).toBe(true);
  });

  it('anything else is ours - the key, the account, too many requests, a setting, no code at all', () => {
    for (const code of [20003, 20005, 20429, 21210, 21212, 21215, 21219, 20404]) expect(refusedForTheNumber(code)).toBe(false);
    expect(refusedForTheNumber(null)).toBe(false);
  });
});

describe('the week and the clock, one copy for every file (review Q3)', () => {
  it('Monday first, as the settings write it', () => {
    expect(WEEKDAYS).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
  });

  it("a day as JavaScript numbers it - Sunday 0 - and back", () => {
    expect(weekdayOfIndex(new Date('2026-10-25T12:00:00Z').getUTCDay())).toBe('sun');
    expect(weekdayOfIndex(new Date('2026-10-26T12:00:00Z').getUTCDay())).toBe('mon');
    expect(weekdayOfIndex(6)).toBe('sat');
    for (let i = 0; i < 7; i++) expect(indexOfWeekday(weekdayOfIndex(i))).toBe(i);
  });

  it('a minute of the day as a clock, parseClock the other way', () => {
    expect(formatClock(660)).toBe('11:00');
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(17 * 60 + 5)).toBe('17:05');
    for (const minute of [0, 59, 660, 1439]) expect(parseClock(formatClock(minute))).toBe(minute);
  });
});
