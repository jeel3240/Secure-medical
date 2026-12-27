/**
 * Calls left open - review H4, 2026-11-22, TWILIO.md "Calls whose end never
 * came". A call Twilio placed whose end never reached us - the api restarting
 * at a deploy as Twilio reported it - kept no outcome for good: no result on
 * Admin > Leads, and a person who took it counted as on a call for two hours
 * (`ON_A_CALL_SQL`), every "yes" waiting on hold meanwhile. Calls on hold were
 * already ended from Twilio's record (`hold-watch.ts`); calls never placed by
 * the robot (`closeUnplacedCalls`). Every other is now: once a call has been
 * open `LEFT_OPEN_MINUTES`, Twilio is asked how it ended, every
 * `LEFT_OPEN_CHECK_MS`, and a call Twilio says is over is ended as its own
 * callback would have ended it. One still going is left alone.
 *
 * A call to us (E12) is asked about sooner - after `INCOMING_LEFT_OPEN_MINUTES` -
 * and ended by who took it, not by Twilio's record of the caller's side, which
 * reads `completed` whenever our server picked up to play the notice and ring
 * (`incomingEnd`). A caller who hung up before anyone took it - during the
 * notice, when nothing rang and nothing reports the end - is missed, as
 * `/incoming/after` would have had it: a lead's missed-call text sent, a list
 * customer on the queue's Missed calls card.
 *
 * A call to us Seri could take (F18) is missed the same way, with no text
 * (`finishCall`), and her result kept from the relay's record - her callback, a
 * stop - as `/incoming/seri-after` would have kept it (`settleCallToUs`).
 */

import type { CallOutcome } from '../core/calls';
import { incomingEnd, INCOMING_LEFT_OPEN_MINUTES, LEFT_OPEN_MINUTES, outcomeForStatus, talkSeconds } from '../core/calls';
import { errText, log } from '../lib/log';

export { INCOMING_LEFT_OPEN_MINUTES, LEFT_OPEN_MINUTES };
/** How often those calls are looked at: every minute, so a call to us nobody took shows as missed in a minute or two (E12). */
export const LEFT_OPEN_CHECK_MS = 60_000;

/** A call to us, as the sweep needs it (E12): who took it - the person it rang, or the first to accept - if anyone. */
export interface IncomingFacts {
  agentId: number | null;
}

export interface CloseDeps {
  /** How Twilio says the call ended - null while it is still going, or when Twilio cannot say. */
  callEnd: (callSid: string) => Promise<{ status: string; durationSec: number } | null>;
  finishCall: (opts: { callSid: string; outcome: CallOutcome; durationSec: number }) => Promise<{ missedLeadId: number | null } | void>;
  /** A robot call's result, and a list call's try with it (C16). */
  settleAutomatedCall: (callId: number) => Promise<unknown>;
  /** A call to us: each browser it rang, as Twilio keeps them - null when Twilio cannot say (E12). */
  incomingRings: (callSid: string) => Promise<{ to: string; status: string; durationSec: number }[] | null>;
  /** The browser name of a person (`identityFor`). */
  identityOf: (agentId: number) => string;
  /** A lead whose call to us was missed: the text that says we will call back, as `/incoming/after` sends it. */
  sendMissedCallText: (leadId: number) => Promise<unknown>;
  /** A call to us Seri could take: her result kept from the relay's record (F18) - nothing for any other call. */
  settleCallToUs: (callId: number) => Promise<unknown>;
}

/**
 * Ends a call from Twilio's own record of it, as `/status` and `/auto/status`
 * would have: its outcome and length, then an automated call's result. True
 * when Twilio says it is over. Shared by the hold watcher and the sweep below.
 * A call to us (`incoming` given) is ended by who took it (`incomingEnd`, E12),
 * a lead's missed one texted - not one Seri could take, whose result she keeps
 * (F18).
 */
export function closeFromTwilio(deps: CloseDeps): (callSid: string, callId: number, incoming?: IncomingFacts) => Promise<boolean> {
  return async (callSid, callId, incoming) => {
    const end = await deps.callEnd(callSid);
    if (!end) return false;
    if (incoming) {
      const rings = await deps.incomingRings(callSid);
      if (!rings) return false;
      const ended = incomingEnd(rings, incoming.agentId === null ? null : deps.identityOf(incoming.agentId));
      const finished = await deps.finishCall({ callSid, ...ended });
      await deps.settleCallToUs(callId);
      if (finished && finished.missedLeadId !== null) await deps.sendMissedCallText(finished.missedLeadId);
      return true;
    }
    const outcome = outcomeForStatus(end.status);
    if (!outcome) return false;
    await deps.finishCall({ callSid, outcome, durationSec: talkSeconds(outcome, end.durationSec) });
    await deps.settleAutomatedCall(callId);
    return true;
  };
}

export interface LeftOpenDeps {
  callsLeftOpen: () => Promise<{ callId: number; callSid: string; direction: string; agentId: number | null }[]>;
  closeIfOver: (callSid: string, callId: number, incoming?: IncomingFacts) => Promise<boolean>;
}

/** One look: each call left open asked about, one failing never stopping the rest. How many were ended. */
export async function closeLeftOpen(deps: LeftOpenDeps): Promise<number> {
  let closed = 0;
  for (const call of await deps.callsLeftOpen()) {
    try {
      if (await deps.closeIfOver(call.callSid, call.callId, call.direction === 'inbound' ? { agentId: call.agentId } : undefined)) {
        closed += 1;
        log.warn('call.closed_late', { callId: call.callId });
      }
    } catch (err) {
      log.error('call.close_late_failed', { callId: call.callId, err: errText(err) });
    }
  }
  return closed;
}

/** Looks every `everyMs` until the returned function is called. One look at a time. */
export function watchLeftOpen(deps: LeftOpenDeps, everyMs = LEFT_OPEN_CHECK_MS): () => void {
  let looking = false;
  const timer = setInterval(() => {
    if (looking) return;
    looking = true;
    closeLeftOpen(deps)
      .catch((err) => log.error('call.left_open_watch_failed', { err: errText(err) }))
      .finally(() => {
        looking = false;
      });
  }, everyMs);
  return () => clearInterval(timer);
}
