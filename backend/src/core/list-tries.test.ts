import { DEFAULT_CALL_HOURS, NOT_PLACED_LIMIT } from './auto-dial';
import { afterFailedText, afterTry, nextTryAt, type TryIn } from './list-tries';

// 2026-12-14 is a Monday. Arizona is UTC-7 all year: 11am there is 18:00 UTC.
const phoenix = DEFAULT_CALL_HOURS;

describe('nextTryAt: the start of the hours on the next calling day', () => {
  it('tried Monday afternoon: Tuesday at 11', () => {
    expect(nextTryAt(new Date('2026-12-14T20:00:00Z'), phoenix).toISOString()).toBe('2026-12-15T18:00:00.000Z');
  });

  it('tried Friday: Monday at 11', () => {
    expect(nextTryAt(new Date('2026-12-18T20:00:00Z'), phoenix).toISOString()).toBe('2026-12-21T18:00:00.000Z');
  });

  it('tried after the hours, Monday 6pm there - already Tuesday in UTC: still Tuesday at 11, the zone\'s day', () => {
    expect(nextTryAt(new Date('2026-12-15T01:00:00Z'), phoenix).toISOString()).toBe('2026-12-15T18:00:00.000Z');
  });

  it('tried on a Saturday, not a calling day: Monday', () => {
    expect(nextTryAt(new Date('2026-12-19T20:00:00Z'), phoenix).toISOString()).toBe('2026-12-21T18:00:00.000Z');
  });

  it('in New York, across the clocks going forward (2026-03-08): Friday at 3pm EST, Monday at 11 EDT', () => {
    const newYork = { ...phoenix, timeZone: 'America/New_York' };
    expect(nextTryAt(new Date('2026-03-06T20:00:00Z'), newYork).toISOString()).toBe('2026-03-09T15:00:00.000Z');
  });

  it('and before it, Monday to Tuesday at 11 EST', () => {
    const newYork = { ...phoenix, timeZone: 'America/New_York' };
    expect(nextTryAt(new Date('2026-03-02T20:00:00Z'), newYork).toISOString()).toBe('2026-03-03T16:00:00.000Z');
  });
});

describe('afterTry', () => {
  const triedAt = new Date('2026-12-14T20:00:00Z');
  const tomorrow = new Date('2026-12-15T18:00:00Z');
  const base: TryIn = { tries: 0, notPlaced: 0, max: 5, result: null, scriptResult: 'unanswered', keyPressed: null, textFailed: false, triedAt, hours: phoenix };

  it.each(['unanswered', 'voicemail_left', 'hung_up', 'no_response', 'transfer_missed', 'link_sent', 'not_interested', 'opted_out'])(
    '%s: a try, due again the next calling day',
    (scriptResult) => {
      expect(afterTry({ ...base, scriptResult })).toEqual({ tries: 1, notPlaced: 0, nextTryAt: tomorrow, result: null });
    }
  );

  it('their 1 went to Seri and she booked their time (F22): reached, the tries end - a person calls them then', () => {
    expect(afterTry({ ...base, tries: 1, scriptResult: 'callback_booked', keyPressed: '1' })).toEqual({ tries: 2, notPlaced: 0, nextTryAt: null, result: 'reached' });
  });

  it('they hung up on Seri (F22): a try, as today - due again', () => {
    const out = afterTry({ ...base, tries: 1, scriptResult: 'hung_up', keyPressed: '1' });
    expect([out.tries, out.result, out.nextTryAt !== null]).toEqual([2, null, true]);
  });

  it('transferred - a rep took it: reached, the tries end', () => {
    expect(afterTry({ ...base, tries: 2, scriptResult: 'transferred', keyPressed: '1' })).toEqual({ tries: 3, notPlaced: 0, nextTryAt: null, result: 'reached' });
  });

  it('a 2: form sent, the tries end', () => {
    expect(afterTry({ ...base, scriptResult: 'no_response', keyPressed: '2' })).toEqual({ tries: 1, notPlaced: 0, nextTryAt: null, result: 'form_sent' });
  });

  it('a 1 nobody took: a try, and another the next day', () => {
    expect(afterTry({ ...base, scriptResult: 'transfer_missed', keyPressed: '1' })).toEqual({ tries: 1, notPlaced: 0, nextTryAt: tomorrow, result: null });
  });

  it('the last try with neither: not reached', () => {
    expect(afterTry({ ...base, tries: 4 })).toEqual({ tries: 5, notPlaced: 0, nextTryAt: null, result: 'not_reached' });
  });

  it('the setting at 3: the third try is the last', () => {
    expect(afterTry({ ...base, tries: 2, max: 3 })).toEqual({ tries: 3, notPlaced: 0, nextTryAt: null, result: 'not_reached' });
  });

  it('a 2 on the last try: form sent, not "not reached"', () => {
    expect(afterTry({ ...base, tries: 4, keyPressed: '2' }).result).toBe('form_sent');
  });

  it('no result written yet: read as unanswered - a try', () => {
    expect(afterTry({ ...base, scriptResult: null })).toEqual({ tries: 1, notPlaced: 0, nextTryAt: tomorrow, result: null });
  });

  describe(`not placed - Twilio refusing for our own reasons; the ${NOT_PLACED_LIMIT}rd in a row counts`, () => {
    const notPlaced = { ...base, tries: 1, scriptResult: 'not_placed' };

    it('the first: no try, due again at once', () => {
      expect(afterTry({ ...notPlaced, notPlaced: 0 })).toEqual({ tries: 1, notPlaced: 1, nextTryAt: null, result: null });
    });

    it('the second: still no try', () => {
      expect(afterTry({ ...notPlaced, notPlaced: 1 })).toEqual({ tries: 1, notPlaced: 2, nextTryAt: null, result: null });
    });

    it('the third: a try, the count back to none, due the next calling day', () => {
      expect(afterTry({ ...notPlaced, notPlaced: 2 })).toEqual({ tries: 2, notPlaced: 0, nextTryAt: tomorrow, result: null });
    });

    it('the third on the last try: not reached', () => {
      expect(afterTry({ ...notPlaced, tries: 4, notPlaced: 2 })).toEqual({ tries: 5, notPlaced: 0, nextTryAt: null, result: 'not_reached' });
    });

    it('a placed call after two: the count back to none', () => {
      expect(afterTry({ ...base, notPlaced: 2 })).toEqual({ tries: 1, notPlaced: 0, nextTryAt: tomorrow, result: null });
    });
  });

  describe('a result already final, written while the call was open, is kept', () => {
    it('the form filled in: kept, the try counted', () => {
      expect(afterTry({ ...base, tries: 1, result: 'form_filled', keyPressed: '2' })).toEqual({ tries: 2, notPlaced: 0, nextTryAt: null, result: 'form_filled' });
    });

    it('stopped for DNC: kept, even on the last try', () => {
      expect(afterTry({ ...base, tries: 4, result: 'stopped_dnc' })).toEqual({ tries: 5, notPlaced: 0, nextTryAt: null, result: 'stopped_dnc' });
    });

    it('stopped as a lead, and the call never placed: kept, no try', () => {
      expect(afterTry({ ...base, tries: 1, result: 'stopped_lead', scriptResult: 'not_placed' })).toEqual({ tries: 1, notPlaced: 0, nextTryAt: null, result: 'stopped_lead' });
    });

    it('even over a transfer: the stop stands', () => {
      expect(afterTry({ ...base, result: 'stopped_dnc', scriptResult: 'transferred' }).result).toBe('stopped_dnc');
    });
  });
});

describe("a 2 whose text was refused (C17)", () => {
  const triedAt = new Date('2026-12-14T20:00:00Z');
  const tomorrow = new Date('2026-12-15T18:00:00Z');
  const base: TryIn = { tries: 0, notPlaced: 0, max: 5, result: null, scriptResult: 'link_sent', keyPressed: '2', textFailed: false, triedAt, hours: phoenix };

  it('the text sent - or not yet known: form_sent, the tries over', () => {
    expect(afterTry(base)).toEqual({ tries: 1, notPlaced: 0, nextTryAt: null, result: 'form_sent' });
    // The press writes form_sent itself; the settle keeps it.
    expect(afterTry({ ...base, result: 'form_sent' })).toEqual({ tries: 1, notPlaced: 0, nextTryAt: null, result: 'form_sent' });
  });

  it('refused before the call settled: a try like any - due the next calling day, the press\'s form_sent not kept', () => {
    expect(afterTry({ ...base, textFailed: true })).toEqual({ tries: 1, notPlaced: 0, nextTryAt: tomorrow, result: null });
    expect(afterTry({ ...base, result: 'form_sent', textFailed: true })).toEqual({ tries: 1, notPlaced: 0, nextTryAt: tomorrow, result: null });
  });

  it('refused on the last try: not_reached', () => {
    expect(afterTry({ ...base, tries: 4, textFailed: true })).toEqual({ tries: 5, notPlaced: 0, nextTryAt: null, result: 'not_reached' });
  });

  it('a blocked text stopped them first - stopped_dnc - kept, the try counted', () => {
    expect(afterTry({ ...base, result: 'stopped_dnc' })).toEqual({ tries: 1, notPlaced: 0, nextTryAt: null, result: 'stopped_dnc' });
  });

  it('refused after the call settled (afterFailedText): the next calling day from the try, or not_reached after the last', () => {
    expect(afterFailedText({ tries: 1, max: 5, triedAt, hours: phoenix })).toEqual({ result: null, nextTryAt: tomorrow });
    expect(afterFailedText({ tries: 5, max: 5, triedAt, hours: phoenix })).toEqual({ result: 'not_reached', nextTryAt: null });
  });

  it('either order ends the same', () => {
    const settledFirst = afterTry(base);
    const thenRefused = afterFailedText({ tries: settledFirst.tries, max: 5, triedAt, hours: phoenix });
    const refusedFirst = afterTry({ ...base, textFailed: true });
    expect({ tries: settledFirst.tries, ...thenRefused }).toEqual({ tries: refusedFirst.tries, result: refusedFirst.result, nextTryAt: refusedFirst.nextTryAt });
  });
});
