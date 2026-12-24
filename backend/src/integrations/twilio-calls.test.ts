/**
 * Asking Twilio to place an automated call - T12, AUTO-CALLS.md. The library
 * is replaced: what is asked for, and what each kind of answer becomes.
 */
import type { TwilioSettings } from '../twilio-settings';
import * as logModule from '../lib/log';

const create = jest.fn();
const list = jest.fn();
const update = jest.fn();
const fetch = jest.fn();
const callsApi = Object.assign(jest.fn((_sid: string) => ({ update, fetch })), { create, list });
const client = jest.fn((..._args: unknown[]) => ({ calls: callsApi }));
jest.mock('twilio', () => (...args: unknown[]) => client(...args));

// After the mock, so the module sees it.
import {
  automatedCallRequest,
  callEnd,
  incomingRings,
  LEAD_RING_SECONDS,
  LIST_AMD_TIMEOUT_SECONDS,
  placeAutomatedCall,
  recheckHold,
  replaceCall,
  sendToOffer,
  transferRings,
} from './twilio-calls';
import { AUTO_LIST_ANSWER_PATH } from './twilio';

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
const BASE = 'https://calls.example.com/api/webhooks/twilio/auto';

beforeEach(() => {
  create.mockReset();
  list.mockReset();
  update.mockReset();
  callsApi.mockClear();
  client.mockClear();
});

describe('what Twilio is asked for', () => {
  it('rings the lead from our number; every webhook names the call\'s row; voicemail detection beside the call', () => {
    expect(automatedCallRequest(SETTINGS, { to: '+16025550123', callId: 42 })).toEqual({
      to: '+16025550123',
      from: '+14805308582',
      url: `${BASE}/answer?call=42`,
      method: 'POST',
      statusCallback: `${BASE}/status?call=42`,
      statusCallbackMethod: 'POST',
      statusCallbackEvent: ['completed'],
      timeout: LEAD_RING_SECONDS,
      machineDetection: 'DetectMessageEnd',
      asyncAmd: 'true',
      asyncAmdStatusCallback: `${BASE}/amd?call=42`,
      asyncAmdStatusCallbackMethod: 'POST',
    });
  });

  it('a list customer\'s call (C12): answered at the list\'s route - its status and voicemail detection as a lead\'s', () => {
    const lead = automatedCallRequest(SETTINGS, { to: '+16025550123', callId: 42 });
    const listCall = automatedCallRequest(SETTINGS, { to: '+16025550123', callId: 42, answerPath: AUTO_LIST_ANSWER_PATH });
    expect(listCall.url).toBe(`${BASE}/list-answer?call=42`);
    expect({ ...listCall, url: lead.url }).toEqual(lead);
  });

  it("a list call's machine detection ends sooner (C16), below the keys' length; Seri's keeps Twilio's own", () => {
    const listCall = automatedCallRequest(SETTINGS, {
      to: '+16025550123',
      callId: 42,
      answerPath: AUTO_LIST_ANSWER_PATH,
      machineDetectionTimeout: LIST_AMD_TIMEOUT_SECONDS,
    });
    expect(listCall.machineDetectionTimeout).toBe(25);
    expect(automatedCallRequest(SETTINGS, { to: '+16025550123', callId: 42 })).not.toHaveProperty('machineDetectionTimeout');
  });
});

describe('placing it', () => {
  it('a list customer\'s call asks for the list\'s answer route', async () => {
    create.mockResolvedValue({ sid: 'CA901' });
    await placeAutomatedCall(SETTINGS, { to: '+16025550123', callId: 43, answerPath: AUTO_LIST_ANSWER_PATH });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ url: `${BASE}/list-answer?call=43`, machineDetection: 'DetectMessageEnd', asyncAmd: 'true' }));
  });

  it('asks once, with a time limit and the library\'s own retry off, and keeps Twilio\'s id', async () => {
    create.mockResolvedValue({ sid: 'CA900' });
    const result = await placeAutomatedCall(SETTINGS, { to: '+16025550123', callId: 42 });
    expect(result).toEqual({ kind: 'placed', callSid: 'CA900' });
    expect(client).toHaveBeenCalledWith(SETTINGS.accountSid, SETTINGS.authToken, { timeout: 10_000, autoRetry: false });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(automatedCallRequest(SETTINGS, { to: '+16025550123', callId: 42 }));
  });

  it('a refusal from Twilio (4xx): refused, keeping its status and code - never its message, which can quote the number', async () => {
    create.mockRejectedValue(
      Object.assign(new Error("The 'To' number +16025550123 is not a valid phone number."), { status: 400, code: 21211 })
    );
    const result = await placeAutomatedCall(SETTINGS, { to: '+16025550123', callId: 42 });
    expect(result).toEqual({ kind: 'refused', status: 400, code: 21211 });
    expect(JSON.stringify(result)).not.toContain('602');
  });

  it.each([
    ['a request that timed out', Object.assign(new Error('timeout of 10000ms exceeded'), { code: 'ECONNABORTED' }), 'ECONNABORTED'],
    ['a fault on Twilio\'s side', Object.assign(new Error('Service Unavailable'), { status: 503 }), 'http_503'],
    ['anything else', new Error('socket hang up'), 'no_response'],
  ])('%s: unknown - it may have gone out - and never asked again', async (_, error, said) => {
    create.mockRejectedValue(error);
    expect(await placeAutomatedCall(SETTINGS, { to: '+16025550123', callId: 42 })).toEqual({ kind: 'unknown', error: said });
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('how a transfer\'s rings ended (T15c)', () => {
  it('the automated call\'s child calls - who was rung, and how each ring ended', async () => {
    const at = new Date('2026-10-20T23:46:20Z');
    list.mockResolvedValue([
      { to: 'client:dev-agent-16', status: 'no-answer', startTime: at, from: '+14805308582' },
      { to: 'client:dev-agent-19', status: 'busy', startTime: null, from: '+14805308582' },
    ]);
    expect(await transferRings(SETTINGS, 'CA900')).toEqual([
      { to: 'client:dev-agent-16', status: 'no-answer', startedAt: at, durationSec: 0 },
      { to: 'client:dev-agent-19', status: 'busy', startedAt: null, durationSec: 0 },
    ]);
    expect(list).toHaveBeenCalledWith({ parentCallSid: 'CA900', limit: 50 });
  });

  it('Twilio cannot be asked: null, never a throw - nobody\'s switch is changed on a guess', async () => {
    list.mockRejectedValue(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    expect(await transferRings(SETTINGS, 'CA900')).toBeNull();
  });
});

describe("a call to us: its rings, for one whose end never came (E12)", () => {
  it('each browser it rang, how the ring ended and its length', async () => {
    list.mockResolvedValue([
      { to: 'client:dev-agent-16', status: 'canceled', startTime: null, duration: '0' },
      { to: 'client:dev-agent-19', status: 'completed', startTime: null, duration: '95' },
    ]);
    expect(await incomingRings(SETTINGS, 'CA901')).toEqual([
      { to: 'client:dev-agent-16', status: 'canceled', startedAt: null, durationSec: 0 },
      { to: 'client:dev-agent-19', status: 'completed', startedAt: null, durationSec: 95 },
    ]);
    expect(list).toHaveBeenCalledWith({ parentCallSid: 'CA901', limit: 50 });
  });

  it('nothing rang - the caller hung up during the notice: none', async () => {
    list.mockResolvedValue([]);
    expect(await incomingRings(SETTINGS, 'CA901')).toEqual([]);
  });

  it("Twilio cannot be asked: null, never a throw, logged as the incoming call's", async () => {
    const warn = jest.spyOn(logModule.log, 'warn').mockImplementation(() => undefined);
    list.mockRejectedValue(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    expect(await incomingRings(SETTINGS, 'CA901')).toBeNull();
    expect(warn).toHaveBeenCalledWith('twilio.request_failed', { what: 'incoming_rings', status: null, code: 'ETIMEDOUT' });
    warn.mockRestore();
  });
});

describe('cutting a lead\'s hold music short (T16)', () => {
  it('sends the call back to /auto/hold for its row, now', async () => {
    update.mockResolvedValue({});
    expect(await recheckHold(SETTINGS, 'CA900', 42)).toBe(true);
    expect(callsApi).toHaveBeenCalledWith('CA900');
    expect(update).toHaveBeenCalledWith({ url: `${BASE}/hold?call=42&via=watcher`, method: 'POST' });
  });

  it('Twilio refusing - the call has ended meanwhile: false, never a throw', async () => {
    update.mockRejectedValue(Object.assign(new Error('Call is not in-progress'), { status: 400, code: 21220 }));
    expect(await recheckHold(SETTINGS, 'CA900', 42)).toBe(false);
  });

  it('a refusal is logged - what, Twilio\'s status and code, never its message (review M23)', async () => {
    const warned: { event: string; fields: unknown }[] = [];
    const spy = jest.spyOn(logModule.log, 'warn').mockImplementation((event: string, fields?: unknown) => {
      warned.push({ event, fields });
    });
    update.mockRejectedValue(Object.assign(new Error('Call +16025550123 is not in-progress'), { status: 400, code: 21220 }));
    await recheckHold(SETTINGS, 'CA900', 42);
    spy.mockRestore();
    expect(warned).toEqual([{ event: 'twilio.request_failed', fields: { what: 'recheck_hold', status: 400, code: 21220 } }]);
  });
});

describe('ringing the person who came free (T17)', () => {
  it('sends the call, on hold, to the offer page for its row and offer - now', async () => {
    update.mockResolvedValue({});
    expect(await sendToOffer(SETTINGS, 'CA900', 42, 7)).toBe(true);
    expect(callsApi).toHaveBeenCalledWith('CA900');
    expect(update).toHaveBeenCalledWith({ url: `${BASE}/offer?call=42&offer=7`, method: 'POST' });
  });

  it('Twilio refusing: false, never a throw', async () => {
    update.mockRejectedValue(Object.assign(new Error('Call is not in-progress'), { status: 400 }));
    expect(await sendToOffer(SETTINGS, 'CA900', 42, 7)).toBe(false);
  });
});

describe('handing a call to the voicemail message (T18)', () => {
  it('replaces what the call is doing with the TwiML given - now', async () => {
    update.mockResolvedValue({});
    expect(await replaceCall(SETTINGS, 'CA900', '<Response><Hangup/></Response>')).toBe(true);
    expect(callsApi).toHaveBeenCalledWith('CA900');
    expect(update).toHaveBeenCalledWith({ twiml: '<Response><Hangup/></Response>' });
  });

  it('Twilio refusing - the call already over: false, never a throw', async () => {
    update.mockRejectedValue(Object.assign(new Error('Call is not in-progress'), { status: 400 }));
    expect(await replaceCall(SETTINGS, 'CA900', '<Response><Hangup/></Response>')).toBe(false);
  });

  it('no answer from Twilio in time, or none at all: taken - Twilio may well have done it', async () => {
    update.mockRejectedValue(Object.assign(new Error('timeout of 10000ms exceeded'), { code: 'ECONNABORTED' }));
    expect(await replaceCall(SETTINGS, 'CA900', '<Response><Hangup/></Response>')).toBe(true);
    update.mockRejectedValue(Object.assign(new Error('getaddrinfo ENOTFOUND api.twilio.com'), { code: 'ENOTFOUND' }));
    expect(await replaceCall(SETTINGS, 'CA900', '<Response><Hangup/></Response>')).toBe(true);
  });
});

describe('how Twilio says a call ended - for a hold its end report never reached (T20 review)', () => {
  it('over: its status and length', async () => {
    fetch.mockResolvedValue({ status: 'completed', duration: '95' });
    expect(await callEnd(SETTINGS, 'CA900')).toEqual({ status: 'completed', durationSec: 95 });
    expect(callsApi).toHaveBeenCalledWith('CA900');
  });

  it('still going: null - nothing to end', async () => {
    fetch.mockResolvedValue({ status: 'in-progress', duration: null });
    expect(await callEnd(SETTINGS, 'CA900')).toBeNull();
  });

  it('Twilio not answering: null, never a throw', async () => {
    fetch.mockRejectedValue(new Error('timeout'));
    expect(await callEnd(SETTINGS, 'CA900')).toBeNull();
  });
});
