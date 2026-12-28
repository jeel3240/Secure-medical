/**
 * Speak (A29): what she is told for each reply - without OpenAI. How well she
 * words it is `npm run ai:eval:speak -- <pack>`.
 */
import productsFile from './knowledge/antibiotics/products.json';
import { DEFAULT_CALL_HOURS } from '../core/auto-dial';
import { pack } from './knowledge';
import { startIntake, startState, markOpening, type Move } from './policy';
import { answerLine, codeLines, emailAsSpelled, hasWords, moveBrief, throughQuestion, whereItStands, needsSpeak, numberAsSaid, numberAsSpelled, openingByCode, readBackLine, replyBrief, speakMessages, speakSystem, spokenMoves, timesNamed } from './speak';
import { checkSentence } from './safety';
import { SentenceSplitter } from './sentences';
import { TONES, spokenWords, strayBrackets } from './tone';

const knowledge = pack('antibiotics');
const { campaign } = knowledge;
const OPENING_LINE = campaign.openingLine;
const setup = { knowledge, lead: { firstName: 'John', phone: '+14805551234' }, now: new Date('2026-11-11T19:00:00Z'), hours: DEFAULT_CALL_HOURS };

describe('her persona', () => {
  const system = speakSystem(setup);

  it('who she is, that what she does is decided for her, how she speaks and sounds, what she never does, and the call', () => {
    expect(system).toContain("You are Seri, eDrugstore's virtual assistant");
    expect(system).toContain('What you do next has already been decided');
    for (const tone of TONES) expect(system).toContain(tone.tag);
    for (const rule of knowledge.rules) expect(system).toContain(rule);
    expect(system).toContain("The lead's first name: John.");
  });

  it('holds no approved answer, objection example or action - those come with each reply, or not at all', () => {
    expect(system).not.toContain('Prices depend on the medication');
    expect(system).not.toContain('transfer_to_agent');
    expect(system).not.toContain('Would you like me to connect you with someone now to place your order?');
  });
});

describe('her persona on a call to us (F14)', () => {
  it('the caller rang us, everyone busy, she takes only what is missing; her own call\'s persona as before', () => {
    const intake = speakSystem({ ...setup, mode: 'intake' });
    expect(intake).toContain('on a live phone call the caller - the lead, below - made to eDrugstore');
    expect(intake).toContain('only what is missing');
    expect(intake).not.toContain('partner sites');
    expect(speakSystem(setup)).toContain('partner sites');
  });

  it('her briefs: the offer never raised, each question her last words, a number read back as the caller says theirs', () => {
    const k = pack('antibiotics');
    const intake = startIntake({ firstName: null, email: null });
    const brief = replyBrief(k.campaign, [{ move: 'ask_email' }], intake, 'nobody', null);
    expect(brief).toContain("Don't bring up the offer: they called us");
    expect(brief).not.toContain('already heard the offer');
    expect(brief).toContain('the question is the last thing you say');
    expect(replyBrief(k.campaign, [{ move: 'ask_email' }], startState(), 'nobody', null)).toContain('already heard the offer');
    expect([numberAsSaid('+14805550123'), numberAsSaid('+442071234567')]).toEqual(['480 555 0123', '+442071234567']);
  });

  it('a read-back is the code\'s (F32): exactly what is held, after her words, the one question - never a step of speak\'s', () => {
    const k = pack('antibiotics');
    expect(emailAsSpelled('jeel.k_11+x@gmail.com')).toBe('j e e l dot k underscore 1 1 plus x at gmail dot com');
    expect(emailAsSpelled('ben-cole@mail.example.co.uk')).toBe('b e n dash c o l e at mail dot example dot co dot uk');
    expect([numberAsSpelled('+14805550123'), numberAsSpelled('+442071234567')]).toEqual(['4 8 0, 5 5 5, 0 1 2 3', '4 4 2 0 7 1 2 3 4 5 6 7']);
    expect(readBackLine([{ move: 'save', detail: { field: 'email', value: 'ben@example.com', confirmed: false } }, { move: 'read_back_email', email: 'ben@example.com' }])).toBe(
      'Let me read that back: b e n at example dot com. Is that right?'
    );
    expect(readBackLine([{ move: 'read_back_number', number: '+14805550123' }])).toBe('Let me read that back: 4 8 0, 5 5 5, 0 1 2 3. Is that right?');
    expect(readBackLine([{ move: 'ask_email' }])).toBeNull();
    // Alone, nothing for speak; with a statement before it, speak words that - no question, no email of its own.
    const read: Move = { move: 'read_back_email', email: 'ben@example.com' };
    expect([needsSpeak([read]), spokenMoves([read])]).toEqual([false, []]);
    const brief = replyBrief(k.campaign, [{ move: 'busy' }, read], startIntake({ firstName: null, email: null }), 'nobody', null);
    expect(brief).not.toContain('ben@example.com');
    expect(brief).toContain('No question, and no email or number of your own: a read-back of what they gave follows your words');
    expect(brief).not.toContain('At most one question');
    expect(moveBrief(k.campaign, { move: 'ask_email' }, 'nobody', null)).toContain("Don't read back or guess an email.");
  });

  it('a call we placed (F31): the offer still never raised - they asked for a person on our call, not "they called us"', () => {
    const k = pack('antibiotics');
    const brief = replyBrief(k.campaign, [{ move: 'ask_email' }], startIntake({ firstName: null, email: null }, false, true), 'nobody', null);
    expect(brief).toContain("Don't bring up the offer: they asked for a person on our call");
    expect(brief).not.toContain('they called us');
  });
});

describe('no price, nor a product\'s web address, in anything she is told', () => {
  // Carried over from the first brain's instructions, removed 2026-11-19.
  it('her persona and every brief', () => {
    const prices = productsFile.products.map((p) => p.site_price_usd).filter((p): p is string => typeof p === 'string');
    expect(prices.length).toBeGreaterThan(0);
    const told = [speakSystem(setup), ...knowledge.answers.map((a) => replyBrief(campaign, [{ move: 'answer', id: a.id, text: a.spoken, again: true }], startState(), 'free', 'John'))].join('\n');
    for (const price of prices) {
      expect(told).not.toContain(price);
      expect(told).not.toContain(price.replace(/\.00$/, ' dollars'));
    }
    expect(told).not.toContain('$');
    for (const product of productsFile.products) expect(told).not.toContain(product.url);
  });
});

describe('the brief for each move', () => {
  const brief = (move: Move, who: 'free' | 'nobody' = 'free') => moveBrief(campaign, move, who, 'John');

  it('the opening: who she is and the offer, then the question', () => {
    expect(brief({ move: 'opening' })).toMatch(/Seri from eDrugstore.*25% off.*interested/);
  });

  it('an approved answer already said is not said again; asked again, said in new words', () => {
    expect(brief({ move: 'answer', id: 'price', text: 'Prices vary.', again: false })).toMatch(/^You have just said: "Prices vary." - don't say it again, or any part of it/);
    expect(brief({ move: 'answer', id: 'price', text: 'Prices vary.', again: true })).toMatch(/in new words: "Prices vary."/);
  });

  it('the specialists: never "I don\'t have it" - and with nobody free, no offer to connect', () => {
    expect(brief({ move: 'specialist', again: true }, 'nobody')).toMatch(/never say you don't have it.*nobody is free/);
  });

  it('a time said back in exactly the words worked out - or, refused, why first and the time offered instead', () => {
    const at = { at: 'x', zone: 'America/Phoenix', spoken: 'Monday at 2 PM your time' };
    expect(brief({ move: 'confirm_time', ...at, instead: null, asked: null })).toContain('"Monday at 2 PM your time"');
    expect(brief({ move: 'confirm_time', ...at, instead: 'outside_hours', asked: 'tomorrow at 2 PM your time' })).toMatch(
      /They asked for tomorrow at 2 PM your time, but our team works only during the agent hours below\. Say why first/
    );
  });

  it('every ending a last line with no question', () => {
    for (const handoff of [
      { action: 'transfer_to_agent' as const },
      { action: 'send_link' as const },
      { action: 'book_callback' as const, at: 'x', timeZone: 'y', reason: 'z' },
      { action: 'end_call' as const, reason: 'not_interested' as const },
    ]) {
      expect(brief({ move: 'end', handoff })).toMatch(/no question|one short sentence/);
    }
  });

  it('every move has a brief', () => {
    const moves: Move[] = [
      { move: 'virtual' },
      { move: 'objection', id: 'have_doctor', approach: 'They already have a doctor: say that is great.' },
      { move: 'ask_why' },
      { move: 'offer', kind: 'products' },
      { move: 'busy' },
      { move: 'ask_time', day: 'tomorrow' },
      { move: 'ask_repeat' },
      { move: 'still_here' },
      { move: 'return_to', open: 'interest' },
      { move: 'anything_else' },
    ];
    for (const m of moves) expect(brief(m).length).toBeGreaterThan(10);
    // An objection's brief is its approach from the playbook, as the policy carried it (review Q1).
    expect(brief({ move: 'objection', id: 'have_doctor', approach: 'They already have a doctor: say that is great.' })).toContain(
      'They already have a doctor: say that is great.'
    );
    expect(brief({ move: 'ask_time', day: 'tomorrow' })).toContain('what time tomorrow');
    expect(brief({ move: 'ask_time', day: 'monday' })).toContain('what time on Monday');
    // A day the team does not work, said alone (call 122): why first, then the next day - never a time on the day refused.
    const refused = brief({ move: 'ask_time', day: 'monday', instead: { asked: 'Sunday', why: 'closed_day' } });
    expect(refused).toContain('They asked for Sunday, but our team does not work that day');
    expect(refused).toContain('ask what time on Monday would suit them');
    expect(brief({ move: 'ask_time', day: '2026-11-30', instead: { asked: 'today', why: 'none_left' } })).toContain('on Monday, November 30');
  });
});

describe('one reply\'s brief', () => {
  it('the moves in order, the one question last - and with nobody free, never an offer to connect', () => {
    const text = replyBrief(campaign, [{ move: 'busy' }, { move: 'ask_time', day: null }], startState(), 'nobody', 'John');
    expect(text).toMatch(/^Your reply now.*\n1\. Say plainly.*\n2\. Ask what time.*\nNobody on our team is free.*\nAt most one question/s);
  });

  it('an ending: no question in it', () => {
    expect(replyBrief(campaign, [{ move: 'end', handoff: { action: 'send_link' } }], startState(), 'free', null)).toContain('This is your last line: no question in it.');
  });

  it('her name for the lead once after the greeting, then never again - the goodbye too (call 127: in every reply)', () => {
    const goodbye: Move[] = [{ move: 'end', handoff: { action: 'end_call', reason: 'not_interested' } }];
    expect(replyBrief(campaign, goodbye, startState(), 'free', 'John', 0)).not.toContain('their name');
    const named = replyBrief(campaign, goodbye, startState(), 'free', 'John', 1);
    expect(named).not.toContain('John');
    expect(named).toContain("You have already said their name on this call: don't say it again.");
    expect(replyBrief(campaign, goodbye, startState(), 'free', null, 1)).not.toContain('their name');
  });

  it('the offer brought up only when she comes back to it - every other reply is told they have heard it (call 135)', () => {
    const heard = "They have already heard the offer - up to 25% off their first order: don't bring it up in this reply (call 135).";
    expect(replyBrief(campaign, [{ move: 'anything_else' }], startState(), 'free', null)).toContain(heard);
    expect(replyBrief(campaign, [{ move: 'offer', kind: 'link' }], startState(), 'free', null)).toContain(heard);
    expect(replyBrief(campaign, [{ move: 'return_to', open: 'interest' }], startState(), 'free', null)).not.toContain(heard);
    expect(replyBrief(campaign, [{ move: 'opening' }], startState(), 'free', null)).not.toContain(heard);
  });

  it('that the team is busy, said once: every later reply is told so (call 137)', () => {
    const told = "You have already told them everyone on our team is busy: don't say it again (call 137).";
    const busy = { ...startState(), busySaid: true };
    expect(replyBrief(campaign, [{ move: 'return_to', open: 'time' }], busy, 'nobody', null)).toContain(told);
    expect(replyBrief(campaign, [{ move: 'busy' }, { move: 'ask_time', day: null }], startState(), 'nobody', null)).not.toContain(told);
  });

  it('said again more simply, and several questions taken one at a time (calls 136, 137)', () => {
    expect(moveBrief(campaign, { move: 'say_again' }, 'free', null)).toContain('Say it again more simply');
    expect(moveBrief(campaign, { move: 'which_next' }, 'free', null)).toContain("don't answer the others yourself");
  });

  it('counts the replies that said the name, as a word - never a longer word holding it', () => {
    expect(timesNamed(['Totally understand, Jeel.', 'Got it.', 'So no problem, jeel - when?'], 'Jeel')).toBe(2);
    expect(timesNamed(['Hi Johnny, sure.', 'Sure.'], 'John')).toBe(0);
    expect(timesNamed(['Thanks, John.'], null)).toBe(0);
  });

  it('how her last replies began, so this one begins otherwise', () => {
    const state = markOpening(markOpening(startState(), 'Totally fair, John.'), 'Great - sure.');
    expect(replyBrief(campaign, [{ move: 'anything_else' }], state, 'free', null)).toContain('Your last replies began "Totally fair" and "Great -" - begin this one differently.');
  });

  it('the messages: her persona, the last six turns, then the brief', () => {
    const recent = Array.from({ length: 8 }, (_, i) => ({ who: i % 2 ? ('lead' as const) : ('seri' as const), text: `t${i}` }));
    const messages = speakMessages('persona', recent, 'brief');
    expect(messages).toHaveLength(8);
    expect(messages[0]).toEqual({ role: 'system', content: 'persona' });
    expect(messages[1]).toEqual({ role: 'assistant', content: 't2' });
    expect(messages[7]).toEqual({ role: 'system', content: 'brief' });
  });

  it('what code already said of this reply comes as her own words, tones taken out, before the brief - the question shown answered (calls 118-120)', () => {
    const recent = [{ who: 'lead' as const, text: 'How much is it?' }];
    const said = codeLines(campaign, [{ move: 'answer', id: 'price', text: 'Prices depend on the medication and quantity.', again: false }, { move: 'return_to', open: 'interest' }], 'x');
    expect(said).toEqual(['[friendly] Prices depend on the medication and quantity.']);
    const messages = speakMessages('persona', recent, 'brief', said);
    expect(messages.slice(1)).toEqual([
      { role: 'user', content: 'How much is it?' },
      { role: 'assistant', content: 'Prices depend on the medication and quantity.' },
      { role: 'system', content: 'brief' },
    ]);
    expect(speakMessages('persona', recent, 'brief', [])).toHaveLength(3);
  });
});

describe('the approved answers, said by code', () => {
  it('in their tone, the client\'s words exactly, the number read out', () => {
    expect(answerLine('price', 'Prices depend on the medication and quantity.', 'four eight zero')).toBe('[friendly] Prices depend on the medication and quantity.');
    expect(answerLine('medical_question', 'That is for a provider.', 'x')).toBe('[reassuring, calm] That is for a provider.');
    expect(answerLine('customer_service', 'Call us at {callback_number}.', 'four eight zero')).toBe('[friendly] Call us at four eight zero.');
  });

  it('speak words the rest - an answer alone needs no speak', () => {
    const answer: Move = { move: 'answer', id: 'price', text: 'x', again: false };
    expect(spokenMoves([answer, { move: 'anything_else' }])).toEqual([{ move: 'anything_else' }]);
    expect(needsSpeak([answer])).toBe(false);
    expect(needsSpeak([{ ...answer, again: true }])).toBe(true);
  });
});

describe('her introduction, saved (2026-11-18)', () => {
  const answer: Move = { move: 'answer', id: 'price', text: 'x', again: false };

  it('said by code when nothing else needs her words: a bare yes, or an approved answer and then the introduction', () => {
    expect(openingByCode([{ move: 'opening' }])).toBe(true);
    expect(needsSpeak([{ move: 'opening' }])).toBe(false);
    expect(openingByCode([answer, { move: 'opening' }])).toBe(true);
    expect(needsSpeak([answer, { move: 'opening' }])).toBe(false);
    expect(codeLines(campaign, [answer, { move: 'opening' }], 'x')).toEqual(['[friendly] x', OPENING_LINE]);
  });

  it('worded by speak, with the rest, when anything else needs her words - her one question stays last', () => {
    const moves: Move[] = [{ move: 'specialist', again: false }, { move: 'opening' }];
    expect(openingByCode(moves)).toBe(false);
    expect(spokenMoves(moves)).toEqual(moves);
    expect(codeLines(campaign, moves, 'x')).toEqual([]);
    expect(openingByCode([{ ...answer, again: true }, { move: 'opening' }])).toBe(false);
    expect(openingByCode([answer])).toBe(false);
  });

  it('only her own tones, nothing the safety check would replace, one question - the last thing she says', () => {
    expect(strayBrackets(OPENING_LINE)).toEqual([]);
    const splitter = new SentenceSplitter();
    const sentences = [...splitter.push(spokenWords(OPENING_LINE)), ...splitter.flush()].map((x) => x.trim()).filter(Boolean);
    for (const sentence of sentences) expect(checkSentence(sentence, campaign.offerPercentage).reason).toBeFalsy();
    expect(sentences.filter((x) => x.includes('?'))).toEqual([sentences[sentences.length - 1]]);
    expect(spokenWords(OPENING_LINE)).toMatch(/^This is Seri from eDrugstore, calling about our offer of up to 25% off your first order\./);
  });
});

describe('where a call to us stands, in her brief (whereItStands, F38, call 1752)', () => {
  // Wednesday noon in Arizona; a call back tomorrow at 12 PM.
  const clock = { now: new Date('2026-11-11T19:00:00Z'), zone: 'America/Phoenix', zoneKnown: true };
  const TOMORROW_NOON = '2026-11-12T19:00:00.000Z';
  const hidden = () => startIntake({ firstName: null, email: null, numberNeeded: true });

  it('the goal, and each thing the team needs - taken or open - with the time in words', () => {
    const s = hidden();
    s.intake!.number = 'reading_back';
    s.callback.proposed = TOMORROW_NOON;
    s.intake!.timeAgreed = true;
    expect(whereItStands(s, clock)).toEqual([
      'Where this call stands - for you to know, not to read out:',
      '- The goal: someone from our team calls them back at a time they agree, so you take down only what the team still needs, and agree that time.',
      '- Their number: read back to them, and they have not yet said it is right.',
      '- Their name: not given yet.',
      '- Their email: not given yet.',
      '- The call back: tomorrow at 12 PM your time - agreed.',
      "Say nothing is confirmed, taken down or booked unless it is, here - and don't read this out.",
    ]);
  });

  it('a name we hold not yet checked, an email held, no number needed, a time said back not agreed, a day with no hour', () => {
    const s = startIntake({ firstName: 'Ben', email: 'ben@example.com' });
    s.callback.proposed = TOMORROW_NOON;
    const lines = whereItStands(s, clock);
    expect(lines).toContain('- Their name: we hold Ben - not checked with them yet.');
    expect(lines).toContain('- Their email: nothing more needed - never ask for it.');
    expect(lines.some((l) => l.startsWith('- Their number'))).toBe(false);
    expect(lines).toContain('- The call back: tomorrow at 12 PM your time - said back, not agreed yet.');
    const day = startIntake({ firstName: null, email: null });
    day.callback.day = 'tomorrow';
    expect(whereItStands(day, clock)).toContain('- The call back: tomorrow, no hour yet.');
    expect(whereItStands(startIntake({ firstName: null, email: null }), clock)).toContain('- The call back: no time agreed yet.');
  });

  it('nothing off a call to us', () => {
    expect(whereItStands(startState(), clock)).toEqual([]);
  });

  it('a name taken is named - a word misheard later is not a new name (F42, call 1754: "Payne")', () => {
    const s = startIntake({ firstName: 'Ben', email: null });
    s.intake!.name = 'done';
    expect(whereItStands(s, clock)).toContain('- Their name: Ben - taken, nothing more needed.');
    s.intake!.heldName = null;
    expect(whereItStands(s, clock)).toContain('- Their name: taken, nothing more needed.');
  });

  it('her brief holds it after her steps; booked, the goodbye is told the day and time in words - not "the time they agreed"', () => {
    const s = startIntake({ firstName: 'Ben', email: 'ben@example.com' });
    s.intake!.name = 'done';
    s.intake!.timeAgreed = true;
    s.callback.proposed = TOMORROW_NOON;
    const book: Move = { move: 'end', handoff: { action: 'book_callback', at: TOMORROW_NOON, timeZone: 'America/Phoenix', reason: 'Called us; nobody was free - wants a call back.' } };
    const brief = replyBrief(campaign, [book], s, 'nobody', null, 0, clock);
    expect(brief.indexOf('Where this call stands')).toBeGreaterThan(brief.indexOf('Your reply now'));
    expect(brief).toContain('The call back is booked for tomorrow at 12 PM your time. Say so - that day and time, in those words - and say goodbye. No question.');
    expect(brief).not.toContain('the time they agreed');
    expect(moveBrief(campaign, book, 'nobody', null)).toBe('Say the call back is booked for the time they agreed, and say goodbye - no question.');
  });
});

describe('part of a number heard (F39)', () => {
  it('the whole number asked for again - no number of her own', () => {
    expect(moveBrief(campaign, { move: 'ask_number', partial: true }, 'nobody', null)).toBe(
      "You didn't get the whole number - only part of it. Ask them to say the whole number again, all of it, with no number of your own."
    );
    expect(moveBrief(campaign, { move: 'ask_number' }, 'nobody', null)).toBe('Ask for the best number to call them back on.');
  });
});

describe('part of an email heard as one was read back (F46, call 1764)', () => {
  it('the whole asked for again - never one read back or guessed', () => {
    const brief = moveBrief(knowledge.campaign, { move: 'ask_email', partial: true }, 'nobody', null);
    expect(brief).toContain('only part of it. Ask them to say the whole email again, all of it');
    expect(brief).toContain("Don't read back or guess an email.");
  });
});

describe('her words through her first question (F42, call 1754)', () => {
  it('nothing after the question; a piece with none is kept whole', () => {
    expect(throughQuestion("So that's tomorrow at 10 AM Arizona time? Do you have any other questions?")).toBe("So that's tomorrow at 10 AM Arizona time?");
    expect(throughQuestion('time?')).toBe('time?');
    expect(throughQuestion('[friendly] Thanks, Ben. ')).toBe('[friendly] Thanks, Ben. ');
  });

  it('words, not only spaces, a closing quote or a tone', () => {
    expect(hasWords(' Do ')).toBe(true);
    expect(hasWords('" ')).toBe(false);
    expect(hasWords(' [friendly] ')).toBe(false);
  });
});
