import type { Call, Device } from '@twilio/voice-sdk';
import { toApiError } from '../api/client';
import { getCallToken, postRingable } from '../api/calls';
import type { Caller, RingKind } from './incoming-state';
import { isBrowserBusy, onBusyChange } from './presence';
import { switchMark, takeServerSwitch } from './taking-calls';

/**
 * Calls in the browser, placed and received - Phase 4, TWILIO.md.
 *
 * The only file that touches Twilio's Voice SDK. It turns the SDK's events into
 * the plain callbacks `lib/call-state.ts` understands, so nothing above it
 * knows Twilio exists.
 *
 * The SDK is its own chunk, fetched after the app is on screen rather than
 * with it: it is large, and the queue should not wait for it.
 *
 * One Device for the whole session. It holds the microphone and the connection
 * to Twilio, and it refreshes its own token before the hour runs out. If
 * anything goes wrong it is thrown away, so the next call starts clean rather
 * than reusing a device in an unknown state.
 *
 * **Receiving.** A lead who calls our number rings the browser of one agent
 * (INCOMING-CALLS.md). That only works while this Device is
 * registered with Twilio, so `listenForCalls` registers it as soon as an agent
 * is signed in and checks every half minute that it still is - a laptop that
 * slept, a token that could not be refreshed, a device discarded after a
 * failed call all end the registration without anyone being told.
 *
 * **Saying so.** Each check also tells the server whether this browser can take
 * a call now - registered with Twilio, and nothing on screen keeping the agent
 * busy (`lib/presence.ts`) - and it says so at once when busy changes. The
 * server keeps the word for two minutes, so a browser that closes or sleeps
 * stops counting by itself (T9, AUTO-CALL-TRANSFER.md "Who is free"). When Twilio is
 * unreachable it says "not available" rather than nothing, so the server
 * knows within half a minute, not two.
 */

export interface CallHandlers {
  /** The lead's phone is ringing. */
  onRinging: () => void;
  /** The lead answered. */
  onAnswered: () => void;
  onMuted: (muted: boolean) => void;
  /** The call is over, however it ended. */
  onEnded: () => void;
  /** It broke. `message` is for the agent. */
  onFailed: (message: string) => void;
}

export interface CallHandle {
  hangUp: () => void;
  setMuted: (muted: boolean) => void;
  /** Keypad tones, for a phone menu or an extension: digits, * and #. */
  sendDigits: (digits: string) => void;
}

/** A lead - or a list customer who pressed 1 (C23) - ringing this browser, not yet answered. */
export interface IncomingRing {
  lead: Caller;
  /** Alone or with others, and whether it is a transfer - `ringKind`. */
  kind: RingKind;
  /** Pick up. Everything after that arrives through the handlers. */
  answer: (handlers: CallHandlers) => CallHandle;
  /** Send them to the "we will call you back" message instead. */
  decline: () => void;
}

export interface IncomingHandlers {
  onRing: (ring: IncomingRing) => void;
  /** It stopped ringing unanswered: the lead hung up, or it rang out. */
  onRingOver: (ring: IncomingRing) => void;
}

const REGISTRATION_CHECK_MS = 30_000;

let devicePromise: Promise<Device> | null = null;
/** Set while someone is signed in and calling is on: this browser can be rung. */
let listener: IncomingHandlers | null = null;

function getDevice(): Promise<Device> {
  devicePromise ??= (async () => {
    const [{ Device: DeviceClass }, token] = await Promise.all([import('@twilio/voice-sdk'), getCallToken()]);
    // closeProtection: the browser asks before closing a tab with a live call.
    const device = new DeviceClass(token, { closeProtection: true });
    device.on('tokenWillExpire', () => {
      // A failed refresh is not fatal now: the next call fails with an expired
      // token, discards this device and starts over with a fresh one.
      void getCallToken()
        .then((fresh) => device.updateToken(fresh))
        .catch(() => undefined);
    });
    device.on('incoming', (call: Call) => listener && announce(call, listener));
    // The ring is ours - lib/ringtone.ts. Twilio's own did not sound on real calls.
    device.audio?.incoming(false);
    // Without a listener the SDK throws a registration error as uncaught. The
    // half-minute check is what puts it right.
    device.on('error', () => undefined);
    return device;
  })().catch((err) => {
    devicePromise = null;
    throw err;
  });
  return devicePromise;
}

function discardDevice(): void {
  const stale = devicePromise;
  devicePromise = null;
  void stale?.then((device) => device.destroy()).catch(() => undefined);
}

/**
 * Registers the device if it is not; replaces one that has been destroyed.
 * Then says whether it can ring. A device carrying a call is left alone: its
 * registration lapsing mid-call - a token not renewed - had it destroyed, and
 * the live call with it (review H7, 2026-11-22). The next check, once the call
 * is over, registers it again.
 */
async function keepRegistered(): Promise<void> {
  if (!listener) return;
  try {
    const device = await getDevice();
    if (device.isBusy) return;
    if (device.state === 'destroyed') discardDevice();
    else if (device.state === 'unregistered') await device.register();
  } catch {
    // Offline, signed out, or Twilio unreachable. Start clean at the next check - never with a call on it.
    const device = await devicePromise?.catch(() => null);
    if (!device?.isBusy) discardDevice();
  }
  await reportRingable();
}

/** Whether the device there is now is registered - never starts one. */
async function isRegistered(): Promise<boolean> {
  const device = await devicePromise?.catch(() => null);
  return device?.state === 'registered';
}

/** The reports so far, one after another. */
let reporting: Promise<void> = Promise.resolve();

/**
 * Tells the server whether this browser can take a call now, as it is when
 * sent. Each report goes after the one before it, so an older "available" can
 * never reach the server after a newer "busy". A failure is left alone: the
 * next check says it again, and until then the server's last word runs out by
 * itself. The answer carries the "Taking calls" switch, which the server may
 * have turned off for a missed transfer (T15c, `lib/taking-calls.ts`).
 */
function reportRingable(): Promise<void> {
  reporting = reporting.then(async () => {
    if (!listener) return;
    const registered = await isRegistered();
    // Stopped meanwhile - signed out: nothing more to say.
    if (!listener) return;
    const mark = switchMark();
    const state = await postRingable(registered && !isBrowserBusy()).catch(() => null);
    if (state && listener) takeServerSwitch(state, mark);
  });
  return reporting;
}

/**
 * Lets this browser be rung, until the returned function is called. One
 * listener at a time - the app shell's.
 */
export function listenForCalls(handlers: IncomingHandlers): () => void {
  listener = handlers;
  void keepRegistered();
  const timer = window.setInterval(() => void keepRegistered(), REGISTRATION_CHECK_MS);
  // A call starting or a note saved is news now, not in half a minute.
  const stopWatching = onBusyChange(() => void reportRingable());
  return () => {
    window.clearInterval(timer);
    stopWatching();
    listener = null;
    // Signed out: this browser must stop ringing for them. Nothing is said:
    // the sign-out has already ended the session, so the server has cleared
    // it, and a word now could only be refused. Leaving the shell any other
    // way - the Change password page - lapses in two minutes, as a closed tab
    // does.
    discardDevice();
  };
}

/** A whole number above 0 from a parameter, else null. */
function positive(raw: string | undefined): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Who is calling, from what the server attached to the call - `ringAgentTwiml`,
 * `transferTwiml`. A list customer's 1 (`reason=list`, C23) carries their id,
 * first name, list and the call's id - never their number, nor a lead: the
 * caller is the customer, with no lead and no phone.
 */
export function incomingLead(params: Map<string, string>, from: string | undefined): IncomingRing['lead'] {
  const customerId = positive(params.get('listCustomerId'));
  if (params.get('reason') === 'list' && customerId !== null) {
    return {
      id: 0,
      name: params.get('customerName')?.trim() ?? '',
      phone: '',
      list: {
        customerId,
        listName: params.get('listName')?.trim() ?? '',
        callId: positive(params.get('callId')),
        // A call back of theirs (E09, `ringListCallBackTwiml`), not a 1 pressed.
        ...(params.get('callBack') === '1' ? { callBack: true } : {}),
      },
    };
  }
  return {
    id: positive(params.get('leadId')) ?? 0,
    name: params.get('leadName')?.trim() ?? '',
    phone: params.get('leadPhone') || from || '',
  };
}

/**
 * How the server rang this browser, from what it attached to the call - T11,
 * AUTO-CALLS.md: `ring=group` when the call goes on without this person if
 * they do not take it - several people rung at once, or the lead's own agent
 * rung first (T15b); `reason=transfer` and `step` for a lead put through from
 * the automated call. A list customer's 1 (`reason=list`, C23) is a group ring
 * and no transfer of a lead: who it is rides on the caller (`incomingLead`).
 * Nothing attached is a ring to this person alone, as every call was before.
 */
export function ringKind(params: Map<string, string>): RingKind {
  return {
    group: params.get('ring') === 'group',
    transfer: params.get('reason') === 'transfer' ? { step: params.get('step')?.trim() ?? '' } : null,
  };
}

function announce(call: Call, handlers: IncomingHandlers): void {
  let answered = false;
  let over = false;
  const ringOver = () => {
    if (answered || over) return;
    over = true;
    window.clearTimeout(safety);
    handlers.onRingOver(ring);
  };
  const ring: IncomingRing = {
    lead: incomingLead(call.customParameters, call.parameters.From),
    kind: ringKind(call.customParameters),
    answer: (callHandlers) => {
      answered = true;
      window.clearTimeout(safety);
      const handle = wire(call, callHandlers);
      call.accept();
      return handle;
    },
    decline: () => {
      answered = true;
      window.clearTimeout(safety);
      call.reject();
    },
  };
  // Before it is answered, the ring ending is a missed call. Once it is, the call's own handlers report how it
  // ended. Not only Twilio's `cancel`: a connection dropped or an error ended it too, and left it ringing - the
  // ringtone looping, the browser busy - until Decline; and a ring no event ever ends is cleared after the longest
  // any ring can last (review M29, 2026-11-22).
  call.on('cancel', ringOver);
  call.on('disconnect', ringOver);
  call.on('error', ringOver);
  // Set before any event can fire: the closures above read it only when one does.
  const safety = window.setTimeout(ringOver, RING_SAFETY_MS);
  handlers.onRing(ring);
}

/** Longer than any ring we place: an offer from hold rings at most 60 seconds, the others less. */
export const RING_SAFETY_MS = 90_000;

/** Joins a call's events to the handlers, and returns its controls. */
function wire(call: Call, handlers: CallHandlers): CallHandle {
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    handlers.onEnded();
  };

  call.on('ringing', () => handlers.onRinging());
  call.on('accept', () => handlers.onAnswered());
  call.on('mute', (muted: boolean) => handlers.onMuted(muted));
  call.on('disconnect', end);
  call.on('cancel', end);
  call.on('reject', end);
  call.on('error', (err: unknown) => {
    discardDevice();
    handlers.onFailed(describeCallError(err));
  });

  return {
    hangUp: () => call.disconnect(),
    setMuted: (muted) => call.mute(muted),
    sendDigits: (digits) => call.sendDigits(digits),
  };
}

/** Twilio's error codes that an agent can do something about. */
const MESSAGE_FOR_CODE: Record<number, string> = {
  31401: 'Allow microphone access for this site in your browser, then call again.',
  31402: 'No microphone was found. Plug one in, or check your sound settings, then call again.',
  20104: 'Your calling session expired. Call again.',
  // Twilio sends 31005 both when the line drops and when the number cannot be
  // dialled at all (an invalid number - found 2026-10-01 calling a test lead's
  // made-up 555 number, where "check your internet" pointed the wrong way).
  31005: 'The call did not connect. The number may not be reachable, or the connection dropped.',
  31009: 'Could not reach the calling service. Check your internet and call again.',
};

/** A sentence for the agent, from whatever went wrong. */
export function describeCallError(err: unknown): string {
  const code = typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
  if (typeof code === 'number' && MESSAGE_FOR_CODE[code]) return MESSAGE_FOR_CODE[code];

  // The browser's own refusal, before Twilio is involved.
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError') return MESSAGE_FOR_CODE[31401];
  if (name === 'NotFoundError') return MESSAGE_FOR_CODE[31402];

  // Our own API: calling is off, or the session ended.
  const api = toApiError(err);
  if (api.code === 'calling_off') return 'Calling is not set up on this server.';
  if (api.status === 401) return 'You are signed out. Sign in again to call.';
  if (api.code === 'network_error') return api.message;

  return 'The call could not be placed. Try again.';
}

/** Who a call is to: a lead, by its id - or a list customer, from their page (E11, CALL-LISTS.md). */
export type CallTarget = number | { listCustomerId: number };

/** The parameters Twilio passes to the voice webhook: the id alone, never a number. */
export function callParams(to: CallTarget): Record<string, string> {
  return typeof to === 'number' ? { leadId: String(to) } : { listCustomerId: String(to.listCustomerId) };
}

/**
 * Calls the lead, or the list customer. Resolves once the call is on its way;
 * everything after that arrives through the handlers. Rejects if it could not
 * start at all.
 *
 * Only the id is sent. The server looks up the number, and decides whether this
 * agent may call it, when Twilio asks how to connect the call.
 */
export async function placeCall(to: CallTarget, handlers: CallHandlers): Promise<CallHandle> {
  let call: Call;
  try {
    const device = await getDevice();
    call = await device.connect({ params: callParams(to) });
  } catch (err) {
    discardDevice();
    throw err;
  }

  return wire(call, handlers);
}
