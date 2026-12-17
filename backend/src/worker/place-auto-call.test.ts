/**
 * Placing one automated call - T12, AUTO-CALLS.md. The database and Twilio are
 * replaced: the order of the steps, and what each answer leaves behind. The
 * SQL is proved by scripts/auto-calls-live-check.ts.
 */
import type { AutoCallNumbers } from '../auto-calls-settings';
import type { PlaceResult } from '../integrations/twilio-calls';
import type { TwilioSettings } from '../twilio-settings';

type StartArgs = Parameters<typeof import('../db/auto-calls').startAutomatedCall>;
const startAutomatedCall = jest.fn<ReturnType<typeof import('../db/auto-calls').startAutomatedCall>, StartArgs>();
const linkAutomatedCall = jest.fn();
const failAutomatedCall = jest.fn();
jest.mock('../db/auto-calls', () => ({
  startAutomatedCall: (...a: StartArgs) => startAutomatedCall(...a),
  linkAutomatedCall: (...a: unknown[]) => linkAutomatedCall(...a),
  failAutomatedCall: (...a: unknown[]) => failAutomatedCall(...a),
}));
type ListStartArgs = Parameters<typeof import('../db/list-calls').startListCall>;
const startListCall = jest.fn<ReturnType<typeof import('../db/list-calls').startListCall>, ListStartArgs>();
jest.mock('../db/list-calls', () => ({ startListCall: (...a: ListStartArgs) => startListCall(...a) }));
const placeAutomatedCall = jest.fn<Promise<PlaceResult>, unknown[]>();
jest.mock('../integrations/twilio-calls', () => ({
  placeAutomatedCall: (...a: unknown[]) => placeAutomatedCall(...a),
  LIST_AMD_TIMEOUT_SECONDS: jest.requireActual<typeof import('../integrations/twilio-calls')>('../integrations/twilio-calls').LIST_AMD_TIMEOUT_SECONDS,
}));

import { placeAutoCall, placeListCall } from './place-auto-call';

const SETTINGS = { callerId: '+14805308582', publicUrl: 'https://calls.example.com' } as TwilioSettings;
const ONLY_OURS: AutoCallNumbers = { only: new Set(['+16025550123']), invalid: 0 };
const place = (seriOn = false) => placeAutoCall({ leadId: 7, conversationId: 70, settings: SETTINGS, numbers: ONLY_OURS, seriOn });

beforeEach(() => {
  startAutomatedCall.mockReset().mockResolvedValue({ ok: true, callId: 42, phone: '+16025550123' });
  linkAutomatedCall.mockReset().mockResolvedValue(true);
  failAutomatedCall.mockReset().mockResolvedValue(undefined);
  placeAutomatedCall.mockReset().mockResolvedValue({ kind: 'placed', callSid: 'CA900' });
  startListCall.mockReset().mockResolvedValue({ ok: true, callId: 43, phone: '+16025550123' });
});

it('writes the row first, then asks Twilio to ring the lead for it, then keeps Twilio\'s id', async () => {
  expect(await place()).toEqual({ kind: 'placed', callId: 42 });
  expect(startAutomatedCall.mock.invocationCallOrder[0]).toBeLessThan(placeAutomatedCall.mock.invocationCallOrder[0]);
  expect(placeAutomatedCall).toHaveBeenCalledWith(SETTINGS, { to: '+16025550123', callId: 42 });
  expect(linkAutomatedCall).toHaveBeenCalledWith(42, 'CA900');
});

it('the row names the lead and the conversation the call is for (B15)', async () => {
  await place();
  expect(startAutomatedCall).toHaveBeenCalledWith(expect.objectContaining({ leadId: 7, conversationId: 70 }));
});

it('Seri taking the call is passed to the lock, which then needs no script (B53)', async () => {
  await place(true);
  await place(false);
  expect(startAutomatedCall.mock.calls.map(([opts]) => opts.seriOn)).toEqual([true, false]);
});

it('the row is told which numbers may ring - only ours, outside production', async () => {
  await place();
  const { mayRing } = startAutomatedCall.mock.calls[0][0];
  expect(mayRing('+16025550123')).toBe(true);
  expect(mayRing('+16025550199')).toBe(false);
});

it('refused before Twilio - blocked, already called, not one of ours: nothing rings', async () => {
  startAutomatedCall.mockResolvedValue({ ok: false, reason: 'not_test_number' });
  expect(await place()).toEqual({ kind: 'refused', reason: 'not_test_number' });
  expect(placeAutomatedCall).not.toHaveBeenCalled();
});

it('Twilio refuses the lead\'s number: the row is ended as failed, the lead\'s call - with Twilio\'s status and code', async () => {
  placeAutomatedCall.mockResolvedValue({ kind: 'refused', status: 400, code: 21211 });
  expect(await place()).toEqual({ kind: 'failed', callId: 42 });
  expect(failAutomatedCall).toHaveBeenCalledWith(42, { status: 400, code: 21211, forTheNumber: true });
  expect(linkAutomatedCall).not.toHaveBeenCalled();
});

it('Twilio refuses for our account - the key, a limit: ended as failed, not placed - not the lead\'s call', async () => {
  for (const [status, code] of [
    [401, 20003],
    [429, 20429],
    [403, null],
  ] as const) {
    failAutomatedCall.mockClear();
    placeAutomatedCall.mockResolvedValue({ kind: 'refused', status, code });
    expect(await place()).toEqual({ kind: 'notPlaced', callId: 42 });
    expect(failAutomatedCall).toHaveBeenCalledWith(42, { status, code, forTheNumber: false });
  }
});

it('no answer from Twilio: the row is left for the webhooks - the call may have gone out', async () => {
  placeAutomatedCall.mockResolvedValue({ kind: 'unknown', error: 'ECONNABORTED' });
  expect(await place()).toEqual({ kind: 'unconfirmed', callId: 42 });
  expect(failAutomatedCall).not.toHaveBeenCalled();
  expect(linkAutomatedCall).not.toHaveBeenCalled();
});

it('placed, but its id could not be kept: still placed - the call\'s first webhook keeps it', async () => {
  linkAutomatedCall.mockRejectedValue(new Error('connection lost'));
  expect(await place()).toEqual({ kind: 'placed', callId: 42 });
});

describe('a list customer\'s call (C12)', () => {
  const placeList = () => placeListCall({ listCustomerId: 9, settings: SETTINGS, numbers: ONLY_OURS });

  it('the row first, under the customer\'s lock; then Twilio, answering at the list\'s route; then Twilio\'s id kept', async () => {
    expect(await placeList()).toEqual({ kind: 'placed', callId: 43 });
    expect(startListCall.mock.calls[0][0]).toBe(9);
    expect(startListCall.mock.invocationCallOrder[0]).toBeLessThan(placeAutomatedCall.mock.invocationCallOrder[0]);
    // Its machine detection ends sooner (C16): the verdict comes before the goodbye could.
    expect(placeAutomatedCall).toHaveBeenCalledWith(SETTINGS, {
      to: '+16025550123',
      callId: 43,
      answerPath: '/api/webhooks/twilio/auto/list-answer',
      machineDetectionTimeout: 25,
    });
    expect(linkAutomatedCall).toHaveBeenCalledWith(43, 'CA900');
  });

  it('the start is told which numbers may ring - only ours, outside production', async () => {
    await placeList();
    const mayRing = startListCall.mock.calls[0][1];
    expect([mayRing('+16025550123'), mayRing('+16025550199')]).toEqual([true, false]);
  });

  it('not started - paused, stopped, a call under way: skipped, nothing rings', async () => {
    startListCall.mockResolvedValue({ ok: false, reason: 'list_not_calling' });
    expect(await placeList()).toEqual({ kind: 'skipped' });
    expect(placeAutomatedCall).not.toHaveBeenCalled();
  });

  it('Twilio refusing the number: failed, a try; for our reasons: not placed - each row ended', async () => {
    placeAutomatedCall.mockResolvedValue({ kind: 'refused', status: 400, code: 21211 });
    expect(await placeList()).toEqual({ kind: 'failed', callId: 43 });
    expect(failAutomatedCall).toHaveBeenLastCalledWith(43, { status: 400, code: 21211, forTheNumber: true });
    placeAutomatedCall.mockResolvedValue({ kind: 'refused', status: 429, code: 20429 });
    expect(await placeList()).toEqual({ kind: 'notPlaced', callId: 43 });
    expect(failAutomatedCall).toHaveBeenLastCalledWith(43, { status: 429, code: 20429, forTheNumber: false });
  });

  it('no answer from Twilio: unconfirmed, the row left for its first webhook', async () => {
    placeAutomatedCall.mockResolvedValue({ kind: 'unknown', error: 'timeout' });
    expect(await placeList()).toEqual({ kind: 'unconfirmed', callId: 43 });
    expect(failAutomatedCall).not.toHaveBeenCalled();
  });
});
