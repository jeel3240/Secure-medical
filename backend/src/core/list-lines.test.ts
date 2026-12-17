import { DEFAULT_CALL_HOURS, type Weekday } from './auto-dial';
import {
  afterSilence,
  checkLines,
  DEFAULT_LIST_LINES,
  fillLine,
  linkLength,
  LINE_NAMES,
  LIST_CALLER_NAME,
  LIST_WAITS_FOR_TAKEOVER,
  LIST_WAITS_FOR_VERDICT,
  MAX_LINE_LENGTH,
  nextCallWords,
  type ListLines,
} from './list-lines';
import { SEGMENT_LIMIT } from './messages';

const BASE = 'https://app.example.com';
const LINK = linkLength(BASE);
const values = { callerName: 'Test caller', firstName: 'Ann', product: 'Amoxicillin', nextCall: 'tomorrow', link: `${BASE}/f/${'a'.repeat(22)}` };
const lines = (change: Partial<ListLines>): ListLines => ({ ...DEFAULT_LIST_LINES, ...change });

describe('the defaults', () => {
  it('pass the check, with a link at an address of 60 characters too', () => {
    expect(checkLines(DEFAULT_LIST_LINES, LINK)).toBeNull();
    expect(checkLines(DEFAULT_LIST_LINES, linkLength(`https://${'x'.repeat(52)}`))).toBeNull();
  });

  it('are the client\'s message said as a person would, in Seri\'s name - written out, as said (Jeel, 2026-12-16)', () => {
    expect(LIST_CALLER_NAME).toBe('Seri');
    for (const line of ['message', 'voicemail', 'lastVoicemail'] as const) {
      expect(DEFAULT_LIST_LINES[line]).toMatch(/^Hey, this is Seri from eDrugstore\. We're updating our past customers' contact details/);
    }
    expect(Object.values(DEFAULT_LIST_LINES).some((line) => line.includes('{caller_name}'))).toBe(false);
    expect(DEFAULT_LIST_LINES.ask).toBe("To talk to someone now, press 1. Or press 2, and I'll text you a quick link to update them yourself.");
    expect(DEFAULT_LIST_LINES.voicemail).toContain("I'll give you a call back {next_call}.");
    expect(DEFAULT_LIST_LINES.lastVoicemail).not.toContain('{next_call}');
    expect(DEFAULT_LIST_LINES.formText).toBe('eDrugstore: please update your contact details here: {link}');
  });

  it('are seven', () => {
    expect(Object.keys(DEFAULT_LIST_LINES).sort()).toEqual([...LINE_NAMES].sort());
  });
});

describe('fillLine', () => {
  it('fills each placeholder', () => {
    expect(fillLine('{caller_name}|{first_name}|{product}|{next_call}|{link}', values)).toBe(
      `Test caller|Ann|Amoxicillin|tomorrow|${values.link}`
    );
  });

  it('a customer with no first name is "there", with no product "past"', () => {
    expect(fillLine('Hi {first_name}, about your {product} order', { ...values, firstName: null, product: '  ' })).toBe(
      'Hi there, about your past order'
    );
  });

  it('fills every use of one, and leaves text that is not a placeholder', () => {
    expect(fillLine('{first_name} {first_name} {not_one} {}', values)).toBe('Ann Ann {not_one} {}');
  });

  it('the default voicemail, said', () => {
    expect(fillLine(DEFAULT_LIST_LINES.voicemail, { ...values, nextCall: 'on Monday' })).toBe(
      "Hey, this is Seri from eDrugstore. We're updating our past customers' contact details, like your phone number, email and mailing address. I'll give you a call back on Monday. Thanks!"
    );
  });
});

describe('nextCallWords', () => {
  // 2026-12-17 is a Thursday. Arizona is UTC-7 all year.
  const phoenix = DEFAULT_CALL_HOURS;

  it('Thursday: tomorrow', () => {
    expect(nextCallWords(new Date('2026-12-17T19:00:00Z'), phoenix)).toBe('tomorrow');
  });

  it('Friday: on Monday', () => {
    expect(nextCallWords(new Date('2026-12-18T19:00:00Z'), phoenix)).toBe('on Monday');
  });

  it('Saturday: on Monday', () => {
    expect(nextCallWords(new Date('2026-12-19T19:00:00Z'), phoenix)).toBe('on Monday');
  });

  it('the day is the zone\'s: Thursday 11pm in Arizona is Friday in UTC - still "tomorrow"', () => {
    expect(nextCallWords(new Date('2026-12-18T06:30:00Z'), phoenix)).toBe('tomorrow');
  });

  it('only the calling days count: Monday, Wednesday and Friday, on a Monday - on Wednesday', () => {
    const days = new Set<Weekday>(['mon', 'wed', 'fri']);
    expect(nextCallWords(new Date('2026-12-14T19:00:00Z'), { days, timeZone: 'America/Phoenix' })).toBe('on Wednesday');
  });

  it('one calling day a week, on that day: next week\'s', () => {
    expect(nextCallWords(new Date('2026-12-14T19:00:00Z'), { days: new Set<Weekday>(['mon']), timeZone: 'America/Phoenix' })).toBe(
      'on Monday'
    );
  });

  describe('in a zone with daylight saving - New York, which springs forward on Sunday 2026-03-08', () => {
    const newYork = { days: DEFAULT_CALL_HOURS.days, timeZone: 'America/New_York' };

    it('Thursday before it: tomorrow', () => {
      expect(nextCallWords(new Date('2026-03-05T17:00:00Z'), newYork)).toBe('tomorrow');
    });

    it('Friday before it: on Monday, across the change', () => {
      expect(nextCallWords(new Date('2026-03-06T17:00:00Z'), newYork)).toBe('on Monday');
    });

    it('Saturday, 11:30 at night: on Monday', () => {
      expect(nextCallWords(new Date('2026-03-08T04:30:00Z'), newYork)).toBe('on Monday');
    });

    it('Sunday, 1:30 in the morning, just before the clocks move: tomorrow', () => {
      expect(nextCallWords(new Date('2026-03-08T06:30:00Z'), newYork)).toBe('tomorrow');
    });

    it('Sunday, after: tomorrow', () => {
      expect(nextCallWords(new Date('2026-03-08T17:00:00Z'), newYork)).toBe('tomorrow');
    });
  });
});

describe('checkLines', () => {
  it.each([
    ['an empty line', lines({ goodbye: '   ' }), 'goodbye', 'empty'],
    ['a line over 500 characters', lines({ message: 'x'.repeat(MAX_LINE_LENGTH + 1) }), 'message', 'too_long'],
    ['an ask without 2', lines({ ask: 'Press 1 to talk to someone now.' }), 'ask', 'ask_keys'],
    ['an ask without 1', lines({ ask: 'Press 2 for a text.' }), 'ask', 'ask_keys'],
    ['an ask whose 1 is part of 12', lines({ ask: 'Press 12 or 2.' }), 'ask', 'ask_keys'],
    ['a placeholder not known', lines({ message: 'Hi {name}' }), 'message', 'unknown_placeholder'],
    ['the link in a spoken line', lines({ formSent: 'We sent {link}.' }), 'formSent', 'link_elsewhere'],
    ['a form text with no link', lines({ formText: 'Please update your details.' }), 'formText', 'form_text_no_link'],
    ['a form text holding {first_name}', lines({ formText: 'Hi {first_name}: {link}' }), 'formText', 'form_text_placeholder'],
    ['a form text with an unknown placeholder', lines({ formText: '{link} {x}' }), 'formText', 'unknown_placeholder'],
  ])('%s: refused', (_why, given, line, fault) => {
    expect(checkLines(given, LINK)).toEqual({ line, fault });
  });

  it('a form text that fits one text exactly is saved; one character more is not', () => {
    const fits = `${'x'.repeat(SEGMENT_LIMIT - LINK)}{link}`;
    expect(checkLines(lines({ formText: fits }), LINK)).toBeNull();
    expect(checkLines(lines({ formText: `y${fits}` }), LINK)).toEqual({ line: 'formText', fault: 'form_text_too_long' });
  });

  it('a longer address makes the same text too long', () => {
    const fits = `${'x'.repeat(SEGMENT_LIMIT - LINK)}{link}`;
    expect(checkLines(lines({ formText: fits }), linkLength(`${BASE}x`))).toEqual({ line: 'formText', fault: 'form_text_too_long' });
  });

  it('the first fault, in the lines\' order', () => {
    expect(checkLines(lines({ message: '', goodbye: '' }), LINK)).toEqual({ line: 'message', fault: 'empty' });
  });

  it('the five placeholders allowed in a spoken line', () => {
    expect(checkLines(lines({ goodbye: 'Bye {first_name}, about {product}, from {caller_name}, {next_call}.' }), LINK)).toBeNull();
  });
});

describe('linkLength', () => {
  it('the address, /f/ and 22 characters - a trailing slash not counted twice', () => {
    expect(linkLength('https://app.example.com')).toBe('https://app.example.com/f/'.length + 22);
    expect(linkLength('https://app.example.com/')).toBe(linkLength('https://app.example.com'));
  });
});

describe('after a silence (C16)', () => {
  it('the voicemail has the call: nothing, whatever the asking', () => {
    expect(afterSilence(1, 0, 'taken')).toBe('taken');
    expect(afterSilence(2, 0, 'taken')).toBe('taken');
    expect(afterSilence('wait', 4, 'taken')).toBe('taken');
  });

  it('the first ask: the ask again, whatever the verdict', () => {
    for (const verdict of ['none', 'machine', 'person'] as const) expect(afterSilence(1, 0, verdict)).toBe('ask_again');
  });

  it('a person, or not sure: the goodbye at the second silence, and after a wait', () => {
    expect(afterSilence(2, 0, 'person')).toBe('goodbye');
    expect(afterSilence('wait', 1, 'person')).toBe('goodbye');
  });

  it('no verdict yet: waits, up to its limit, then the goodbye', () => {
    expect(afterSilence(2, 0, 'none')).toBe('wait');
    expect(afterSilence('wait', LIST_WAITS_FOR_VERDICT - 1, 'none')).toBe('wait');
    expect(afterSilence('wait', LIST_WAITS_FOR_VERDICT, 'none')).toBe('goodbye');
  });

  it("a machine's verdict, its voicemail not yet begun: waits longer, never the goodbye while it may come", () => {
    expect(afterSilence(2, 0, 'machine')).toBe('wait');
    expect(afterSilence('wait', LIST_WAITS_FOR_VERDICT, 'machine')).toBe('wait');
    expect(afterSilence('wait', LIST_WAITS_FOR_TAKEOVER - 1, 'machine')).toBe('wait');
    expect(afterSilence('wait', LIST_WAITS_FOR_TAKEOVER, 'machine')).toBe('goodbye');
  });
});
