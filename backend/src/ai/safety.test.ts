/**
 * Every sentence Seri is about to say, checked - A05, AI-AGENT.md section 6.
 */
import answersFile from './knowledge/antibiotics/answers.json';
import { ANTIBIOTICS_LINES } from '../core/call-script-fixtures';
import { spokenTime } from './callback-time';
import { welcomeGreeting } from './instructions';
import { loadKnowledge } from './knowledge';
import { checkSentence, SPECIALIST_LINE, SPECIALIST_LINE_NOBODY, specialistLine, type SafetyReason } from './safety';
import { END_REASONS, lastLine, RELAY_END_REASONS } from './actions';
import { FILLER_LINE, STILL_THERE_LINE } from './conversation';
import { OPENING_LINE } from './speak';
import { spokenWords } from './tone';

const knowledge = loadKnowledge();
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
    expect(checkSentence(sentence)).toEqual({ say: SPECIALIST_LINE, reason, found: expect.any(String) });
  });

  it('whatever the case or the apostrophes', () => {
    expect(checkSentence('TAKE IT TWICE A DAY.').reason).toBe('advice');
    expect(checkSentence('It sounds like you’ve got an infection.').reason).toBe('diagnosis');
  });

  it('names what it found, for the call\'s own record', () => {
    expect(checkSentence('That one is 39 dollars.').found).toBe('dollars');
    expect(checkSentence('You can get 50% off.').found).toBe('50%');
    expect(checkSentence('That\'s twenty-five percent off.').found).toBe('twenty-five percent');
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
    expect(checkSentence(sentence)).toEqual({ say: sentence, reason: null, found: null });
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
    expect(checkSentence(line).reason).toBeNull();
    for (const sentence of sentences(line)) expect(checkSentence(sentence)).toEqual({ say: sentence, reason: null, found: null });
  });
});

describe('and every line said by code, not written by OpenAI', () => {
  const context = { stopLine: ANTIBIOTICS_LINES.optOutBody, now: new Date('2026-11-11T19:00:00Z') };
  const callBack = { action: 'book_callback' as const, at: '2026-11-12T20:00:00.000Z', timeZone: 'America/New_York', reason: 'Asked for a call back.' };
  it.each([
    spokenWords(OPENING_LINE),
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
    spokenTime(new Date('2026-11-12T20:00:00Z'), 'America/New_York', new Date('2026-11-11T19:00:00Z')),
    SPECIALIST_LINE,
    SPECIALIST_LINE_NOBODY,
  ])('%j', (line) => {
    for (const sentence of sentences(line)) expect(checkSentence(sentence).reason).toBeNull();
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
