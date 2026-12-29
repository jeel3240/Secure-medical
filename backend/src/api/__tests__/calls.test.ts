/**
 * Browser calling's routes: the browser's three (config, token, ringable) and
 * Twilio's. The database layer is mocked; the route contract, Twilio's
 * signature check and the refusals are what is under test. The SQL is proved by
 * scripts/calls-live-check.ts.
 */
import * as logModule from '../../lib/log';
import request from 'supertest';
import twilio from 'twilio';
import type { TwilioSettings } from '../../twilio-settings';
import type { FinishedCall, IncomingCall, StartCallResult } from '../../db/calls';
import { buildApp, seedUser, signIn } from './helpers';

type StartArgs = Parameters<typeof import('../../db/calls').startCall>;
type FinishArgs = Parameters<typeof import('../../db/calls').finishCall>;
const startCall = jest.fn<Promise<StartCallResult>, StartArgs>();
type IncomingArgs = Parameters<typeof import('../../db/calls').startIncomingCall>;
const finishCall = jest.fn<Promise<FinishedCall>, FinishArgs>();
const startIncomingCall = jest.fn<Promise<IncomingCall>, IncomingArgs>();
type AnsweredArgs = Parameters<typeof import('../../db/calls').recordAnsweredBy>;
const recordAnsweredBy = jest.fn<Promise<boolean>, AnsweredArgs>();
type Taken = Awaited<ReturnType<typeof import('../../db/calls').takeIncomingCall>>;
const takeIncomingCall = jest.fn<Promise<Taken>, [string, number]>();
jest.mock('../../db/calls', () => ({
  startCall: (...a: StartArgs) => startCall(...a),
  finishCall: (...a: FinishArgs) => finishCall(...a),
  startIncomingCall: (...a: IncomingArgs) => startIncomingCall(...a),
  recordAnsweredBy: (...a: AnsweredArgs) => recordAnsweredBy(...a),
  takeIncomingCall: (callSid: string, agentId: number) => takeIncomingCall(callSid, agentId),
  incomingTakenBy: (callSid: string) => incomingTakenBy(callSid),
  incomingCallOf: (callSid: string) => incomingCallOf(callSid),
  missedCallSpeech: (who: SpeechArgs[0]) => missedCallSpeech(who),
  handToSeriAfterRing: (callSid: string, canTake: unknown) => handToSeriAfterRing(callSid, canTake),
}));
const handToSeriAfterRing = jest.fn<Promise<{ callId: number; rang: number | null } | null>, [string, unknown]>();
const incomingCallOf = jest.fn<Promise<{ callId: number; agentId: number | null } | null>, [string]>();
const incomingTakenBy = jest.fn<Promise<number | null>, [string]>();
type SpeechArgs = Parameters<typeof import('../../db/calls').missedCallSpeech>;
const missedCallSpeech = jest.fn<Promise<string | null>, SpeechArgs>();
/** A lead's bucket's line - B33. */
const BUCKET_LINE = 'Thank you for calling the weight-loss line. We will call you back shortly. Goodbye.';
const NEUTRAL_LINE = 'Thank you for calling. Our team member is not available right now. Goodbye.';

type CustomerCallArgs = Parameters<typeof import('../../db/list-calls').startCustomerCall>;
type CustomerCallResult = Awaited<ReturnType<typeof import('../../db/list-calls').startCustomerCall>>;
const startCustomerCall = jest.fn<Promise<CustomerCallResult>, CustomerCallArgs>();
jest.mock('../../db/list-calls', () => ({ startCustomerCall: (...a: CustomerCallArgs) => startCustomerCall(...a) }));

type RecordingArgs = Parameters<typeof import('../../db/transcripts').saveRecording>;
const saveRecording = jest.fn<Promise<boolean>, RecordingArgs>();
jest.mock('../../db/transcripts', () => ({ saveRecording: (...a: RecordingArgs) => saveRecording(...a) }));

const sendMissedCallText = jest.fn<Promise<boolean>, [number]>();
jest.mock('../../db/lead-texts', () => ({
  sendMissedCallText: (leadId: number) => sendMissedCallText(leadId),
}));

type RingableArgs = Parameters<typeof import('../../db/presence').setRingable>;
type Switch = Awaited<ReturnType<typeof import('../../db/presence').setRingable>>;
const setRingable = jest.fn<Promise<Switch>, RingableArgs>();
const switchOffAfterMissedRing = jest.fn<Promise<boolean>, unknown[]>();
jest.mock('../../db/presence', () => ({
  setRingable: (...a: RingableArgs) => setRingable(...a),
  switchOffAfterMissedRing: (...a: unknown[]) => switchOffAfterMissedRing(...a.slice(1)),
}));
type Offer = NonNullable<Awaited<ReturnType<typeof import('../../db/hold-offers').startOffer>>>;
const startOffer = jest.fn<Promise<Offer | null>, [number | null]>();
const endOffer = jest.fn();
jest.mock('../../db/hold-offers', () => ({
  startOffer: (only: number | null) => startOffer(only),
  endOffer: (...a: unknown[]) => endOffer(...a),
}));
const sendToOffer = jest.fn<Promise<boolean>, unknown[]>();
type Ring = { to: string; status: string; startedAt: Date | null; durationSec: number };
const incomingRings = jest.fn<Promise<Ring[] | null>, [unknown, string]>();
jest.mock('../../integrations/twilio-calls', () => ({
  sendToOffer: (...a: unknown[]) => sendToOffer(...a),
  incomingRings: (settings: unknown, callSid: string) => incomingRings(settings, callSid),
}));

// Seri on a call to us (F19): her greeting, and her failing's callback - the rest of her is the relay's.
const seriGreeting = jest.fn<Promise<string | null>, [unknown, number, string, unknown?]>();
jest.mock('../../ai/answer', () => ({ seriGreeting: (...a: [unknown, number, string, unknown?]) => seriGreeting(...a) }));
type KeepArgs = Parameters<typeof import('../../db/auto-calls').keepCallResult>;
const keepCallResult = jest.fn<Promise<{ saved: boolean; leadId: number | null; takenByVerdict: boolean; callbackId: number | null }>, KeepArgs>();
jest.mock('../../db/auto-calls', () => ({ keepCallResult: (...a: KeepArgs) => keepCallResult(...a) }));
type Hours = Awaited<ReturnType<typeof import('../../db/call-script').readCallHours>>;
const readCallHours = jest.fn<Promise<Hours>, unknown[]>();
jest.mock('../../db/call-script', () => ({ readCallHours: (...a: unknown[]) => readCallHours(...a) }));

// The raw archive writes through the pool; here it only has to be called.
const poolQuery = jest.fn(async (_sql: string, _values?: unknown[]) => ({ rows: [], rowCount: 1 }));
jest.mock('../../db/pool', () => ({ pool: { query: (...a: [string, unknown[]?]) => poolQuery(...a) } }));

beforeEach(() => {
  poolQuery.mockClear();
  startCall.mockReset().mockResolvedValue({ ok: true, phone: '+16025550147' });
  startCustomerCall.mockReset().mockResolvedValue({ ok: true, phone: '+16025550133' });
  finishCall.mockReset().mockResolvedValue({ recorded: true, missedLeadId: null, outcome: 'answered' });
  startIncomingCall.mockReset().mockResolvedValue({ kind: 'unknown' });
  recordAnsweredBy.mockReset().mockResolvedValue(true);
  takeIncomingCall.mockReset().mockResolvedValue({ ok: true, leadId: 7, tookOverFrom: null });
  incomingTakenBy.mockReset().mockResolvedValue(19);
  incomingCallOf.mockReset().mockResolvedValue(null);
  switchOffAfterMissedRing.mockReset().mockResolvedValue(true);
  incomingRings.mockReset().mockResolvedValue([]);
  saveRecording.mockReset().mockResolvedValue(true);
  sendMissedCallText.mockReset().mockResolvedValue(true);
  missedCallSpeech.mockReset().mockResolvedValue(BUCKET_LINE);
  setRingable.mockReset().mockResolvedValue({ takingCalls: true, takingCallsWhy: 'by_hand' });
  seriGreeting.mockReset().mockResolvedValue(null);
  handToSeriAfterRing.mockReset().mockResolvedValue(null);
  keepCallResult.mockReset().mockResolvedValue({ saved: true, leadId: 7, takenByVerdict: false, callbackId: 31 });
  readCallHours.mockReset().mockResolvedValue({
    startMinute: 0,
    endMinute: 24 * 60,
    timeZone: 'America/Phoenix',
    days: new Set(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const),
    waitMinutes: 60,
  });
});

const SETTINGS: TwilioSettings = {
  accountSid: `AC${'1'.repeat(32)}`,
  authToken: 'f'.repeat(32),
  apiKey: `SK${'2'.repeat(32)}`,
  apiSecret: 'S'.repeat(32),
  twimlAppSid: `AP${'3'.repeat(32)}`,
  callerId: '+14804708259',
  publicUrl: 'https://calls.example.com',
  identityPrefix: '',
};
const PASSWORD = 'correct-horse-battery';

/** Posts form fields the way Twilio does, signed against our public URL unless told otherwise. */
function fromTwilio(app: string, path: string, params: Record<string, string>, signWith = SETTINGS.authToken) {
  const signature = twilio.getExpectedTwilioSignature(signWith, SETTINGS.publicUrl + path, params);
  return request(app).post(path).type('form').set('X-Twilio-Signature', signature).send(params);
}

const VOICE = '/api/webhooks/twilio/voice';
const STATUS = '/api/webhooks/twilio/status';
const A_CALL = { CallSid: 'CA100', From: 'client:agent-21', leadId: '7' };

describe('the browser’s routes', () => {
  async function setup(twilioSettings: TwilioSettings | null) {
    const { app, users } = await buildApp({ twilio: twilioSettings });
    await seedUser(users, { email: 'maya@example.com', name: 'Maya', password: PASSWORD });
    return { app, maya: await signIn(app, 'maya@example.com', PASSWORD) };
  }

  it('need a session', async () => {
    const { app } = await setup(SETTINGS);
    expect((await request(app).get('/api/calls/config')).status).toBe(401);
    expect((await request(app).post('/api/calls/token')).status).toBe(401);
    expect((await request(app).post('/api/calls/ringable').send({ available: true })).status).toBe(401);
    expect(setRingable).not.toHaveBeenCalled();
  });

  it('say calling is off, and refuse a token, when it is not set up', async () => {
    const { maya } = await setup(null);
    expect((await maya.get('/api/calls/config')).body).toEqual({ enabled: false, callerId: null, autoCalls: false });
    const res = await maya.post('/api/calls/token');
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('calling_off');
  });

  it('give the caller ID and a token for the signed-in agent when it is', async () => {
    const { maya } = await setup(SETTINGS);
    expect((await maya.get('/api/calls/config')).body).toEqual({ enabled: true, callerId: '+14804708259', autoCalls: false });
    const res = await maya.post('/api/calls/token');
    expect(res.status).toBe(200);
    expect(res.body.identity).toMatch(/^agent-\d+$/);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.ttlSeconds).toBe(3600);
  });
});

describe('someone coming free is offered a lead on hold at once (T17)', () => {
  async function setup(autoCalls: boolean) {
    const { app, users } = await buildApp({ twilio: SETTINGS, autoCalls });
    const user = await seedUser(users, { email: 'maya@example.com', name: 'Maya', password: PASSWORD });
    return { mayaId: user.id, maya: await signIn(app, 'maya@example.com', PASSWORD) };
  }
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  };

  beforeEach(() => {
    startOffer.mockReset().mockResolvedValue({ offerId: 7, callId: 42, callSid: 'CA900', agentId: 0 });
    endOffer.mockReset();
    sendToOffer.mockReset().mockResolvedValue(true);
  });

  it('a browser saying it is free - note saved or skipped: the lead rings them, after the browser has its answer', async () => {
    const { maya, mayaId } = await setup(true);
    const res = await maya.post('/api/calls/ringable').send({ available: true });
    expect(res.status).toBe(200);
    await settle();
    expect(startOffer).toHaveBeenCalledWith(mayaId);
    expect(sendToOffer).toHaveBeenCalledWith(SETTINGS, 'CA900', 42, 7);
  });

  it('saying it is busy offers nothing', async () => {
    const { maya } = await setup(true);
    await maya.post('/api/calls/ringable').send({ available: false });
    await settle();
    expect(startOffer).not.toHaveBeenCalled();
  });

  it('switching "Taking calls" on: offered at once too', async () => {
    const { maya, mayaId } = await setup(true);
    await maya.post('/api/calls/taking-calls').send({ on: true });
    await settle();
    expect(startOffer).toHaveBeenCalledWith(mayaId);
  });

  it('with automated calls off, nothing is ever offered', async () => {
    const { maya } = await setup(false);
    await maya.post('/api/calls/ringable').send({ available: true });
    await settle();
    expect(startOffer).not.toHaveBeenCalled();
  });

  it('Twilio not taking it: the offer ended unsent - the browser\'s answer was never held up', async () => {
    sendToOffer.mockResolvedValue(false);
    const { maya } = await setup(true);
    expect((await maya.post('/api/calls/ringable').send({ available: true })).status).toBe(200);
    await settle();
    expect(endOffer).toHaveBeenCalledWith(42, 7, 'unsent');
  });
});

describe('a browser saying whether it can take a call', () => {
  async function setup(twilioSettings: TwilioSettings | null) {
    const { app, users } = await buildApp({ twilio: twilioSettings });
    const user = await seedUser(users, { email: 'maya@example.com', name: 'Maya', password: PASSWORD });
    return { mayaId: user.id, maya: await signIn(app, 'maya@example.com', PASSWORD) };
  }

  it.each([true, false])('available: %s is saved for the signed-in person, and nobody else', async (available) => {
    const { maya, mayaId } = await setup(SETTINGS);
    const res = await maya.post('/api/calls/ringable').send({ available });
    expect(res.status).toBe(200);
    expect(setRingable).toHaveBeenCalledTimes(1);
    const [, userId, saved] = setRingable.mock.calls[0];
    expect([userId, saved]).toEqual([mayaId, available]);
  });

  it('answers with the switch as the server holds it - how a browser learns it was turned off for a missed transfer (T15c)', async () => {
    setRingable.mockResolvedValue({ takingCalls: false, takingCallsWhy: 'missed_transfer' });
    const { maya } = await setup(SETTINGS);
    const res = await maya.post('/api/calls/ringable').send({ available: true });
    expect(res.body).toEqual({ takingCalls: false, takingCallsWhy: 'missed_transfer' });
  });

  it.each([
    ['nothing', undefined],
    ['a string', { available: 'true' }],
    ['a number', { available: 1 }],
    ['null', { available: null }],
  ])('anything but true or false - %s - is refused and nothing is saved', async (_, body) => {
    const { maya } = await setup(SETTINGS);
    const res = await maya.post('/api/calls/ringable').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_available');
    expect(setRingable).not.toHaveBeenCalled();
  });

  it('is refused when calling is not set up - no browser can be rung', async () => {
    const { maya } = await setup(null);
    const res = await maya.post('/api/calls/ringable').send({ available: true });
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('calling_off');
    expect(setRingable).not.toHaveBeenCalled();
  });
});

describe('Twilio’s webhooks are only Twilio’s', () => {
  it('do not exist when calling is not set up', async () => {
    const { app } = await buildApp();
    expect((await fromTwilio(app, VOICE, A_CALL)).status).toBe(404);
  });

  it('refuse an unsigned or wrongly signed request before touching the database', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    expect((await request(app).post(VOICE).type('form').send(A_CALL)).status).toBe(403);
    expect((await fromTwilio(app, VOICE, A_CALL, '0'.repeat(32))).status).toBe(403);
    expect(startCall).not.toHaveBeenCalled();
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it('keep a signed request exactly as it arrived, in the raw archive', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    await fromTwilio(app, VOICE, A_CALL);
    const [sql, values] = poolQuery.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO webhook_events/);
    expect(values).toEqual(['twilio', VOICE, JSON.stringify(A_CALL)]);
  });

  it('still connect the call when the archive cannot be written', async () => {
    poolQuery.mockRejectedValueOnce(new Error('disk full'));
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, VOICE, A_CALL);
    expect(res.text).toContain('<Dial');
  });
});

describe('connecting a call', () => {
  it('records the call and dials the lead from our number', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, VOICE, A_CALL);
    expect(res.status).toBe(200);
    expect(res.type).toBe('text/xml');
    expect(res.text).toContain('callerId="+14804708259"');
    expect(res.text).toMatch(/<Number[^>]*>\+16025550147<\/Number>/);
    expect(startCall).toHaveBeenCalledWith({ callSid: 'CA100', leadId: 7, agentId: 21 });
    // Twilio is asked who picks up, and told which call to report it against.
    expect(res.text).toContain('amdStatusCallback="https://calls.example.com/api/webhooks/twilio/answered-by?call=CA100"');
  });

  it.each([
    ['not_holder', 'Pick up this lead'],
    ['blocked', 'do not call list'],
    ['not_found', 'could not be found'],
  ] as const)('refused as %s: says why and hangs up, dialling nobody', async (reason, words) => {
    startCall.mockResolvedValue({ ok: false, reason });
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, VOICE, A_CALL);
    expect(res.text).toContain(words);
    expect(res.text).toContain('<Hangup/>');
    expect(res.text).not.toContain('<Dial');
  });

  it.each([
    ['no agent identity', { ...A_CALL, From: '+16025550147' }],
    ['no lead', { ...A_CALL, leadId: '' }],
    ['no call id', { ...A_CALL, CallSid: '' }],
  ])('a request with %s is refused without a database lookup', async (_, params) => {
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, VOICE, params);
    expect(res.text).toContain('<Hangup/>');
    expect(startCall).not.toHaveBeenCalled();
  });

  // E11: a list customer's page calls with their id in place of a lead's.
  const A_CUSTOMER_CALL = { CallSid: 'CA200', From: 'client:agent-21', listCustomerId: '9' };

  it('a list customer: their call recorded, and dialled from our number with the same recording and checks', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, VOICE, A_CUSTOMER_CALL);
    expect(res.status).toBe(200);
    expect(startCustomerCall).toHaveBeenCalledWith({ callSid: 'CA200', listCustomerId: 9, agentId: 21 });
    expect(startCall).not.toHaveBeenCalled();
    expect(res.text).toContain('callerId="+14804708259"');
    expect(res.text).toMatch(/<Number[^>]*>\+16025550133<\/Number>/);
    expect(res.text).toContain('amdStatusCallback="https://calls.example.com/api/webhooks/twilio/answered-by?call=CA200"');
  });

  it('a lead named as well as a list customer: the lead\'s call, as before', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    await fromTwilio(app, VOICE, { ...A_CALL, listCustomerId: '9' });
    expect(startCall).toHaveBeenCalledWith({ callSid: 'CA100', leadId: 7, agentId: 21 });
    expect(startCustomerCall).not.toHaveBeenCalled();
  });

  it.each([
    ['not_found', 'customer could not be found'],
    ['no_phone', 'no phone number'],
    ['blocked', 'do not call list'],
    ['lead', "a lead's now"],
    ['under_way', 'on another call'],
    ['not_active', 'cannot place calls'],
  ] as const)('a list customer refused as %s: says why and hangs up, dialling nobody', async (reason, words) => {
    startCustomerCall.mockResolvedValue({ ok: false, reason });
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, VOICE, A_CUSTOMER_CALL);
    expect(res.text).toContain(words);
    expect(res.text).toContain('<Hangup/>');
    expect(res.text).not.toContain('<Dial');
  });

  it('a list customer\'s call with no agent identity is refused without a database lookup', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, VOICE, { ...A_CUSTOMER_CALL, From: '+16025550147' });
    expect(res.text).toContain('<Hangup/>');
    expect(startCustomerCall).not.toHaveBeenCalled();
  });

  it('a list customer\'s call the database fails on is a sentence the rep hears', async () => {
    startCustomerCall.mockRejectedValue(new Error('connection refused'));
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, VOICE, A_CUSTOMER_CALL);
    expect(res.status).toBe(200);
    expect(res.text).toContain('could not be placed');
  });

  it('a database failure is a sentence the agent hears, not Twilio’s error', async () => {
    startCall.mockRejectedValue(new Error('connection refused'));
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, VOICE, A_CALL);
    expect(res.status).toBe(200);
    expect(res.text).toContain('could not be placed');
  });

  it('a copy of the app with an identity prefix reads its own browsers, and only its own', async () => {
    const { app } = await buildApp({ twilio: { ...SETTINGS, identityPrefix: 'dev-' } });

    const own = await fromTwilio(app, VOICE, { ...A_CALL, From: 'client:dev-agent-21' });
    expect(own.text).toContain('<Dial');
    expect(startCall).toHaveBeenCalledWith({ callSid: 'CA100', leadId: 7, agentId: 21 });

    // Production's agent-21 is not this server's user 21.
    startCall.mockClear();
    const other = await fromTwilio(app, VOICE, A_CALL);
    expect(other.text).toContain('<Hangup/>');
    expect(startCall).not.toHaveBeenCalled();
  });
});

describe('recording how a call ended', () => {
  it('saves the outcome and talk time against the browser’s call', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, STATUS, {
      CallSid: 'CA200',
      ParentCallSid: 'CA100',
      CallStatus: 'completed',
      CallDuration: '134',
    });
    expect(res.status).toBe(204);
    expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA100', outcome: 'answered', durationSec: 134 });
  });

  it('a call nobody answered has no talk time', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    await fromTwilio(app, STATUS, { ParentCallSid: 'CA100', CallStatus: 'no-answer', CallDuration: '0' });
    expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA100', outcome: 'no_answer', durationSec: 0 });
  });

  it('ignores a status that is not an ending', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, STATUS, { ParentCallSid: 'CA100', CallStatus: 'ringing' });
    expect(res.status).toBe(204);
    expect(finishCall).not.toHaveBeenCalled();
  });
});

describe('who picked up a call we placed', () => {
  const ANSWERED_BY = '/api/webhooks/twilio/answered-by?call=CA100';

  it.each([
    ['machine_start', 'machine'],
    ['human', 'human'],
    ['fax', 'fax'],
    ['unknown', 'unknown'],
  ])('Twilio says %s: saved against the call named in the URL', async (raw, verdict) => {
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, ANSWERED_BY, { CallSid: 'CA200', AnsweredBy: raw });
    expect(res.status).toBe(204);
    // CA100, the browser's leg our row is keyed by - not CA200, the lead's leg the report is made on.
    expect(recordAnsweredBy).toHaveBeenCalledWith({ callSid: 'CA100', answeredBy: verdict });
  });

  it('a verdict we do not know, or no call named, records nothing and still answers 204', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    expect((await fromTwilio(app, ANSWERED_BY, { CallSid: 'CA200', AnsweredBy: 'robot' })).status).toBe(204);
    const bare = '/api/webhooks/twilio/answered-by';
    expect((await fromTwilio(app, bare, { CallSid: 'CA200', AnsweredBy: 'human' })).status).toBe(204);
    expect(recordAnsweredBy).not.toHaveBeenCalled();
  });

  it('is refused unsigned - and signed for another call, since the call is in the signed URL', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    const params = { CallSid: 'CA200', AnsweredBy: 'machine_start' };
    expect((await request(app).post(ANSWERED_BY).type('form').send(params)).status).toBe(403);
    const forOther = twilio.getExpectedTwilioSignature(
      SETTINGS.authToken,
      `${SETTINGS.publicUrl}/api/webhooks/twilio/answered-by?call=CA999`,
      params
    );
    const res = await request(app).post(ANSWERED_BY).type('form').set('X-Twilio-Signature', forOther).send(params);
    expect(res.status).toBe(403);
    expect(recordAnsweredBy).not.toHaveBeenCalled();
  });
});

describe('the recording notice', () => {
  it('is what Twilio plays to a lead we called, and only Twilio can ask for it', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, '/api/webhooks/twilio/notice', { CallSid: 'CA200' });
    expect(res.type).toBe('text/xml');
    expect(res.text).toContain('This call may be recorded and transcribed');
    expect((await request(app).post('/api/webhooks/twilio/notice').type('form').send({})).status).toBe(403);
  });
});

describe('a call\'s recording is ready', () => {
  const RECORDING = '/api/webhooks/twilio/recording?call=CA100';
  const DONE = { RecordingSid: `RE${'5'.repeat(32)}`, RecordingStatus: 'completed', RecordingDuration: '42', RecordingChannels: '2' };

  it('is kept against the call named in the URL, for its transcript', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, RECORDING, DONE);
    expect(res.status).toBe(204);
    expect(saveRecording).toHaveBeenCalledWith({ callSid: 'CA100', recordingSid: DONE.RecordingSid, durationSec: 42, channels: 2 });
  });

  it('only once it is complete, and only with a call named', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    await fromTwilio(app, RECORDING, { ...DONE, RecordingStatus: 'in-progress' });
    await fromTwilio(app, '/api/webhooks/twilio/recording', DONE);
    expect(saveRecording).not.toHaveBeenCalled();
  });

  it('is refused unsigned', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    expect((await request(app).post(RECORDING).type('form').send(DONE)).status).toBe(403);
    expect(saveRecording).not.toHaveBeenCalled();
  });
});

describe('a lead calling our number', () => {
  const INCOMING = '/api/webhooks/twilio/incoming';
  const AFTER = '/api/webhooks/twilio/incoming/after';
  const A_RING = { CallSid: 'CA300', From: '+16025550147', To: '+14804708259' };

  it('rings the lead’s agent, saying who is calling', async () => {
    startIncomingCall.mockResolvedValue({
      kind: 'ring',
      agentId: 21,
      lead: { id: 7, name: 'Priya Sharma', phone: '+16025550147' },
    });
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, INCOMING, A_RING);

    expect(res.type).toBe('text/xml');
    expect(res.text).toContain('<Identity>agent-21</Identity>');
    expect(res.text).toContain('<Parameter name="leadId" value="7"/>');
    expect(startIncomingCall).toHaveBeenCalledWith({ callSid: 'CA300', fromPhone: '+16025550147', ringFree: false });
    expect(sendMissedCallText).not.toHaveBeenCalled();
  });

  it('with no agent to ring: the lead\'s bucket\'s line, and the lead texted (B33)', async () => {
    startIncomingCall.mockResolvedValue({ kind: 'missed', leadId: 7, firstReport: true });
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, INCOMING, A_RING);

    expect(res.text).toContain(`<Say>${BUCKET_LINE}</Say>`);
    expect(missedCallSpeech).toHaveBeenCalledWith({ leadId: 7 });
    expect(res.text).not.toContain('<Dial');
    expect(sendMissedCallText).toHaveBeenCalledWith(7);
  });

  it('the line first, the text after (F05): a text that never finishes keeps nobody waiting', async () => {
    startIncomingCall.mockResolvedValue({ kind: 'missed', leadId: 7, firstReport: true });
    sendMissedCallText.mockReturnValue(new Promise<boolean>(() => undefined));
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, INCOMING, A_RING);

    expect(res.text).toContain(`<Say>${BUCKET_LINE}</Say>`);
    expect(sendMissedCallText).toHaveBeenCalledWith(7);
  });

  it('a text that fails after the line: the caller heard the line all the same', async () => {
    startIncomingCall.mockResolvedValue({ kind: 'missed', leadId: 7, firstReport: true });
    sendMissedCallText.mockRejectedValue(new Error('EZ Texting down'));
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, INCOMING, A_RING);

    expect(res.status).toBe(200);
    expect(res.text).toContain(`<Say>${BUCKET_LINE}</Say>`);
  });

  it('a lead whose bucket line cannot be found - no conversation: the neutral line', async () => {
    startIncomingCall.mockResolvedValue({ kind: 'missed', leadId: 7, firstReport: true });
    missedCallSpeech.mockResolvedValue(null);
    const { app } = await buildApp({ twilio: SETTINGS });
    expect((await fromTwilio(app, INCOMING, A_RING)).text).toContain(`<Say>${NEUTRAL_LINE}</Say>`);
  });

  it('the line cannot be read - the database failing: the neutral line, logged, never Twilio\'s error', async () => {
    startIncomingCall.mockResolvedValue({ kind: 'missed', leadId: 7, firstReport: false });
    missedCallSpeech.mockRejectedValue(new Error('connection refused'));
    const error = jest.spyOn(logModule.log, 'error').mockImplementation(() => undefined);
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, INCOMING, A_RING);
    expect([res.status, res.text.includes(`<Say>${NEUTRAL_LINE}</Say>`)]).toEqual([200, true]);
    expect(error).toHaveBeenCalledWith('call.missed_line_failed', expect.objectContaining({ leadId: 7 }));
    error.mockRestore();
  });

  it('a retried webhook does not text the lead a second time', async () => {
    startIncomingCall.mockResolvedValue({ kind: 'missed', leadId: 7, firstReport: false });
    const { app } = await buildApp({ twilio: SETTINGS });
    await fromTwilio(app, INCOMING, A_RING);
    expect(sendMissedCallText).not.toHaveBeenCalled();
  });

  it('from a number we hold no lead for: the neutral line - no brand, no promise - and no text (B33)', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, INCOMING, A_RING);
    expect(res.text).toContain(`<Say>${NEUTRAL_LINE}</Say>`);
    expect(missedCallSpeech).not.toHaveBeenCalled();
    expect(sendMissedCallText).not.toHaveBeenCalled();
  });

  it('a database failure is still the message, not Twilio’s error', async () => {
    startIncomingCall.mockRejectedValue(new Error('connection refused'));
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, INCOMING, A_RING);
    expect(res.status).toBe(200);
    expect(res.text).toContain(`<Say>${NEUTRAL_LINE}</Say>`);
  });

  it('is refused unsigned, like every Twilio webhook', async () => {
    const { app } = await buildApp({ twilio: SETTINGS });
    expect((await request(app).post(INCOMING).type('form').send(A_RING)).status).toBe(403);
    expect(startIncomingCall).not.toHaveBeenCalled();
  });

  describe('nobody free: Seri answers (F19)', () => {
    const GREETING = "Thanks for calling eDrugstore, this is Seri. Everyone's busy right now, so I'll take a few details for a call back. May I have your name?";
    const canTake = jest.fn(async () => true);
    const on = () => buildApp({ twilio: SETTINGS, autoCalls: true, openAiKey: 'sk-test', seriCanTake: canTake });

    it('asks the database with her readiness - it decides, in the call\'s transaction', async () => {
      const { app } = await on();
      await fromTwilio(app, INCOMING, A_RING);
      expect(startIncomingCall).toHaveBeenCalledWith({ callSid: 'CA300', fromPhone: '+16025550147', ringFree: true, seriCanTake: canTake });
    });

    it.each([
      ['a lead', { kind: 'seri' as const, callId: 61, leadId: 7, listCustomerId: null }],
      ['a new caller, made a lead', { kind: 'seri' as const, callId: 61, leadId: 9, listCustomerId: null }],
      ['a list customer calling back', { kind: 'seri' as const, callId: 61, leadId: null, listCustomerId: 4 }],
    ])('%s: straight to her, taking their details - her end at /incoming/seri-after, no ring, no line, no text', async (_who, incoming) => {
      startIncomingCall.mockResolvedValue(incoming);
      seriGreeting.mockResolvedValue(GREETING);
      const { app } = await on();
      const res = await fromTwilio(app, INCOMING, A_RING);
      expect(res.text).toContain('<ConversationRelay');
      expect(res.text).toContain(`action="${SETTINGS.publicUrl}/api/webhooks/twilio/incoming/seri-after?call=61"`);
      expect(res.text).toContain('<Parameter name="call" value="61"/>');
      expect(res.text).toContain('<Parameter name="mode" value="intake"/>');
      expect(res.text).toContain("May I have your name?");
      expect(seriGreeting).toHaveBeenCalledWith(expect.anything(), 61, 'sk-test', { mode: 'intake' });
      expect(res.text).not.toMatch(/<Dial|<Say/);
      expect(sendMissedCallText).not.toHaveBeenCalled();
      expect(keepCallResult).not.toHaveBeenCalled();
    });

    it('a hidden number (F24) - the call naming nobody: to her, the number asked first', async () => {
      startIncomingCall.mockResolvedValue({ kind: 'seri', callId: 62, leadId: null, listCustomerId: null });
      seriGreeting.mockResolvedValue("Thanks for calling eDrugstore, this is Seri. Everyone's busy right now, so I'll take a few details for a call back. What's the best number to reach you?");
      const { app } = await on();
      const res = await fromTwilio(app, INCOMING, { CallSid: 'CA301', From: 'anonymous', To: '+14804708259' });
      expect(res.text).toContain('<ConversationRelay');
      expect(res.text).toContain("What's the best number to reach you?");
      expect(res.text).toContain('incoming/seri-after?call=62');
      expect(sendMissedCallText).not.toHaveBeenCalled();
    });

    it('her greeting not to be had - the bucket switched off since the call came in: a goodbye, a callback due now, the call ended missed', async () => {
      startIncomingCall.mockResolvedValue({ kind: 'seri', callId: 61, leadId: 7, listCustomerId: null });
      const warn = jest.spyOn(logModule.log, 'warn').mockImplementation(() => undefined);
      const { app } = await on();
      const before = Date.now();
      const res = await fromTwilio(app, INCOMING, A_RING);
      expect(res.text).toContain("<Say>Sorry, we're having trouble on this line. Someone from our team will call you back. Have a great day!</Say><Hangup/>");
      const [kept] = keepCallResult.mock.calls[0];
      expect(kept).toMatchObject({ callId: 61, result: 'callback_booked', blockNumber: false, callback: { timeZone: 'America/Phoenix' } });
      expect(kept.callback!.at.getTime()).toBeGreaterThanOrEqual(before);
      expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA300', outcome: 'no_answer', durationSec: 0 });
      expect(sendMissedCallText).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith('call.seri_unavailable', { callId: 61 });
      warn.mockRestore();
    });

    it('anything failing on the way: the goodbye all the same - never Twilio\'s error', async () => {
      startIncomingCall.mockResolvedValue({ kind: 'seri', callId: 61, leadId: 7, listCustomerId: null });
      seriGreeting.mockRejectedValue(new Error('connection refused'));
      keepCallResult.mockRejectedValue(new Error('connection refused'));
      const error = jest.spyOn(logModule.log, 'error').mockImplementation(() => undefined);
      const { app } = await on();
      const res = await fromTwilio(app, INCOMING, A_RING);
      expect([res.status, res.text.includes('<Say>Sorry, we\'re having trouble on this line.')]).toEqual([200, true]);
      expect(error).toHaveBeenCalledWith('call.seri_answer_failed', expect.objectContaining({ callId: 61 }));
      error.mockRestore();
    });

    it('she cannot take it - the database decided missed: the line and the text, as before', async () => {
      startIncomingCall.mockResolvedValue({ kind: 'missed', leadId: 7, firstReport: true });
      const { app } = await on();
      const res = await fromTwilio(app, INCOMING, A_RING);
      expect(res.text).toContain(`<Say>${BUCKET_LINE}</Say>`);
      expect(res.text).not.toContain('<ConversationRelay');
      expect(sendMissedCallText).toHaveBeenCalledWith(7);
    });
  });

  it('a new caller nobody could take (E04, E08): the bucket\'s line - found by the lead made for them - and the text', async () => {
    startIncomingCall.mockResolvedValue({ kind: 'missed', leadId: 9, firstReport: true });
    const { app } = await buildApp({ twilio: SETTINGS });
    const res = await fromTwilio(app, INCOMING, A_RING);
    expect(res.text).toContain(`<Say>${BUCKET_LINE}</Say>`);
    expect(missedCallSpeech).toHaveBeenCalledWith({ leadId: 9 });
    expect(sendMissedCallText).toHaveBeenCalledWith(9);
  });

  describe('once ringing the agent is over', () => {
    it.each(['no-answer', 'busy', 'failed', 'canceled'])('%s: the lead hears that we will call back', async (status) => {
      const { app } = await buildApp({ twilio: SETTINGS });
      const res = await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: status });
      expect(res.text).toContain(`<Say>${BUCKET_LINE}</Say>`);
    });

    it('records the missed call itself - an agent with no browser open sends no report of their own', async () => {
      finishCall.mockResolvedValue({ recorded: true, missedLeadId: 7, outcome: 'missed' });
      const { app } = await buildApp({ twilio: SETTINGS });
      await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'no-answer' });
      expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA300', outcome: 'no_answer', durationSec: 0 });
      expect(sendMissedCallText).toHaveBeenCalledWith(7);
    });

    it('its log line says what was saved - missed - with what Twilio reported beside it (F35)', async () => {
      finishCall.mockResolvedValue({ recorded: true, missedLeadId: 7, outcome: 'missed' });
      const info = jest.spyOn(logModule.log, 'info').mockImplementation(() => undefined);
      try {
        const { app } = await buildApp({ twilio: SETTINGS });
        await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'no-answer' });
        expect(info).toHaveBeenCalledWith('call.finished', expect.objectContaining({ outcome: 'missed', reported: 'no_answer', recorded: true, missed: true }));
      } finally {
        info.mockRestore();
      }
    });

    it('the line first, the text after (F05): a text that never finishes keeps nobody waiting', async () => {
      finishCall.mockResolvedValue({ recorded: true, missedLeadId: 7, outcome: 'missed' });
      sendMissedCallText.mockReturnValue(new Promise<boolean>(() => undefined));
      const { app } = await buildApp({ twilio: SETTINGS });
      const res = await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'no-answer' });
      expect(res.text).toContain(`<Say>${BUCKET_LINE}</Say>`);
      expect(sendMissedCallText).toHaveBeenCalledWith(7);
    });

    it('a text that fails after the line: the lead heard it all the same', async () => {
      finishCall.mockResolvedValue({ recorded: true, missedLeadId: 7, outcome: 'missed' });
      sendMissedCallText.mockRejectedValue(new Error('EZ Texting down'));
      const { app } = await buildApp({ twilio: SETTINGS });
      const res = await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'no-answer' });
      expect(res.status).toBe(200);
      expect(res.text).toContain(`<Say>${BUCKET_LINE}</Say>`);
    });

    it('the lead still hears the message when that record fails', async () => {
      finishCall.mockRejectedValue(new Error('connection refused'));
      const { app } = await buildApp({ twilio: SETTINGS });
      const res = await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'no-answer' });
      expect(res.status).toBe(200);
      expect(res.text).toContain(`<Say>${BUCKET_LINE}</Say>`);
    });

    it('answered: nothing more is said', async () => {
      const { app } = await buildApp({ twilio: SETTINGS });
      const res = await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'completed' });
      expect(res.text).not.toContain('<Say>');
      expect(finishCall).not.toHaveBeenCalled();
    });
  });

  describe('a call-list customer calling back (E09)', () => {
    const CLAIM = '/api/webhooks/twilio/incoming/claim';
    const listCall = { kind: 'list' as const, agentIds: [16, 19], callId: 55, customer: { id: 9, firstName: 'Cleo', listName: 'December customers' } };

    it('rings everyone free as theirs: their id, name, list and the call - never their number - marked a call back', async () => {
      startIncomingCall.mockResolvedValue(listCall);
      const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
      const res = await fromTwilio(app, INCOMING, A_RING);
      expect(res.text.match(/<Client /g)).toHaveLength(2);
      expect(res.text).toContain('<Parameter name="listCustomerId" value="9"/>');
      expect(res.text).toContain('<Parameter name="customerName" value="Cleo"/>');
      expect(res.text).toContain('<Parameter name="listName" value="December customers"/>');
      expect(res.text).toContain('<Parameter name="callId" value="55"/>');
      expect(res.text.match(/<Parameter name="reason" value="list"\/>/g)).toHaveLength(2);
      expect(res.text.match(/<Parameter name="callBack" value="1"\/>/g)).toHaveLength(2);
      expect(res.text).not.toContain('5550147');
      expect(res.text).toContain(`url="https://calls.example.com${CLAIM}"`);
      expect(res.text).toContain(`action="https://calls.example.com${AFTER}?ring=group"`);
      expect(sendMissedCallText).not.toHaveBeenCalled();
    });

    it('nobody to ring them: the neutral line - no promise - and never a text', async () => {
      startIncomingCall.mockResolvedValue({ kind: 'list_missed', listCustomerId: 9 });
      const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
      const res = await fromTwilio(app, INCOMING, A_RING);
      expect(res.text).toContain(`<Say>${NEUTRAL_LINE}</Say>`);
      expect(res.text).not.toContain('<Dial');
      expect(missedCallSpeech).not.toHaveBeenCalled();
      expect(sendMissedCallText).not.toHaveBeenCalled();
    });

    it('the first to accept takes it - logged by the customer, no lead', async () => {
      takeIncomingCall.mockResolvedValue({ ok: true, listCustomerId: 9, tookOverFrom: null });
      const info = jest.spyOn(logModule.log, 'info').mockImplementation(() => undefined);
      const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
      const res = await fromTwilio(app, CLAIM, { CallSid: 'CA301', ParentCallSid: 'CA300', To: 'client:agent-19' });
      expect(res.text).toMatch(/<Response\/>$/);
      expect(info.mock.calls.find(([event]) => event === 'call.taken')?.[1]).toMatchObject({ listCustomerId: 9 });
      info.mockRestore();
    });
  });

  describe('an agent who lets a call to us ring out is switched off (F06)', () => {
    const ring = (to: string, status: string): Ring => ({ to, status, startedAt: new Date(), durationSec: 0 });

    it('one agent rung out: switched off, missed_ring, after the lead heard the line', async () => {
      incomingCallOf.mockResolvedValue({ callId: 30, agentId: 21 });
      const { app } = await buildApp({ twilio: SETTINGS });
      const res = await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'no-answer', CallStatus: 'in-progress' });
      expect(res.text).toContain(`<Say>${BUCKET_LINE}</Say>`);
      expect(switchOffAfterMissedRing).toHaveBeenCalledWith(21, 30, 'missed_ring');
      expect(incomingRings).not.toHaveBeenCalled();
    });

    it('the caller hung up first: nobody switched off', async () => {
      incomingCallOf.mockResolvedValue({ callId: 30, agentId: 21 });
      const { app } = await buildApp({ twilio: SETTINGS });
      await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'no-answer', CallStatus: 'completed' });
      expect(switchOffAfterMissedRing).not.toHaveBeenCalled();
    });

    it('declined, or failed: nobody switched off', async () => {
      incomingCallOf.mockResolvedValue({ callId: 30, agentId: 21 });
      const { app } = await buildApp({ twilio: SETTINGS });
      await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'busy', CallStatus: 'in-progress' });
      await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'failed', CallStatus: 'in-progress' });
      expect(switchOffAfterMissedRing).not.toHaveBeenCalled();
    });

    it('a ring to everyone run out: each whose own ring ran out, not one who declined', async () => {
      incomingCallOf.mockResolvedValue({ callId: 31, agentId: null });
      incomingRings.mockResolvedValue([ring('client:agent-16', 'no-answer'), ring('client:agent-19', 'busy'), ring('client:agent-22', 'no-answer')]);
      const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
      await fromTwilio(app, `${AFTER}?ring=group`, { CallSid: 'CA301', DialCallStatus: 'no-answer', CallStatus: 'in-progress' });
      expect(incomingRings).toHaveBeenCalledWith(expect.anything(), 'CA301');
      expect(switchOffAfterMissedRing.mock.calls).toEqual([
        [16, 31, 'missed_ring'],
        [22, 31, 'missed_ring'],
      ]);
    });

    it('someone accepted but was refused - not taken: nobody switched off', async () => {
      incomingTakenBy.mockResolvedValue(null);
      incomingCallOf.mockResolvedValue({ callId: 31, agentId: null });
      const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
      await fromTwilio(app, `${AFTER}?ring=group`, { CallSid: 'CA301', DialCallStatus: 'completed', CallStatus: 'in-progress' });
      expect(switchOffAfterMissedRing).not.toHaveBeenCalled();
    });

    it('Twilio cannot say who rang: nobody switched off', async () => {
      incomingCallOf.mockResolvedValue({ callId: 31, agentId: null });
      incomingRings.mockResolvedValue(null);
      const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
      await fromTwilio(app, `${AFTER}?ring=group`, { CallSid: 'CA301', DialCallStatus: 'no-answer', CallStatus: 'in-progress' });
      expect(switchOffAfterMissedRing).not.toHaveBeenCalled();
    });
  });

  describe('rung, and nobody picked up: Seri answers (F20)', () => {
    const GREETING = "Thanks for calling eDrugstore, this is Seri. Everyone's busy right now, so I'll take a few details for a call back. Am I speaking with Priya?";
    const canTake = jest.fn(async () => true);
    const on = () => buildApp({ twilio: SETTINGS, autoCalls: true, openAiKey: 'sk-test', seriCanTake: canTake });
    const ring = (to: string, status: string): Ring => ({ to, status, startedAt: new Date(), durationSec: 0 });
    beforeEach(() => seriGreeting.mockResolvedValue(GREETING));

    it('a ring to one agent run out, the caller there: hers - the agent let go and switched off, nothing ended, nothing texted', async () => {
      handToSeriAfterRing.mockResolvedValue({ callId: 30, rang: 21 });
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'no-answer', CallStatus: 'in-progress' });
      expect(handToSeriAfterRing).toHaveBeenCalledWith('CA300', canTake);
      expect(res.text).toContain('<ConversationRelay');
      expect(res.text).toContain(`action="${SETTINGS.publicUrl}/api/webhooks/twilio/incoming/seri-after?call=30"`);
      expect(res.text).toContain('<Parameter name="mode" value="intake"/>');
      expect(res.text).not.toContain('<Say>');
      expect(seriGreeting).toHaveBeenCalledWith(expect.anything(), 30, 'sk-test', { mode: 'intake' });
      // Who it rang read before she let them go: still switched off for letting it ring out (F06).
      expect(switchOffAfterMissedRing).toHaveBeenCalledWith(21, 30, 'missed_ring');
      expect(incomingCallOf).not.toHaveBeenCalled();
      expect(finishCall).not.toHaveBeenCalled();
      expect(sendMissedCallText).not.toHaveBeenCalled();
    });

    it('a ring to everyone run out: hers the same - each whose ring ran out switched off', async () => {
      handToSeriAfterRing.mockResolvedValue({ callId: 31, rang: null });
      incomingRings.mockResolvedValue([ring('client:agent-16', 'no-answer'), ring('client:agent-19', 'busy')]);
      const { app } = await on();
      const res = await fromTwilio(app, `${AFTER}?ring=group`, { CallSid: 'CA301', DialCallStatus: 'no-answer', CallStatus: 'in-progress' });
      expect(res.text).toContain('incoming/seri-after?call=31');
      expect(switchOffAfterMissedRing.mock.calls).toEqual([[16, 31, 'missed_ring']]);
    });

    it('the caller gone: not hers, not texted - the database ends it missed with no text (F18)', async () => {
      const { app } = await on();
      await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'no-answer', CallStatus: 'completed' });
      expect(handToSeriAfterRing).not.toHaveBeenCalled();
      expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA300', outcome: 'no_answer', durationSec: 0 });
      expect(sendMissedCallText).not.toHaveBeenCalled();
    });

    it('she cannot take it now: the line, and today\'s end - the text and the callback, though it was marked hers', async () => {
      finishCall.mockResolvedValue({ recorded: true, missedLeadId: 7, outcome: 'missed' });
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'no-answer', CallStatus: 'in-progress' });
      expect(res.text).toContain(`<Say>${BUCKET_LINE}</Say>`);
      expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA300', outcome: 'no_answer', durationSec: 0, seriPassed: true });
      expect(sendMissedCallText).toHaveBeenCalledWith(7);
    });

    it('handing her the call failing: the line and today\'s end, never Twilio\'s error', async () => {
      handToSeriAfterRing.mockRejectedValue(new Error('connection refused'));
      const error = jest.spyOn(logModule.log, 'error').mockImplementation(() => undefined);
      const { app } = await on();
      const res = await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'no-answer', CallStatus: 'in-progress' });
      expect([res.status, res.text.includes(`<Say>${BUCKET_LINE}</Say>`)]).toEqual([200, true]);
      expect(error).toHaveBeenCalledWith('call.seri_hand_over_failed', expect.objectContaining({ callSid: 'CA300' }));
      error.mockRestore();
    });

    it('the agent\'s own leg reporting a ring not taken: the call left open for her - its end is /incoming/after\'s', async () => {
      const { app } = await on();
      await fromTwilio(app, STATUS, { CallSid: 'CA-LEG', ParentCallSid: 'CA300', CallStatus: 'no-answer' });
      expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA300', outcome: 'no_answer', durationSec: 0, keepOpenForSeri: true });
    });

    it('without Seri at all: nothing of hers asked, nothing kept open - as before', async () => {
      const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
      await fromTwilio(app, AFTER, { CallSid: 'CA300', DialCallStatus: 'no-answer', CallStatus: 'in-progress' });
      await fromTwilio(app, STATUS, { CallSid: 'CA-LEG', ParentCallSid: 'CA300', CallStatus: 'no-answer' });
      expect(handToSeriAfterRing).not.toHaveBeenCalled();
      expect(finishCall.mock.calls.map(([o]) => o)).toEqual([
        { callSid: 'CA300', outcome: 'no_answer', durationSec: 0 },
        { callSid: 'CA300', outcome: 'no_answer', durationSec: 0 },
      ]);
    });
  });

  describe('a lead nobody holds or has called: everyone free rings (T19)', () => {
    const CLAIM = '/api/webhooks/twilio/incoming/claim';
    const GROUP_AFTER = `${AFTER}?ring=group`;
    const group = { kind: 'group' as const, agentIds: [16, 19], lead: { id: 7, name: 'Priya Sharma', phone: '+16025550147' } };

    it('only with automated calls on: asked to ring everyone free', async () => {
      const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
      await fromTwilio(app, INCOMING, A_RING);
      expect(startIncomingCall).toHaveBeenCalledWith({ callSid: 'CA300', fromPhone: '+16025550147', ringFree: true });
    });

    it('rings each of them, marked a shared ring, with the lead, the end taken from the whole ring', async () => {
      startIncomingCall.mockResolvedValue(group);
      const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
      const res = await fromTwilio(app, INCOMING, A_RING);
      expect(res.text.match(/<Client /g)).toHaveLength(2);
      expect(res.text).toContain('<Identity>agent-16</Identity>');
      expect(res.text).toContain('<Identity>agent-19</Identity>');
      expect(res.text.match(/<Parameter name="ring" value="group"\/>/g)).toHaveLength(2);
      expect(res.text).toContain('<Parameter name="leadName" value="Priya Sharma"/>');
      expect(res.text).toContain(`url="https://calls.example.com${CLAIM}"`);
      expect(res.text).toContain(`action="https://calls.example.com${AFTER}?ring=group"`);
      // No browser reports its own end: a cut-short ring says no-answer, and a
      // refused second accept says completed - the whole ring's end decides.
      expect(res.text).not.toContain('statusCallback');
      expect(res.text).toContain('timeout="20"');
      expect(sendMissedCallText).not.toHaveBeenCalled();
    });

    describe('someone accepts', () => {
      const accept = { CallSid: 'CA301', ParentCallSid: 'CA300', To: 'client:agent-19' };

      it('the call is theirs, and they are connected', async () => {
        const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
        const res = await fromTwilio(app, CLAIM, accept);
        expect(takeIncomingCall).toHaveBeenCalledWith('CA300', 19);
        expect(res.text).toMatch(/<Response\/>$/);
      });

      it.each(['taken', 'inactive', 'not_found'] as const)('refused (%s): that leg is hung up', async (reason) => {
        takeIncomingCall.mockResolvedValue({ ok: false, reason });
        const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
        expect((await fromTwilio(app, CLAIM, accept)).text).toMatch(/<Response><Hangup\/><\/Response>$/);
      });

      it('another server\'s browser name, or no lead\'s call: hung up, nothing taken', async () => {
        const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
        await fromTwilio(app, CLAIM, { ...accept, To: 'client:dev-agent-19' });
        await fromTwilio(app, CLAIM, { CallSid: 'CA301', To: 'client:agent-19' });
        expect(takeIncomingCall).not.toHaveBeenCalled();
      });

      it('logs whether Twilio\'s To was a browser name - never its value, which can be a phone (review H3)', async () => {
        const warned: Record<string, unknown>[] = [];
        const spy = jest.spyOn(logModule.log, 'warn').mockImplementation((event, fields) => {
          warned.push({ event, ...fields });
        });
        const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
        await fromTwilio(app, CLAIM, { CallSid: 'CA301', To: '+16025550123' });
        spy.mockRestore();
        const line = warned.find((w) => w.event === 'call.unknown_take');
        expect(line).toEqual(expect.objectContaining({ toBrowser: false }));
        expect(JSON.stringify(warned)).not.toContain('6025550123');
      });

      it('the database failing as they accept: connected anyway - the lead is waiting', async () => {
        takeIncomingCall.mockRejectedValue(new Error('connection refused'));
        const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
        expect((await fromTwilio(app, CLAIM, accept)).text).toMatch(/<Response\/>$/);
      });

      it('never while automated calls are off, and only signed by Twilio', async () => {
        const { app: off } = await buildApp({ twilio: SETTINGS, autoCalls: false });
        expect((await fromTwilio(off, CLAIM, accept)).status).toBe(404);
        const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
        expect((await request(app).post(CLAIM).type('form').send(accept)).status).toBe(403);
        expect(takeIncomingCall).not.toHaveBeenCalled();
      });
    });

    describe('the whole ring\'s end', () => {
      it('taken and talked: the call ended with its length - nothing said', async () => {
        const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
        const res = await fromTwilio(app, GROUP_AFTER, { CallSid: 'CA300', DialCallStatus: 'completed', DialCallDuration: '42' });
        expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA300', outcome: 'answered', durationSec: 42 });
        expect(res.text).not.toContain('<Say>');
        expect(sendMissedCallText).not.toHaveBeenCalled();
      });

      it('"completed", but the one accept was refused - nobody\'s call: missed, the lead hears we will call back, and is texted (review H9)', async () => {
        incomingTakenBy.mockResolvedValue(null);
        finishCall.mockResolvedValue({ recorded: true, missedLeadId: 7, outcome: 'missed' });
        const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
        const res = await fromTwilio(app, GROUP_AFTER, { CallSid: 'CA300', DialCallStatus: 'completed', DialCallDuration: '0' });
        expect(incomingTakenBy).toHaveBeenCalledWith('CA300');
        expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA300', outcome: 'no_answer', durationSec: 0 });
        expect(res.text).toContain(`<Say>${BUCKET_LINE}</Say>`);
        expect(sendMissedCallText).toHaveBeenCalledWith(7);
      });

      it('nobody took it: missed - the lead hears we will call back, and is texted', async () => {
        finishCall.mockResolvedValue({ recorded: true, missedLeadId: 7, outcome: 'missed' });
        const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
        const res = await fromTwilio(app, GROUP_AFTER, { CallSid: 'CA300', DialCallStatus: 'no-answer' });
        expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA300', outcome: 'no_answer', durationSec: 0 });
        expect(res.text).toContain(`<Say>${BUCKET_LINE}</Say>`);
        expect(missedCallSpeech).toHaveBeenCalledWith({ callSid: 'CA300' });
        expect(sendMissedCallText).toHaveBeenCalledWith(7);
      });

      it('the lead hung up while it rang: missed, and texted', async () => {
        finishCall.mockResolvedValue({ recorded: true, missedLeadId: 7, outcome: 'missed' });
        const { app } = await buildApp({ twilio: SETTINGS, autoCalls: true });
        await fromTwilio(app, GROUP_AFTER, { CallSid: 'CA300', CallStatus: 'completed', DialCallStatus: 'no-answer' });
        expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA300', outcome: 'no_answer', durationSec: 0 });
        expect(sendMissedCallText).toHaveBeenCalledWith(7);
      });
    });
  });

  describe('the end-of-call report', () => {
    it('for a call nobody answered: texts the lead that we will call back', async () => {
      finishCall.mockResolvedValue({ recorded: true, missedLeadId: 7, outcome: 'missed' });
      const { app } = await buildApp({ twilio: SETTINGS });
      const res = await fromTwilio(app, STATUS, { ParentCallSid: 'CA300', CallStatus: 'no-answer', CallDuration: '0' });
      expect(res.status).toBe(204);
      expect(sendMissedCallText).toHaveBeenCalledWith(7);
    });

    it('for an answered call, or a repeat report: sends nothing', async () => {
      const { app } = await buildApp({ twilio: SETTINGS });
      await fromTwilio(app, STATUS, { ParentCallSid: 'CA300', CallStatus: 'completed', CallDuration: '30' });
      finishCall.mockResolvedValue({ recorded: false, missedLeadId: null, outcome: null });
      await fromTwilio(app, STATUS, { ParentCallSid: 'CA300', CallStatus: 'no-answer', CallDuration: '0' });
      expect(sendMissedCallText).not.toHaveBeenCalled();
    });
  });
});
