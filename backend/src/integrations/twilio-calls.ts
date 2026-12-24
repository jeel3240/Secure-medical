/**
 * Asking Twilio to place a call from the server - T12, docs/AUTO-CALLS.md -
 * and, once a transfer's ringing is over, how each person's ring of it ended
 * (T15c); cutting a lead's hold music short - to end the hold (T16), or to
 * ring the person who came free (T17); and handing a call a machine answered
 * to the voicemail message (T18).
 *
 * The only file that rings a phone through Twilio's REST API;
 * `integrations/twilio.ts` stays a set of pure functions.
 *
 * **Asked once, never again.** The library's own retry is off, and a request
 * Twilio has not answered within ten seconds is given up, not repeated: Twilio
 * may have placed the call, and a second request could ring the lead twice.
 * Whether it did is learnt from the webhooks, which name our row.
 */

import twilio from 'twilio';
import type { CallListInstanceCreateOptions } from 'twilio/lib/rest/api/v2010/account/call';
import type { TwilioSettings } from '../twilio-settings';
import { log } from '../lib/log';
import { AUTO_AMD_PATH, AUTO_ANSWER_PATH, AUTO_HOLD_PATH, AUTO_OFFER_PATH, AUTO_STATUS_PATH, autoCallUrl } from './twilio';

const REQUEST_TIMEOUT_MS = 10_000;

/**
 * How long the lead's phone rings before Twilio gives up - Twilio's own
 * default, kept long so the lead's voicemail has time to answer (T18).
 */
export const LEAD_RING_SECONDS = 60;

/**
 * How long Twilio listens for a machine on a list call (C16) - below the keys'
 * length (a pause, the message, the ask twice with 8 seconds after each), so its
 * verdict comes before the second silence's goodbye could end the call. Seri's
 * calls keep Twilio's own default.
 */
export const LIST_AMD_TIMEOUT_SECONDS = 25;

export type PlaceResult =
  | { kind: 'placed'; callSid: string }
  /** Twilio said no - a bad number, a number we may not call: nothing rang. */
  | { kind: 'refused'; status: number; code: number | null }
  /** No answer from Twilio, or a fault on its side: it may or may not have placed the call. */
  | { kind: 'unknown'; error: string };

/**
 * What Twilio is asked for. Pure, so what a call is placed with is tested
 * without placing one.
 *
 * - Twilio fetches what to say from `/auto/answer` once the lead picks up - a
 *   list customer's call from `/auto/list-answer` (`answerPath`, C12) - and
 *   reports how the call ended to `/auto/status`.
 * - Voicemail detection runs beside the call, not in front of it (`asyncAmd`):
 *   the lead hears the question at once, and the verdict - person or machine,
 *   after the machine's greeting ends (`DetectMessageEnd`) - arrives at
 *   `/auto/amd`. T18 acts on it.
 */
export function automatedCallRequest(
  settings: TwilioSettings,
  opts: { to: string; callId: number; answerPath?: string; machineDetectionTimeout?: number }
): CallListInstanceCreateOptions {
  return {
    ...(opts.machineDetectionTimeout === undefined ? {} : { machineDetectionTimeout: opts.machineDetectionTimeout }),
    to: opts.to,
    from: settings.callerId,
    url: autoCallUrl(settings, opts.answerPath ?? AUTO_ANSWER_PATH, opts.callId),
    method: 'POST',
    statusCallback: autoCallUrl(settings, AUTO_STATUS_PATH, opts.callId),
    statusCallbackMethod: 'POST',
    statusCallbackEvent: ['completed'],
    timeout: LEAD_RING_SECONDS,
    machineDetection: 'DetectMessageEnd',
    asyncAmd: 'true',
    asyncAmdStatusCallback: autoCallUrl(settings, AUTO_AMD_PATH, opts.callId),
    asyncAmdStatusCallbackMethod: 'POST',
  };
}

/**
 * Asks Twilio to ring `to` for our call row `callId`. Never throws.
 *
 * A refusal keeps only Twilio's status and error code: its message can quote
 * the number, and numbers are never logged (LOGGING.md).
 */
export async function placeAutomatedCall(
  settings: TwilioSettings,
  opts: { to: string; callId: number; answerPath?: string; machineDetectionTimeout?: number }
): Promise<PlaceResult> {
  try {
    const client = twilio(settings.accountSid, settings.authToken, { timeout: REQUEST_TIMEOUT_MS, autoRetry: false });
    const call = await client.calls.create(automatedCallRequest(settings, opts));
    return { kind: 'placed', callSid: call.sid };
  } catch (err) {
    const { status, code } = err as { status?: unknown; code?: unknown };
    // A 4xx is Twilio refusing the request: nothing was placed. A 5xx, a
    // timeout or a dropped connection says nothing either way.
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return { kind: 'refused', status, code: typeof code === 'number' ? code : null };
    }
    return { kind: 'unknown', error: typeof code === 'string' ? code : typeof status === 'number' ? `http_${status}` : 'no_response' };
  }
}

/**
 * A request to Twilio that failed, logged by what it was and Twilio's status
 * and code - never its message, which can quote a number. Until 2026-11-22
 * these were swallowed: a call already over and a refused key looked the same
 * (review M23).
 */
function logFailure(what: string, err: unknown): void {
  const { status, code } = (err ?? {}) as { status?: unknown; code?: unknown };
  log.warn('twilio.request_failed', {
    what,
    status: typeof status === 'number' ? status : null,
    code: typeof code === 'number' || typeof code === 'string' ? code : null,
  });
}

/** One ring of a call - a transfer's, or a call to us (E12) - as Twilio keeps it: one of the call's child calls. */
export interface TransferRing {
  /** Who was rung: `client:agent-16`. */
  to: string;
  /** `no-answer` (ran out, or cut short), `busy` (declined), `canceled` (the caller hung up first), `completed` (taken). */
  status: string;
  startedAt: Date | null;
  /** Its length once over - the talk time of one that was taken. */
  durationSec: number;
}

/** The rings of call `callSid` - its child calls. Null when Twilio could not be asked, logged as `what`. Never throws. */
async function ringsOf(settings: TwilioSettings, callSid: string, what: string): Promise<TransferRing[] | null> {
  try {
    const client = twilio(settings.accountSid, settings.authToken, { timeout: REQUEST_TIMEOUT_MS });
    const legs = await client.calls.list({ parentCallSid: callSid, limit: 50 });
    return legs.map((leg) => {
      const seconds = Number(leg.duration);
      return { to: leg.to, status: leg.status, startedAt: leg.startTime ?? null, durationSec: Number.isInteger(seconds) && seconds >= 0 ? seconds : 0 };
    });
  } catch (err) {
    logFailure(what, err);
    return null;
  }
}

/**
 * How each ring of the automated call `callSid`'s transfer ended - its rings
 * are the call's child calls. Read once the ringing is over (T15c). Null when
 * Twilio could not be asked: then nobody's switch is changed.
 */
export function transferRings(settings: TwilioSettings, callSid: string): Promise<TransferRing[] | null> {
  return ringsOf(settings, callSid, 'transfer_rings');
}

/**
 * The rings of call `callSid` to us - one per browser it rang - for one whose end
 * never reached us (E12, `api/left-open.ts`): none when the caller hung up before
 * anything rang, during the recording notice. Null when Twilio could not be asked:
 * then the call is left for the next look.
 */
export function incomingRings(settings: TwilioSettings, callSid: string): Promise<TransferRing[] | null> {
  return ringsOf(settings, callSid, 'incoming_rings');
}

/**
 * Sends the automated call `callSid`, waiting on hold, back to `/auto/hold`
 * for `callId` now, cutting its music short - T16: the hold watcher found it
 * should not wait any more. Marked `via=watcher`: Twilio was seen asking
 * `/auto/hold` a second time as the music was cut, the two requests otherwise
 * alike. True when Twilio took it. Never throws.
 */
export async function recheckHold(settings: TwilioSettings, callSid: string, callId: number): Promise<boolean> {
  try {
    const client = twilio(settings.accountSid, settings.authToken, { timeout: REQUEST_TIMEOUT_MS });
    await client.calls(callSid).update({ url: autoCallUrl(settings, AUTO_HOLD_PATH, callId, { via: 'watcher' }), method: 'POST' });
    return true;
  } catch (err) {
    logFailure('recheck_hold', err);
    return false;
  }
}

/**
 * Sends the automated call `callSid`, waiting on hold, to ring the person its
 * offer `offerId` names - now, cutting the hold music short (T17). Twilio
 * follows this redirect, not the music page's own request that comes with it
 * (tested on a real call, 2026-10-22, call 46). True when Twilio took it. Never throws.
 */
export async function sendToOffer(settings: TwilioSettings, callSid: string, callId: number, offerId: number): Promise<boolean> {
  try {
    const client = twilio(settings.accountSid, settings.authToken, { timeout: REQUEST_TIMEOUT_MS });
    await client.calls(callSid).update({ url: autoCallUrl(settings, AUTO_OFFER_PATH, callId, { offer: offerId }), method: 'POST' });
    return true;
  } catch (err) {
    logFailure('send_to_offer', err);
    return false;
  }
}

/**
 * Replaces what the live call `callSid` is doing with `twiml`, now - T18: the
 * voicemail message, or a fax hung up on. Whatever it was doing stops - a
 * question, a transfer ringing, the hold music. False only when Twilio
 * answered with a refusal - most often, the call already over. A request that
 * got no answer in time, or never reached Twilio, counts as taken: Twilio may
 * well have done it, and a call a machine answered is better ended than asked
 * on as if nothing happened. Never throws.
 */
export async function replaceCall(settings: TwilioSettings, callSid: string, twiml: string): Promise<boolean> {
  try {
    const client = twilio(settings.accountSid, settings.authToken, { timeout: REQUEST_TIMEOUT_MS });
    await client.calls(callSid).update({ twiml });
    return true;
  } catch (err) {
    logFailure('replace_call', err);
    // Twilio's own refusals carry its HTTP status; a timeout or a network
    // failure has none.
    return typeof (err as { status?: unknown }).status !== 'number';
  }
}

/** Twilio's statuses for a call that is over. */
const OVER = new Set(['completed', 'busy', 'failed', 'no-answer', 'canceled']);

/**
 * How Twilio says the call `callSid` ended, from its own record - for a call
 * waiting on hold that the hold watcher could no longer reach (T20 review): its
 * end report never got here, and without one it would look on hold for ever.
 * Null while it is still going, or when Twilio cannot be asked. Never throws.
 */
export async function callEnd(
  settings: TwilioSettings,
  callSid: string
): Promise<{ status: string; durationSec: number } | null> {
  try {
    const client = twilio(settings.accountSid, settings.authToken, { timeout: REQUEST_TIMEOUT_MS });
    const call = await client.calls(callSid).fetch();
    if (!OVER.has(call.status)) return null;
    const seconds = Number(call.duration);
    return { status: call.status, durationSec: Number.isInteger(seconds) && seconds >= 0 ? seconds : 0 };
  } catch (err) {
    logFailure('call_end', err);
    return null;
  }
}
