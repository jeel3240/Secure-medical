/**
 * The new brain on a call (A30): understand, decide, speak behind the real
 * conversation - only OpenAI faked. What the lead hears, and what the call does.
 */
import { DEFAULT_CALL_HOURS } from '../core/auto-dial';
import { ANTIBIOTICS_LINES } from '../core/call-script-fixtures';
import * as logModule from '../lib/log';
import type { Handoff } from './actions';
import { Brain, PREFETCH_SETTLE_MS, RECORD_NOTE, recordFromTurns, saidWithSpecialistLine } from './brain';
import { startIntake, startState, type CallState, type Move } from './policy';
import { Conversation } from './conversation';
import { SPECIALIST_LINE } from './safety';
import type { Turn } from './relay-store';
import { FakeClock } from './fake-clock';
import { intakeGreeting, type WhoIsThere } from './instructions';
import { pack, type Knowledge } from './knowledge';
import { testPack } from './pack-fixtures';
import type { HeardDetail, SpeakModel, UnderstandModel } from './openai';

/** Thursday 2026-11-12, noon in Arizona. */
const NOW = new Date('2026-11-12T19:00:00Z');
const knowledge = pack('antibiotics');
/** The call's pack - antibiotics', but where a test hands the call another. */
let callPack: Knowledge = knowledge;

/** OpenAI's understand step, faked: each answer in turn, as JSON. */
class FakeUnderstand implements UnderstandModel {
  answers: (string | Error)[] = [];
  asked: string[] = [];
  /** The prompt's first part, each time. */
  systems: string[] = [];
  /** Never answers - until the request is stopped. */
  hang = false;
  /** The next answer this late - sooner if the request is stopped. */
  slowMs = 0;
  async understand(messages: { content?: unknown }[], _format?: object, signal?: AbortSignal): Promise<string> {
    this.asked.push(String(messages[messages.length - 1].content));
    this.systems.push(String(messages[0].content));
    if (this.hang) return new Promise<string>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('Request was aborted.'))));
    if (this.slowMs > 0) {
      const ms = this.slowMs;
      this.slowMs = 0;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new Error('Request was aborted.'));
        });
      });
    }
    const next = this.answers.shift() ?? '{"acts":["other"],"reason":null,"time":null}';
    if (next instanceof Error) throw next;
    return next;
  }
}

/** OpenAI's speak step, faked: each reply in turn - the brief it was given kept. */
class FakeSpeak implements SpeakModel {
  replies: string[] = [];
  briefs: string[] = [];
  messages: { role?: unknown; content?: unknown }[][] = [];
  async *stream(messages: { role?: unknown; content?: unknown }[]): AsyncIterable<string> {
    this.messages.push(messages);
    this.briefs.push(String(messages[messages.length - 1].content));
    const reply = this.replies.shift() ?? '[curious] Anything else?';
    for (const word of reply.split(/(?<= )/)) yield word;
  }
}

const acts = (labels: string[], extra: Record<string, unknown> = {}) => JSON.stringify({ acts: labels, reason: null, time: null, ...extra });

let who: WhoIsThere;
let sent: Record<string, unknown>[];
let kept: Omit<Turn, 'callId'>[];
let ended: Handoff[];
let logged: { event: string; fields: unknown }[];
let understand: FakeUnderstand;
let speak: FakeSpeak;
let conversation: Conversation;

beforeEach(() => {
  who = 'free';
  sent = [];
  kept = [];
  ended = [];
  logged = [];
  understand = new FakeUnderstand();
  speak = new FakeSpeak();
  for (const level of ['info', 'warn', 'error'] as const) {
    jest.spyOn(logModule.log, level).mockImplementation((event: string, fields?: unknown) => {
      logged.push({ event, fields });
    });
  }
  const brain = new Brain(
    { callId: 7, knowledge: callPack, lead: { firstName: 'John', phone: '+14805551234' }, now: () => NOW, hours: DEFAULT_CALL_HOURS, callbackNumber: '+14804708259' },
    { understand, speak }
  );
  conversation = new Conversation(
    { callId: 7, greeting: 'Hi, is this John?', hours: DEFAULT_CALL_HOURS, stopLine: ANTIBIOTICS_LINES.optOutBody, optOutWords: ANTIBIOTICS_LINES.optOutWords, offerPercentage: callPack.campaign.offerPercentage },
    {
      model: brain,
      whoIsThere: async () => who,
      keep: (turn) => kept.push(turn),
      ended: (handoff) => ended.push(handoff),
      send: (message) => sent.push(JSON.parse(message)),
      now: () => NOW,
      timers: new FakeClock(),
    }
  );
  conversation.start();
});

afterEach(() => jest.restoreAllMocks());

async function until(done: () => boolean, what: string): Promise<void> {
  const by = Date.now() + 2000;
  while (!done()) {
    if (Date.now() > by) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

const hers = () => kept.filter((k) => k.who === 'seri').map((k) => k.text);
/** The lead says something, and her reply is kept. */
async function says(words: string): Promise<string> {
  const before = hers().length;
  conversation.heard(words);
  await until(() => hers().length > before || ended.length > 0 || conversation.isOver, 'her reply');
  await new Promise((r) => setTimeout(r, 5));
  return hers()[before] ?? '';
}

describe('the opening', () => {
  it('"Yes." to the greeting: no OpenAI at all - her saved introduction, said by code at once', async () => {
    expect(await says('Yes.')).toBe('This is Seri from eDrugstore, calling about our offer of up to 25% off your first order. Would you like to hear more about it?');
    expect(understand.asked).toEqual([]);
    expect(speak.briefs).toEqual([]);
  });

  it('"Yes. How much is it?": the approved answer, then the saved introduction - both by code, no speak', async () => {
    understand.answers.push(acts(['confirm_identity', 'asks:price']));
    const reply = await says('Yes. How much is it?');
    expect(reply).toBe('Prices depend on the medication and quantity. This is Seri from eDrugstore, calling about our offer of up to 25% off your first order. Would you like to hear more about it?');
    expect(speak.briefs).toEqual([]);
  });

  it('with something speak must word, speak words the introduction too - her question last', async () => {
    understand.answers.push(acts(['confirm_identity', 'asks:uncovered']));
    speak.replies.push("[friendly] That's one for our specialists. [friendly, upbeat] This is Seri from eDrugstore. [curious] Interested?");
    const reply = await says('Yes. Who is your CEO?');
    expect(reply).toBe("That's one for our specialists. This is Seri from eDrugstore. Interested?");
    expect(speak.briefs[0]).toMatch(/\n2\. Say who you are - Seri from eDrugstore/);
  });

  it('"Hello. Hello." later is never the opening again (call 112): she is here, and asks her question again', async () => {
    await says('Yes.');
    understand.answers.push(acts(['checking_line']));
    speak.replies.push("[friendly] Yes, I'm here. [curious] Would that be something you'd like?");
    await says('Hello. Hello.');
    expect(speak.briefs[0]).toMatch(/1\. Say you're here.*\n2\. Come back, briefly and in new words, to your question: whether the offer/s);
  });
});

describe('the call\'s own pack: its campaign, never antibiotics\' (B38, B40)', () => {
  // The test pack (pack-fixtures.ts): Acme Health, up to 30% off the first month, its own no to the product.
  beforeAll(() => {
    callPack = testPack();
  });
  afterAll(() => {
    callPack = knowledge;
  });

  it('her introduction, said by code: its own', async () => {
    expect(await says('Yes.')).toBe('This is Seri from Acme Health, calling about our offer of up to 30% off your first month. Would you like to hear more about it?');
  });

  it('speak and understand told its brand and offer', async () => {
    understand.answers.push(acts(['confirm_identity', 'asks:uncovered']));
    speak.replies.push('[friendly] Our specialists can tell you that. [curious] Would you like to hear more?');
    await says('Yes. Who is your CEO?');
    expect(speak.briefs[0]).toMatch(/\n2\. Say who you are - Seri from Acme Health - and that you're calling about our offer of up to 30% off their first month,/);
    expect(String(speak.messages[0][0].content)).toMatch(/^You are Seri, Acme Health's virtual assistant/);
    expect(understand.systems[0]).toMatch(/^You read what a caller just said on a sales phone call from Seri, the virtual assistant of Acme Health,/);
    expect(speak.briefs[0]).not.toMatch(/eDrugstore/);
  });

  it('the other products: its own', async () => {
    await says('Yes.');
    understand.answers.push(acts(['objection:dont_need_it']));
    speak.replies.push('[understanding] Fair enough. [curious] Would any of those help?');
    await says('I do not need it.');
    expect(speak.briefs[0]).toContain('Say we also have meal plans and coaching, and ask if any of those would help.');
  });
});

describe('questions', () => {
  it('an approved answer is said by code, the client\'s words exactly - then speak goes on', async () => {
    await says('Yes.');
    understand.answers.push(acts(['asks:price']));
    speak.replies.push('[curious] Would you like me to connect you with someone now?');
    const reply = await says('How much is it?');
    expect(reply).toBe('Prices depend on the medication and quantity. Would you like me to connect you with someone now?');
    expect(speak.briefs[0]).toContain('You have just said: "Prices depend on the medication and quantity." - don\'t say it again');
    // Speak reads the answer as already said - the lead's question answered, not standing open (calls 118-120).
    expect(speak.messages[0].slice(-3)).toEqual([
      { role: 'user', content: expect.stringContaining('How much is it?') },
      { role: 'assistant', content: 'Prices depend on the medication and quantity.' },
      { role: 'system', content: expect.any(String) },
    ]);
  });

  it('with nobody free the answer leads to a call back, never a person', async () => {
    who = 'nobody';
    await says('Yes.');
    understand.answers.push(acts(['backchannel']));
    await says('Okay.');
    understand.answers.push(acts(['asks:price']));
    await says('How much is it?');
    expect(speak.briefs[1]).toMatch(/Offer a call back.*\nNobody on our team is free right now/s);
  });
});

describe('the actions', () => {
  it('a yes, someone free: an offer to connect; a yes to it - put through, after her last line', async () => {
    await says('Yes.');
    understand.answers.push(acts(['interested']));
    speak.replies.push('[cheerfully] Great! [curious] Would you like me to connect you with someone now?');
    await says("Yes, I'm interested.");
    speak.replies.push('[cheerfully] Great, connecting you now.');
    await says('Yes.');
    await until(() => ended.length === 1, 'the transfer');
    expect(ended).toEqual([{ action: 'transfer_to_agent' }]);
  });

  it('a yes with nobody free: busy and when, never a transfer', async () => {
    who = 'nobody';
    await says('Yes.');
    understand.answers.push(acts(['interested']));
    await says("Yes, I'm interested.");
    expect(speak.briefs[0]).toMatch(/1\. Say plainly that everyone on our team is busy right now\.\n2\. Ask what time/);
    expect(ended).toEqual([]);
  });

  it('a call back: the time worked out by code and said back; "Yes." books it for that time - the call\'s own check agrees', async () => {
    who = 'nobody';
    await says('Yes.');
    understand.answers.push(acts(['wants_callback'], { time: { day: 'tomorrow', hour: 2, minute: null, ampm: null } }));
    speak.replies.push("[curious] So that's tomorrow at 2 PM your time?");
    await says('Call me tomorrow at two.');
    expect(speak.briefs[0]).toContain('"tomorrow at 2 PM your time"');
    speak.replies.push("[cheerfully] You're all set for tomorrow at 2 PM. [friendly] Have a great day!");
    await says('Yes.');
    await until(() => ended.length === 1, 'the booking');
    expect(ended).toEqual([{ action: 'book_callback', at: '2026-11-13T21:00:00.000Z', timeZone: 'America/Phoenix', reason: 'Asked for a call back.' }]);
  });

  it('a last line never asks: a question speak writes in it is not said, and the action is taken (call 95)', async () => {
    await says('Yes.');
    understand.answers.push(acts(['wants_link']));
    speak.replies.push("[friendly] The link is on its way. Anything else? [friendly] Have a great day!");
    const reply = await says('Just text me the link.');
    expect(reply).toBe('The link is on its way. Have a great day!');
    await until(() => ended.length === 1, 'the link');
    expect(ended).toEqual([{ action: 'send_link' }]);
  });

  it('two clear no\'s end the call - nothing more offered', async () => {
    await says('Yes.');
    speak.replies.push("[understanding] No problem. [curious] Is it more the timing, or just not something you need?");
    await says('No.');
    understand.answers.push(JSON.stringify({ acts: ['not_interested'], reason: 'closed', time: null }));
    speak.replies.push('[friendly] Thanks for your time, John. Have a great day.');
    await says("I just don't need it.");
    await until(() => ended.length === 1, 'the goodbye');
    expect(ended).toEqual([{ action: 'end_call', reason: 'not_interested' }]);
  });
});

describe('review fixes, 2026-11-22', () => {
  it('a sentence replaced by the specialist line: a "yes" to its question puts them through (M2)', async () => {
    await says('Yes.');
    understand.answers.push(acts(['asks:shipping']));
    speak.replies.push("[friendly] It's about 40 dollars a box. [curious] Would you like to hear more?");
    const reply = await says('How long does shipping take?');
    expect(reply).toContain(SPECIALIST_LINE);
    await says('Yes.');
    await until(() => ended.length === 1, 'the transfer');
    expect(ended).toEqual([{ action: 'transfer_to_agent' }]);
  });

  it('the time said back, talked over after most of it but before the time: a "yes" books nothing (M4)', async () => {
    who = 'nobody';
    await says('Yes.');
    understand.answers.push(acts(['wants_callback'], { time: { day: 'tomorrow', hour: 2, minute: null, ampm: null } }));
    speak.replies.push('[curious] Okay, so just to be sure, that would be tomorrow at 2 PM your time?');
    await says('Call me tomorrow at two.');
    conversation.interrupted('Okay, so just to be sure, that would be tomorrow');
    // The yes to a time they never heard: she says it again - not booked, not back to the offer.
    speak.replies.push("[curious] So that's tomorrow at 2 PM your time?");
    await says('Yes.');
    await new Promise((r) => setTimeout(r, 20));
    expect(ended).toEqual([]);
    expect(speak.briefs[1]).toContain('"tomorrow at 2 PM your time"');
    // Heard this time: the yes books it.
    speak.replies.push("[cheerfully] You're all set. [friendly] Have a great day!");
    await says('Yes.');
    await until(() => ended.length === 1, 'the booking');
    expect(ended).toEqual([{ action: 'book_callback', at: '2026-11-13T21:00:00.000Z', timeZone: 'America/Phoenix', reason: 'Asked for a call back.' }]);
    expect(logged.some((l) => l.event === 'ai_policy.guard')).toBe(false);
  });

  it('the time said back, cut off at its first words: a "yes" still has her say the time, not her question before it (M4)', async () => {
    who = 'nobody';
    await says('Yes.');
    understand.answers.push(acts(['wants_callback'], { time: { day: 'tomorrow', hour: 2, minute: null, ampm: null } }));
    speak.replies.push("[curious] So that's tomorrow at 2 PM your time?");
    await says('Call me tomorrow at two.');
    conversation.interrupted('So that');
    await says('Yes.');
    expect(ended).toEqual([]);
    expect(speak.briefs[1]).toContain('"tomorrow at 2 PM your time"');
  });

  it('the retry after a refused action reads who is there from the lead\'s last turn, not nobody (M3)', () => {
    const brain = new Brain(
      { callId: 7, knowledge, lead: { firstName: 'John', phone: '+14805551234' }, now: () => NOW, hours: DEFAULT_CALL_HOURS, callbackNumber: '+14804708259' },
      { understand, speak }
    );
    const read = (brain as unknown as { readHistory: (m: { role: string; content: string }[]) => { who: WhoIsThere } }).readHistory.bind(brain);
    const history = [
      { role: 'assistant', content: 'Hi, is this John?' },
      { role: 'user', content: '[Who is there: someone free] Yes.' },
      { role: 'assistant', content: 'Great, connecting you now.' },
      { role: 'tool', content: 'Refused.' },
    ];
    expect(read(history).who).toBe('free');
  });
});

describe('after an action the call refused (F37, call 1752)', () => {
  const NOT_AGREED_NOTE = 'Not booked: they have not agreed this time with you.';
  // A call to us: every detail taken, the time said back and agreed - and the booking refused by the call's check.
  const agreed = (): CallState => {
    const s = startIntake({ firstName: 'Ben', email: 'ben@example.com' });
    s.intake!.name = 'done';
    s.intake!.timeAgreed = true;
    s.callback.proposed = '2026-11-13T21:00:00.000Z';
    s.open = null;
    return s;
  };
  const refusedHistory = [
    { role: 'assistant', content: 'Thanks for calling eDrugstore, this is Seri.' },
    { role: 'user', content: '[Who is there: nobody] Yes.' },
    { role: 'assistant', content: 'Thanks, Ben. Goodbye!', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'book_callback', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: NOT_AGREED_NOTE },
  ];
  const intakeBrain = (state: CallState) => {
    const brain = new Brain(
      { callId: 9, knowledge, lead: { firstName: 'Ben', phone: '+14805551234' }, now: () => NOW, hours: DEFAULT_CALL_HOURS, callbackNumber: '+14804708259', mode: 'intake', greeting: 'Thanks for calling eDrugstore, this is Seri.' },
      { understand, speak }
    );
    (brain as unknown as { state: CallState }).state = state;
    return brain;
  };
  async function replyTo(brain: Brain, history: unknown[]): Promise<{ type: string; text?: string }[]> {
    const events: { type: string; text?: string }[] = [];
    for await (const e of brain.reply(history as Parameters<Brain['reply']>[0], new AbortController().signal)) events.push(e as { type: string; text?: string });
    return events;
  }

  it('a refused booking with nothing else to say: never silence - the time said back to confirm, agreed afresh', async () => {
    const brain = intakeBrain(agreed());
    speak.replies.push("[curious] So that's tomorrow at 2 PM your time?");
    const events = await replyTo(brain, refusedHistory);
    expect(events.some((e) => e.type === 'quiet')).toBe(false);
    expect(events.filter((e) => e.type === 'text').map((e) => e.text).join('')).toContain("So that's tomorrow at 2 PM your time?");
    expect(speak.briefs.at(-1)).toContain('exactly these words for the time: "tomorrow at 2 PM your time"');
    expect(events.some((e) => e.type === 'tool')).toBe(false);
    expect(logged.find((l) => l.event === 'ai_brain.turn')?.fields).toMatchObject({ understood: 'refused', moves: 'confirm_time', action: null });
  });

  it('the lead\'s words after a refusal are a turn of their own, understood - not the refusal again', async () => {
    const brain = intakeBrain(agreed());
    const read = (brain as unknown as { readHistory: (m: unknown[]) => { refused: string | null; said: string } }).readHistory.bind(brain);
    expect(read(refusedHistory).refused).toBe('book_callback');
    expect(read([...refusedHistory, { role: 'user', content: '[Who is there: nobody] Yes.' }])).toMatchObject({ refused: null, said: 'Yes.' });
  });
});

describe('at most one question, the last thing she says (F42, call 1754)', () => {
  it('words after her question are never said or kept - a yes or no answers the one question she asked', async () => {
    await says('Yes.');
    understand.answers.push(acts(['asks:shipping']));
    speak.replies.push('[friendly] It ships in a few days. [curious] Would you like the link? Do you have any other questions for me?');
    // The approved shipping answer is said by code first; her own words follow it.
    const said = await says('How long does shipping take?');
    expect(said.endsWith('It ships in a few days. Would you like the link?')).toBe(true);
    expect(said).not.toContain('other questions');
    expect(logged.some((l) => l.event === 'ai_brain.after_question')).toBe(true);
  });

  it('cut inside a piece of her words, too - and nothing noted when only her question was written', async () => {
    await says('Yes.');
    understand.answers.push(acts(['asks:shipping']));
    speak.replies.push('[curious] Would you like the link?Anything else?');
    const first = await says('How long does shipping take?');
    expect(first.endsWith('Would you like the link?')).toBe(true);
    expect(first).not.toContain('Anything else');
    logged.length = 0;
    understand.answers.push(acts(['asks:shipping']));
    speak.replies.push('[curious] Shall I text it to you?');
    expect((await says('And the price?')).endsWith('Shall I text it to you?')).toBe(true);
    expect(logged.some((l) => l.event === 'ai_brain.after_question')).toBe(false);
  });
});

describe('what the lead heard', () => {
  it('an offer cut off when the lead talked over her was never made - it may be made again', async () => {
    await says('Yes.');
    understand.answers.push(acts(['asks:uncovered']));
    speak.replies.push("[friendly] That's one for our specialists. [curious] Would you like me to connect you with someone now?");
    await says('Who is your CEO?');
    conversation.interrupted("That's one for our specialists.");
    understand.answers.push(acts(['asks:price']));
    await says('How much is it?');
    // The person was never offered: her open question is still the offer itself, not "connect you now?".
    expect(speak.briefs[1]).toContain('to your question: whether the offer is something they would be interested in');
    expect(speak.briefs[1]).not.toContain('whether they would like you to connect them');
  });

  it('the opening talked over is still said - never again (call 114: three times)', async () => {
    await says('Yes.');
    conversation.interrupted('This is Seri from eDrugstore, calling about our offer of up to 25% off your first order. Would you like');
    understand.answers.push(acts(['asks:shipping']));
    await says('Wait. How long does shipping take?');
    expect(speak.briefs[0]).not.toContain('Say who you are');
    understand.answers.push(JSON.stringify({ acts: ['not_interested'], reason: 'closed', time: null }));
    await says('I am not interested.');
    expect(speak.briefs[1]).toContain('Ask, alone and kindly');
  });

  it('a question cut off near its end, and answered, counts as asked (call 114)', async () => {
    await says('Yes.');
    understand.answers.push(JSON.stringify({ acts: ['not_interested'], reason: null, time: null }));
    speak.replies.push('[understanding] Totally fair, John. [curious] Is it more about the timing, or just not something you need right now?');
    await says("I'm not interested.");
    conversation.interrupted('Totally fair, John. Is it more about the timing, or just');
    understand.answers.push(JSON.stringify({ acts: ['not_interested'], reason: 'closed', time: null }));
    speak.replies.push('[friendly] Thanks for your time. Goodbye.');
    await says("I just don't need it.");
    await until(() => ended.length === 1, 'the goodbye');
    // The why was asked: this is the second no, the end - not the why again.
    expect(ended).toEqual([{ action: 'end_call', reason: 'not_interested' }]);
  });

  it('a voicemail greeting: nothing said - the beep decides', async () => {
    understand.answers.push(acts(['machine']));
    conversation.heard('Hi, you have reached John, please leave a message after the tone.');
    await until(() => logged.some((l) => l.event === 'ai_relay.reply'), 'the reply');
    // Nothing said on purpose - not warned as an empty reply (review R9).
    expect(logged.some((l) => l.event === 'ai_relay.empty_reply')).toBe(false);
    expect(speak.briefs).toEqual([]);
    expect(sent.filter((m) => m.type === 'text' && m.token)).toEqual([]);
  });
});

describe('understanding started while the lead still speaks (A33)', () => {
  const opened = async () => {
    await says('Yes.');
  };
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('the same words when they finish: the early answer is used - OpenAI asked once', async () => {
    await opened();
    understand.answers.push(acts(['asks:price']));
    conversation.partial('How much');
    conversation.partial('How much is it?');
    await pause(PREFETCH_SETTLE_MS + 30);
    expect(understand.asked).toHaveLength(1);
    const reply = await says('How much is it?');
    expect(reply).toMatch(/^Prices depend on the medication and quantity\./);
    expect(understand.asked).toHaveLength(1);
    const turn = logged.find((l) => l.event === 'ai_brain.turn' && (l.fields as { understood: string }).understood === 'early')?.fields as Record<string, number>;
    expect(turn).toBeDefined();
    // Measured, never the words: two partials, the last one before the final words, understanding already running.
    expect(turn.partials).toBe(2);
    expect(turn.lastPartialMs).toBeGreaterThanOrEqual(PREFETCH_SETTLE_MS);
    expect(turn.headStartMs).toBeGreaterThanOrEqual(20);
    expect(turn.headStartMs).toBeLessThan(turn.lastPartialMs);
  });

  it('other words when they finish: asked again on the final words - the early answer never used', async () => {
    await opened();
    understand.answers.push(acts(['asks:price']), acts(['asks:shipping']));
    conversation.partial('How much');
    await pause(PREFETCH_SETTLE_MS + 30);
    const reply = await says('How long does shipping take?');
    expect(reply).toMatch(/^Free USPS shipping/);
    expect(understand.asked).toHaveLength(2);
    const turn = logged.filter((l) => l.event === 'ai_brain.turn').pop()?.fields as Record<string, unknown>;
    expect(turn).toMatchObject({ understood: 'openai', partials: 1, headStartMs: null });
  });

  it('words still changing: nothing asked until they settle', async () => {
    await opened();
    conversation.partial('How');
    await pause(PREFETCH_SETTLE_MS / 2);
    conversation.partial('How much');
    await pause(PREFETCH_SETTLE_MS / 2);
    expect(understand.asked).toHaveLength(0);
  });

  it('the lead hanging up while it still runs: stopped with the reply - nothing decided, kept or carried out after the call closed (review H5)', async () => {
    await opened();
    understand.slowMs = 150;
    understand.answers.push(acts(['wants_link']));
    conversation.partial('Just text me the link');
    await pause(PREFETCH_SETTLE_MS + 20);
    const turnsBefore = logged.filter((l) => l.event === 'ai_brain.turn').length;
    conversation.heard('Just text me the link');
    await pause(10);
    conversation.close();
    await pause(250);
    expect(ended).toEqual([]);
    expect(kept.some((k) => k.who === 'action')).toBe(false);
    expect(logged.filter((l) => l.event === 'ai_brain.turn')).toHaveLength(turnsBefore);
  });

  it('a bare yes or no starts nothing - it needs no OpenAI', async () => {
    await opened();
    conversation.partial('Yes.');
    await pause(PREFETCH_SETTLE_MS + 30);
    expect(understand.asked).toHaveLength(0);
  });
});

describe('the call closing while she thinks', () => {
  it('is not OpenAI failing - nothing logged as a failure, no fallback (A34 call 117: the voicemail took the call)', async () => {
    understand.hang = true;
    conversation.heard('Hi, you have reached John. At the tone, please record your message.');
    await new Promise((r) => setTimeout(r, 20));
    conversation.close();
    await new Promise((r) => setTimeout(r, 20));
    expect(logged.some((l) => l.event === 'ai_relay.model_failed')).toBe(false);
    expect(ended).toEqual([]);
  });
});

describe('when OpenAI fails', () => {
  it('the understand step failing: the fallback - a goodbye and a call back (A12, B51)', async () => {
    await says('Yes.');
    understand.answers.push(new Error('OpenAI 500'));
    conversation.heard('How much is it?');
    await until(() => ended.length === 1, 'the fallback');
    expect(ended).toEqual([{ action: 'fallback', why: 'model_failed' }]);
  });

  it('an answer it cannot read: she asks them to say it again', async () => {
    await says('Yes.');
    understand.answers.push('{"acts":["asks:pets"]}');
    await says('Do you sell dog food?');
    expect(speak.briefs[0]).toContain("1. Say you didn't catch that, and ask them to say it again.");
    expect(logged.some((l) => l.event === 'ai_brain.unreadable')).toBe(true);
  });
});

describe('what is kept of each reply (A31)', () => {
  it('a record per reply, never a word said: how it was understood, the acts, the moves, the record before and after', async () => {
    const records: unknown[] = [];
    const brain = new Brain(
      { callId: 8, knowledge, lead: { firstName: 'John', phone: '+14805551234' }, now: () => NOW, hours: DEFAULT_CALL_HOURS, callbackNumber: '+14804708259', keep: (r) => records.push(r) },
      { understand, speak }
    );
    const events: unknown[] = [];
    for await (const e of brain.reply([{ role: 'system', content: 'x' }, { role: 'assistant', content: 'Hi, is this John?' }, { role: 'user', content: '[Who is there: someone free] Yes.' }], new AbortController().signal)) events.push(e);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ version: 1, understood: 'fast', acts: ['confirm_identity'], moves: [{ move: 'opening' }], record: { stage: 'greeting' }, decided: { stage: 'talking', open: 'interest' } });
  });

  it('picked back up: from the last record - the reply after it heard when her turn followed', () => {
    const record = { version: 1, understood: 'fast', acts: [], moves: [{ move: 'opening' }], record: startState(), decided: { ...startState(), stage: 'talking', open: 'interest' } };
    expect(recordFromTurns([])).toBeNull();
    expect(recordFromTurns([{ who: 'lead', text: 'Yes.' }, { who: 'system', text: RECORD_NOTE, data: record }])).toEqual(startState());
    expect(recordFromTurns([{ who: 'system', text: RECORD_NOTE, data: record }, { who: 'seri', text: 'This is Seri.' }])).toEqual(record.decided);
    expect(recordFromTurns([{ who: 'system', text: RECORD_NOTE, data: { ...record, version: 99 } }, { who: 'seri', text: 'x' }])).toBeNull();
    // Kept with the reply already said: an offer counted once, not again.
    const offered = { ...startState(), stage: 'talking' as const, offers: { ...startState().offers, connect: { made: 1, answer: 'none' as const } } };
    const kept = { ...record, moves: [{ move: 'offer', kind: 'connect' }], decided: offered };
    expect(recordFromTurns([{ who: 'system', text: RECORD_NOTE, data: kept }, { who: 'seri', text: 'Shall I connect you?' }])?.offers.connect.made).toBe(1);
  });

  it('picked back up: "One moment..." or "are you still there?" is not her reply, nor one Twilio said nothing of (review M8)', () => {
    const record = { version: 1, understood: 'fast', acts: [], moves: [{ move: 'opening' }], record: startState(), decided: { ...startState(), stage: 'talking', open: 'interest' } };
    const at = { who: 'system' as const, text: RECORD_NOTE, data: record };
    expect(recordFromTurns([at, { who: 'seri', text: 'One moment...' }])).toEqual(startState());
    expect(recordFromTurns([at, { who: 'seri', text: 'Hello, are you still there?' }])).toEqual(startState());
    expect(recordFromTurns([at, { who: 'seri', text: 'This is Seri.' }, { who: 'system', text: 'Cut off. Heard: ""' }])).toEqual(startState());
    // Heard in part: said.
    expect(recordFromTurns([at, { who: 'seri', text: 'This is Seri.' }, { who: 'system', text: 'Cut off. Heard: "This is"' }])).toEqual(record.decided);
    // "One moment..." first, then the reply: said.
    expect(recordFromTurns([at, { who: 'seri', text: 'One moment...' }, { who: 'seri', text: 'This is Seri.' }])).toEqual(record.decided);
  });

  it('a sentence replaced by the specialist line: its question is what was asked - an answer before it kept (review M2)', () => {
    const answer: Move = { move: 'answer', id: 'price', text: 'Prices depend on the medication and quantity.', again: false };
    const ending: Move = { move: 'end', handoff: { action: 'end_call', reason: 'other' } };
    expect(saidWithSpecialistLine([answer, { move: 'anything_else' }, ending], 'free')).toEqual([answer, { move: 'specialist', again: false }, { move: 'offer', kind: 'connect' }]);
    expect(saidWithSpecialistLine([answer], 'nobody')).toEqual([answer, { move: 'specialist', again: false }, { move: 'busy' }, { move: 'ask_time', day: null }]);
  });
});

describe('a call to us: what she hears kept as it is said (F13, F14)', () => {
  const greeting = intakeGreeting('eDrugstore', { firstName: null });
  let details: HeardDetail[];
  let call: Conversation;
  beforeEach(() => {
    details = [];
    // Hers because nobody was free; someone coming free is F21's offer, below.
    who = 'nobody';
    const intake = new Brain(
      { callId: 8, knowledge, lead: { firstName: null, phone: '+14805551234' }, now: () => NOW, hours: DEFAULT_CALL_HOURS, callbackNumber: '+14804708259', mode: 'intake', greeting },
      { understand, speak }
    );
    call = new Conversation(
      { callId: 8, greeting, hours: DEFAULT_CALL_HOURS, stopLine: ANTIBIOTICS_LINES.optOutBody, optOutWords: ANTIBIOTICS_LINES.optOutWords, offerPercentage: knowledge.campaign.offerPercentage },
      {
        model: intake,
        whoIsThere: async () => who,
        keep: (turn) => kept.push(turn),
        ended: (handoff) => ended.push(handoff),
        send: (message) => sent.push(JSON.parse(message)),
        heard: (detail) => details.push(detail),
        now: () => NOW,
        timers: new FakeClock(),
      }
    );
    call.start();
  });

  async function tells(words: string): Promise<string> {
    const before = hers().length;
    call.heard(words);
    await until(() => hers().length > before || call.isOver, 'her reply');
    await new Promise((r) => setTimeout(r, 5));
    return hers()[before] ?? '';
  }

  it('a name given: kept before her reply, then the email asked - understand and speak told it is a call to us', async () => {
    understand.answers.push(JSON.stringify({ acts: ['gives_name'], reason: null, time: null, name: { first: 'Ben', last: 'Cole' }, email: null, number: null }));
    speak.replies.push("[friendly] Thanks, Ben. [curious] What's the best email to reach you?");
    expect(await tells('Ben Cole.')).toBe("Thanks, Ben. What's the best email to reach you?");
    expect(details).toEqual([
      { field: 'first_name', value: 'Ben', confirmed: false },
      { field: 'last_name', value: 'Cole', confirmed: false },
    ]);
    expect(understand.systems[0]).toContain('## On this call');
    expect(String(speak.messages[0][0].content)).toContain('the caller - the lead, below - made to eDrugstore');
    expect(speak.briefs[0]).toContain('Ask for the best email to reach them - the question is the last thing you say.');
  });

  it('an email spelled: kept as heard, read back; a yes keeps it confirmed, with no OpenAI', async () => {
    understand.answers.push(JSON.stringify({ acts: ['gives_name'], reason: null, time: null, name: { first: 'Ben', last: null }, email: null, number: null }));
    await tells('Ben.');
    understand.answers.push(JSON.stringify({ acts: ['gives_email'], reason: null, time: null, name: null, email: 'ben at example dot com', number: null }));
    const briefs = speak.briefs.length;
    // Read back by code (F32): exactly the email kept - speak never asked to word it.
    expect(await tells('Ben at example dot com.')).toBe('Let me read that back: b e n at example dot com. Is that right?');
    expect(speak.briefs.length).toBe(briefs);
    const asked = understand.asked.length;
    speak.replies.push("[friendly] Got it. [curious] When's a good time for us to call you back?");
    await tells('Yes.');
    expect(understand.asked.length).toBe(asked);
    expect(details.filter((d) => d.field === 'email')).toEqual([
      { field: 'email', value: 'ben@example.com', confirmed: false },
      { field: 'email', value: 'ben@example.com', confirmed: true },
    ]);
  });

  it('a part corrected after the read-back (F32): the whole email as corrected, read back again by code - a yes confirms that one', async () => {
    understand.answers.push(JSON.stringify({ acts: ['gives_name'], reason: null, time: null, name: { first: 'Ben', last: null }, email: null, number: null }));
    await tells('Ben.');
    understand.answers.push(JSON.stringify({ acts: ['gives_email'], reason: null, time: null, name: null, email: 'ben at gmail dot month', number: null }));
    expect(await tells('Ben at gmail dot month.')).toBe('Let me read that back: b e n at gmail dot month. Is that right?');
    understand.answers.push(JSON.stringify({ acts: ['gives_email'], reason: null, time: null, name: null, email: 'ben@gmail.com', number: null }));
    expect(await tells('Dot com.')).toBe('Let me read that back: b e n at gmail dot com. Is that right?');
    speak.replies.push("[friendly] Got it. [curious] When's a good time for us to call you back?");
    await tells('Yes.');
    expect(details.filter((d) => d.field === 'email')).toEqual([
      { field: 'email', value: 'ben@gmail.month', confirmed: false },
      { field: 'email', value: 'ben@gmail.com', confirmed: false },
      { field: 'email', value: 'ben@gmail.com', confirmed: true },
    ]);
  });

  it('part of an email while they give it: nothing said - the rest, said next, read with it as one (F46, call 1764)', async () => {
    understand.answers.push(JSON.stringify({ acts: ['gives_name'], reason: null, time: null, name: { first: 'Ben', last: null }, email: null, number: null }));
    speak.replies.push("[friendly] Thanks, Ben. [curious] What's the best email to reach you?");
    await tells('Ben.');
    understand.answers.push(JSON.stringify({ acts: ['gives_email'], reason: null, time: null, name: null, email: 'b e n c o l e', number: null }));
    const before = hers().length;
    const asked = understand.asked.length;
    call.heard("It's b e n c o l e.");
    await until(() => understand.asked.length > asked, 'the part understood');
    await new Promise((r) => setTimeout(r, 20));
    expect(hers().length).toBe(before);
    expect(details.filter((d) => d.field === 'email')).toEqual([]);
    understand.answers.push(JSON.stringify({ acts: ['gives_email'], reason: null, time: null, name: null, email: 'bencole11@gmail.com', number: null }));
    expect(await tells('one one at gmail dot com.')).toBe('Let me read that back: b e n c o l e 1 1 at gmail dot com. Is that right?');
    // Both parts reached the understand step as one turn.
    expect(understand.asked.at(-1)).toContain("It's b e n c o l e.");
    expect(understand.asked.at(-1)).toContain('one one at gmail dot com.');
  });

  it('a name taken on the call counts as said once she has said it - not in every reply (F43, call 1755)', async () => {
    understand.answers.push(JSON.stringify({ acts: ['gives_name'], reason: null, time: null, name: { first: 'Ben', last: null }, email: null, number: null }));
    speak.replies.push("[friendly] Thanks, Ben. [curious] What's the best email to reach you?");
    await tells('Ben.');
    expect(speak.briefs.at(-1)).not.toContain('You have already said their name');
    understand.answers.push(JSON.stringify({ acts: ['declines'], reason: null, time: null, name: null, email: null, number: null }));
    speak.replies.push("[curious] When's a good time for us to call you back?");
    await tells("I'd rather not.");
    expect(speak.briefs.at(-1)).toContain("You have already said their name on this call: don't say it again.");
  });

});
