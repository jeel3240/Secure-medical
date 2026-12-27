/**
 * Places one automated call - T12, docs/AUTO-CALLS.md. The one way the server
 * places a call: the dev command uses it (`scripts/dev-auto-call.ts`), and so
 * does the robot's dialler (T20, `worker/auto-calls.ts`).
 *
 * 1. **The row first** (`startAutomatedCall`), naming the conversation the
 *    call is for (B15): the lead locked; the number checked against the
 *    do-not-call list and, outside production, the test numbers; one automated
 *    call per lead; `call.started` - in one transaction. A refusal stops here,
 *    and nothing rings.
 * 2. **Then Twilio, once** (`placeAutomatedCall`).
 * 3. **Its answer.** Placed: Twilio's id is kept on the row. Refused: the row
 *    is ended as failed - the lead's one call if Twilio refused their number,
 *    otherwise not (`not_placed`: our account's problem, and the robot
 *    pauses). No answer: the row is left as it is - the call may have gone
 *    out, and if it did, its first webhook fills in the id.
 */

import { mayRing, type AutoCallNumbers } from '../auto-calls-settings';
import {
  failAutomatedCall,
  linkAutomatedCall,
  startAutomatedCall,
  startCallBack,
  type AutoCallRefusal,
  type CallBackRefusal,
} from '../db/auto-calls';
import { startListCall } from '../db/list-calls';
import { refusedForTheNumber } from '../core/auto-dial';
import { AUTO_LIST_ANSWER_PATH } from '../integrations/twilio';
import { LIST_AMD_TIMEOUT_SECONDS, placeAutomatedCall, type PlaceResult } from '../integrations/twilio-calls';
import { errText, log } from '../lib/log';
import type { TwilioSettings } from '../twilio-settings';

export type PlaceAutoCallResult =
  | { kind: 'placed'; callId: number }
  | { kind: 'refused'; reason: AutoCallRefusal }
  /** Twilio refused the lead's number: the row is ended as failed, the lead's call used. */
  | { kind: 'failed'; callId: number }
  /** Twilio refused it for our account's reasons: ended as failed, `not_placed` - not the lead's call. */
  | { kind: 'notPlaced'; callId: number }
  /** Twilio did not answer: the call may have gone out. */
  | { kind: 'unconfirmed'; callId: number };

export async function placeAutoCall(opts: {
  leadId: number;
  /** The conversation the call is for - `DueCall`, core/auto-dial.ts. */
  conversationId: number;
  settings: TwilioSettings;
  numbers: AutoCallNumbers;
  /** Seri can be reached: its bucket, with its calls on (B34, B58) and a pack, can be called (B53). */
  seriOn: boolean;
}): Promise<PlaceAutoCallResult> {
  const { leadId, conversationId, seriOn } = opts;
  const started = await startAutomatedCall({ leadId, conversationId, seriOn, mayRing: (phone) => mayRing(opts.numbers, phone) });
  if (!started.ok) {
    log.warn('auto_call.refused', { leadId, reason: started.reason });
    return { kind: 'refused', reason: started.reason };
  }
  const { callId } = started;

  const placed = await placeAutomatedCall(opts.settings, { to: started.phone, callId });
  switch (placed.kind) {
    case 'placed':
      try {
        await linkAutomatedCall(callId, placed.callSid);
      } catch (err) {
        // The phone is ringing; the call's first webhook links it instead.
        log.error('auto_call.link_failed', { leadId, callId, callSid: placed.callSid, err: errText(err) });
      }
      log.info('auto_call.placed', { leadId, callId, callSid: placed.callSid });
      return { kind: 'placed', callId };

    case 'refused': {
      const forTheNumber = refusedForTheNumber(placed.code);
      await failAutomatedCall(callId, { status: placed.status, code: placed.code, forTheNumber });
      const fields = { leadId, callId, twilioStatus: placed.status, twilioCode: placed.code };
      if (forTheNumber) {
        log.error('auto_call.failed', fields);
        return { kind: 'failed', callId };
      }
      log.error('auto_call.not_placed', fields);
      return { kind: 'notPlaced', callId };
    }

    case 'unknown':
      log.warn('auto_call.unconfirmed', { leadId, callId, error: placed.error });
      return { kind: 'unconfirmed', callId };
  }
}

/** Seri's next-day call, placed or not (F26) - as a lead's call, its refusals its own. */
export type PlaceCallBackResult = Exclude<PlaceAutoCallResult, { kind: 'refused' }> | { kind: 'refused'; reason: CallBackRefusal };

/**
 * Places Seri's next-day call - F26, docs/AUTO-CALLS.md, "The next-day call" - as
 * `placeAutoCall` places her own: the row first (`startCallBack`: the person locked,
 * every rule asked again), then Twilio once - answered at `/auto/answer`, where she
 * takes it in `call_back`, with voicemail detection as on her calls - then its
 * answer kept. Its end settles it, once: no answer, a voicemail or a hang-up - and
 * it is never a list customer's try.
 */
export async function placeCallBack(opts: {
  /** The call it returns. */
  callId: number;
  settings: TwilioSettings;
  numbers: AutoCallNumbers;
  seriOn: boolean;
  held: readonly number[];
}): Promise<PlaceCallBackResult> {
  const started = await startCallBack({ callId: opts.callId, seriOn: opts.seriOn, held: opts.held, mayRing: (phone) => mayRing(opts.numbers, phone) });
  if (!started.ok) {
    log.warn('auto_call.call_back_refused', { callBackOf: opts.callId, reason: started.reason });
    return { kind: 'refused', reason: started.reason };
  }
  const { callId } = started;
  const placed = await placeAutomatedCall(opts.settings, { to: started.phone, callId });
  switch (placed.kind) {
    case 'placed':
      try {
        await linkAutomatedCall(callId, placed.callSid);
      } catch (err) {
        log.error('auto_call.link_failed', { callId, callSid: placed.callSid, err: errText(err) });
      }
      log.info('auto_call.call_back_placed', { callBackOf: opts.callId, callId, callSid: placed.callSid });
      return { kind: 'placed', callId };
    case 'refused': {
      const forTheNumber = refusedForTheNumber(placed.code);
      await failAutomatedCall(callId, { status: placed.status, code: placed.code, forTheNumber });
      const fields = { callBackOf: opts.callId, callId, twilioStatus: placed.status, twilioCode: placed.code };
      if (forTheNumber) {
        log.error('auto_call.failed', fields);
        return { kind: 'failed', callId };
      }
      log.error('auto_call.not_placed', fields);
      return { kind: 'notPlaced', callId };
    }
    case 'unknown':
      log.warn('auto_call.unconfirmed', { callBackOf: opts.callId, callId, error: placed.error });
      return { kind: 'unconfirmed', callId };
  }
}

/** A list customer's call, placed or not (C12). */
export type ListPlaceResult =
  | { kind: 'placed'; callId: number }
  /** Not started: no longer due under the customer's lock - stopped, paused, a call to the phone meanwhile (`startListCall`). */
  | { kind: 'skipped' }
  /** Twilio refused the customer's number: a try, used. */
  | { kind: 'failed'; callId: number }
  /** Twilio refused it for our account's reasons: not the customer's try; the lists pause (`listRefused`). */
  | { kind: 'notPlaced'; callId: number }
  /** Twilio did not answer: the call may have gone out. */
  | { kind: 'unconfirmed'; callId: number };

/**
 * Places one list customer's call - C12, CALL-LISTS.md "When list calls go" - as
 * `placeAutoCall` places a lead's: the row first (`startListCall`: the customer
 * locked, the DNC list and the leads checked again, their list still calling),
 * then Twilio once, answering at the list's route (`/auto/list-answer`), then its
 * answer kept. The call's end settles the customer's try (C10, C16).
 */
export async function placeListCall(opts: {
  listCustomerId: number;
  settings: TwilioSettings;
  numbers: AutoCallNumbers;
}): Promise<ListPlaceResult> {
  const { listCustomerId } = opts;
  const started = await startListCall(listCustomerId, (phone) => mayRing(opts.numbers, phone));
  if (!started.ok) {
    log.warn('auto_call.refused', { listCustomerId, reason: started.reason });
    return { kind: 'skipped' };
  }
  const { callId } = started;
  const placed: PlaceResult = await placeAutomatedCall(opts.settings, {
    to: started.phone,
    callId,
    answerPath: AUTO_LIST_ANSWER_PATH,
    machineDetectionTimeout: LIST_AMD_TIMEOUT_SECONDS,
  });
  switch (placed.kind) {
    case 'placed':
      try {
        await linkAutomatedCall(callId, placed.callSid);
      } catch (err) {
        log.error('auto_call.link_failed', { listCustomerId, callId, callSid: placed.callSid, err: errText(err) });
      }
      log.info('auto_call.placed', { listCustomerId, callId, callSid: placed.callSid });
      return { kind: 'placed', callId };

    case 'refused': {
      const forTheNumber = refusedForTheNumber(placed.code);
      await failAutomatedCall(callId, { status: placed.status, code: placed.code, forTheNumber });
      const fields = { listCustomerId, callId, twilioStatus: placed.status, twilioCode: placed.code };
      if (forTheNumber) {
        log.error('auto_call.failed', fields);
        return { kind: 'failed', callId };
      }
      log.error('auto_call.not_placed', fields);
      return { kind: 'notPlaced', callId };
    }

    case 'unknown':
      log.warn('auto_call.unconfirmed', { listCustomerId, callId, error: placed.error });
      return { kind: 'unconfirmed', callId };
  }
}
