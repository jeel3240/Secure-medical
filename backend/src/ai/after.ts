/**
 * What follows Seri's part of the call - A14, docs/AI-AGENT.md section 3.
 * Pure: `/auto/ai-after` reads Twilio's request, asks this, and carries it
 * out with today's code.
 *
 * Twilio asks `/auto/ai-after` when the ConversationRelay session ends, with
 * `SessionStatus`:
 *
 * - `ended` - we ended it, her action in `HandoffData` (`fromHandoff`);
 * - `failed` - Twilio's side, or our socket, failed: a goodbye, and a person
 *   calls them back;
 * - `completed` - the lead hung up. Whatever she had already ended the call
 *   with is still carried out where it needs no one on the line - a stop
 *   blocks the number, a link is texted. That is the action the relay
 *   recorded (`recordedHandoff`), since Twilio sends none.
 *
 * She has said her last line in her own voice, so nothing here says one for
 * her: only the recording notice before a transfer, the hold or busy line
 * when the transfer reaches them, and - when she failed - a goodbye, and a
 * person calls them back (B51). Every call is hers: there is no robot script
 * to hand it to (B54).
 */

import type { CallResult } from '../core/call-script';
import type { Handoff } from './actions';

/**
 * Said in the bucket's voice when Seri failed (B51): the same for every bucket,
 * so no brand; short, and no promise of a time - the call back is due at once,
 * but nobody can say when an agent picks it up.
 */
export const NO_SCRIPT_GOODBYE = "Sorry, we're having trouble on this line. Someone from our team will call you back. Have a great day!";

/** The note on the call back booked then, for the agent who takes it - why it is there. */
export const DROPPED_CALLBACK_NOTE = "Seri's call dropped - call them back.";

/**
 * On a call to us (F21): her transfer rang out a second time, her comeback used -
 * said in the default voice, as the call to us's other lines are, and the call ends;
 * a person calls them back, due now. No promise of a time.
 */
export const NOBODY_TOOK_GOODBYE = "Sorry, nobody could pick up just now. Someone from our team will call you back. Have a great day!";

/** The note on that call back, for the agent who takes it. */
export const TRANSFER_MISSED_NOTE = 'Asked Seri for a person; nobody took the call - call them back.';

/** How the session ended, as Twilio says it. Anything else reads as `failed`. */
export type SessionStatus = 'ended' | 'failed' | 'completed';

export function sessionStatus(raw: string): SessionStatus {
  return raw === 'ended' || raw === 'completed' ? raw : 'failed';
}

export type AfterSeri =
  /** Put through to a person: the recording notice, then today's transfer (`planTransfer`). */
  | { kind: 'transfer' }
  /**
   * She failed (B51): `say`, then the call ends, saved as
   * `callback_booked` with a call back booked in the same transaction - due now,
   * open to everyone, with `note` - so the lead is first in the queue and the
   * first agent free calls them.
   */
  | { kind: 'goodbye'; say: string[]; note: string }
  /**
   * The call ends, nothing more said. `result` is saved once - null when the
   * lead hung up before anything was decided, which the call's end saves as
   * `hung_up`. `blockNumber`: she heard a stop. `sendLink`: text it, once.
   * `callback`: hers, booked - saved by A15.
   */
  | {
      kind: 'end';
      result: CallResult | null;
      blockNumber: boolean;
      sendLink: boolean;
      callback: Extract<Handoff, { action: 'book_callback' }> | null;
    };

const ending = (result: CallResult | null, extra: Partial<Omit<Extract<AfterSeri, { kind: 'end' }>, 'kind' | 'result'>> = {}): AfterSeri => ({
  kind: 'end',
  result,
  blockNumber: false,
  sendLink: false,
  callback: null,
  ...extra,
});

/**
 * What follows her action - `handoff`, null when she ended with none - with
 * the lead still on the line or not (`hungUp`). As section 3's table:
 *
 * - `transfer_to_agent`: today's transfer; `transferred` or `transfer_missed`
 *   is decided by the ring. The lead gone, it reaches nobody: `hung_up`.
 * - `book_callback`: `callback_booked`.
 * - `send_link`: `link_sent`, the link texted.
 * - `opt_out`: `opted_out`, the number blocked.
 * - `end_call`: `not_interested` - whatever reason she gave, which is kept
 *   with her action - except the relay's `no_response`, the lead silent after
 *   "are you still there?", which is `no_response`; and no `no_response` for a
 *   lead who hung up.
 * - `fallback`: a goodbye and a call back due now (B51); the lead gone,
 *   nothing.
 */
export function afterSeri(handoff: Handoff | null, hungUp: boolean): AfterSeri {
  if (handoff === null) return ending(null);
  switch (handoff.action) {
    case 'transfer_to_agent':
      return hungUp ? ending(null) : { kind: 'transfer' };
    case 'book_callback':
      return ending('callback_booked', { callback: handoff });
    case 'send_link':
      return ending('link_sent', { sendLink: true });
    case 'opt_out':
      return ending('opted_out', { blockNumber: true });
    case 'end_call':
      if (handoff.reason === 'no_response') return ending(hungUp ? null : 'no_response');
      return ending('not_interested');
    case 'fallback':
      if (hungUp) return ending(null);
      return { kind: 'goodbye', say: [NO_SCRIPT_GOODBYE], note: DROPPED_CALLBACK_NOTE };
  }
}
