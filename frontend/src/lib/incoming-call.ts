import { create } from 'zustand';
import { getCallConfig } from '../api/calls';
import { claimLead } from '../api/leads';
import type { CallEvent } from './call-state';
import { describeCallError, listenForCalls, type CallHandle, type IncomingRing } from './calling';
import { incomingOccupiesAgent, incomingReducer, NO_CALL, type IncomingEvent, type IncomingState } from './incoming-state';
import { isBrowserBusy, setBusy } from './presence';

/**
 * The incoming call this browser is ringing with or is on - TWILIO.md,
 * "Incoming calls".
 *
 * A store rather than a page's state because a call can arrive on any screen,
 * and because the lead's own Call button must know a call is under way
 * (`CallControl.tsx`). The app shell starts it and draws it
 * (`layout/IncomingCall.tsx`); the rules are `lib/incoming-state.ts`.
 */

interface IncomingCallStore {
  state: IncomingState;
  /** True once this browser is listening for calls: calling is set up, and someone is signed in. */
  ringable: boolean;
  /** Lets this browser be rung, if calling is set up. Returns how to stop. */
  listen: () => () => void;
  /** Picks up. Resolves once the lead has been taken over, so the page it opens is theirs. */
  answer: () => Promise<void>;
  decline: () => void;
  hangUp: () => void;
  setMuted: (muted: boolean) => void;
  sendDigits: (digits: string) => void;
  /** Clears a missed call, or a finished call's note box. */
  dismiss: () => void;
}

/** The ring being shown, and the call once answered. Not state: nothing draws them. */
let ring: IncomingRing | null = null;
let handle: CallHandle | null = null;

/** How soon calling's settings are asked for again after they could not be read. */
export const CONFIG_RETRY_MS = 15_000;

export const useIncomingCall = create<IncomingCallStore>((set, get) => {
  const send = (event: IncomingEvent) => set({ state: incomingReducer(get().state, event) });

  return {
    state: NO_CALL,
    ringable: false,

    listen() {
      let stop: (() => void) | null = null;
      let stopped = false;
      let retry: number | undefined;

      // Asked again until it answers: a page opened while the API restarted was never ringable until a reload, and
      // nothing on screen said so (review M28, 2026-11-22).
      const start = (): void => {
        void getCallConfig()
          .then((config) => {
            if (stopped || !config.enabled) return;
            set({ ringable: true });
            stop = listenForCalls({
              onRing: (incoming) => {
                // A ring that went to several people is left to the others
                // while anything here keeps this person busy - a call, a ring,
                // a note box, on any screen (lib/presence.ts) - so an open note
                // is never lost to it. Declined, so Twilio stops ringing this
                // browser; the others keep ringing. T11, AUTO-CALLS.md.
                if (incoming.kind.group && isBrowserBusy()) {
                  incoming.decline();
                  return;
                }
                const before = get().state;
                send({ type: 'ring', caller: incoming.lead, kind: incoming.kind, at: Date.now() });
                // Shown, or turned away because this agent is already on a call.
                if (get().state !== before) ring = incoming;
              },
              onRingOver: (incoming) => {
                if (ring !== incoming) return;
                ring = null;
                send({ type: 'ring_over', at: Date.now() });
              },
            });
          })
          // Calling's state is unknown: this browser cannot be rung for now, and the caller hears that we will call
          // back - asked again shortly.
          .catch(() => {
            if (!stopped) retry = window.setTimeout(start, CONFIG_RETRY_MS);
          });
      };
      start();

      return () => {
        stopped = true;
        window.clearTimeout(retry);
        stop?.();
        handle?.hangUp();
        ring = null;
        handle = null;
        set({ state: NO_CALL, ringable: false });
      };
    },

    async answer() {
      const incoming = ring;
      if (!incoming || get().state.phase !== 'ringing') return;
      ring = null;
      send({ type: 'answer' });

      const onCall = (event: CallEvent) => send({ type: 'call', event });
      try {
        handle = incoming.answer({
          onRinging: () => undefined,
          onAnswered: () => onCall({ type: 'answered', at: Date.now() }),
          onMuted: (muted) => onCall({ type: 'muted', muted }),
          onEnded: () => {
            handle = null;
            // Over before it connected means it was dropped, not that nobody answered.
            onCall({ type: 'ended', at: Date.now(), byAgent: true });
          },
          onFailed: (message) => {
            handle = null;
            onCall({ type: 'failed', message });
          },
        });
      } catch (err) {
        onCall({ type: 'failed', message: describeCallError(err) });
        return;
      }

      // Answering is working the lead: take it, so a note and an outcome can be
      // saved. Already theirs when the call was rung through to the holder; a
      // refusal here means someone else picked it up meanwhile, and the lead's
      // page says so. A list customer is no lead and has no owner: nothing is
      // claimed (C23).
      if (incoming.lead.id > 0 && !incoming.lead.list) await claimLead(incoming.lead.id).catch(() => undefined);
    },

    decline() {
      if (get().state.phase !== 'ringing') return;
      ring?.decline();
      ring = null;
      send({ type: 'declined' });
    },

    hangUp: () => handle?.hangUp(),
    setMuted: (muted) => handle?.setMuted(muted),
    sendDigits: (digits) => handle?.sendDigits(digits),

    dismiss() {
      send({ type: 'dismiss' });
      send({ type: 'call', event: { type: 'reset' } });
    },
  };
});

// A lead ringing or on the line, or the note box after, keeps this browser
// busy: no transfer rings it meanwhile (T9, lib/presence.ts).
useIncomingCall.subscribe(({ state }) => setBusy('incoming-call', incomingOccupiesAgent(state)));
