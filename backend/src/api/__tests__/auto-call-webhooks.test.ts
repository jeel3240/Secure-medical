/**
 * The automated call's webhooks - T12, AUTO-CALLS.md. The database is
 * replaced; what is under test is who may reach them, what the lead hears, and
 * what each is saved as. The SQL is proved by scripts/auto-calls-live-check.ts.
 */
import request from 'supertest';
import twilio from 'twilio';
import { DROPPED_CALLBACK_NOTE, NOBODY_TOOK_GOODBYE, NO_SCRIPT_GOODBYE, TRANSFER_MISSED_NOTE } from '../../ai/after';
import { ANTIBIOTICS_LINES } from '../../core/call-script-fixtures';
import type { CallLines } from '../../core/call-script';
import * as logModule from '../../lib/log';
import type { TwilioSettings } from '../../twilio-settings';
import { buildApp } from './helpers';

const linkAutomatedCall = jest.fn<Promise<boolean>, [number, string]>();
const seriCallToUs = jest.fn<Promise<{ back: boolean } | null>, [number, string]>();
const handListCallToSeri = jest.fn<Promise<boolean>, [number, unknown, string]>();
const seriComesBack = jest.fn<Promise<boolean>, [number, unknown]>();
const isCallBack = jest.fn<Promise<boolean>, [number]>();
const callBackPerson = jest.fn<Promise<{ firstName: string | null; phone: string | null; calledAt: Date } | null>, [number]>();
type ActArgs = Parameters<typeof import('../../db/auto-calls').actOnVerdict>;
type Acted = Awaited<ReturnType<typeof import('../../db/auto-calls').actOnVerdict>>;
const actOnVerdict = jest.fn<Promise<Acted>, ActArgs>();
const takenByVerdict = jest.fn<Promise<boolean>, [number]>();
const settleAutomatedCall = jest.fn();
type Context = Awaited<ReturnType<typeof import('../../db/auto-calls').transferContext>>;
const transferContext = jest.fn<Promise<Context>, [number]>();
type Taken = Awaited<ReturnType<typeof import('../../db/auto-calls').takeTransfer>>;
const takeTransfer = jest.fn<Promise<Taken>, [number, number]>();
const missTransfer = jest.fn();
type KeepResultArgs = Parameters<typeof import('../../db/auto-calls').keepCallResult>;
const keepCallResult = jest.fn<Promise<{ saved: boolean; leadId: number | null; takenByVerdict: boolean; callbackId: number | null }>, KeepResultArgs>();
const holdCall = jest.fn<Promise<boolean>, unknown[]>();
type ListKept = Awaited<ReturnType<typeof import('../../db/auto-calls').listCallResult>>;
const listCallResult = jest.fn<Promise<ListKept>, unknown[]>();
type Speech = Awaited<ReturnType<typeof import('../../db/list-calls').listCallSpeech>>;
const listCallSpeech = jest.fn<Promise<Speech>, unknown[]>();
jest.mock('../../db/list-calls', () => ({ listCallSpeech: (...a: unknown[]) => listCallSpeech(...a) }));
const sendFormText = jest.fn<Promise<unknown>, unknown[]>();
jest.mock('../../db/list-texts', () => ({ sendFormText: (...a: unknown[]) => sendFormText(...a) }));
type ListVerdict = import('../../core/list-lines').ListVerdict;
const listCallVerdict = jest.fn<Promise<ListVerdict>, [number]>();
/** A list customer's call's words (C15): set by the list calls' tests - every other call is a lead's. */
const LIST_SPEECH: NonNullable<Speech> = {
  listCustomerId: 9,
  callerName: 'Test caller',
  firstName: 'Cleo',
  product: null,
  lastTry: false,
  lines: {
    message: 'Hi {first_name}, this is {caller_name} about your {product} order.',
    ask: 'Press 1 to talk to someone now. Press 2 for an SMS link.',
    formSent: 'Thank you, {first_name}. We have sent you a text with the link. Goodbye.',
    voicemail: '{caller_name} calling back {next_call}.',
    lastVoicemail: '{caller_name} here. Have a good day.',
    goodbye: 'Thank you for your time. Goodbye.',
    formText: 'Update here: {link}',
  },
};
type HoldState = Awaited<ReturnType<typeof import('../../db/auto-calls').holdState>>;
const holdState = jest.fn<Promise<HoldState>, unknown[]>();
jest.mock('../../db/auto-calls', () => ({
  linkAutomatedCall: (...a: [number, string]) => linkAutomatedCall(...a),
  seriCallToUs: (...a: [number, string]) => seriCallToUs(...a),
  handListCallToSeri: (...a: [number, unknown, string]) => handListCallToSeri(...a),
  seriComesBack: (...a: [number, unknown]) => seriComesBack(...a),
  isCallBack: (callId: number) => isCallBack(callId),
  callBackPerson: (callId: number) => callBackPerson(callId),
  keepCallResult: (...a: KeepResultArgs) => keepCallResult(...a),
  actOnVerdict: (...a: ActArgs) => actOnVerdict(...a),
  takenByVerdict: (callId: number) => takenByVerdict(callId),
  settleAutomatedCall: (...a: unknown[]) => settleAutomatedCall(...a),
  transferContext: (callId: number) => transferContext(callId),
  takeTransfer: (callId: number, agentId: number) => takeTransfer(callId, agentId),
  transferTakenBy: (callId: number) => transferTakenBy(callId),
  missTransfer: (...a: unknown[]) => missTransfer(...a),
  holdCall: (...a: unknown[]) => holdCall(...a),
  holdState: (...a: unknown[]) => holdState(...a),
  listCallResult: (...a: unknown[]) => listCallResult(...a),
  listCallVerdict: (callId: number) => listCallVerdict(callId),
}));
type Handoff = import('../../ai/actions').Handoff;
const recordedHandoff = jest.fn<Promise<Handoff | null>, [unknown, number]>();
const endAiCall = jest.fn<Promise<boolean>, [unknown, number, Handoff]>();
jest.mock('../../ai/relay-store', () => ({
  recordedHandoff: (...a: [unknown, number]) => recordedHandoff(...a),
  endAiCall: (...a: [unknown, number, Handoff]) => endAiCall(...a),
}));
type Rings = Awaited<ReturnType<typeof import('../../integrations/twilio-calls').transferRings>>;
const transferRings = jest.fn<Promise<Rings>, unknown[]>();
const replaceCall = jest.fn<Promise<boolean>, [TwilioSettings, string, string]>();
jest.mock('../../integrations/twilio-calls', () => ({
  transferRings: (...a: unknown[]) => transferRings(...a),
  replaceCall: (...a: [TwilioSettings, string, string]) => replaceCall(...a),
}));
const freePeople = jest.fn<Promise<number[]>, unknown[]>();
const switchOffAfterMissedRing = jest.fn<Promise<boolean>, unknown[]>();
const someoneOnOrJustOffCall = jest.fn<Promise<boolean>, unknown[]>();
jest.mock('../../db/presence', () => ({
  freePeople: (...a: unknown[]) => freePeople(...a),
  switchOffAfterMissedRing: (...a: unknown[]) => switchOffAfterMissedRing(...a),
  someoneOnOrJustOffCall: (...a: unknown[]) => someoneOnOrJustOffCall(...a),
}));
const loadCallLines = jest.fn<Promise<CallLines | null>, unknown[]>();
const readRingSeconds = jest.fn<Promise<number>, unknown[]>();
const readHoldMaxSeconds = jest.fn<Promise<number>, unknown[]>();
const readOfferRingSeconds = jest.fn<Promise<number>, unknown[]>();
type Hours = Awaited<ReturnType<typeof import('../../db/call-script').readCallHours>>;
const readCallHours = jest.fn<Promise<Hours>, unknown[]>();
jest.mock('../../db/call-script', () => ({
  readCallHours: (...a: unknown[]) => readCallHours(...a),
  loadCallLines: (...a: unknown[]) => loadCallLines(...a),
  readRingSeconds: (...a: unknown[]) => readRingSeconds(...a),
  readHoldMaxSeconds: (...a: unknown[]) => readHoldMaxSeconds(...a),
  readOfferRingSeconds: (...a: unknown[]) => readOfferRingSeconds(...a),
}));
const someoneComing = jest.fn<Promise<boolean>, unknown[]>();
type Live = Awaited<ReturnType<typeof import('../../db/hold-offers').liveOffer>>;
const liveOffer = jest.fn<Promise<Live>, unknown[]>();
const endOffer = jest.fn<Promise<number | null>, unknown[]>();
jest.mock('../../db/hold-offers', () => ({
  someoneComing: (...a: unknown[]) => someoneComing(...a),
  liveOffer: (...a: unknown[]) => liveOffer(...a),
  endOffer: (...a: unknown[]) => endOffer(...a),
}));
const finishCall = jest.fn();
const recordAnsweredBy = jest.fn();
const incomingTakenBy = jest.fn<Promise<number | null>, [string]>();
const incomingCallOf = jest.fn<Promise<{ callId: number; agentId: number | null } | null>, [string]>();
jest.mock('../../db/calls', () => ({
  finishCall: (...a: unknown[]) => finishCall(...a),
  recordAnsweredBy: (...a: unknown[]) => recordAnsweredBy(...a),
  incomingTakenBy: (callSid: string) => incomingTakenBy(callSid),
  incomingCallOf: (callSid: string) => incomingCallOf(callSid),
}));
const sendMissedCallText = jest.fn();
const sendCallLinkText = jest.fn<Promise<boolean>, [number, number]>();
jest.mock('../../db/lead-texts', () => ({
  sendMissedCallText: (...a: unknown[]) => sendMissedCallText(...a),
  sendCallLinkText: (leadId: number, callId: number) => sendCallLinkText(leadId, callId),
}));
const poolQuery = jest.fn(async (_sql: string, _values?: unknown[]): Promise<{ rows: unknown[]; rowCount: number }> => ({ rows: [], rowCount: 1 }));
jest.mock('../../db/pool', () => ({ pool: { query: (...a: [string, unknown[]?]) => poolQuery(...a) } }));

const SETTINGS: TwilioSettings = {
  accountSid: `AC${'1'.repeat(32)}`,
  authToken: 'f'.repeat(32),
  apiKey: `SK${'2'.repeat(32)}`,
  apiSecret: 'S'.repeat(32),
  twimlAppSid: `AP${'3'.repeat(32)}`,
  callerId: '+14805308582',
  publicUrl: 'https://calls.example.com',
  identityPrefix: 'dev-',
};
const ANSWER = '/api/webhooks/twilio/auto/answer?call=42';
/** Where Seri's part of the call ends (A14) - every "yes" is hers since B54. */
const AI_AFTER = '/api/webhooks/twilio/auto/ai-after?call=42';
/** Seri ended her part with a transfer: the lead said yes, and is put through. */
const SAID_YES = {
  CallSid: 'CA900',
  CallStatus: 'in-progress',
  SessionStatus: 'ended',
  SessionId: 'VX1',
  HandoffData: JSON.stringify({ action: 'transfer_to_agent' }),
};
const PICKED_UP = { CallSid: 'CA900', CallStatus: 'in-progress' };

/** Posts form fields the way Twilio does, signed against the full address - query string included. */
function fromTwilio(app: string, path: string, params: Record<string, string>, signWith = SETTINGS.authToken) {
  const signature = twilio.getExpectedTwilioSignature(signWith, SETTINGS.publicUrl + path, params);
  return request(app).post(path).type('form').set('X-Twilio-Signature', signature).send(params);
}
const on = () => buildApp({ twilio: SETTINGS, autoCalls: true });

/** Lets what a webhook does after Twilio has its answer finish - the link text, switches turned off. */
const afterResponse = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};
afterEach(afterResponse);

const transferTakenBy = jest.fn<Promise<number | null>, [number]>();

beforeEach(() => {
  linkAutomatedCall.mockReset().mockResolvedValue(true);
  seriCallToUs.mockReset().mockResolvedValue({ back: false });
  handListCallToSeri.mockReset().mockResolvedValue(false);
  seriComesBack.mockReset().mockResolvedValue(false);
  isCallBack.mockReset().mockResolvedValue(false);
  callBackPerson.mockReset().mockResolvedValue(null);
  incomingTakenBy.mockReset().mockResolvedValue(null);
  incomingCallOf.mockReset().mockResolvedValue({ callId: 51, agentId: null });
  transferTakenBy.mockReset().mockResolvedValue(16);
  keepCallResult.mockReset().mockResolvedValue({ saved: true, leadId: 7, takenByVerdict: false, callbackId: null });
  // Every day, all day: a call back's time is the relay's to check, not this test's.
  readCallHours.mockReset().mockResolvedValue({
    startMinute: 0,
    endMinute: 24 * 60,
    timeZone: 'America/Phoenix',
    days: new Set(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const),
    waitMinutes: 60,
  });
  recordedHandoff.mockReset().mockResolvedValue(null);
  endAiCall.mockReset().mockResolvedValue(false);
  // Acts as the database would on a verdict it takes the call over for.
  actOnVerdict.mockReset().mockImplementation(async (_callId, verdict, takeOver) => {
    const action = verdict === 'fax' ? 'hang_up' : 'voicemail';
    return { action, tookOver: await takeOver(action, 'CA900') };
  });
  takenByVerdict.mockReset().mockResolvedValue(false);
  replaceCall.mockReset().mockResolvedValue(true);
  sendCallLinkText.mockReset().mockResolvedValue(true);
  settleAutomatedCall.mockReset().mockResolvedValue(undefined);
  transferContext.mockReset().mockResolvedValue({
    kind: 'lead',
    lead: { id: 7, name: 'Priya Sharma', phone: '+15550100016' },
    heldBy: null,
  });
  takeTransfer.mockReset().mockResolvedValue({ ok: true, leadId: 7, tookOverFrom: null });
  missTransfer.mockReset().mockResolvedValue(undefined);
  freePeople.mockReset().mockResolvedValue([]);
  switchOffAfterMissedRing.mockReset().mockResolvedValue(true);
  someoneOnOrJustOffCall.mockReset().mockResolvedValue(false);
  holdCall.mockReset().mockResolvedValue(true);
  listCallResult.mockReset().mockResolvedValue({ saved: true, keySaved: true, takenByVerdict: false });
  listCallSpeech.mockReset().mockResolvedValue(null);
  sendFormText.mockReset().mockResolvedValue('sent');
  // A person, or Twilio not sure: the goodbye at the second silence, as before C16.
  listCallVerdict.mockReset().mockResolvedValue('person');
  holdState.mockReset().mockResolvedValue(null);
  readHoldMaxSeconds.mockReset().mockResolvedValue(600);
  readOfferRingSeconds.mockReset().mockResolvedValue(20);
  someoneComing.mockReset().mockResolvedValue(false);
  liveOffer.mockReset().mockResolvedValue(null);
  endOffer.mockReset().mockResolvedValue(19);
  transferRings.mockReset().mockResolvedValue([]);
  readRingSeconds.mockReset().mockResolvedValue(25);
  loadCallLines.mockReset().mockResolvedValue(ANTIBIOTICS_LINES);
  finishCall.mockReset().mockResolvedValue({ recorded: true, missedLeadId: null, outcome: 'answered' });
  recordAnsweredBy.mockReset().mockResolvedValue(true);
  sendMissedCallText.mockReset();
  poolQuery.mockClear();
});

describe('who may reach them', () => {
  it('nobody while automated calls are off - not even Twilio: they do not exist', async () => {
    const { app } = await buildApp({ twilio: SETTINGS, autoCalls: false });
    expect((await fromTwilio(app, ANSWER, PICKED_UP)).status).toBe(404);
    expect(linkAutomatedCall).not.toHaveBeenCalled();
  });

  it('nobody with calling off', async () => {
    const { app } = await buildApp({ autoCalls: true });
    expect((await fromTwilio(app, ANSWER, PICKED_UP)).status).toBe(404);
  });

  it('only Twilio: unsigned, or signed for another address, is refused before the database', async () => {
    const { app } = await on();
    expect((await request(app).post(ANSWER).type('form').send(PICKED_UP)).status).toBe(403);
    expect((await fromTwilio(app, ANSWER, PICKED_UP, '0'.repeat(32))).status).toBe(403);
    // Signed for call 42, sent as call 43: the row named is part of what is signed.
    const signature = twilio.getExpectedTwilioSignature(SETTINGS.authToken, SETTINGS.publicUrl + ANSWER, PICKED_UP);
    const moved = await request(app)
      .post('/api/webhooks/twilio/auto/answer?call=43')
      .type('form')
      .set('X-Twilio-Signature', signature)
      .send(PICKED_UP);
    expect(moved.status).toBe(403);
    expect(linkAutomatedCall).not.toHaveBeenCalled();
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it('keeps each request as it arrived, address and all', async () => {
    const { app } = await on();
    await fromTwilio(app, ANSWER, PICKED_UP);
    const [sql, values] = poolQuery.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO webhook_events/);
    expect(values).toEqual(['twilio', ANSWER, JSON.stringify(PICKED_UP)]);
  });
});

describe('each route reads its own call\'s bucket\'s lines (B50, B53)', () => {
  const CALL = 77;
  const live = { CallSid: 'CA900', CallStatus: 'in-progress' };
  const routes: [string, string, Record<string, string>][] = [
    ['/auto/answer, Seri unavailable', `/api/webhooks/twilio/auto/answer?call=${CALL}`, live],
    ['/auto/ai-after, Seri failing', `/api/webhooks/twilio/auto/ai-after?call=${CALL}`, { ...live, SessionStatus: 'failed', SessionId: 'VX1', ErrorCode: '64105' }],
    ['/auto/amd, a beep', `/api/webhooks/twilio/auto/amd?call=${CALL}`, { CallSid: 'CA900', AnsweredBy: 'machine_end_beep' }],
    ['/auto/after, the lead\'s own agent not taking it', `/api/webhooks/twilio/auto/after?call=${CALL}&holder=21`, { ...live, DialCallStatus: 'no-answer' }],
    ['/auto/after, an offer not taken', `/api/webhooks/twilio/auto/after?call=${CALL}&offer=7`, { ...live, DialCallStatus: 'no-answer' }],
    ['/auto/hold', `/api/webhooks/twilio/auto/hold?call=${CALL}`, live],
    ['/auto/offer', `/api/webhooks/twilio/auto/offer?call=${CALL}&offer=7`, live],
  ];
  // Every route speaks the call's own bucket's lines (B50, B53).
  it.each(routes)('%s reads the call\'s lines - its bucket\'s', async (_route, path, params) => {
    const { app } = await on();
    await fromTwilio(app, path, params);
    await afterResponse();
    expect(loadCallLines.mock.calls.map((args) => args[1])).toEqual([CALL]);
  });
});

describe('the lead picks up', () => {
  it.each([
    ['names no row', '/api/webhooks/twilio/auto/answer', PICKED_UP],
    ['names something that is not a row', '/api/webhooks/twilio/auto/answer?call=abc', PICKED_UP],
    ['names row 0', '/api/webhooks/twilio/auto/answer?call=0', PICKED_UP],
    ['has no call id', ANSWER, { CallStatus: 'in-progress' }],
  ])('a request that %s: the call ends, nothing is looked up', async (_, path, params) => {
    const { app } = await on();
    const res = await fromTwilio(app, path, params);
    expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
    expect(linkAutomatedCall).not.toHaveBeenCalled();
  });

  it('a row that is not this call - another call\'s, or not automated: the call ends, nothing booked', async () => {
    linkAutomatedCall.mockResolvedValue(false);
    const { app } = await on();
    expect((await fromTwilio(app, ANSWER, PICKED_UP)).text).toMatch(/<Response><Hangup\/><\/Response>$/);
    expect(loadCallLines).not.toHaveBeenCalled();
    expect(keepCallResult).not.toHaveBeenCalled();
  });

  it('the database failing: the call ends quietly - never Twilio\'s "application error"', async () => {
    const { app } = await on();
    linkAutomatedCall.mockRejectedValue(new Error('connection refused'));
    const failed = await fromTwilio(app, ANSWER, PICKED_UP);
    expect(failed.status).toBe(200);
    expect(failed.text).toMatch(/<Response><Hangup\/><\/Response>$/);
  });
});

describe('the call goes to Seri (A13) - every call is hers (B54)', () => {
  /** The database's answer to Seri's one read - the lead's first name, the call's bucket's pack (B40) and its calls switch, hers too since B58 - and nothing else. */
  const seriRows = (callsOn: boolean, firstName: string | null = 'John', packKey: string | null = 'antibiotics') =>
    poolQuery.mockImplementation(async (sql: string) => {
      if (/first_name/.test(sql)) return { rows: [{ firstName, packKey, callsOn }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
  const withKey = () => buildApp({ twilio: SETTINGS, autoCalls: true, openAiKey: 'sk-test' });
  /** The goodbye in the bucket's voice, then the call ends - nothing listened for, nothing before it. */
  const GOODBYE = `<Response><Say voice="Google.en-US-Chirp3-HD-Leda">${NO_SCRIPT_GOODBYE}</Say><Hangup/></Response>`;
  /** She could not take the call: the goodbye, and a call back booked. */
  const expectGoodbye = (xml: string) => {
    expect(xml.endsWith(GOODBYE)).toBe(true);
    expect(xml).not.toMatch(/ConversationRelay|<Gather|<Pause/);
    expect(keepCallResult).toHaveBeenCalledWith(expect.objectContaining({ callId: 42, result: 'callback_booked' }));
  };
  let info: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;
  beforeEach(() => {
    info = jest.spyOn(logModule.log, 'info').mockImplementation(() => undefined);
    warn = jest.spyOn(logModule.log, 'warn').mockImplementation(() => undefined);
    error = jest.spyOn(logModule.log, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    info.mockRestore();
    warn.mockRestore();
    error.mockRestore();
    poolQuery.mockImplementation(async () => ({ rows: [], rowCount: 1 }));
  });

  it('switched on, with a key: connected to her relay, greeted by name - nothing said before her, nothing booked', async () => {
    seriRows(true);
    const { app } = await withKey();
    const res = await fromTwilio(app, ANSWER, PICKED_UP);
    expect(res.status).toBe(200);
    expect(res.type).toBe('text/xml');
    expect(linkAutomatedCall).toHaveBeenCalledWith(42, 'CA900');
    expect(res.text).toContain(
      '<Connect action="https://calls.example.com/api/webhooks/twilio/auto/ai-after?call=42" method="POST">'
    );
    expect(res.text).toContain('<ConversationRelay url="wss://calls.example.com/api/ai/relay" welcomeGreeting="[friendly] Hi, is this John?"');
    expect(res.text).toContain('voice="9BWtsMINqrJLrRacOk9x-v4-0.4_0.8"');
    expect(res.text).toContain('<Parameter name="call" value="42"/>');
    expect(res.text).not.toMatch(/<Say|<Gather|<Pause/);
    // The lead's name is read for the row the address names.
    const nameRead = poolQuery.mock.calls.find(([sql]) => /first_name/.test(sql))!;
    expect(nameRead[1]).toEqual([42]);
    expect(info).toHaveBeenCalledWith('auto_call.answered', { callId: 42, callSid: 'CA900', to: 'seri' });
    expect(keepCallResult).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalledWith('auto_call.seri_unavailable', expect.anything());
  });

  it('no first name for the lead: "Hi there!"', async () => {
    seriRows(true, null);
    const { app } = await withKey();
    expect((await fromTwilio(app, ANSWER, PICKED_UP)).text).toContain('welcomeGreeting="[friendly] Hi there!"');
  });

  it('no lines for the call: she needs none to greet them - the call is hers all the same', async () => {
    seriRows(true);
    loadCallLines.mockResolvedValue(null);
    const { app } = await withKey();
    expect((await fromTwilio(app, ANSWER, PICKED_UP)).text).toContain('<ConversationRelay url="wss://calls.example.com/api/ai/relay"');
    expect(loadCallLines).not.toHaveBeenCalled();
  });

  it('the call\'s bucket\'s calls switched off since the call was placed: the goodbye, and a person calls them back', async () => {
    seriRows(false);
    const { app } = await withKey();
    const res = await fromTwilio(app, ANSWER, PICKED_UP);
    expectGoodbye(res.text);
    // The switch is the calls switch of the bucket of the call the address names (B58), read with it - no switch of hers.
    const read = poolQuery.mock.calls.find(([sql]) => /first_name/.test(sql))!;
    expect([/calls_on/.test(read[0]), /ai_agent_on/.test(read[0]), read[1]]).toEqual([true, false, [42]]);
    expect(warn).toHaveBeenCalledWith('auto_call.seri_unavailable', { callId: 42, callSid: 'CA900' });
    expect(info).not.toHaveBeenCalledWith('auto_call.answered', expect.anything());
  });

  it('switched on without OPENAI_API_KEY: the goodbye, and ai_agent.no_key logged once - not on every call', async () => {
    seriRows(true);
    const { app } = await on();
    for (let i = 0; i < 2; i++) {
      const res = await fromTwilio(app, ANSWER, PICKED_UP);
      expectGoodbye(res.text);
    }
    expect(warn.mock.calls.filter(([event]) => event === 'ai_agent.no_key')).toHaveLength(1);
  });

  it('the call\'s bucket has no pack: the goodbye, even with her on - she knows nothing of that bucket (B40)', async () => {
    seriRows(true, 'John', null);
    const { app } = await withKey();
    const res = await fromTwilio(app, ANSWER, PICKED_UP);
    expectGoodbye(res.text);
    // The pack is read for the row the address names, with the name.
    expect(poolQuery.mock.calls.find(([sql]) => /first_name/.test(sql))?.[1]).toEqual([42]);
  });

  it('a pack the build lacks: the goodbye too - never another pack', async () => {
    seriRows(true, 'John', 'weightloss');
    const { app } = await withKey();
    expectGoodbye((await fromTwilio(app, ANSWER, PICKED_UP)).text);
  });

  it('the switch cannot be read: the call ends quietly, as for any database failure', async () => {
    poolQuery.mockImplementation(async (sql: string) => {
      if (/first_name/.test(sql)) throw new Error('connection refused');
      return { rows: [], rowCount: 1 };
    });
    const { app } = await withKey();
    const res = await fromTwilio(app, ANSWER, PICKED_UP);
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
    expect(error).toHaveBeenCalledWith('auto_call.answer_failed', expect.objectContaining({ callId: '42' }));
    expect(keepCallResult).not.toHaveBeenCalled();
  });

  describe('she cannot take the call: the goodbye, and a person calls them back (B51, B54)', () => {
    it('a call back, due now, open to everyone, booked with the result - then the goodbye in the bucket\'s voice, and the call ends', async () => {
      keepCallResult.mockResolvedValue({ saved: true, leadId: 7, takenByVerdict: false, callbackId: 9 });
      const { app } = await on();
      const before = Date.now();
      const res = await fromTwilio(app, ANSWER, PICKED_UP);
      expect(res.status).toBe(200);
      expect(res.type).toBe('text/xml');
      expect(linkAutomatedCall).toHaveBeenCalledWith(42, 'CA900');
      expect(res.text).toBe(`<?xml version="1.0" encoding="UTF-8"?>${GOODBYE}`);
      expect(keepCallResult).toHaveBeenCalledTimes(1);
      const [kept] = keepCallResult.mock.calls[0];
      expect(kept).toEqual({
        callId: 42,
        result: 'callback_booked',
        blockNumber: false,
        callback: { at: expect.any(Date), note: DROPPED_CALLBACK_NOTE, timeZone: 'America/Phoenix' },
      });
      expect(kept.callback!.at.getTime()).toBeGreaterThanOrEqual(before);
      expect(kept.callback!.at.getTime()).toBeLessThanOrEqual(Date.now());
      expect(warn).toHaveBeenCalledWith('auto_call.seri_unavailable', { callId: 42, callSid: 'CA900' });
      expect(info).toHaveBeenCalledWith('auto_call.callback_booked', { callId: 42, callbackId: 9, because: 'seri_unavailable' });
    });

    it('booked first, whatever becomes of the goodbye - the lead must not be lost', async () => {
      const { app } = await on();
      await fromTwilio(app, ANSWER, PICKED_UP);
      expect(keepCallResult.mock.invocationCallOrder[0]).toBeLessThan(loadCallLines.mock.invocationCallOrder[0]);
    });

    it('in the call\'s own bucket\'s voice (B53)', async () => {
      loadCallLines.mockResolvedValue({ ...ANTIBIOTICS_LINES, voice: 'Polly.Joanna' });
      const { app } = await on();
      const res = await fromTwilio(app, ANSWER, PICKED_UP);
      expect(res.text).toMatch(/<Response><Say voice="Polly\.Joanna">Sorry, we[^<]*<\/Say><Hangup\/><\/Response>$/);
      expect(loadCallLines.mock.calls.map((args) => args[1])).toEqual([42]);
    });

    it('the voicemail message has the call (T18): hung up quietly - nothing said, nothing booked', async () => {
      keepCallResult.mockResolvedValue({ saved: false, leadId: 7, takenByVerdict: true, callbackId: null });
      const { app } = await on();
      const res = await fromTwilio(app, ANSWER, PICKED_UP);
      expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
      expect(res.text).not.toContain('<Say');
      expect(loadCallLines).not.toHaveBeenCalled();
      expect(info).toHaveBeenCalledWith('auto_call.after_takeover', { callId: 42, path: '/auto/answer' });
      expect(info).not.toHaveBeenCalledWith('auto_call.callback_booked', expect.anything());
    });

    it('Twilio asking again: said again, booked once - the database books one call back per call', async () => {
      keepCallResult.mockResolvedValue({ saved: false, leadId: 7, takenByVerdict: false, callbackId: null });
      const { app } = await on();
      expect((await fromTwilio(app, ANSWER, PICKED_UP)).text.endsWith(GOODBYE)).toBe(true);
      expect(info).not.toHaveBeenCalledWith('auto_call.callback_booked', expect.anything());
    });

    it('no lines for the call: booked all the same, then the call ends quietly', async () => {
      loadCallLines.mockResolvedValue(null);
      const { app } = await on();
      expect((await fromTwilio(app, ANSWER, PICKED_UP)).text).toMatch(/<Response><Hangup\/><\/Response>$/);
      expect(keepCallResult.mock.calls[0][0]).toMatchObject({ result: 'callback_booked' });
      expect(error).toHaveBeenCalledWith('auto_call.no_lines', { callId: 42 });
    });

    it('the booking failing: the call ends quietly - never Twilio\'s "application error"', async () => {
      keepCallResult.mockRejectedValue(new Error('connection refused'));
      const { app } = await on();
      const res = await fromTwilio(app, ANSWER, PICKED_UP);
      expect(res.status).toBe(200);
      expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
      expect(error).toHaveBeenCalledWith('auto_call.answer_failed', expect.objectContaining({ callId: '42' }));
    });
  });
});

describe('after Seri (A14)', () => {
  const AFTER = AI_AFTER;
  const ended = (handoff: Handoff, extra: Record<string, string> = {}) => ({
    CallSid: 'CA900',
    CallStatus: 'in-progress',
    SessionStatus: 'ended',
    SessionId: 'VX1',
    HandoffData: JSON.stringify(handoff),
    ...extra,
  });
  const hungUp = { CallSid: 'CA900', CallStatus: 'completed', SessionStatus: 'completed', SessionId: 'VX1' };
  const failed = { CallSid: 'CA900', CallStatus: 'in-progress', SessionStatus: 'failed', SessionId: 'VX1', ErrorCode: '64105' };
  /** Lines she has said in her own voice, or the bucket's own words for an outcome she has given: never said here. */
  const neverSaid = (xml: string) => {
    for (const line of [
      'Great, connecting you',
      'Hi, this is Seri',
      "Okay, we will not call you again",
      'Thank you for your time',
      'Perfect. Check your SMS',
    ]) {
      expect(xml).not.toContain(line);
    }
  };
  const recordedNotice = { ...SETTINGS, transcriptionServiceSid: `GA${'4'.repeat(32)}` };
  let info: jest.SpyInstance;
  let error: jest.SpyInstance;
  beforeEach(() => {
    info = jest.spyOn(logModule.log, 'info').mockImplementation(() => undefined);
    error = jest.spyOn(logModule.log, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    info.mockRestore();
    error.mockRestore();
  });

  it('nobody while automated calls are off, and only Twilio', async () => {
    const off = await buildApp({ twilio: SETTINGS, autoCalls: false });
    expect((await fromTwilio(off.app, AFTER, ended({ action: 'send_link' }))).status).toBe(404);
    const { app } = await on();
    expect((await request(app).post(AFTER).type('form').send(ended({ action: 'send_link' }))).status).toBe(403);
    expect(keepCallResult).not.toHaveBeenCalled();
  });

  describe('a transfer: the recording notice, then today\'s transfer - nothing she said said again', () => {
    it('people free: they ring, shown as a yes - no step, none in the address; nothing saved yet - the ring decides', async () => {
      freePeople.mockResolvedValue([16, 21]);
      const { app } = await buildApp({ twilio: recordedNotice, autoCalls: true });
      const res = await fromTwilio(app, AFTER, ended({ action: 'transfer_to_agent' }));
      expect(res.text).toMatch(/<Response><Say voice="Google\.en-US-Chirp3-HD-Leda">This call may be recorded[^<]*<\/Say><Dial /);
      expect(res.text).toContain('<Identity>dev-agent-16</Identity>');
      expect(res.text).toContain('<Identity>dev-agent-21</Identity>');
      expect(res.text).toContain('<Parameter name="reason" value="transfer"/>');
      expect(res.text).not.toContain('<Parameter name="step"');
      expect(res.text).toContain('/auto/after?call=42&amp;rung=16%2C21"');
      expect(res.text).not.toContain('step=');
      neverSaid(res.text);
      expect(keepCallResult).toHaveBeenCalledWith({ callId: 42, result: null, blockNumber: false });
      expect(info).toHaveBeenCalledWith('auto_call.transfer', { callId: 42, rung: 2, holderFirst: false });
    });

    it('the lead\'s own agent free: rung alone first', async () => {
      freePeople.mockResolvedValue([16, 21]);
      transferContext.mockResolvedValue({ kind: 'lead', lead: { id: 7, name: 'Priya Sharma', phone: '+15550100016' }, heldBy: 21 });
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, ended({ action: 'transfer_to_agent' }));
      expect(res.text).toContain('<Identity>dev-agent-21</Identity>');
      expect(res.text).not.toContain('dev-agent-16');
      expect(res.text).toContain('&amp;holder=21');
    });

    it('nobody free, someone on a call: on hold, with the notice - the hold line in the bucket\'s voice', async () => {
      someoneOnOrJustOffCall.mockResolvedValue(true);
      const { app } = await buildApp({ twilio: recordedNotice, autoCalls: true });
      const res = await fromTwilio(app, AFTER, ended({ action: 'transfer_to_agent' }));
      expect(res.text).toContain('All our agents are on other calls. Please stay on the line.');
      expect(res.text).toContain('This call may be recorded');
      expect(holdCall).toHaveBeenCalledWith(42);
      neverSaid(res.text);
    });

    it('nobody at all by now: the busy line, transfer_missed - a person calls them back (T22)', async () => {
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, ended({ action: 'transfer_to_agent' }));
      expect(res.text).toContain('All our agents are busy right now. An agent will call you back shortly.</Say><Hangup/>');
      expect(keepCallResult).toHaveBeenCalledWith({ callId: 42, result: 'transfer_missed', blockNumber: false });
      neverSaid(res.text);
    });

    it('the lead hung up before it rang: nobody rung, nothing saved - the call\'s end says hung_up', async () => {
      freePeople.mockResolvedValue([16]);
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, ended({ action: 'transfer_to_agent' }, { CallStatus: 'completed' }));
      expect(res.text).not.toContain('<Dial');
      expect(keepCallResult).toHaveBeenCalledWith({ callId: 42, result: null, blockNumber: false, callback: null });
    });

    describe('in the call\'s own bucket\'s lines and voice (B53)', () => {
      const OWN = { ...ANTIBIOTICS_LINES, voice: 'Polly.Joanna', busyBody: 'Weight loss: all busy.', holdBody: 'Weight loss: please hold.' };
      beforeEach(() => {
        loadCallLines.mockResolvedValue(OWN);
      });

      it('people free: the notice in its voice, then they ring', async () => {
        freePeople.mockResolvedValue([16, 21]);
        const { app } = await buildApp({ twilio: recordedNotice, autoCalls: true });
        const res = await fromTwilio(app, AFTER, ended({ action: 'transfer_to_agent' }));
        expect(res.text).toMatch(/<Response><Say voice="Polly\.Joanna">This call may be recorded[^<]*<\/Say><Dial /);
        expect(loadCallLines.mock.calls.map((args) => args[1])).toEqual([42]);
      });

      it('nobody free, someone on a call: on hold, the bucket\'s hold line', async () => {
        someoneOnOrJustOffCall.mockResolvedValue(true);
        const { app } = await on();
        const res = await fromTwilio(app, AFTER, ended({ action: 'transfer_to_agent' }));
        expect(res.text).toContain('<Say voice="Polly.Joanna">Weight loss: please hold.</Say>');
        expect(holdCall).toHaveBeenCalledWith(42);
      });

      it('nobody at all: the bucket\'s busy line, transfer_missed', async () => {
        const { app } = await on();
        const res = await fromTwilio(app, AFTER, ended({ action: 'transfer_to_agent' }));
        expect(res.text).toContain('<Say voice="Polly.Joanna">Weight loss: all busy.</Say><Hangup/>');
        expect(keepCallResult).toHaveBeenCalledWith({ callId: 42, result: 'transfer_missed', blockNumber: false });
      });

      it('no lines for the call: nothing rung, the call ends quietly', async () => {
        freePeople.mockResolvedValue([16]);
        loadCallLines.mockResolvedValue(null);
        const { app } = await on();
        const res = await fromTwilio(app, AFTER, ended({ action: 'transfer_to_agent' }));
        expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
        expect(error).toHaveBeenCalledWith('auto_call.no_lines', { callId: 42 });
      });
    });
  });

  it.each<[string, Handoff, { result: string; blockNumber: boolean }]>([
    ['a stop: opted_out, the number blocked', { action: 'opt_out' }, { result: 'opted_out', blockNumber: true }],
    ['not interested', { action: 'end_call', reason: 'not_interested' }, { result: 'not_interested', blockNumber: false }],
    ['the wrong person: not_interested', { action: 'end_call', reason: 'wrong_person' }, { result: 'not_interested', blockNumber: false }],
    ['silent: no_response', { action: 'end_call', reason: 'no_response' }, { result: 'no_response', blockNumber: false }],
    [
      'a call back: callback_booked',
      { action: 'book_callback', at: '2026-11-13T20:00:00.000Z', timeZone: 'America/New_York', reason: 'Wants to order' },
      { result: 'callback_booked', blockNumber: false },
    ],
  ])('%s - saved once, then the call ends, nothing said', async (_, handoff, saved) => {
    const { app } = await on();
    const res = await fromTwilio(app, AFTER, ended(handoff));
    expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
    expect(keepCallResult).toHaveBeenCalledWith({ callId: 42, ...saved, callback: saved.result === 'callback_booked' ? expect.anything() : null });
    expect(sendCallLinkText).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith('auto_call.ai_after', { callId: 42, status: 'ended', action: handoff.action, hungUp: false });
  });

  it('a call back: booked with the result, at her time, with her line and the lead\'s zone (A15)', async () => {
    keepCallResult.mockResolvedValue({ saved: true, leadId: 7, takenByVerdict: false, callbackId: 31 });
    const { app } = await on();
    const at = new Date(Date.now() + 2 * 86_400_000);
    at.setUTCHours(20, 0, 0, 0);
    const booked: Handoff = { action: 'book_callback', at: at.toISOString(), timeZone: 'America/New_York', reason: 'Wants to order' };
    await fromTwilio(app, AFTER, ended(booked));
    expect(keepCallResult).toHaveBeenCalledWith({
      callId: 42,
      result: 'callback_booked',
      blockNumber: false,
      callback: { at, note: 'Wants to order', timeZone: 'America/New_York' },
    });
    expect(info).toHaveBeenCalledWith('auto_call.callback_booked', { callId: 42, callbackId: 31 });
    expect(error).not.toHaveBeenCalledWith('auto_call.callback_time_refused', expect.anything());
  });

  it('a call back at a time the hours do not allow - a bug, since the relay checked it: booked all the same, and logged', async () => {
    keepCallResult.mockResolvedValue({ saved: true, leadId: 7, takenByVerdict: false, callbackId: 31 });
    const { app } = await on();
    const past: Handoff = { action: 'book_callback', at: '2026-01-05T18:00:00.000Z', timeZone: 'America/New_York', reason: 'Wants to order' };
    await fromTwilio(app, AFTER, ended(past));
    expect(keepCallResult).toHaveBeenCalledWith(expect.objectContaining({ result: 'callback_booked', callback: expect.objectContaining({ note: 'Wants to order' }) }));
    expect(error).toHaveBeenCalledWith('auto_call.callback_time_refused', { callId: 42, callbackId: 31, why: 'past' });

    // Twilio asking again books nothing, and logs nothing again.
    error.mockClear();
    keepCallResult.mockResolvedValue({ saved: false, leadId: 7, takenByVerdict: false, callbackId: null });
    await fromTwilio(app, AFTER, ended(past));
    expect(error).not.toHaveBeenCalled();
  });

  describe('the link (T14)', () => {
    it('link_sent, the call ends, and the link texted once Twilio has its answer - once, not for a repeat', async () => {
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, ended({ action: 'send_link' }));
      expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
      expect(keepCallResult).toHaveBeenCalledWith({ callId: 42, result: 'link_sent', blockNumber: false, callback: null });
      await afterResponse();
      expect(sendCallLinkText).toHaveBeenCalledTimes(1);
      expect(sendCallLinkText).toHaveBeenCalledWith(7, 42);
      expect(keepCallResult.mock.invocationCallOrder[0]).toBeLessThan(sendCallLinkText.mock.invocationCallOrder[0]);

      keepCallResult.mockResolvedValue({ saved: false, leadId: 7, takenByVerdict: false, callbackId: null });
      await fromTwilio(app, AFTER, ended({ action: 'send_link' }));
      await afterResponse();
      expect(sendCallLinkText).toHaveBeenCalledTimes(1);
    });

    it('Twilio has its answer without waiting on the text', async () => {
      sendCallLinkText.mockReturnValue(new Promise<boolean>(() => undefined));
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, ended({ action: 'send_link' }));
      expect(res.status).toBe(200);
      expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
    });
  });

  it('her action is recorded once, whichever comes first - the relay has normally recorded it already', async () => {
    const { app } = await on();
    await fromTwilio(app, AFTER, ended({ action: 'opt_out' }));
    expect(endAiCall).toHaveBeenCalledWith(expect.anything(), 42, { action: 'opt_out' });
  });

  describe('she failed: a goodbye, and a person calls them back (B51, B54)', () => {
    const GOODBYE = `<Say voice="Polly.Joanna">Sorry, we're having trouble on this line. Someone from our team will call you back. Have a great day!</Say><Hangup/>`;
    beforeEach(() => {
      loadCallLines.mockResolvedValue({ ...ANTIBIOTICS_LINES, voice: 'Polly.Joanna' });
    });

    it('a goodbye in the bucket\'s voice, the call ends - and a call back, due now, open to everyone, saved with the result', async () => {
      keepCallResult.mockResolvedValue({ saved: true, leadId: 7, takenByVerdict: false, callbackId: 9 });
      const { app } = await on();
      const before = Date.now();
      const res = await fromTwilio(app, AFTER, ended({ action: 'fallback', why: 'model_slow' }));
      expect(res.text.endsWith(`<Response>${GOODBYE}</Response>`)).toBe(true);
      expect(keepCallResult).toHaveBeenCalledTimes(1);
      const [kept] = keepCallResult.mock.calls[0];
      expect(kept).toMatchObject({
        callId: 42,
        result: 'callback_booked',
        blockNumber: false,
        callback: { note: "Seri's call dropped - call them back.", timeZone: 'America/Phoenix' },
      });
      expect(kept.callback!.at.getTime()).toBeGreaterThanOrEqual(before);
      expect(kept.callback!.at.getTime()).toBeLessThanOrEqual(Date.now());
      expect(info).toHaveBeenCalledWith('auto_call.callback_booked', { callId: 42, callbackId: 9, because: 'seri_failed' });
      expect(info).toHaveBeenCalledWith('auto_call.ai_after', {
        callId: 42,
        status: 'ended',
        action: 'fallback',
        hungUp: false,
        why: 'model_slow',
      });
      expect(res.text).not.toMatch(/<Gather|<Pause/);
      neverSaid(res.text);
    });

    it('Twilio\'s side failed with nothing recorded: the same - and recorded as a fallback, so the robot counts it (A17)', async () => {
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, failed);
      expect(res.text).toContain(GOODBYE);
      expect(endAiCall).toHaveBeenCalledWith(expect.anything(), 42, { action: 'fallback', why: 'twilio_failed' });
      expect(keepCallResult.mock.calls[0][0]).toMatchObject({ result: 'callback_booked' });
      expect(info).toHaveBeenCalledWith('auto_call.ai_after', expect.objectContaining({ status: 'failed', errorCode: '64105' }));
    });

    it('an action Twilio handed back unreadable: the goodbye, never a guess', async () => {
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, { ...ended({ action: 'opt_out' }), HandoffData: '{not json' });
      expect(res.text).toContain(GOODBYE);
      expect(keepCallResult.mock.calls[0][0]).toMatchObject({ result: 'callback_booked', blockNumber: false });
    });

    it('Twilio asking again: said again, booked once - the database books one call back per call', async () => {
      keepCallResult.mockResolvedValue({ saved: false, leadId: 7, takenByVerdict: false, callbackId: null });
      const { app } = await on();
      expect((await fromTwilio(app, AFTER, ended({ action: 'fallback', why: 'model_slow' }))).text).toContain(GOODBYE);
      expect(info).not.toHaveBeenCalledWith('auto_call.callback_booked', expect.anything());
    });

    it('the voicemail message has the call: nothing said, nothing kept', async () => {
      keepCallResult.mockResolvedValue({ saved: false, leadId: 7, takenByVerdict: true, callbackId: null });
      const { app } = await on();
      expect((await fromTwilio(app, AFTER, ended({ action: 'fallback', why: 'model_slow' }))).text).toMatch(/<Response><Hangup\/><\/Response>$/);
      expect(info).toHaveBeenCalledWith('auto_call.after_takeover', { callId: 42, path: '/auto/ai-after' });
    });

    it('no lines for the call: booked all the same, then the call ends quietly', async () => {
      loadCallLines.mockResolvedValue(null);
      const { app } = await on();
      expect((await fromTwilio(app, AFTER, ended({ action: 'fallback', why: 'model_slow' }))).text).toMatch(/<Response><Hangup\/><\/Response>$/);
      expect(keepCallResult.mock.calls[0][0]).toMatchObject({ result: 'callback_booked' });
      expect(error).toHaveBeenCalledWith('auto_call.no_lines', { callId: 42 });
    });

    it('the lead hung up as she failed: nothing booked, nothing said', async () => {
      recordedHandoff.mockResolvedValue({ action: 'fallback', why: 'model_failed' });
      const { app } = await on();
      expect((await fromTwilio(app, AFTER, hungUp)).text).toMatch(/<Response><Hangup\/><\/Response>$/);
      expect(keepCallResult).toHaveBeenCalledWith({ callId: 42, result: null, blockNumber: false, callback: null });
    });

    it('failed after she had ended with an action: that action, carried out - no goodbye', async () => {
      recordedHandoff.mockResolvedValue({ action: 'send_link' });
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, failed);
      expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
      expect(keepCallResult).toHaveBeenCalledWith({ callId: 42, result: 'link_sent', blockNumber: false, callback: null });
    });
  });

  describe('the lead hung up: what she had ended with, from the relay\'s record', () => {
    it('a stop: blocked all the same', async () => {
      recordedHandoff.mockResolvedValue({ action: 'opt_out' });
      const { app } = await on();
      await fromTwilio(app, AFTER, hungUp);
      expect(recordedHandoff).toHaveBeenCalledWith(expect.anything(), 42);
      expect(keepCallResult).toHaveBeenCalledWith({ callId: 42, result: 'opted_out', blockNumber: true, callback: null });
      // Hers to record, not ours: nothing written to her part of the call.
      expect(endAiCall).not.toHaveBeenCalled();
    });

    it('the link: texted all the same', async () => {
      recordedHandoff.mockResolvedValue({ action: 'send_link' });
      const { app } = await on();
      await fromTwilio(app, AFTER, hungUp);
      await afterResponse();
      expect(sendCallLinkText).toHaveBeenCalledWith(7, 42);
    });

    it('before she ended with anything: nothing saved, nothing rung - the call\'s end says hung_up', async () => {
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, hungUp);
      expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
      expect(keepCallResult).toHaveBeenCalledWith({ callId: 42, result: null, blockNumber: false, callback: null });
      expect(freePeople).not.toHaveBeenCalled();
      expect(loadCallLines).not.toHaveBeenCalled();
    });
  });

  it('the voicemail message has the call (T18): nothing kept, logged as after the takeover', async () => {
    takenByVerdict.mockResolvedValue(true);
    const { app } = await on();
    const res = await fromTwilio(app, AFTER, ended({ action: 'send_link' }));
    expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
    expect(keepCallResult).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith('auto_call.after_takeover', { callId: 42, path: '/auto/ai-after' });
  });

  it('a request naming no call of ours, or the database failing: the call ends quietly', async () => {
    const { app } = await on();
    linkAutomatedCall.mockResolvedValue(false);
    expect((await fromTwilio(app, AFTER, ended({ action: 'opt_out' }))).text).toMatch(/<Response><Hangup\/><\/Response>$/);
    expect(keepCallResult).not.toHaveBeenCalled();
    linkAutomatedCall.mockResolvedValue(true);
    keepCallResult.mockRejectedValue(new Error('connection refused'));
    const res = await fromTwilio(app, AFTER, ended({ action: 'opt_out' }));
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
    expect(error).toHaveBeenCalledWith('auto_call.ai_after_failed', expect.objectContaining({ callId: '42' }));
  });
});

describe("Seri's part of a call to us is over (F18)", () => {
  const SERI_AFTER = '/api/webhooks/twilio/incoming/seri-after?call=51';
  const ended = (handoff: Handoff) => ({
    CallSid: 'CA951',
    CallStatus: 'in-progress',
    SessionStatus: 'ended',
    SessionId: 'VX9',
    HandoffData: JSON.stringify(handoff),
  });
  const hungUp = { CallSid: 'CA951', CallStatus: 'completed', SessionStatus: 'completed', SessionId: 'VX9' };
  const failed = { CallSid: 'CA951', CallStatus: 'in-progress', SessionStatus: 'failed', SessionId: 'VX9', ErrorCode: '64105' };
  const HANGUP = /<Response><Hangup\/><\/Response>$/;
  const GOODBYE = `<Response><Say>${NO_SCRIPT_GOODBYE}</Say><Hangup/></Response>`;
  /** Ended as a call to us no person took: `missed` from `no_answer`, never texted. */
  const endedMissed = () => expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA951', outcome: 'no_answer', durationSec: 0 });
  let info: jest.SpyInstance;
  let error: jest.SpyInstance;
  beforeEach(() => {
    info = jest.spyOn(logModule.log, 'info').mockImplementation(() => undefined);
    error = jest.spyOn(logModule.log, 'error').mockImplementation(() => undefined);
    keepCallResult.mockResolvedValue({ saved: true, leadId: 7, takenByVerdict: false, callbackId: null });
  });
  afterEach(() => {
    info.mockRestore();
    error.mockRestore();
  });

  it('nobody while automated calls are off, and only Twilio', async () => {
    const off = await buildApp({ twilio: SETTINGS, autoCalls: false });
    expect((await fromTwilio(off.app, SERI_AFTER, hungUp)).status).toBe(404);
    const { app } = await on();
    expect((await request(app).post(SERI_AFTER).type('form').send(hungUp)).status).toBe(403);
    expect(seriCallToUs).not.toHaveBeenCalled();
  });

  it('a call that is not a call to us she could take, on that CallSid: the call ends quietly, nothing kept', async () => {
    seriCallToUs.mockResolvedValue(null);
    const { app } = await on();
    expect((await fromTwilio(app, SERI_AFTER, ended({ action: 'opt_out' }))).text).toMatch(HANGUP);
    expect(seriCallToUs).toHaveBeenCalledWith(51, 'CA951');
    expect(keepCallResult).not.toHaveBeenCalled();
    expect(finishCall).not.toHaveBeenCalled();
  });

  it('she booked their time: her end recorded, the callback kept with the result, the call ended missed - no text, nothing more said', async () => {
    keepCallResult.mockResolvedValue({ saved: true, leadId: 7, takenByVerdict: false, callbackId: 12 });
    const booked = { action: 'book_callback' as const, at: '2026-12-29T17:00:00.000Z', timeZone: 'America/Phoenix', reason: 'Called us; nobody was free - wants a call back.' };
    const { app } = await on();
    const res = await fromTwilio(app, SERI_AFTER, ended(booked));
    expect(res.text).toMatch(HANGUP);
    expect(endAiCall).toHaveBeenCalledWith(expect.anything(), 51, booked);
    expect(keepCallResult).toHaveBeenCalledWith({
      callId: 51,
      result: 'callback_booked',
      blockNumber: false,
      callback: { at: new Date(booked.at), note: booked.reason, timeZone: 'America/Phoenix' },
    });
    endedMissed();
    // Her result before the call's end: a result is kept only on a call no person has taken.
    expect(keepCallResult.mock.invocationCallOrder[0]).toBeLessThan(finishCall.mock.invocationCallOrder[0]);
    expect(sendMissedCallText).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith('call.seri_callback_booked', { callId: 51, callbackId: 12 });
    expect(info).toHaveBeenCalledWith('call.seri_after', { callId: 51, status: 'ended', action: 'book_callback', hungUp: false });
  });

  it('a stop: the number blocked with the result', async () => {
    const { app } = await on();
    await fromTwilio(app, SERI_AFTER, ended({ action: 'opt_out' }));
    expect(keepCallResult).toHaveBeenCalledWith({ callId: 51, result: 'opted_out', blockNumber: true, callback: null });
    endedMissed();
  });

  it('the caller hung up before she ended with anything: hung_up - the call has no end of its own to say it', async () => {
    const { app } = await on();
    expect((await fromTwilio(app, SERI_AFTER, hungUp)).text).toMatch(HANGUP);
    expect(keepCallResult).toHaveBeenCalledWith({ callId: 51, result: 'hung_up', blockNumber: false, callback: null });
    expect(endAiCall).not.toHaveBeenCalled();
    endedMissed();
  });

  it('the caller hung up after she booked: the callback, from the relay\'s record', async () => {
    const booked = { action: 'book_callback' as const, at: '2026-12-29T17:00:00.000Z', timeZone: 'America/Phoenix', reason: 'Wants a call back.' };
    recordedHandoff.mockResolvedValue(booked);
    const { app } = await on();
    await fromTwilio(app, SERI_AFTER, hungUp);
    expect(recordedHandoff).toHaveBeenCalledWith(expect.anything(), 51);
    expect(keepCallResult).toHaveBeenCalledWith(expect.objectContaining({ result: 'callback_booked', callback: expect.objectContaining({ at: new Date(booked.at) }) }));
  });

  it('she ended the call - not interested: that result', async () => {
    const { app } = await on();
    await fromTwilio(app, SERI_AFTER, ended({ action: 'end_call', reason: 'not_interested' }));
    expect(keepCallResult).toHaveBeenCalledWith({ callId: 51, result: 'not_interested', blockNumber: false, callback: null });
  });

  it('she failed while they listen: a callback due now, booked first, then the goodbye - recorded as a fallback', async () => {
    keepCallResult.mockResolvedValue({ saved: true, leadId: 7, takenByVerdict: false, callbackId: 13 });
    const { app } = await on();
    const before = Date.now();
    const res = await fromTwilio(app, SERI_AFTER, failed);
    expect(res.text.endsWith(GOODBYE)).toBe(true);
    expect(endAiCall).toHaveBeenCalledWith(expect.anything(), 51, { action: 'fallback', why: 'twilio_failed' });
    const [kept] = keepCallResult.mock.calls[0];
    expect(kept).toMatchObject({ callId: 51, result: 'callback_booked', blockNumber: false, callback: { note: DROPPED_CALLBACK_NOTE, timeZone: 'America/Phoenix' } });
    expect(kept.callback!.at.getTime()).toBeGreaterThanOrEqual(before);
    expect(kept.callback!.at.getTime()).toBeLessThanOrEqual(Date.now());
    endedMissed();
    expect(info).toHaveBeenCalledWith('call.seri_callback_booked', { callId: 51, callbackId: 13, because: 'seri_failed' });
    expect(info).toHaveBeenCalledWith('call.seri_after', expect.objectContaining({ status: 'failed', errorCode: '64105', why: 'twilio_failed' }));
  });

  it('the link: texted after Twilio has its answer, once - to a lead', async () => {
    const { app } = await on();
    await fromTwilio(app, SERI_AFTER, ended({ action: 'send_link' }));
    await afterResponse();
    expect(keepCallResult).toHaveBeenCalledWith({ callId: 51, result: 'link_sent', blockNumber: false, callback: null });
    expect(sendCallLinkText).toHaveBeenCalledWith(7, 51);
    sendCallLinkText.mockClear();
    keepCallResult.mockResolvedValue({ saved: true, leadId: null, takenByVerdict: false, callbackId: null });
    await fromTwilio(app, SERI_AFTER, ended({ action: 'send_link' }));
    await afterResponse();
    expect(sendCallLinkText).not.toHaveBeenCalled();
  });

  it('the end not saved, or the database failing: the call still ends quietly', async () => {
    finishCall.mockRejectedValueOnce(new Error('connection refused'));
    const { app } = await on();
    expect((await fromTwilio(app, SERI_AFTER, hungUp)).text).toMatch(HANGUP);
    expect(error).toHaveBeenCalledWith('call.end_not_recorded', expect.objectContaining({ callSid: 'CA951' }));
    keepCallResult.mockRejectedValue(new Error('connection refused'));
    const res = await fromTwilio(app, SERI_AFTER, hungUp);
    expect(res.status).toBe(200);
    expect(res.text).toMatch(HANGUP);
    expect(error).toHaveBeenCalledWith('call.seri_after_failed', expect.objectContaining({ callId: '51' }));
  });
});

describe('Seri puts a caller to us through (F21)', () => {
  const SERI_AFTER = '/api/webhooks/twilio/incoming/seri-after?call=51';
  const SERI_BACK = '/api/webhooks/twilio/incoming/seri-back?call=51';
  const yes = {
    CallSid: 'CA951',
    CallStatus: 'in-progress',
    SessionStatus: 'ended',
    SessionId: 'VX9',
    HandoffData: JSON.stringify({ action: 'transfer_to_agent' }),
  };
  const ended = (dial: string, extra: Record<string, string> = {}) => ({ CallSid: 'CA951', CallStatus: 'in-progress', DialCallStatus: dial, ...extra });
  const withKey = () => buildApp({ twilio: SETTINGS, autoCalls: true, openAiKey: 'sk-test' });
  /** Seri's one read for her greeting: the call's first name, its pack, its calls switch. */
  const greetingRow = () =>
    poolQuery.mockImplementation(async (sql: string) => {
      if (/first_name/.test(sql)) return { rows: [{ firstName: 'Priya', packKey: 'antibiotics', callsOn: true }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
  let info: jest.SpyInstance;
  beforeEach(() => {
    info = jest.spyOn(logModule.log, 'info').mockImplementation(() => undefined);
    keepCallResult.mockResolvedValue({ saved: true, leadId: 7, takenByVerdict: false, callbackId: 14 });
    freePeople.mockResolvedValue([16, 19]);
  });
  afterEach(() => {
    info.mockRestore();
    poolQuery.mockImplementation(async () => ({ rows: [], rowCount: 1 }));
  });

  it('a yes, someone free: everyone free rung through the claim - its end back to her; nothing kept, nothing ended', async () => {
    const { app } = await on();
    const res = await fromTwilio(app, SERI_AFTER, yes);
    expect(res.text).toContain(`action="${SETTINGS.publicUrl}/api/webhooks/twilio/incoming/seri-back?call=51"`);
    expect(res.text.match(/<Client /g)).toHaveLength(2);
    expect(res.text).toContain(`url="${SETTINGS.publicUrl}/api/webhooks/twilio/incoming/claim"`);
    expect(res.text).toContain('<Parameter name="leadId" value="7"/>');
    expect(endAiCall).toHaveBeenCalledWith(expect.anything(), 51, { action: 'transfer_to_agent' });
    expect(keepCallResult).not.toHaveBeenCalled();
    expect(finishCall).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith('call.seri_transfer', { callId: 51, rung: 2, holderFirst: false });
  });

  it('the lead\'s own agent free: rung alone', async () => {
    transferContext.mockResolvedValue({ kind: 'lead', lead: { id: 7, name: 'Priya Sharma', phone: '+15550100016' }, heldBy: 19 });
    const { app } = await on();
    const res = await fromTwilio(app, SERI_AFTER, yes);
    expect(res.text.match(/<Client /g)).toHaveLength(1);
    expect(res.text).toContain('<Identity>dev-agent-19</Identity>');
  });

  it('a list customer: everyone free, as theirs', async () => {
    transferContext.mockResolvedValue({
      kind: 'list',
      customer: { id: 4, firstName: 'Cal', phone: '+15555550140', listId: 2, listName: 'December customers' },
      heldBy: null,
    });
    const { app } = await on();
    const res = await fromTwilio(app, SERI_AFTER, yes);
    expect(res.text).toContain('<Parameter name="listCustomerId" value="4"/>');
    expect(res.text).toContain('incoming/seri-back?call=51');
  });

  it('nobody free by then: back to her, at once - her comeback', async () => {
    freePeople.mockResolvedValue([]);
    greetingRow();
    const { app } = await withKey();
    const res = await fromTwilio(app, SERI_AFTER, yes);
    expect(res.text).toContain('<ConversationRelay');
    expect(res.text).toContain('Sorry, nobody could pick up just now');
    expect(res.text).toContain('<Parameter name="back" value="1"/>');
    expect(res.text).toContain('incoming/seri-after?call=51');
  });

  it('taken and over: transferred, the call ended answered with its talk time - nothing said', async () => {
    incomingTakenBy.mockResolvedValue(16);
    const { app } = await on();
    const res = await fromTwilio(app, SERI_BACK, ended('completed', { DialCallDuration: '95' }));
    expect(res.text).toMatch(/<Response\/>$|<Response><\/Response>$/);
    expect(keepCallResult).toHaveBeenCalledWith({ callId: 51, result: 'transferred', blockNumber: false });
    expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA951', outcome: 'answered', durationSec: 95 });
    expect(keepCallResult.mock.invocationCallOrder[0]).toBeLessThan(finishCall.mock.invocationCallOrder[0]);
  });

  it('nobody took it, the caller there: her comeback - and whoever let it ring out switched off', async () => {
    greetingRow();
    transferRings.mockResolvedValue([]);
    const { app } = await withKey();
    const res = await fromTwilio(app, SERI_BACK, ended('no-answer'));
    expect(res.text).toContain('<Parameter name="back" value="1"/>');
    expect(res.text).toContain('<Parameter name="mode" value="intake"/>');
    expect(keepCallResult).not.toHaveBeenCalled();
    expect(finishCall).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith('call.seri_back', { callId: 51 });
  });

  it('nobody took it, her comeback used: a third session refused - the goodbye, a person to call them, due now', async () => {
    seriCallToUs.mockResolvedValue({ back: true });
    const { app } = await withKey();
    const before = Date.now();
    const res = await fromTwilio(app, SERI_BACK, ended('no-answer'));
    expect(res.text).toContain(`<Say>${NOBODY_TOOK_GOODBYE}</Say><Hangup/>`);
    expect(res.text).not.toContain('<ConversationRelay');
    const [kept] = keepCallResult.mock.calls[0];
    expect(kept).toMatchObject({ callId: 51, result: 'transfer_missed', callback: { note: TRANSFER_MISSED_NOTE, timeZone: 'America/Phoenix' } });
    expect(kept.callback!.at.getTime()).toBeGreaterThanOrEqual(before);
    expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA951', outcome: 'no_answer', durationSec: 0 });
  });

  it('the caller gone as it rang: transfer_missed, the call ended - nothing booked, nothing said', async () => {
    const { app } = await on();
    const res = await fromTwilio(app, SERI_BACK, ended('no-answer', { CallStatus: 'completed' }));
    expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
    expect(keepCallResult).toHaveBeenCalledWith({ callId: 51, result: 'transfer_missed', blockNumber: false });
    expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA951', outcome: 'no_answer', durationSec: 0 });
  });

  it('a row that is not hers, or automated calls off: nothing', async () => {
    seriCallToUs.mockResolvedValue(null);
    const { app } = await on();
    expect((await fromTwilio(app, SERI_BACK, ended('no-answer'))).text).toMatch(/<Response><Hangup\/><\/Response>$/);
    expect(keepCallResult).not.toHaveBeenCalled();
    const off = await buildApp({ twilio: SETTINGS, autoCalls: false });
    expect((await fromTwilio(off.app, SERI_BACK, ended('no-answer'))).status).toBe(404);
  });
});

describe('the transfer (T15a) - Seri\'s "yes" put through (A14)', () => {
  const yes = SAID_YES;
  const CLAIM = '/api/webhooks/twilio/auto/claim?call=42';
  const AFTER = '/api/webhooks/twilio/auto/after?call=42';

  it('accepting and the ringing ending are reached as the others are: never while off, only signed by Twilio', async () => {
    const accepted = { CallSid: 'CA-AGENT', ParentCallSid: 'CA900', To: 'client:dev-agent-16' };
    const ended = { CallSid: 'CA900', DialCallStatus: 'no-answer' };
    const { app: off } = await buildApp({ twilio: SETTINGS, autoCalls: false });
    expect((await fromTwilio(off, CLAIM, accepted)).status).toBe(404);
    expect((await fromTwilio(off, AFTER, ended)).status).toBe(404);
    const { app } = await on();
    expect((await request(app).post(CLAIM).type('form').send(accepted)).status).toBe(403);
    expect((await request(app).post(AFTER).type('form').send(ended)).status).toBe(403);
    expect(takeTransfer).not.toHaveBeenCalled();
    expect(missTransfer).not.toHaveBeenCalled();
    expect(switchOffAfterMissedRing).not.toHaveBeenCalled();
  });

  it('a yes with people free: all of them rung together, as a transfer of a yes - nothing said first, she has said it', async () => {
    freePeople.mockResolvedValue([16, 21]);
    const { app } = await on();
    const res = await fromTwilio(app, AI_AFTER, yes);
    expect(keepCallResult).toHaveBeenCalledWith({ callId: 42, result: null, blockNumber: false });
    expect(res.text).toMatch(/<Response><Dial /);
    expect(res.text).toContain('<Identity>dev-agent-16</Identity>');
    expect(res.text).toContain('<Identity>dev-agent-21</Identity>');
    expect(res.text).toContain('<Parameter name="reason" value="transfer"/>');
    expect(res.text).not.toContain('<Parameter name="step"');
    expect(res.text).toContain('<Parameter name="leadName" value="Priya Sharma"/>');
    expect(res.text).toContain('timeout="25"');
    expect(res.text).toContain('auto/after?call=42&amp;rung=16%2C21"');
  });

  describe('the lead\'s own agent first (T15b)', () => {
    const heldBy = (agentId: number) =>
      transferContext.mockResolvedValue({
        kind: 'lead',
        lead: { id: 7, name: 'Priya Sharma', phone: '+15550100016' },
        heldBy: agentId,
      });

    it('free: they ring alone, and the end is told who, so the others are rung next', async () => {
      freePeople.mockResolvedValue([16, 21]);
      heldBy(21);
      const { app } = await on();
      const res = await fromTwilio(app, AI_AFTER, yes);
      expect(res.text.match(/<Client /g)).toHaveLength(1);
      expect(res.text).toContain('<Identity>dev-agent-21</Identity>');
      expect(res.text).toContain('auto/after?call=42&amp;holder=21"');
    });

    it('not free: everyone free at once, nobody waited for', async () => {
      freePeople.mockResolvedValue([16, 30]);
      heldBy(21);
      const { app } = await on();
      const res = await fromTwilio(app, AI_AFTER, yes);
      expect(res.text.match(/<Client /g)).toHaveLength(2);
      expect(res.text).not.toContain('holder=');
    });

    describe('they let it ring out', () => {
      const HOLDER_AFTER = '/api/webhooks/twilio/auto/after?call=42&holder=21';
      const rangOut = { CallSid: 'CA900', CallStatus: 'in-progress', DialCallStatus: 'no-answer' };

      it('everyone else free rings now - not them, nothing said, still a transfer of a yes', async () => {
        freePeople.mockResolvedValue([16, 21, 30]);
        const { app } = await on();
        const res = await fromTwilio(app, HOLDER_AFTER, rangOut);
        expect(res.text).toMatch(/<Response><Dial /);
        expect(res.text).not.toContain('dev-agent-21');
        expect(res.text).toContain('<Identity>dev-agent-16</Identity>');
        expect(res.text).toContain('<Identity>dev-agent-30</Identity>');
        expect(res.text).toContain('<Parameter name="reason" value="transfer"/>');
        expect(res.text).not.toContain('<Parameter name="step"');
        expect(res.text).toContain('auto/after?call=42&amp;rung=16%2C30"');
        expect(missTransfer).not.toHaveBeenCalled();
      });

      it('a step left in the address by a ring placed before B54: not read - everyone else rung all the same, with none', async () => {
        freePeople.mockResolvedValue([16, 21, 30]);
        const { app } = await on();
        const res = await fromTwilio(app, '/api/webhooks/twilio/auto/after?call=42&step=10&holder=21', rangOut);
        expect(res.text).toContain('<Identity>dev-agent-16</Identity>');
        expect(res.text).toContain('<Identity>dev-agent-30</Identity>');
        expect(res.text).not.toContain('<Parameter name="step"');
        expect(res.text).toContain('auto/after?call=42&amp;rung=16%2C30"');
      });

      it('declined because they were busy - the same', async () => {
        freePeople.mockResolvedValue([16]);
        const { app } = await on();
        const res = await fromTwilio(app, HOLDER_AFTER, { ...rangOut, DialCallStatus: 'busy' });
        expect(res.text).toContain('<Identity>dev-agent-16</Identity>');
      });

      it('nobody else free: the busy line, transfer_missed', async () => {
        freePeople.mockResolvedValue([21]);
        const { app } = await on();
        const res = await fromTwilio(app, HOLDER_AFTER, rangOut);
        expect(missTransfer).toHaveBeenCalledWith(42);
        expect(res.text).toContain('All our agents are busy right now.');
        expect(res.text).not.toContain('<Dial');
      });

      it('the lead hung up while it rang: nobody else is rung - transfer_missed, so an agent calls back', async () => {
        freePeople.mockResolvedValue([16]);
        const { app } = await on();
        const res = await fromTwilio(app, HOLDER_AFTER, { ...rangOut, CallStatus: 'completed' });
        expect(freePeople).not.toHaveBeenCalled();
        expect(missTransfer).toHaveBeenCalledWith(42);
        expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
      });
    });
  });

  it('a yes after the voicemail message took the call (T18) rings nobody - the message took it as the result was kept', async () => {
    freePeople.mockResolvedValue([16]);
    keepCallResult.mockResolvedValue({ saved: false, leadId: 7, takenByVerdict: true, callbackId: null });
    const logged = jest.spyOn(console, 'log');
    const { app } = await on();
    const res = await fromTwilio(app, AI_AFTER, yes);
    expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
    expect(holdCall).not.toHaveBeenCalled();
    // Logged as what it is - never as a transfer or a hold.
    const events = logged.mock.calls.map(([line]) => String(line).match(/"event":"([a-z_.]+)"/)?.[1]);
    logged.mockRestore();
    expect(events).toContain('auto_call.after_takeover');
    expect(events).not.toContain('auto_call.transfer');
    expect(events).not.toContain('auto_call.hold');
  });

  it('a yes said as the lead hung up rings nobody', async () => {
    freePeople.mockResolvedValue([16]);
    const { app } = await on();
    const res = await fromTwilio(app, AI_AFTER, { ...yes, CallStatus: 'completed' });
    expect(freePeople).not.toHaveBeenCalled();
    expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
  });

  describe('a person accepts', () => {
    const accepted = { CallSid: 'CA-AGENT', ParentCallSid: 'CA900', To: 'client:dev-agent-16', CallStatus: 'in-progress' };

    it('the lead becomes theirs - on the automated call this leg belongs to - and they are connected', async () => {
      const { app } = await on();
      const res = await fromTwilio(app, CLAIM, accepted);
      expect(linkAutomatedCall).toHaveBeenCalledWith(42, 'CA900');
      expect(takeTransfer).toHaveBeenCalledWith(42, 16);
      expect(res.text).toMatch(/<Response\/>$/);
    });

    it('refused - deactivated while it rang, or taken by another: their leg is hung up', async () => {
      takeTransfer.mockResolvedValue({ ok: false, reason: 'inactive' });
      const { app } = await on();
      expect((await fromTwilio(app, CLAIM, accepted)).text).toMatch(/<Hangup\/>/);
    });

    it('a leg of some other Twilio call takes nothing', async () => {
      linkAutomatedCall.mockResolvedValue(false);
      const { app } = await on();
      const res = await fromTwilio(app, CLAIM, { ...accepted, ParentCallSid: 'CA-OTHER' });
      expect(takeTransfer).not.toHaveBeenCalled();
      expect(res.text).toMatch(/<Hangup\/>/);
    });

    it('a browser not of this server - production\'s name on a laptop - takes nothing', async () => {
      const { app } = await on();
      const res = await fromTwilio(app, CLAIM, { ...accepted, To: 'client:agent-16' });
      expect(takeTransfer).not.toHaveBeenCalled();
      expect(res.text).toMatch(/<Hangup\/>/);
    });

    it('the database failing still connects them - the lead is waiting for a person', async () => {
      takeTransfer.mockRejectedValue(new Error('connection refused'));
      const { app } = await on();
      const res = await fromTwilio(app, CLAIM, accepted);
      expect(res.status).toBe(200);
      expect(res.text).toMatch(/<Response\/>$/);
    });
  });

  describe('the ringing ends', () => {
    it('taken, and they talked: nothing more to say, nothing saved here, nobody switched off', async () => {
      const { app } = await on();
      const res = await fromTwilio(app, `${AFTER}&rung=16,19`, { CallSid: 'CA900', DialCallStatus: 'completed' });
      expect(res.text).toMatch(/<Response\/>$/);
      expect(missTransfer).not.toHaveBeenCalled();
      expect(transferRings).not.toHaveBeenCalled();
      expect(switchOffAfterMissedRing).not.toHaveBeenCalled();
    });

    it('"completed", but the accept was refused - nobody\'s call: transfer_missed, and the busy line, not taken (review H9)', async () => {
      transferTakenBy.mockResolvedValue(null);
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, { CallSid: 'CA900', DialCallStatus: 'completed' });
      expect(transferTakenBy).toHaveBeenCalledWith(42);
      expect(missTransfer).toHaveBeenCalledWith(42);
      expect(res.text).toContain('All our agents are busy right now. An agent will call you back shortly.</Say><Hangup/>');
    });

    it.each(['no-answer', 'busy', 'failed', 'canceled'])('%s - nobody took it: transfer_missed, and the busy line', async (status) => {
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, { CallSid: 'CA900', DialCallStatus: status });
      expect(missTransfer).toHaveBeenCalledWith(42);
      expect(res.text).toContain('All our agents are busy right now. An agent will call you back shortly.</Say><Hangup/>');
    });

    describe('who let it ring out has their switch turned off (T15c)', () => {
      const ranOut = { CallSid: 'CA900', CallStatus: 'in-progress', DialCallStatus: 'no-answer' };

      it('several rung: Twilio is asked how each ring ended - only those whose own ring ran out', async () => {
        const at = new Date('2026-10-20T23:46:20Z');
        transferRings.mockResolvedValue([
          { to: 'client:dev-agent-16', status: 'no-answer', startedAt: at, durationSec: 0 },
          { to: 'client:dev-agent-19', status: 'busy', startedAt: at, durationSec: 0 },
          { to: 'client:agent-30', status: 'no-answer', startedAt: at, durationSec: 0 },
        ]);
        const { app } = await on();
        const res = await fromTwilio(app, `${AFTER}&rung=16,19,30`, ranOut);
        expect(res.text).toContain('All our agents are busy right now.');
        await afterResponse();
        expect(transferRings).toHaveBeenCalledWith(SETTINGS, 'CA900');
        // 19 declined; 30 is rung here only as dev-agent-30, so production's agent-30 is not them.
        expect(switchOffAfterMissedRing.mock.calls.map((c) => [c[1], c[2]])).toEqual([[16, 42]]);
      });

      it('someone rung more than once on the call: their latest ring decides', async () => {
        transferRings.mockResolvedValue([
          { to: 'client:dev-agent-16', status: 'busy', startedAt: new Date('2026-10-20T23:46:20Z'), durationSec: 0 },
          { to: 'client:dev-agent-16', status: 'no-answer', startedAt: new Date('2026-10-20T23:45:20Z'), durationSec: 0 },
          { to: 'client:dev-agent-19', status: 'no-answer', startedAt: new Date('2026-10-20T23:46:20Z'), durationSec: 0 },
        ]);
        const { app } = await on();
        await fromTwilio(app, `${AFTER}&rung=16,19`, ranOut);
        await afterResponse();
        expect(switchOffAfterMissedRing.mock.calls.map((c) => c[1])).toEqual([19]);
      });

      it('the lead\'s own agent, rung alone, let it ring out: switched off - no need to ask Twilio', async () => {
        freePeople.mockResolvedValue([16]);
        const { app } = await on();
        await fromTwilio(app, `${AFTER}&holder=21`, ranOut);
        await afterResponse();
        expect(transferRings).not.toHaveBeenCalled();
        expect(switchOffAfterMissedRing.mock.calls.map((c) => [c[1], c[2]])).toEqual([[21, 42]]);
      });

      it('they declined instead: not switched off', async () => {
        const { app } = await on();
        await fromTwilio(app, `${AFTER}&holder=21`, { ...ranOut, DialCallStatus: 'busy' });
        await afterResponse();
        expect(switchOffAfterMissedRing).not.toHaveBeenCalled();
      });

      it('the lead hung up while it rang: nobody - it was not left to run out', async () => {
        const { app } = await on();
        await fromTwilio(app, `${AFTER}&rung=16,19`, { ...ranOut, CallStatus: 'completed' });
        await afterResponse();
        expect(transferRings).not.toHaveBeenCalled();
        expect(switchOffAfterMissedRing).not.toHaveBeenCalled();
      });

      it('Twilio cannot be asked: nobody, and the lead still hears the busy line', async () => {
        transferRings.mockResolvedValue(null);
        const { app } = await on();
        const res = await fromTwilio(app, `${AFTER}&rung=16,19`, ranOut);
        expect(res.text).toContain('All our agents are busy right now.');
        await afterResponse();
        expect(switchOffAfterMissedRing).not.toHaveBeenCalled();
      });

      it('who was rung not in the address the server wrote: nobody', async () => {
        const { app } = await on();
        await fromTwilio(app, `${AFTER}&rung=16;drop`, ranOut);
        await afterResponse();
        expect(switchOffAfterMissedRing).not.toHaveBeenCalled();
      });
    });

    it('the lead hung up while it rang: transfer_missed, and nothing said to nobody', async () => {
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, { CallSid: 'CA900', CallStatus: 'completed', DialCallStatus: 'canceled' });
      expect(missTransfer).toHaveBeenCalledWith(42);
      expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
    });
  });
});

describe('how it ended', () => {
  const STATUS = '/api/webhooks/twilio/auto/status?call=42';

  it('is saved on the row, as every call\'s end is - answered, with its length - then the call given a result if it has none', async () => {
    const { app } = await on();
    const res = await fromTwilio(app, STATUS, { CallSid: 'CA900', CallStatus: 'completed', CallDuration: '31' });
    expect(res.status).toBe(204);
    expect(linkAutomatedCall).toHaveBeenCalledWith(42, 'CA900');
    expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA900', outcome: 'answered', durationSec: 31 });
    expect(settleAutomatedCall).toHaveBeenCalledWith(42);
    expect(finishCall.mock.invocationCallOrder[0]).toBeLessThan(settleAutomatedCall.mock.invocationCallOrder[0]);
    expect(sendMissedCallText).not.toHaveBeenCalled();
  });

  it('a call nobody answered is no answer, with no talk time - and never a missed-call text', async () => {
    const { app } = await on();
    await fromTwilio(app, STATUS, { CallSid: 'CA900', CallStatus: 'no-answer', CallDuration: '0' });
    expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA900', outcome: 'no_answer', durationSec: 0 });
    expect(sendMissedCallText).not.toHaveBeenCalled();
  });

  it('a report about a row that is not this call saves nothing', async () => {
    linkAutomatedCall.mockResolvedValue(false);
    const { app } = await on();
    expect((await fromTwilio(app, STATUS, { CallSid: 'CA999', CallStatus: 'completed', CallDuration: '5' })).status).toBe(204);
    expect(finishCall).not.toHaveBeenCalled();
  });
});

describe('who picked up', () => {
  const AMD = '/api/webhooks/twilio/auto/amd?call=42';

  it('is kept on the row: a machine, however Twilio words it', async () => {
    const { app } = await on();
    expect((await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'machine_end_beep' })).status).toBe(204);
    await afterResponse();
    expect(recordAnsweredBy).toHaveBeenCalledWith({ callSid: 'CA900', answeredBy: 'machine' });
  });

  it('a verdict it does not know is ignored', async () => {
    const { app } = await on();
    await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'robot' });
    await afterResponse();
    expect(recordAnsweredBy).not.toHaveBeenCalled();
    expect(actOnVerdict).not.toHaveBeenCalled();
  });

  describe('voicemail (T18)', () => {
    it('a beep heard: the message, in the bucket\'s voice, our number digit by digit, then the call ends', async () => {
      const { app } = await on();
      expect((await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'machine_end_beep' })).status).toBe(204);
      await afterResponse();
      expect(actOnVerdict.mock.calls[0].slice(0, 2)).toEqual([42, 'beep']);
      const [settings, callSid, twiml] = replaceCall.mock.calls[0];
      expect([settings, callSid]).toEqual([SETTINGS, 'CA900']);
      expect(twiml).toBe(
        '<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Google.en-US-Chirp3-HD-Leda">' +
          'Hi, this is Seri calling from eDrugstore with a quick message - we\'re offering antibiotics at 25% off right now. ' +
          'We\'d love to connect. Please call us back at 4 8 0, 5 3 0, 8 5 8 2. Thanks, and have a great day!</Say><Pause length="1"/><Hangup/></Response>'
      );
    });

    it("Seri's next-day call (F28): its own message - their name, the day they called, no offer", async () => {
      callBackPerson.mockResolvedValue({ firstName: 'ana', phone: '+14805550100', calledAt: new Date(Date.now() - 24 * 3600_000) });
      const { app } = await on();
      await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'machine_end_beep' });
      await afterResponse();
      expect(replaceCall.mock.calls[0][2]).toBe(
        '<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Google.en-US-Chirp3-HD-Leda">' +
          'Hi Ana, this is Seri from eDrugstore. We saw you called us yesterday and wanted to get back to you. ' +
          'Please call us back at 4 8 0, 5 3 0, 8 5 8 2. Thank you, and have a great day!</Say><Pause length="1"/><Hangup/></Response>'
      );
    });

    it('the message is the call\'s bucket\'s, in its voice (B50, B53)', async () => {
      loadCallLines.mockResolvedValue({ ...ANTIBIOTICS_LINES, voicemailBody: 'Weight loss: call {callback_number}.' });
      const { app } = await on();
      await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'machine_end_beep' });
      await afterResponse();
      expect(replaceCall.mock.calls[0][2]).toContain('<Say voice="Google.en-US-Chirp3-HD-Leda">Weight loss: call 4 8 0, 5 3 0, 8 5 8 2.</Say>');
    });

    it('a machine with no beep heard is acted on too - the database decides with what the call has heard (onVerdict)', async () => {
      const { app } = await on();
      await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'machine_end_other' });
      await afterResponse();
      expect(actOnVerdict.mock.calls[0].slice(0, 2)).toEqual([42, 'machine']);
    });

    it('a fax: hung up on', async () => {
      const { app } = await on();
      await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'fax' });
      await afterResponse();
      expect(actOnVerdict.mock.calls[0].slice(0, 2)).toEqual([42, 'fax']);
      expect(replaceCall.mock.calls[0][2]).toMatch(/<Response><Hangup\/><\/Response>$/);
    });

    it('a person, or Twilio not sure: kept, and nothing else happens', async () => {
      const { app } = await on();
      for (const verdict of ['human', 'unknown']) {
        await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: verdict });
      }
      await afterResponse();
      expect(recordAnsweredBy).toHaveBeenCalledTimes(2);
      expect(actOnVerdict).not.toHaveBeenCalled();
    });

    it('a verdict already kept - Twilio sending it again: acted on once only', async () => {
      recordAnsweredBy.mockResolvedValue(false);
      const { app } = await on();
      await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'machine_end_beep' });
      await afterResponse();
      expect(actOnVerdict).not.toHaveBeenCalled();
    });

    it('Twilio has its answer first: the database failing after it changes nothing Twilio sees', async () => {
      actOnVerdict.mockRejectedValue(new Error('database down'));
      const { app } = await on();
      expect((await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'machine_end_beep' })).status).toBe(204);
      await afterResponse();
      expect(replaceCall).not.toHaveBeenCalled();
    });

    it('no lines for the call: nothing to say, nothing done', async () => {
      loadCallLines.mockResolvedValue(null);
      const { app } = await on();
      await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'machine_end_beep' });
      await afterResponse();
      expect(actOnVerdict).not.toHaveBeenCalled();
    });

    it('a row that is not this call: nothing kept, nothing done', async () => {
      linkAutomatedCall.mockResolvedValue(false);
      const { app } = await on();
      expect((await fromTwilio(app, AMD, { CallSid: 'CA999', AnsweredBy: 'machine_end_beep' })).status).toBe(204);
      await afterResponse();
      expect(recordAnsweredBy).not.toHaveBeenCalled();
      expect(actOnVerdict).not.toHaveBeenCalled();
    });

    it('a ring cut short by the message: nobody switched off, nothing more said', async () => {
      takenByVerdict.mockResolvedValue(true);
      const { app } = await on();
      const res = await fromTwilio(app, '/api/webhooks/twilio/auto/after?call=42&rung=16%2C21', {
        CallSid: 'CA900',
        CallStatus: 'in-progress',
        DialCallStatus: 'no-answer',
      });
      expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
      await afterResponse();
      expect(missTransfer).not.toHaveBeenCalled();
      expect(transferRings).not.toHaveBeenCalled();
      expect(switchOffAfterMissedRing).not.toHaveBeenCalled();
    });
  });
});

describe('the hold line (T16)', () => {
  const yes = SAID_YES;
  const AFTER = '/api/webhooks/twilio/auto/after?call=42';
  const HOLD = '/api/webhooks/twilio/auto/hold?call=42';
  const live = { CallSid: 'CA900', CallStatus: 'in-progress' };
  const toHold = 'https://calls.example.com/api/webhooks/twilio/auto/hold?call=42';

  it('a yes with nobody free, while someone is on a call: the hold line, then on hold - the result kept first', async () => {
    someoneOnOrJustOffCall.mockResolvedValue(true);
    const { app } = await on();
    const res = await fromTwilio(app, AI_AFTER, yes);
    expect(keepCallResult).toHaveBeenCalledWith({ callId: 42, result: null, blockNumber: false });
    expect(res.text).toContain('<Response><Say voice="Google.en-US-Chirp3-HD-Leda">All our agents are on other calls. Please stay on the line.</Say>');
    expect(res.text).toContain(`<Redirect method="POST">${toHold}</Redirect>`);
    expect(holdCall).toHaveBeenCalledWith(42);
    expect(keepCallResult.mock.invocationCallOrder[0]).toBeLessThan(holdCall.mock.invocationCallOrder[0]);
    // Another call's transfer ringing counts as someone coming - never this
    // call's own (T20 review).
    expect(someoneOnOrJustOffCall.mock.calls[0][1]).toBe(42);
  });

  it('the place in line in the bucket\'s words and voice (B53)', async () => {
    loadCallLines.mockResolvedValue({ ...ANTIBIOTICS_LINES, voice: 'Polly.Joanna', holdNextBody: 'Weight loss: you are next.' });
    holdState.mockResolvedValue({ waitedSeconds: 30, place: 1 });
    someoneComing.mockResolvedValue(true);
    const { app } = await on();
    const res = await fromTwilio(app, HOLD, live);
    expect(res.text).toContain('<Say voice="Polly.Joanna">Weight loss: you are next.</Say><Play>');
  });

  it('a yes with nobody free and nobody on a call: the busy line at once, as before', async () => {
    const { app } = await on();
    const res = await fromTwilio(app, AI_AFTER, yes);
    expect(res.text).toContain('All our agents are busy right now.');
    expect(holdCall).not.toHaveBeenCalled();
  });

  it('the ring ran out, someone is on a call: on hold, not missed', async () => {
    someoneOnOrJustOffCall.mockResolvedValue(true);
    const { app } = await on();
    const res = await fromTwilio(app, `${AFTER}&rung=16,19`, { ...live, DialCallStatus: 'no-answer' });
    expect(res.text).toContain('All our agents are on other calls. Please stay on the line.');
    expect(res.text).toContain(`<Redirect method="POST">${toHold}</Redirect>`);
    expect(holdCall).toHaveBeenCalledWith(42);
    expect(missTransfer).not.toHaveBeenCalled();
  });

  it('the lead\'s own agent let it ring out, nobody else free, someone on a call: on hold', async () => {
    freePeople.mockResolvedValue([21]);
    someoneOnOrJustOffCall.mockResolvedValue(true);
    const { app } = await on();
    const res = await fromTwilio(app, `${AFTER}&holder=21`, { ...live, DialCallStatus: 'no-answer' });
    expect(res.text).toContain('Please stay on the line.');
    expect(holdCall).toHaveBeenCalledWith(42);
  });

  it('the lead hung up while it rang: never on hold', async () => {
    someoneOnOrJustOffCall.mockResolvedValue(true);
    const { app } = await on();
    await fromTwilio(app, `${AFTER}&rung=16,19`, { ...live, CallStatus: 'completed', DialCallStatus: 'no-answer' });
    expect(holdCall).not.toHaveBeenCalled();
    expect(missTransfer).toHaveBeenCalledWith(42);
  });

  describe('waiting', () => {
    it('first in line: "You are next.", a track of Twilio\'s hold music, then back here', async () => {
      someoneComing.mockResolvedValue(true);
      holdState.mockResolvedValue({ waitedSeconds: 5, place: 1 });
      const { app } = await on();
      const res = await fromTwilio(app, HOLD, live);
      expect(res.text).toContain('>You are next.</Say><Play>https://s3.amazonaws.com/com.twilio.music.classical/');
      // The track after it comes next, counted on the address (review M21).
      expect(res.text).toMatch(new RegExp(`</Play><Redirect method="POST">${toHold.replace(/[?]/g, '\\?')}&amp;track=\\d+</Redirect></Response>$`));
      expect(missTransfer).not.toHaveBeenCalled();
    });

    it('a track ended: the next one, never the same twice running (review M21)', async () => {
      someoneComing.mockResolvedValue(true);
      holdState.mockResolvedValue({ waitedSeconds: 5, place: 1 });
      const { app } = await on();
      const first = await fromTwilio(app, HOLD, live);
      const [, played, next] = /<Play>([^<]+)<\/Play><Redirect method="POST">[^<]*track=(\d+)</.exec(first.text) ?? [];
      const second = await fromTwilio(app, `${HOLD}&track=${next}`, live);
      const [, playedNext, after] = /<Play>([^<]+)<\/Play><Redirect method="POST">[^<]*track=(\d+)</.exec(second.text) ?? [];
      expect(playedNext).not.toBe(played);
      expect(Number(after)).toBe(Number(next) + 1);
    });

    it('further back: "You are number 2 in line."', async () => {
      someoneComing.mockResolvedValue(true);
      holdState.mockResolvedValue({ waitedSeconds: 400, place: 2 });
      const { app } = await on();
      expect((await fromTwilio(app, HOLD, live)).text).toContain('>You are number 2 in line.</Say>');
    });

    it('nobody coming any more - nobody on a call, nobody free who has not had them: the busy line, transfer_missed', async () => {
      holdState.mockResolvedValue({ waitedSeconds: 90, place: 1 });
      const { app } = await on();
      const res = await fromTwilio(app, HOLD, live);
      expect(res.text).toContain('All our agents are busy right now. An agent will call you back shortly.</Say><Hangup/>');
      expect(missTransfer).toHaveBeenCalledWith(42);
    });

    it('waited the safety stop\'s length: the busy line, though someone may still come', async () => {
      someoneComing.mockResolvedValue(true);
      readHoldMaxSeconds.mockResolvedValue(300);
      holdState.mockResolvedValue({ waitedSeconds: 300, place: 1 });
      const { app } = await on();
      expect((await fromTwilio(app, HOLD, live)).text).toContain('All our agents are busy right now.');
      expect(missTransfer).toHaveBeenCalledWith(42);
    });

    it('no longer on hold - sent here twice at once: the busy line again, never music', async () => {
      someoneComing.mockResolvedValue(true);
      const { app } = await on();
      const res = await fromTwilio(app, HOLD, live);
      expect(res.text).toContain('All our agents are busy right now.');
      expect(res.text).not.toContain('<Play>');
    });

    it('the lead has hung up: nothing said, nothing changed - the call\'s end settles it', async () => {
      holdState.mockResolvedValue({ waitedSeconds: 90, place: 1 });
      const { app } = await on();
      const res = await fromTwilio(app, HOLD, { ...live, CallStatus: 'completed' });
      expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
      expect(missTransfer).not.toHaveBeenCalled();
    });

    it('reached as the others are: never while off, only signed by Twilio', async () => {
      const { app: off } = await buildApp({ twilio: SETTINGS, autoCalls: false });
      expect((await fromTwilio(off, HOLD, live)).status).toBe(404);
      const { app } = await on();
      expect((await request(app).post(HOLD).type('form').send(live)).status).toBe(403);
      expect(holdState).not.toHaveBeenCalled();
    });
  });
});

describe('a lead on hold offered to whoever came free (T17)', () => {
  const OFFER = '/api/webhooks/twilio/auto/offer?call=42&offer=7';
  const HOLD = '/api/webhooks/twilio/auto/hold?call=42';
  const AFTER = '/api/webhooks/twilio/auto/after?call=42&offer=7';
  const live = { CallSid: 'CA900', CallStatus: 'in-progress' };
  const toHold = 'https://calls.example.com/api/webhooks/twilio/auto/hold?call=42';

  describe('the ring', () => {
    it('rings only the person the offer names, for the offer\'s ring time, as a transfer of the lead\'s yes', async () => {
      liveOffer.mockResolvedValue({ offerId: 7, agentId: 19 });
      const { app } = await on();
      const res = await fromTwilio(app, OFFER, live);
      expect(liveOffer).toHaveBeenCalledWith(42, 7);
      expect(res.text).toMatch(/<Response><Dial timeout="20"/);
      expect(res.text.match(/<Client /g)).toHaveLength(1);
      expect(res.text).toContain('<Identity>dev-agent-19</Identity>');
      expect(res.text).toContain('<Parameter name="reason" value="transfer"/>');
      expect(res.text).not.toContain('<Parameter name="step"');
      expect(res.text).toContain('<Parameter name="ring" value="group"/>');
      expect(res.text).toContain('auto/after?call=42&amp;offer=7"');
      // The music stops and it rings: nothing said, no notice again.
      expect(res.text).not.toContain('<Say');
    });

    it('the offer gone - ended, or never heard back: back on hold, where it is decided again', async () => {
      const { app } = await on();
      const res = await fromTwilio(app, OFFER, live);
      expect(res.text).toContain(`<Redirect method="POST">${toHold}</Redirect>`);
      expect(res.text).not.toContain('<Dial');
    });

    it('the lead hung up as the music was cut: the offer ended hung_up, nothing rung', async () => {
      liveOffer.mockResolvedValue({ offerId: 7, agentId: 19 });
      const { app } = await on();
      const res = await fromTwilio(app, OFFER, { ...live, CallStatus: 'completed' });
      expect(endOffer).toHaveBeenCalledWith(42, 7, 'hung_up');
      expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
      expect(liveOffer).not.toHaveBeenCalled();
    });

    it('a call that is not ours to ring: the offer ended unsent, back on hold', async () => {
      liveOffer.mockResolvedValue({ offerId: 7, agentId: 19 });
      transferContext.mockResolvedValue(null);
      const { app } = await on();
      const res = await fromTwilio(app, OFFER, live);
      expect(endOffer).toHaveBeenCalledWith(42, 7, 'unsent');
      expect(res.text).toContain(`<Redirect method="POST">${toHold}</Redirect>`);
    });

    it('reached as the others are: never while off, only signed by Twilio', async () => {
      const { app: off } = await buildApp({ twilio: SETTINGS, autoCalls: false });
      expect((await fromTwilio(off, OFFER, live)).status).toBe(404);
      const { app } = await on();
      expect((await request(app).post(OFFER).type('form').send(live)).status).toBe(403);
      expect(liveOffer).not.toHaveBeenCalled();
    });
  });

  it('the music page\'s own request as the music is cut for the ring: the same ring, nothing changed', async () => {
    holdState.mockResolvedValue({ waitedSeconds: 90, place: 1 });
    liveOffer.mockResolvedValue({ offerId: 7, agentId: 19 });
    const { app } = await on();
    const res = await fromTwilio(app, HOLD, live);
    expect(res.text).toContain('<Identity>dev-agent-19</Identity>');
    expect(missTransfer).not.toHaveBeenCalled();
    expect(someoneComing).not.toHaveBeenCalled();
  });

  describe('not taken', () => {
    it('rang out: the offer ended missed, back on hold, and their switch off - no need to ask Twilio', async () => {
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, { ...live, DialCallStatus: 'no-answer' });
      expect(endOffer).toHaveBeenCalledWith(42, 7, 'missed');
      expect(res.text).toContain(`<Redirect method="POST">${toHold}</Redirect>`);
      expect(missTransfer).not.toHaveBeenCalled();
      expect(holdCall).not.toHaveBeenCalled();
      await afterResponse();
      expect(transferRings).not.toHaveBeenCalled();
      expect(switchOffAfterMissedRing.mock.calls.map((c) => [c[1], c[2]])).toEqual([[19, 42]]);
    });

    it('declined: ended declined, back on hold, the switch left on', async () => {
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, { ...live, DialCallStatus: 'busy' });
      expect(endOffer).toHaveBeenCalledWith(42, 7, 'declined');
      expect(res.text).toContain(`<Redirect method="POST">${toHold}</Redirect>`);
      await afterResponse();
      expect(switchOffAfterMissedRing).not.toHaveBeenCalled();
    });

    it('the ring never completed - Twilio failed or cancelled it: ended failed, not declined, the switch left on', async () => {
      const { app } = await on();
      for (const status of ['failed', 'canceled']) {
        endOffer.mockClear();
        const res = await fromTwilio(app, AFTER, { ...live, DialCallStatus: status });
        expect(endOffer).toHaveBeenCalledWith(42, 7, 'failed');
        expect(res.text).toContain(`<Redirect method="POST">${toHold}</Redirect>`);
      }
      await afterResponse();
      expect(switchOffAfterMissedRing).not.toHaveBeenCalled();
    });

    it('the lead hung up while it rang: ended hung_up, transfer_missed - an agent calls back', async () => {
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, { ...live, CallStatus: 'completed', DialCallStatus: 'no-answer' });
      expect(endOffer).toHaveBeenCalledWith(42, 7, 'hung_up');
      expect(missTransfer).toHaveBeenCalledWith(42);
      expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
      await afterResponse();
      expect(switchOffAfterMissedRing).not.toHaveBeenCalled();
    });

    it('taken: nothing more here - the claim ended the offer', async () => {
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, { ...live, DialCallStatus: 'completed' });
      expect(res.text).toMatch(/<Response\/>$/);
      expect(endOffer).not.toHaveBeenCalled();
    });
  });

  it('a yes put on hold before any ring hears the recording notice - whoever takes them later is recorded', async () => {
    someoneOnOrJustOffCall.mockResolvedValue(true);
    const { app } = await buildApp({ twilio: { ...SETTINGS, transcriptionServiceSid: `GA${'4'.repeat(32)}` }, autoCalls: true });
    const res = await fromTwilio(app, AI_AFTER, SAID_YES);
    expect(res.text).toContain('Please stay on the line.</Say><Say voice="Google.en-US-Chirp3-HD-Leda">This call may be recorded');
  });
});

describe("a list customer's transfer - their 1 put through as Seri's yes is (C14)", () => {
  const CLAIM = '/api/webhooks/twilio/auto/claim?call=42';
  const AFTER = '/api/webhooks/twilio/auto/after?call=42';
  const OFFER = '/api/webhooks/twilio/auto/offer?call=42&offer=7';
  const HOLD = '/api/webhooks/twilio/auto/hold?call=42';
  const live = { CallSid: 'CA900', CallStatus: 'in-progress' };
  const listParty = { kind: 'list' as const, customer: { id: 9, firstName: 'Cleo', phone: '+15555550901', listId: 3, listName: 'December' }, heldBy: null };

  beforeEach(() => {
    transferContext.mockResolvedValue(listParty);
    takeTransfer.mockResolvedValue({ ok: true, leadId: null, listCustomerId: 9, tookOverFrom: null });
  });

  it('a held list customer offered: the person rung alone, with the customer\'s and the list\'s names - nothing of a lead, no number', async () => {
    liveOffer.mockResolvedValue({ offerId: 7, agentId: 19 });
    const { app } = await on();
    const res = await fromTwilio(app, OFFER, live);
    expect(res.text).toContain('<Identity>dev-agent-19</Identity>');
    for (const [name, value] of [
      ['listCustomerId', '9'],
      ['customerName', 'Cleo'],
      ['listName', 'December'],
      ['ring', 'group'],
      ['reason', 'list'],
    ]) {
      expect(res.text).toContain(`<Parameter name="${name}" value="${value}"/>`);
    }
    expect(res.text).not.toMatch(/<Parameter name="lead/);
    expect(res.text).not.toContain('+1555555');
  });

  it('the same from the hold music\'s own request while its offer is live', async () => {
    holdState.mockResolvedValue({ waitedSeconds: 30, place: 1 });
    liveOffer.mockResolvedValue({ offerId: 7, agentId: 19 });
    const { app } = await on();
    const res = await fromTwilio(app, HOLD, live);
    expect(res.text).toContain('<Parameter name="reason" value="list"/>');
    expect(res.text).not.toMatch(/<Hangup\/>/);
  });

  it('a rep accepts: the call taken - no lead - and they are connected', async () => {
    const { app } = await on();
    const res = await fromTwilio(app, CLAIM, { CallSid: 'CA-AGENT', ParentCallSid: 'CA900', To: 'client:dev-agent-16', CallStatus: 'in-progress' });
    expect(takeTransfer).toHaveBeenCalledWith(42, 16);
    expect(res.text).toMatch(/<Response\/>$/);
  });

  it('nobody took the ring, someone on a call: back on hold - their lines, their place', async () => {
    someoneOnOrJustOffCall.mockResolvedValue(true);
    const { app } = await on();
    const res = await fromTwilio(app, `${AFTER}&rung=16`, { CallSid: 'CA900', DialCallStatus: 'no-answer' });
    expect(holdCall).toHaveBeenCalledWith(42);
    expect(missTransfer).not.toHaveBeenCalled();
    expect(res.text).toContain('auto/hold?call=42');
  });

  it('nobody at all: transfer_missed, and the busy line', async () => {
    const { app } = await on();
    const res = await fromTwilio(app, `${AFTER}&rung=16`, { CallSid: 'CA900', DialCallStatus: 'no-answer' });
    expect(missTransfer).toHaveBeenCalledWith(42);
    expect(res.text).toContain('All our agents are busy right now.');
  });

  it('a request after the voicemail took the call: nothing done', async () => {
    takenByVerdict.mockResolvedValue(true);
    const { app } = await on();
    const res = await fromTwilio(app, `${AFTER}&rung=16`, { CallSid: 'CA900', DialCallStatus: 'no-answer' });
    expect(missTransfer).not.toHaveBeenCalled();
    expect(holdCall).not.toHaveBeenCalled();
    expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
  });
});

describe("a list customer's call answered, and their key (C15)", () => {
  const LIST_ANSWER = '/api/webhooks/twilio/auto/list-answer?call=42';
  const KEY = (ask: 1 | 2) => `/api/webhooks/twilio/auto/list-key?call=42&ask=${ask}`;
  const live = { CallSid: 'CA900', CallStatus: 'in-progress' };
  const listParty = { kind: 'list' as const, customer: { id: 9, firstName: 'Cleo', phone: '+15555550901', listId: 3, listName: 'December' }, heldBy: null };

  beforeEach(() => {
    transferContext.mockResolvedValue(listParty);
    listCallSpeech.mockResolvedValue(LIST_SPEECH);
  });

  it('answered: a second of quiet, then the message and the ask filled for them, keys only, one key, 8 seconds', async () => {
    const { app } = await on();
    const res = await fromTwilio(app, LIST_ANSWER, live);
    expect(res.text).toMatch(/<Response><Pause length="1"\/><Gather /);
    expect(res.text).toContain('input="dtmf"');
    expect(res.text).toContain('numDigits="1"');
    expect(res.text).toContain('timeout="8"');
    expect(res.text).toContain('actionOnEmptyResult="true"');
    expect(res.text).toContain('auto/list-key?call=42&amp;ask=1');
    expect(res.text).toContain('Hi Cleo, this is Test caller about your past order.');
    expect(res.text).toContain('Press 1 to talk to someone now.');
    expect(res.text).not.toContain('speech');
  });

  it('a call not ours, or not a list call: a quiet hang-up, never an error', async () => {
    linkAutomatedCall.mockResolvedValue(false);
    const { app } = await on();
    expect((await fromTwilio(app, LIST_ANSWER, live)).text).toMatch(/<Response><Hangup\/><\/Response>$/);
    linkAutomatedCall.mockResolvedValue(true);
    listCallSpeech.mockResolvedValue(null);
    expect((await fromTwilio(app, LIST_ANSWER, live)).text).toMatch(/<Response><Hangup\/><\/Response>$/);
  });

  it('the database down: a quiet hang-up', async () => {
    listCallSpeech.mockRejectedValue(new Error('connection refused'));
    const { app } = await on();
    const res = await fromTwilio(app, LIST_ANSWER, live);
    expect([res.status, res.text]).toEqual([200, expect.stringMatching(/<Hangup\/>/)]);
  });

  it('1: the key kept, then put through - "Connecting you now", everyone free rung with the list\'s names', async () => {
    freePeople.mockResolvedValue([16, 21]);
    const { app } = await on();
    const res = await fromTwilio(app, KEY(1), { ...live, Digits: '1' });
    expect(listCallResult).toHaveBeenCalledWith(42, { key: '1' });
    expect(res.text).toContain('Connecting you now.');
    expect(res.text).toContain('<Parameter name="reason" value="list"/>');
    expect(res.text.match(/<Client /g)).toHaveLength(2);
  });

  it('1, nobody free and nobody coming: the busy line, kept transfer_missed', async () => {
    const { app } = await on();
    const res = await fromTwilio(app, KEY(1), { ...live, Digits: '1' });
    expect(listCallResult).toHaveBeenCalledWith(42, { result: 'transfer_missed' });
    expect(res.text).toContain('All our agents are busy right now.');
  });

  it('1, nobody free but someone on a call: on hold', async () => {
    someoneOnOrJustOffCall.mockResolvedValue(true);
    const { app } = await on();
    const res = await fromTwilio(app, KEY(1), { ...live, Digits: '1' });
    expect(holdCall).toHaveBeenCalledWith(42);
    expect(res.text).toContain('auto/hold?call=42');
  });

  it.each(['5', '9', '#'])('%s - another key: the ask again, the message not', async (key) => {
    const { app } = await on();
    const res = await fromTwilio(app, KEY(1), { ...live, Digits: key });
    expect(res.text).toContain('auto/list-key?call=42&amp;ask=2');
    expect(res.text).toContain('Press 1 to talk to someone now.');
    expect(res.text).not.toContain('Hi Cleo');
    expect(res.text).not.toContain('<Pause');
    expect(listCallResult).not.toHaveBeenCalled();
  });

  it('nothing the first time: the ask again', async () => {
    const { app } = await on();
    expect((await fromTwilio(app, KEY(1), live)).text).toContain('ask=2');
  });

  it('nothing the second time: the goodbye, kept no_response', async () => {
    const { app } = await on();
    const res = await fromTwilio(app, KEY(2), live);
    expect(listCallResult).toHaveBeenCalledWith(42, { result: 'no_response' });
    expect(res.text).toContain('Thank you for your time. Goodbye.</Say><Hangup/>');
  });

  it('a 1 after the voicemail took the call: nothing - no transfer', async () => {
    listCallResult.mockResolvedValue({ saved: false, keySaved: false, takenByVerdict: true });
    freePeople.mockResolvedValue([16]);
    const { app } = await on();
    const res = await fromTwilio(app, KEY(1), { ...live, Digits: '1' });
    expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
    expect(freePeople).not.toHaveBeenCalled();
  });

  it('no key after the voicemail took the call: nothing said, nothing kept', async () => {
    listCallVerdict.mockResolvedValue('taken');
    const { app } = await on();
    const res = await fromTwilio(app, KEY(2), live);
    expect(listCallResult).not.toHaveBeenCalled();
    expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
  });

  it('a 1 kept already - Twilio asking again: not put through twice', async () => {
    listCallResult.mockResolvedValue({ saved: false, keySaved: false, takenByVerdict: false });
    freePeople.mockResolvedValue([16]);
    const { app } = await on();
    expect((await fromTwilio(app, KEY(1), { ...live, Digits: '1' })).text).not.toContain('<Dial');
  });
});

describe('Seri\'s own yes nobody took: she comes back (F23)', () => {
  const AFTER = '/api/webhooks/twilio/auto/after?call=42';
  const HOLD = '/api/webhooks/twilio/auto/hold?call=42';
  const live = { CallSid: 'CA900', CallStatus: 'in-progress' };
  const canTake = jest.fn(async () => true);
  const withSeri = () => buildApp({ twilio: SETTINGS, autoCalls: true, openAiKey: 'sk-test', seriCanTake: canTake });
  /** Her comeback on the call: intake, back, her end at /auto/ai-after - the time asked, John not checked again. */
  const comesBack = (xml: string) => {
    expect(xml).toContain('<ConversationRelay');
    expect(xml).toContain('<Parameter name="back" value="1"/>');
    expect(xml).toContain('<Parameter name="mode" value="intake"/>');
    expect(xml).toContain(`action="${SETTINGS.publicUrl}/api/webhooks/twilio/auto/ai-after?call=42"`);
    expect(xml).toContain('Sorry, nobody could pick up just now');
    expect(xml).toContain('When would be a good time for someone to call you back?');
    expect(xml).not.toContain('All our agents are busy');
  };
  beforeEach(() => {
    seriComesBack.mockResolvedValue(true);
    poolQuery.mockImplementation(async (sql: string) => {
      if (/first_name/.test(sql)) return { rows: [{ firstName: 'John', packKey: 'antibiotics', callsOn: true }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
  });
  afterEach(() => poolQuery.mockImplementation(async () => ({ rows: [], rowCount: 1 })));

  it('the ring ran out, nobody else, nobody on a call: she comes back - not the busy line, nothing kept', async () => {
    const { app } = await withSeri();
    const res = await fromTwilio(app, `${AFTER}&rung=16,19`, { ...live, DialCallStatus: 'no-answer' });
    comesBack(res.text);
    expect(seriComesBack).toHaveBeenCalledWith(42, canTake);
    expect(missTransfer).not.toHaveBeenCalled();
  });

  it('someone on a call: the hold first, as before - she is not asked', async () => {
    someoneOnOrJustOffCall.mockResolvedValue(true);
    const { app } = await withSeri();
    const res = await fromTwilio(app, `${AFTER}&rung=16,19`, { ...live, DialCallStatus: 'no-answer' });
    expect(res.text).toContain('auto/hold?call=42');
    expect(seriComesBack).not.toHaveBeenCalled();
  });

  it('the hold over with nobody: she comes back', async () => {
    holdState.mockResolvedValue({ waitedSeconds: 90, place: 1 });
    const { app } = await withSeri();
    comesBack((await fromTwilio(app, HOLD, live)).text);
    expect(missTransfer).not.toHaveBeenCalled();
  });

  it('nobody to ring and nobody coming at the yes: she comes back at once', async () => {
    const { app } = await withSeri();
    comesBack((await fromTwilio(app, AI_AFTER, SAID_YES)).text);
    expect(keepCallResult).not.toHaveBeenCalled();
  });

  it('she cannot take it: today\'s busy line, transfer_missed', async () => {
    seriComesBack.mockResolvedValue(false);
    const { app } = await withSeri();
    const res = await fromTwilio(app, `${AFTER}&rung=16,19`, { ...live, DialCallStatus: 'no-answer' });
    expect(res.text).toContain('All our agents are busy right now.');
    expect(missTransfer).toHaveBeenCalledWith(42);
  });
});

describe("a list customer's 1 nobody took goes to Seri (F22)", () => {
  const KEY = '/api/webhooks/twilio/auto/list-key?call=42&ask=1';
  const AFTER = '/api/webhooks/twilio/auto/after?call=42';
  const HOLD = '/api/webhooks/twilio/auto/hold?call=42';
  const live = { CallSid: 'CA900', CallStatus: 'in-progress' };
  const listParty = { kind: 'list' as const, customer: { id: 9, firstName: 'Cleo', phone: '+15555550901', listId: 3, listName: 'December' }, heldBy: null };
  const canTake = jest.fn(async () => true);
  const withSeri = () => buildApp({ twilio: SETTINGS, autoCalls: true, openAiKey: 'sk-test', seriCanTake: canTake });
  const greetingRow = () =>
    poolQuery.mockImplementation(async (sql: string) => {
      if (/first_name/.test(sql)) return { rows: [{ firstName: 'Cleo', packKey: 'antibiotics', callsOn: true }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
  /** Her TwiML on the robot's list call: intake, her end at /auto/ai-after as on her own calls. */
  const seriAnswers = (xml: string) => {
    expect(xml).toContain('<ConversationRelay');
    expect(xml).toContain('<Parameter name="mode" value="intake"/>');
    expect(xml).toContain(`action="${SETTINGS.publicUrl}/api/webhooks/twilio/auto/ai-after?call=42"`);
    expect(xml).toContain('Am I speaking with Cleo?');
    expect(xml).not.toContain('All our agents are busy');
  };
  beforeEach(() => {
    transferContext.mockResolvedValue(listParty);
    listCallSpeech.mockResolvedValue(LIST_SPEECH);
    handListCallToSeri.mockResolvedValue(true);
    greetingRow();
  });
  afterEach(() => poolQuery.mockImplementation(async () => ({ rows: [], rowCount: 1 })));

  it('1, nobody free and nobody coming: to Seri - not the busy line, nothing kept', async () => {
    const { app } = await withSeri();
    const res = await fromTwilio(app, KEY, { ...live, Digits: '1' });
    seriAnswers(res.text);
    expect(handListCallToSeri).toHaveBeenCalledWith(42, canTake, 'press_1');
    expect(listCallResult).not.toHaveBeenCalledWith(42, { result: 'transfer_missed' });
  });

  it('the ring run out, nobody else: to Seri', async () => {
    const { app } = await withSeri();
    const res = await fromTwilio(app, `${AFTER}&rung=16,19`, { ...live, DialCallStatus: 'no-answer' });
    seriAnswers(res.text);
    expect(handListCallToSeri).toHaveBeenCalledWith(42, canTake, 'ring');
    expect(missTransfer).not.toHaveBeenCalled();
  });

  it('the hold over with nobody: to Seri - the hold over for it', async () => {
    holdState.mockResolvedValue({ waitedSeconds: 90, place: 1 });
    const { app } = await withSeri();
    const res = await fromTwilio(app, HOLD, live);
    seriAnswers(res.text);
    expect(handListCallToSeri).toHaveBeenCalledWith(42, canTake, 'hold');
    expect(missTransfer).not.toHaveBeenCalled();
  });

  it('she cannot take it - the database says no: today\'s busy line, transfer_missed', async () => {
    handListCallToSeri.mockResolvedValue(false);
    const { app } = await withSeri();
    const res = await fromTwilio(app, KEY, { ...live, Digits: '1' });
    expect(res.text).toContain('All our agents are busy right now.');
    expect(listCallResult).toHaveBeenCalledWith(42, { result: 'transfer_missed' });
  });

  it('her greeting not to be had: the busy line all the same', async () => {
    poolQuery.mockImplementation(async () => ({ rows: [], rowCount: 1 }));
    const { app } = await withSeri();
    const res = await fromTwilio(app, `${AFTER}&rung=16,19`, { ...live, DialCallStatus: 'no-answer' });
    expect(res.text).toContain('All our agents are busy right now.');
    expect(missTransfer).toHaveBeenCalledWith(42);
  });

  it('without Seri at all: never asked - the busy line, as before', async () => {
    const { app } = await on();
    const res = await fromTwilio(app, KEY, { ...live, Digits: '1' });
    expect(handListCallToSeri).not.toHaveBeenCalled();
    expect(res.text).toContain('All our agents are busy right now.');
  });
});

describe("a list customer's call: a machine, and the wait before the goodbye (C16)", () => {
  const AMD = '/api/webhooks/twilio/auto/amd?call=42';
  const KEY = (ask: 2 | 'wait', wait?: number) =>
    `/api/webhooks/twilio/auto/list-key?call=42&ask=${ask}${wait === undefined ? '' : `&wait=${wait}`}`;
  const live = { CallSid: 'CA900', CallStatus: 'in-progress' };
  const listParty = { kind: 'list' as const, customer: { id: 9, firstName: 'Cleo', phone: '+15555550901', listId: 3, listName: 'December' }, heldBy: null };

  beforeEach(() => {
    transferContext.mockResolvedValue(listParty);
    listCallSpeech.mockResolvedValue(LIST_SPEECH);
  });

  it("a machine: the list's voicemail, filled for them, in the bucket's voice - not the bucket's message", async () => {
    const { app } = await on();
    expect((await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'machine_end_beep' })).status).toBe(204);
    await afterResponse();
    expect(actOnVerdict.mock.calls[0].slice(0, 2)).toEqual([42, 'beep']);
    expect(replaceCall.mock.calls[0][2]).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Google.en-US-Chirp3-HD-Leda">' +
        'Test caller calling back tomorrow.</Say><Pause length="1"/><Hangup/></Response>'
    );
  });

  it("Seri's next-day call to a list customer (F28): her next-day message, not the list's", async () => {
    callBackPerson.mockResolvedValue({ firstName: null, phone: '+15555550901', calledAt: new Date(Date.now() - 24 * 3600_000) });
    const { app } = await on();
    await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'machine_end_beep' });
    await afterResponse();
    expect(replaceCall.mock.calls[0][2]).toContain('>Hi, this is Seri from eDrugstore. We saw you called us yesterday');
    expect(replaceCall.mock.calls[0][2]).not.toContain('Test caller');
    expect(listCallSpeech).not.toHaveBeenCalled();
  });

  it('on the last try: the last voicemail, which promises no other call', async () => {
    listCallSpeech.mockResolvedValue({ ...LIST_SPEECH, lastTry: true });
    const { app } = await on();
    await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'machine_end_beep' });
    await afterResponse();
    expect(replaceCall.mock.calls[0][2]).toContain('>Test caller here. Have a good day.</Say>');
  });

  it("a machine with no beep heard: acted on as for a lead who answered nothing - the list's voicemail", async () => {
    const { app } = await on();
    await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'machine_end_other' });
    await afterResponse();
    expect(actOnVerdict.mock.calls[0].slice(0, 2)).toEqual([42, 'machine']);
    expect(replaceCall.mock.calls[0][2]).toContain('>Test caller calling back tomorrow.</Say>');
  });

  it('a machine verdict after a 1: the database carries on (the key is pressed), so nothing replaces the transfer', async () => {
    actOnVerdict.mockResolvedValue({ action: 'carry_on', tookOver: false });
    const { app } = await on();
    await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'machine_end_beep' });
    await afterResponse();
    expect(replaceCall).not.toHaveBeenCalled();
  });

  it('the second silence before any verdict: a silent wait - one key, 3 seconds, nothing kept, nothing said', async () => {
    listCallVerdict.mockResolvedValue('none');
    const { app } = await on();
    const res = await fromTwilio(app, KEY(2), live);
    expect(res.text).toMatch(/<Response><Gather [^>]*\/><\/Response>$/);
    expect(res.text).toContain('input="dtmf"');
    expect(res.text).toContain('numDigits="1"');
    expect(res.text).toContain('timeout="3"');
    expect(res.text).toContain('auto/list-key?call=42&amp;ask=wait&amp;wait=1');
    expect(res.text).not.toContain('<Say');
    expect(listCallResult).not.toHaveBeenCalled();
  });

  it('then a person, or not sure: the goodbye, kept no_response', async () => {
    const { app } = await on();
    const res = await fromTwilio(app, KEY('wait', 1), live);
    expect(listCallResult).toHaveBeenCalledWith(42, { result: 'no_response' });
    expect(res.text).toContain('Thank you for your time. Goodbye.</Say><Hangup/>');
  });

  it('still no verdict after its waits: the goodbye', async () => {
    listCallVerdict.mockResolvedValue('none');
    const { app } = await on();
    expect((await fromTwilio(app, KEY('wait', 2), live)).text).toContain('ask=wait&amp;wait=3');
    const res = await fromTwilio(app, KEY('wait', 3), live);
    expect(res.text).toContain('Goodbye.</Say><Hangup/>');
  });

  it("a wait landing after a machine's verdict is written but before its voicemail took the call: waits again, never hangs up", async () => {
    listCallVerdict.mockResolvedValue('machine');
    const { app } = await on();
    const res = await fromTwilio(app, KEY('wait', 3), live);
    expect(res.text).toContain('ask=wait&amp;wait=4');
    expect(res.text).not.toContain('Hangup');
    expect(listCallResult).not.toHaveBeenCalled();
  });

  it('the voicemail took the call during the wait: nothing said, nothing kept', async () => {
    listCallVerdict.mockResolvedValue('taken');
    const { app } = await on();
    const res = await fromTwilio(app, KEY('wait', 2), live);
    expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
    expect(listCallResult).not.toHaveBeenCalled();
  });

  it('a 1 during the wait: kept, and put through', async () => {
    listCallVerdict.mockResolvedValue('none');
    freePeople.mockResolvedValue([16]);
    const { app } = await on();
    const res = await fromTwilio(app, KEY('wait', 1), { ...live, Digits: '1' });
    expect(listCallResult).toHaveBeenCalledWith(42, { key: '1' });
    expect(res.text).toContain('Connecting you now.');
    expect(res.text).toContain('<Parameter name="reason" value="list"/>');
  });

  it("a lead's call is untouched: Seri's bucket's message, as before", async () => {
    listCallSpeech.mockResolvedValue(null);
    const { app } = await on();
    await fromTwilio(app, AMD, { CallSid: 'CA900', AnsweredBy: 'machine_end_beep' });
    await afterResponse();
    expect(replaceCall.mock.calls[0][2]).toContain('Hi, this is Seri calling from eDrugstore');
  });
});

describe("a list customer's 2: the form's text (C17)", () => {
  const KEY = (ask: 1 | 2 | 'wait') => `/api/webhooks/twilio/auto/list-key?call=42&ask=${ask}${ask === 'wait' ? '&wait=1' : ''}`;
  const live = { CallSid: 'CA900', CallStatus: 'in-progress' };

  beforeEach(() => {
    listCallSpeech.mockResolvedValue(LIST_SPEECH);
  });

  it('2: the key kept with its result, link_sent; the form-sent line, filled, then the call ends', async () => {
    const { app } = await on();
    const res = await fromTwilio(app, KEY(1), { ...live, Digits: '2' });
    expect(listCallResult).toHaveBeenCalledWith(42, { key: '2', result: 'link_sent' });
    expect(res.text).toContain('>Thank you, Cleo. We have sent you a text with the link. Goodbye.</Say><Hangup/></Response>');
    expect(res.text).not.toContain('<Gather');
  });

  it('then the text, at PUBLIC_URL - after Twilio has its answer, never before', async () => {
    // A send that never finishes: the answer comes all the same.
    sendFormText.mockReturnValue(new Promise(() => undefined));
    const { app } = await on();
    const res = await fromTwilio(app, KEY(2), { ...live, Digits: '2' });
    expect(res.status).toBe(200);
    expect(res.text).toContain('Goodbye.</Say><Hangup/>');
    expect(sendFormText).toHaveBeenCalledWith(42, { formBase: SETTINGS.publicUrl });
  });

  it('at FORM_PUBLIC_URL when the form has its own address', async () => {
    const { app } = await buildApp({ twilio: { ...SETTINGS, formPublicUrl: 'https://form.example.com' }, autoCalls: true });
    await fromTwilio(app, KEY(1), { ...live, Digits: '2' });
    await afterResponse();
    expect(sendFormText).toHaveBeenCalledWith(42, { formBase: 'https://form.example.com' });
  });

  it('2 after the voicemail took the call: nothing said, nothing texted', async () => {
    listCallResult.mockResolvedValue({ saved: false, keySaved: false, takenByVerdict: true });
    const { app } = await on();
    const res = await fromTwilio(app, KEY(1), { ...live, Digits: '2' });
    await afterResponse();
    expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
    expect(sendFormText).not.toHaveBeenCalled();
  });

  it('a key kept already - Twilio asking again: no second text', async () => {
    listCallResult.mockResolvedValue({ saved: false, keySaved: false, takenByVerdict: false });
    const { app } = await on();
    await fromTwilio(app, KEY(1), { ...live, Digits: '2' });
    await afterResponse();
    expect(sendFormText).not.toHaveBeenCalled();
  });

  it('2 during the wait before the goodbye: the form, as any 2', async () => {
    listCallVerdict.mockResolvedValue('none');
    const { app } = await on();
    const res = await fromTwilio(app, KEY('wait'), { ...live, Digits: '2' });
    await afterResponse();
    expect(res.text).toContain('We have sent you a text with the link.');
    expect(sendFormText).toHaveBeenCalledWith(42, { formBase: SETTINGS.publicUrl });
  });

  it('the key failing to be kept: a quiet hang-up, no text', async () => {
    listCallResult.mockRejectedValue(new Error('database down'));
    const { app } = await on();
    const res = await fromTwilio(app, KEY(1), { ...live, Digits: '2' });
    await afterResponse();
    expect(res.text).toMatch(/<Response><Hangup\/><\/Response>$/);
    expect(sendFormText).not.toHaveBeenCalled();
  });
});
