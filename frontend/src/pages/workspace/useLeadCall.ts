import { useCallback, useEffect, useReducer, useRef } from 'react';
import { callReducer, IDLE, occupiesAgent, type CallState } from '../../lib/call-state';
import { describeCallError, placeCall, type CallHandle, type CallTarget } from '../../lib/calling';
import { useBusyWhile } from '../../lib/presence';

/**
 * One lead's call, for the workspace - Phase 4, TWILIO.md. Or one list
 * customer's, from their page (E11): the same call, to `{ listCustomerId }`.
 *
 * Joins the pure state machine (`lib/call-state.ts`) to the real call
 * (`lib/calling.ts`), and owns the two things neither can: the call must end
 * when the agent leaves the lead, and Hang up must work even before the call
 * has finished connecting.
 *
 * `onOver` runs when a call ends, and once more a little later: the server
 * learns how the call ended from Twilio a moment after the browser does, and
 * the second run is what brings the finished call onto the page.
 *
 * A finished call stays finished until `dismiss`: the call bar turns into a
 * note box at that point, and it must not vanish while the agent is typing.
 */

const SECOND_REFRESH_MS = 2500;

export interface LeadCall {
  state: CallState;
  start: () => void;
  hangUp: () => void;
  setMuted: (muted: boolean) => void;
  sendDigits: (digits: string) => void;
  dismiss: () => void;
}

export function useLeadCall(
  to: CallTarget,
  onOver: () => void
): LeadCall {
  // One key per person called, so the effects below run once per lead or customer, not once per render.
  const key = typeof to === 'number' ? `lead:${to}` : `customer:${to.listCustomerId}`;
  const target = useRef(to);
  useEffect(() => {
    target.current = to;
  });
  const [state, dispatch] = useReducer(callReducer, IDLE);
  // The call, and its note box after, keep this browser busy: no transfer
  // rings it meanwhile (T9, lib/presence.ts). Leaving the lead ends both.
  useBusyWhile('lead-call', occupiesAgent(state));

  const handle = useRef<CallHandle | null>(null);
  /** True from the click until the call is over: no second call meanwhile. */
  const busy = useRef(false);
  /** Hang up was pressed - possibly before `handle` existed. */
  const hangUpAsked = useRef(false);
  /**
   * This call is over and its refreshes are on their way. A failed call is
   * followed by Twilio's `disconnect`, which ends it again: without this it
   * refreshed twice over (review Q7, 2026-11-23).
   */
  const over = useRef(true);
  const mounted = useRef(true);
  const onOverRef = useRef(onOver);
  useEffect(() => {
    onOverRef.current = onOver;
  }, [onOver]);

  const finish = useCallback(() => {
    if (over.current) return;
    over.current = true;
    handle.current = null;
    busy.current = false;
    if (!mounted.current) return;
    onOverRef.current();
    window.setTimeout(() => mounted.current && onOverRef.current(), SECOND_REFRESH_MS);
  }, []);

  const start = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    hangUpAsked.current = false;
    over.current = false;
    dispatch({ type: 'start' });

    placeCall(target.current, {
      onRinging: () => dispatch({ type: 'ringing' }),
      onAnswered: () => dispatch({ type: 'answered', at: Date.now() }),
      onMuted: (muted) => dispatch({ type: 'muted', muted }),
      onEnded: () => {
        dispatch({ type: 'ended', at: Date.now(), byAgent: hangUpAsked.current });
        finish();
      },
      onFailed: (message) => {
        dispatch({ type: 'failed', message });
        finish();
      },
    })
      .then((placed) => {
        handle.current = placed;
        // Hang up was pressed, or the page was left, while it was connecting.
        if (hangUpAsked.current) placed.hangUp();
      })
      .catch((err: unknown) => {
        dispatch({ type: 'failed', message: describeCallError(err) });
        handle.current = null;
        busy.current = false;
        // Never placed: nothing to refresh, and nothing to end again.
        over.current = true;
      });
  }, [finish]);

  const hangUp = useCallback(() => {
    hangUpAsked.current = true;
    handle.current?.hangUp();
  }, []);

  const setMuted = useCallback((muted: boolean) => handle.current?.setMuted(muted), []);
  const sendDigits = useCallback((digits: string) => handle.current?.sendDigits(digits), []);
  /** Clears a finished or failed call. Does nothing while one is in progress. */
  const dismiss = useCallback(() => dispatch({ type: 'reset' }), []);

  // Leaving the lead ends its call: an agent must never be on a call with a
  // lead - or a list customer - whose page they are no longer looking at.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      hangUpAsked.current = true;
      handle.current?.hangUp();
    };
  }, [key]);

  return { state, start, hangUp, setMuted, sendDigits, dismiss };
}
