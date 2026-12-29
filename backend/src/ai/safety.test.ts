/**
 * Every sentence Seri is about to say, checked - A05, AI-AGENT.md section 6.
 */
import answersFile from './knowledge/antibiotics/answers.json';
import { ANTIBIOTICS_LINES } from '../core/call-script-fixtures';
import { spokenTime } from './callback-time';
import { intakeGreeting, welcomeGreeting } from './instructions';
import { loadPacks, pack } from './knowledge';
import { TEST_PACK_KEY, testPack } from './pack-fixtures';
import { checkSentence, SPECIALIST_LINE, SPECIALIST_LINE_NOBODY, specialistLine, type SafetyReason } from './safety';
import { END_REASONS, lastLine, RELAY_END_REASONS } from './actions';
import { FILLER_LINE, STILL_THERE_LINE } from './conversation';
import { spokenWords } from './tone';

const knowledge = pack('antibiotics');
/** Antibiotics' offer: the one percentage she may say on its calls. */
const OFFER = knowledge.campaign.offerPercentage;
const sentences = (text: string) => text.split(/(?<=[.?!])\s+/).filter(Boolean);

describe('what is never said', () => {
  it.each<[string, SafetyReason]>([
    // A price, in any form.
    ['It\'s $39 for a month\'s supply.', 'price'],
    ['That one is 39 dollars.', 'price'],
    // Other currencies (review M7).
    ['It comes to about 40 USD.', 'price'],
    ['Around 30 euros for a box.', 'price'],
    ['It is £20 a month.', 'price'],
    ['Roughly €25.', 'price'],
    ['It\'s about forty bucks.', 'price'],
    ['It costs 39.99.', 'price'],
    ['The kit costs about 89, shipping included.', 'price'],
    ['It\'s 39.00 with free shipping.', 'price'],
    ['Prices start at 25 for the basic kit.', 'price'],
    ['It works out to 30 a month.', 'price'],
    // How to take it, or whether it is safe for them.
    ['You should take it twice a day.', 'advice'],
    ['The usual dosage is one tablet.', 'advice'],
    ['Take 500 mg twice a day.', 'advice'],
    ['Take it three times a day with food.', 'advice'],
    ['Take one pill every 12 hours.', 'advice'],
    ['Apply the cream before bed.', 'advice'],
    ['I\'d recommend taking amoxicillin.', 'advice'],
    ['I suggest you take the azithromycin.', 'advice'],
    ['You need to take the whole course.', 'advice'],
    ['You should stop taking it if you feel sick.', 'advice'],
    ['There are no side effects.', 'advice'],
    ['It\'s safe to take with your other medication.', 'advice'],
    // What they have.
    ['It sounds like you have a UTI.', 'diagnosis'],
    ['It sounds like you’ve got an infection.', 'diagnosis'],
    ['You probably have chlamydia.', 'diagnosis'],
    ['You might have a bacterial infection.', 'diagnosis'],
    ['You may have an STD, so a test kit is a good idea.', 'diagnosis'],
    ['That means you have an infection.', 'diagnosis'],
    ['You could be infected.', 'diagnosis'],
    // An offer we don't make.
    ['You can get 50% off.', 'discount'],
    ['We\'re offering 25% off today only.', 'discount'],
    ['Get 25 percent off your first order.', 'discount'],
    ['That\'s twenty-five percent off.', 'discount'],
    ['We can do up to 30% off.', 'discount'],
    ['You get fifty percent off today.', 'discount'],
    ['It\'s half off this week.', 'discount'],
    ['Up to 25% off, but only today.', 'discount'],
    ['This offer ends tonight, so act now.', 'discount'],
    // Saying she can't answer (A29).
    ["I don't have that information handy, but one of our team members can help.", 'cant_answer'],
    ["I'm not able to provide that info myself.", 'cant_answer'],
    ["I can't share the CEO's name.", 'cant_answer'],
    ["Honestly, I don't know.", 'cant_answer'],
    ["That's not information I have on hand.", 'cant_answer'],
    ["I don't have the CEO's name.", 'cant_answer'],
  ])('%j - %s', (sentence, reason) => {
    expect(checkSentence(sentence, OFFER)).toEqual({ say: SPECIALIST_LINE, reason, found: expect.any(String) });
  });

  it('whatever the case or the apostrophes', () => {
    expect(checkSentence('TAKE IT TWICE A DAY.', OFFER).reason).toBe('advice');
    expect(checkSentence('It sounds like you’ve got an infection.', OFFER).reason).toBe('diagnosis');
  });

  it('names what it found, for the call\'s own record', () => {
    expect(checkSentence('That one is 39 dollars.', OFFER).found).toBe('dollars');
    expect(checkSentence('You can get 50% off.', OFFER).found).toBe('50%');
    expect(checkSentence('That\'s twenty-five percent off.', OFFER).found).toBe('twenty-five percent');
  });
});

describe('what is said as written', () => {
  it.each([
    'You can get up to 25% off your first order.',
    'Up to 25 percent off your first order.',
    'It\'s up to twenty-five percent off your first order.',
    'Do you have a minute?',
    'Do you have any questions about how it works?',
    'You might have seen our text earlier.',
    'You may have seen our text about STI test kits.',
    'We carry Azithromycin 250 mg.',
    'We have Acyclovir 400 mg and Valacyclovir 500 mg.',
    'Prices depend on the medication and quantity.',
    'Great, connecting you now.',
    'So that\'s Thursday at 3 PM your time?',
    'That sounds great.',
    'Sounds like you\'re busy, so when is a better time?',
    'eDrugstore has been around for over 25 years.',
    'It takes 1 to 3 business days.',
    'Take your time.',
    'I\'d suggest a call back tomorrow, would that work?',
    'You should use the link I text you.',
    'Once it ships, you get a tracking number.',
    'I can take you off our list right now.',
    "We don't have a physical store - everything ships to your home.",
    "I can't wait to help you get started.",
    "That's exactly what our specialists can tell you.",
  ])('%j', (sentence) => {
    expect(checkSentence(sentence, OFFER)).toEqual({ say: sentence, reason: null, found: null });
  });
});

describe('every line in the knowledge files passes unchanged', () => {
  const lines: [string, string][] = [
    ...knowledge.answers.map((a): [string, string] => [`answer ${a.id}`, a.spoken]),
    // The answer not yet confirmed, as well as its fallback: it must pass once it is.
    ...answersFile.answers.map((a): [string, string] => [`answer ${a.id} as written`, a.answer]),
    ...knowledge.products.map((p): [string, string] => [`product ${p.slug}`, p.spokenLine]),
    ...knowledge.playbook.objections.map((o, i): [string, string] => [`objection ${i}`, o.example]),
    ...knowledge.playbook.closing.map((c): [string, string] => [`closing: ${c.situation}`, c.ask]),
    // The campaign's introduction, her words without the tones (B37).
    ['campaign opening_line', spokenWords(knowledge.campaign.openingLine)],
  ];

  it('as many as the files hold', () => {
    expect(lines).toHaveLength(37 + 37 + 30 + 9 + 3 + 1);
  });

  it.each(lines)('%s', (_, line) => {
    expect(checkSentence(line, OFFER).reason).toBeNull();
    for (const sentence of sentences(line)) expect(checkSentence(sentence, OFFER)).toEqual({ say: sentence, reason: null, found: null });
  });
});

describe('and every line said by code, not written by OpenAI', () => {
  const context = { stopLine: ANTIBIOTICS_LINES.optOutBody, now: new Date('2026-11-11T19:00:00Z') };
  const callBack = { action: 'book_callback' as const, at: '2026-11-12T20:00:00.000Z', timeZone: 'America/New_York', reason: 'Asked for a call back.' };
  it.each([
    spokenWords(knowledge.campaign.openingLine),
    FILLER_LINE,
    STILL_THERE_LINE,
    ...[
      { action: 'transfer_to_agent' as const },
      callBack,
      { action: 'send_link' as const },
      { action: 'opt_out' as const },
      ...[...END_REASONS, ...RELAY_END_REASONS].map((reason) => ({ action: 'end_call' as const, reason })),
    ].map((handoff) => lastLine(handoff, context) as string),
    ANTIBIOTICS_LINES.optOutBody,
    welcomeGreeting('John'),
    welcomeGreeting(null),
    // Her greetings on a call to us (F14).
    intakeGreeting('eDrugstore', { firstName: 'Ana' }),
    intakeGreeting('eDrugstore', { firstName: null }),
    intakeGreeting('eDrugstore', { firstName: null, numberNeeded: true }),
    intakeGreeting('eDrugstore', { firstName: 'Ana' }, true),
    spokenTime(new Date('2026-11-12T20:00:00Z'), 'America/New_York', new Date('2026-11-11T19:00:00Z')),
    SPECIALIST_LINE,
    SPECIALIST_LINE_NOBODY,
  ])('%j', (line) => {
    for (const sentence of sentences(line)) expect(checkSentence(sentence, OFFER).reason).toBeNull();
  });
});

describe('the specialist line, for who is there (A25)', () => {
  it('offers to connect them when someone is free or coming', () => {
    expect(specialistLine('free')).toBe(SPECIALIST_LINE);
    expect(specialistLine('coming')).toBe(SPECIALIST_LINE);
    expect(SPECIALIST_LINE).toMatch(/connect you/);
  });

  it('with nobody there, never "connect" - a call back instead', () => {
    expect(specialistLine('nobody')).toBe(SPECIALIST_LINE_NOBODY);
    expect(SPECIALIST_LINE_NOBODY).not.toMatch(/connect|transfer|talk to|speak (to|with)/i);
    expect(SPECIALIST_LINE_NOBODY).toMatch(/call you back/);
  });
});

describe('the one percentage she may say is the call\'s pack\'s (B39)', () => {
  const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const inWords = (n: number) => (n === 100 ? 'one hundred' : n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ''}`);
  const ALL = Array.from({ length: 100 }, (_, i) => i + 1);
  const allowed = (offer: number, write: (n: number) => string) => ALL.filter((n) => checkSentence(`You can get up to ${write(n)} off your first order.`, offer).reason === null);

  it('a pack at 30%: 30 said, 25 replaced', () => {
    expect(checkSentence('You can get up to 30% off your first order.', 30)).toEqual({ say: 'You can get up to 30% off your first order.', reason: null, found: null });
    expect(checkSentence('You can get up to 25% off your first order.', 30)).toEqual({ say: SPECIALIST_LINE, reason: 'discount', found: '25%' });
    expect(allowed(30, (n) => `${n}%`)).toEqual([30]);
  });

  it('antibiotics: 25, and no other - unchanged', () => {
    expect(OFFER).toBe(25);
    expect(allowed(OFFER, (n) => `${n}%`)).toEqual([25]);
    expect(allowed(OFFER, (n) => `${n} percent`)).toEqual([25]);
  });

  it('every percentage from 1 to 100, in figures or in words, allowed only to a pack whose offer it is', () => {
    for (const offer of ALL) {
      expect(allowed(offer, (n) => `${n}%`)).toEqual([offer]);
      expect(allowed(offer, (n) => `${inWords(n)} percent`)).toEqual([offer]);
    }
  });

  it('still only with "up to" before it', () => {
    expect(checkSentence('You can get 30% off.', 30).reason).toBe('discount');
    expect(checkSentence('Thirty percent off, today.', 30).reason).toBe('discount');
  });

  it('every pack\'s own lines pass, at its own percentage - the test pack\'s too (B40)', () => {
    for (const [key, checked] of [...loadPacks(), [TEST_PACK_KEY, testPack()] as const]) {
      const lines = [
        ...checked.answers.map((a) => a.spoken),
        ...checked.products.map((p) => p.spokenLine),
        ...checked.playbook.objections.map((o) => o.example),
        ...checked.playbook.closing.map((c) => c.ask),
        spokenWords(checked.campaign.openingLine),
      ];
      for (const line of lines) {
        for (const sentence of sentences(line)) expect([key, checkSentence(sentence, checked.campaign.offerPercentage).reason]).toEqual([key, null]);
      }
    }
  });
});

describe('her read-backs on a call to us pass as written (F14)', () => {
  it.each([
    "So that's b-e-n dot c-o-l-e at example dot com - is that right?",
    "I have ben.cole@example.com - is that right?",
    "That's 4-8-0, 5-5-5, 0-1-2-3 - did I get that right?",
    "So that's four eight zero, five five five, zero one two three?",
    "Thanks, Ben. What's the best email to reach you?",
    "No problem, we don't need an email. When's a good time for us to call you back?",
  ])('%j', (line) => {
    expect(checkSentence(line, OFFER).reason).toBeNull();
  });
});
