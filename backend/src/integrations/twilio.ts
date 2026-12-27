/**
 * Twilio, for browser calling - Phase 4, TWILIO.md - and for the automated
 * call's words (T12, AUTO-CALLS.md).
 *
 * Everything here is a pure function of the settings and its arguments: it
 * makes no network call, so the routes that use it are tested without Twilio.
 * Asking Twilio to place a call is `integrations/twilio-calls.ts`.
 */

import twilio from 'twilio';
import type VoiceResponse from 'twilio/lib/twiml/VoiceResponse';
import { BACK_PARAMETER, CALL_PARAMETER, MODE_PARAMETER, RELAY_SETTINGS, relayUrl, type SeriMode } from '../ai/relay-messages';
import { greetingWithTone } from '../ai/tone';
import { voicemailLine, type CallLines, type EndAction } from '../core/call-script';
import { identityFor, INCOMING_RING_SECONDS, RECORDING_NOTICE } from '../core/calls';
import type { TwilioSettings } from '../twilio-settings';

/** An hour: long enough for a shift's calls, refreshed by the browser before it lapses. */
export const TOKEN_TTL_SECONDS = 60 * 60;

export const VOICE_PATH = '/api/webhooks/twilio/voice';
export const STATUS_PATH = '/api/webhooks/twilio/status';
/** What the lead hears before a recorded call we placed is connected - the recording notice. */
export const NOTICE_PATH = '/api/webhooks/twilio/notice';

/** A call's recording is ready - TWILIO.md, "Recordings and transcripts". */
export const RECORDING_PATH = '/api/webhooks/twilio/recording';

/**
 * Recording, for a `<Dial>` - only when a transcription service is set, since
 * a recording is kept for its transcript.
 *
 * `record-from-answer-dual`: from the moment it is answered, in two channels,
 * the call's first leg on channel 1 and the dialled leg on channel 2 - the
 * agent and the lead apart, so the transcript can say who said what. The
 * call's own id rides in the callback address, as for answering machine
 * detection: our row is keyed by the first leg.
 */
function recordingAttributes(settings: TwilioSettings, callSid: string): Partial<VoiceResponse.DialAttributes> {
  if (!settings.transcriptionServiceSid) return {};
  return {
    record: 'record-from-answer-dual',
    recordingStatusCallback: `${settings.publicUrl}${RECORDING_PATH}?call=${encodeURIComponent(callSid)}`,
    recordingStatusCallbackMethod: 'POST',
    recordingStatusCallbackEvent: ['completed'],
  };
}

/** Twilio's verdict on who picked up a call we placed: a person or a machine. */
export const AMD_PATH = '/api/webhooks/twilio/answered-by';
/** A lead calling our number. The phone number's Voice URL points here. */
export const INCOMING_PATH = '/api/webhooks/twilio/incoming';
/** Where Twilio goes once ringing the agent is over, to ask what to say to the lead. */
export const INCOMING_AFTER_PATH = '/api/webhooks/twilio/incoming/after';
/** A person accepted a lead's call that rang everyone free (T19): on their leg, before they are connected. */
export const INCOMING_CLAIM_PATH = '/api/webhooks/twilio/incoming/claim';
/** Seri's part of a call to us is over (F18): her `<Connect>`'s action, naming the call's row. */
export const INCOMING_SERI_AFTER_PATH = '/api/webhooks/twilio/incoming/seri-after';
/** The ring her transfer on a call to us made is over (F21): taken, or back to her. Names the call's row. */
export const INCOMING_SERI_BACK_PATH = '/api/webhooks/twilio/incoming/seri-back';

/**
 * The browser's permission to place calls through our TwiML App, as one agent,
 * and to be rung as that agent when one of their leads calls back.
 */
export function mintCallToken(settings: TwilioSettings, userId: number): { token: string; identity: string } {
  const identity = identityFor(userId, settings.identityPrefix);
  const token = new twilio.jwt.AccessToken(settings.accountSid, settings.apiKey, settings.apiSecret, {
    identity,
    ttl: TOKEN_TTL_SECONDS,
  });
  token.addGrant(
    new twilio.jwt.AccessToken.VoiceGrant({
      outgoingApplicationSid: settings.twimlAppSid,
      incomingAllow: true,
    })
  );
  return { token: token.toJwt(), identity };
}

/**
 * Whether a webhook request really came from Twilio: its X-Twilio-Signature is
 * an HMAC of the exact URL Twilio requested plus the posted fields, keyed with
 * our auth token. The URL is rebuilt from PUBLIC_URL, not from the request,
 * because a proxy in front of the API changes the scheme and may change the
 * host Express sees.
 */
export function isFromTwilio(
  settings: TwilioSettings,
  opts: { signature: string | undefined; path: string; params: Record<string, unknown> }
): boolean {
  if (!opts.signature) return false;
  return twilio.validateRequest(settings.authToken, opts.signature, settings.publicUrl + opts.path, opts.params);
}

/**
 * Connect the agent's browser to the lead's phone, showing our number.
 *
 * `answerOnBridge` keeps the browser's side ringing until the lead answers, so
 * the agent hears real ringback and the screen's "Ringing" is true, rather than
 * the browser leg showing connected while the phone is still ringing.
 * The status callback on the lead's leg reports how the call ended, however it
 * ends - either side hanging up, no answer, busy, a bad number.
 *
 * `machineDetection` has Twilio listen to the first seconds after the phone
 * picks up and tell us, at `amdStatusCallback`, whether a person or a
 * voicemail answered (TWILIO.md, "Voicemail"). The agent is connected at once
 * either way: detection runs beside the call, not in front of it. The call's
 * own id rides in that URL because the report is made on the lead's leg, and
 * our row is keyed by the browser's.
 */
export function dialTwiml(settings: TwilioSettings, phone: string, callSid: string): string {
  const response = new twilio.twiml.VoiceResponse();
  const dial = response.dial({
    callerId: settings.callerId,
    answerOnBridge: true,
    ...recordingAttributes(settings, callSid),
  });
  dial.number(
    {
      statusCallback: settings.publicUrl + STATUS_PATH,
      statusCallbackMethod: 'POST',
      statusCallbackEvent: ['completed'],
      machineDetection: 'Enable',
      amdStatusCallback: `${settings.publicUrl}${AMD_PATH}?call=${encodeURIComponent(callSid)}`,
      amdStatusCallbackMethod: 'POST',
      // On a recorded call the lead is told so before the agent is connected:
      // Twilio runs this on the lead's side once they pick up. TWILIO.md.
      ...(settings.transcriptionServiceSid ? { url: settings.publicUrl + NOTICE_PATH, method: 'POST' } : {}),
    },
    phone
  );
  return response.toString();
}

/**
 * Ring one agent's browser for a lead who is calling us.
 *
 * The lead's id, name and number ride along as parameters, so the browser can
 * say who is calling without a round trip. The status callback on the agent's
 * leg reports how it ended - answered, not answered, declined, or the lead
 * hanging up first - and `action` is where Twilio asks what to say to the lead
 * if the agent did not pick up.
 */
export function ringAgentTwiml(
  settings: TwilioSettings,
  agentId: number,
  lead: { id: number; name: string; phone: string },
  /** The lead's call - our row for it, and what its recording is reported against. */
  callSid: string
): string {
  const response = new twilio.twiml.VoiceResponse();
  // A recorded call: the lead hears the notice first, then the agent rings.
  if (settings.transcriptionServiceSid) response.say(RECORDING_NOTICE);
  const dial = response.dial({
    timeout: INCOMING_RING_SECONDS,
    answerOnBridge: true,
    action: settings.publicUrl + INCOMING_AFTER_PATH,
    method: 'POST',
    ...recordingAttributes(settings, callSid),
  });
  const client = dial.client({
    statusCallback: settings.publicUrl + STATUS_PATH,
    statusCallbackMethod: 'POST',
    statusCallbackEvent: ['completed'],
  });
  client.identity(identityFor(agentId, settings.identityPrefix));
  client.parameter({ name: 'leadId', value: String(lead.id) });
  client.parameter({ name: 'leadName', value: lead.name });
  client.parameter({ name: 'leadPhone', value: lead.phone });
  return response.toString();
}

/**
 * Ring everyone free for a lead who is calling us and is nobody's - T19,
 * AUTO-CALL-TRANSFER.md "A lead calling back". As `ringAgentTwiml`, but each browser
 * is marked `ring=group`: the ring goes on without anyone who does not take
 * it, so it clears there with no "Missed call" notice, and a busy browser
 * turns it down (T11). The first to accept takes the call (`/incoming/claim`).
 *
 * How it ended comes from the ring itself (`/incoming/after`, `ring=group`)
 * and nothing else - no browser reports its own end, as for a transfer
 * (T15a). Twilio reports a ring cut short by someone else's answer as
 * `no-answer`, like one let run out; and a second accept, refused and hung up,
 * reports `completed` like the call itself. Twilio asks `/incoming/after`
 * however it ends: taken and over, run out, or the lead hanging up while it
 * rang (2026-10-17; calls 63 and 64).
 */
export function ringEveryoneTwiml(
  settings: TwilioSettings,
  agentIds: readonly number[],
  lead: { id: number; name: string; phone: string },
  /** The lead's call - our row for it, and what its recording is reported against. */
  callSid: string,
  /** Where the ring's end goes: `/incoming/after?ring=group`, or her transfer's (`/incoming/seri-back`, F21). */
  after = `${INCOMING_AFTER_PATH}?ring=group`
): string {
  const response = new twilio.twiml.VoiceResponse();
  // A recorded call: the lead hears the notice first, then everyone rings.
  if (settings.transcriptionServiceSid) response.say(RECORDING_NOTICE);
  const dial = response.dial({
    timeout: INCOMING_RING_SECONDS,
    answerOnBridge: true,
    action: `${settings.publicUrl}${after}`,
    method: 'POST',
    ...recordingAttributes(settings, callSid),
  });
  for (const agentId of agentIds) {
    const client = dial.client({ url: settings.publicUrl + INCOMING_CLAIM_PATH, method: 'POST' });
    client.identity(identityFor(agentId, settings.identityPrefix));
    client.parameter({ name: 'leadId', value: String(lead.id) });
    client.parameter({ name: 'leadName', value: lead.name });
    client.parameter({ name: 'leadPhone', value: lead.phone });
    client.parameter({ name: 'ring', value: 'group' });
  }
  return response.toString();
}

/**
 * A call-list customer calling back - E09, PAY-PER-CALL.md "Who is calling": every
 * browser in `agentIds` rings at once, as for a lead nobody owns
 * (`ringEveryoneTwiml`) - the same claim and end - carrying what a pressed 1's ring
 * carries (`transferTwiml`, `reason=list`): their id, first name, list and the
 * call's id, never their number. `callBack` tells the card they rang us.
 */
export function ringListCallBackTwiml(
  settings: TwilioSettings,
  agentIds: readonly number[],
  customer: { id: number; firstName: string | null; listName: string },
  callId: number,
  /** Their call - our row for it, and what its recording is reported against. */
  callSid: string,
  /** Where the ring's end goes: `/incoming/after?ring=group`, or her transfer's (`/incoming/seri-back`, F21). */
  after = `${INCOMING_AFTER_PATH}?ring=group`
): string {
  const response = new twilio.twiml.VoiceResponse();
  if (settings.transcriptionServiceSid) response.say(RECORDING_NOTICE);
  const dial = response.dial({
    timeout: INCOMING_RING_SECONDS,
    answerOnBridge: true,
    action: `${settings.publicUrl}${after}`,
    method: 'POST',
    ...recordingAttributes(settings, callSid),
  });
  for (const agentId of agentIds) {
    const client = dial.client({ url: settings.publicUrl + INCOMING_CLAIM_PATH, method: 'POST' });
    client.identity(identityFor(agentId, settings.identityPrefix));
    client.parameter({ name: 'listCustomerId', value: String(customer.id) });
    client.parameter({ name: 'customerName', value: customer.firstName ?? '' });
    client.parameter({ name: 'listName', value: customer.listName });
    client.parameter({ name: 'callId', value: String(callId) });
    client.parameter({ name: 'ring', value: 'group' });
    client.parameter({ name: 'reason', value: 'list' });
    client.parameter({ name: 'callBack', value: '1' });
  }
  return response.toString();
}

/** The recording notice by itself: what Twilio plays to a lead we called, before connecting them. */
export function recordingNoticeTwiml(): string {
  const response = new twilio.twiml.VoiceResponse();
  response.say(RECORDING_NOTICE);
  return response.toString();
}

/** Nobody answered: say `speech` - the lead's bucket's line, or the neutral one - then end the call. */
export function missedCallTwiml(speech: string): string {
  const response = new twilio.twiml.VoiceResponse();
  response.say(speech);
  response.hangup();
  return response.toString();
}

/** Nothing more to say - the call was answered and is over. */
export function emptyTwiml(): string {
  return new twilio.twiml.VoiceResponse().toString();
}

/** Tell the agent why, then end the call. */
export function refusalTwiml(speech: string): string {
  const response = new twilio.twiml.VoiceResponse();
  response.say(speech);
  response.hangup();
  return response.toString();
}

/** End the call, saying nothing - for a request we cannot act on. */
export function hangupTwiml(): string {
  const response = new twilio.twiml.VoiceResponse();
  response.hangup();
  return response.toString();
}

/**
 * The automated call's webhooks - T12, AUTO-CALLS.md. Each address names the
 * call's row (`?call=<id>`): the row exists before Twilio is asked, while
 * Twilio's own id for the call may not have reached us yet.
 */
export const AUTO_ANSWER_PATH = '/api/webhooks/twilio/auto/answer';
export const AUTO_STATUS_PATH = '/api/webhooks/twilio/auto/status';
/** A list customer's call answered: the list's message and its two keys (C12, C15). Its status and verdict are the lead's call's. */
export const AUTO_LIST_ANSWER_PATH = '/api/webhooks/twilio/auto/list-answer';
/** A list customer's key, or none after the ask (C15). */
export const AUTO_LIST_KEY_PATH = '/api/webhooks/twilio/auto/list-key';
/** Twilio's verdict on who picked up: a person or a machine. */
export const AUTO_AMD_PATH = '/api/webhooks/twilio/auto/amd';
/** A person accepted the transfer - run on their leg before they are connected (T15a). */
export const AUTO_CLAIM_PATH = '/api/webhooks/twilio/auto/claim';
/** The transfer's ringing is over: taken, or nobody did (T15a). */
export const AUTO_AFTER_PATH = '/api/webhooks/twilio/auto/after';
/** A lead waiting on hold: their place, the music, and whether they still wait (T16). */
export const AUTO_HOLD_PATH = '/api/webhooks/twilio/auto/hold';
/** A lead on hold, now ringing the person who came free (T17). */
export const AUTO_OFFER_PATH = '/api/webhooks/twilio/auto/offer';
/** Seri's part of the call is over: what she ended it with, or why it failed (A13, A14). */
export const AUTO_AI_AFTER_PATH = '/api/webhooks/twilio/auto/ai-after';

/** The full address of one of those webhooks, for one call. */
export function autoCallUrl(
  settings: TwilioSettings,
  path: string,
  callId: number,
  extra: Record<string, string | number> = {}
): string {
  const query = new URLSearchParams({ call: String(callId) });
  for (const [key, value] of Object.entries(extra)) query.set(key, String(value));
  return `${settings.publicUrl}${path}?${query.toString()}`;
}

/** The call's voice, for `<Say>` - its bucket's (B53). It is a row; Twilio's list of names is the type. */
function lineVoice(lines: Pick<CallLines, 'voice'>): VoiceResponse.SayAttributes {
  return { voice: lines.voice as VoiceResponse.SayAttributes['voice'] };
}

/** How long a list call waits for a key after the ask (C15). */
export const LIST_KEY_SECONDS = 8;

/**
 * A list customer's call answered, or asked again - C15, CALL-LISTS.md "The
 * call": a second of quiet the first time, then the message and the ask - the
 * second time the ask alone - inside a keys-only `<Gather>`, one key, waiting
 * `LIST_KEY_SECONDS` after; a key pressed while it speaks is taken at once.
 * Twilio posts the key, or nothing, to `/auto/list-key`, told which asking this
 * was (`ask`).
 */
export function listCallTwiml(
  settings: TwilioSettings,
  opts: { callId: number; lines: Pick<CallLines, 'voice'>; message: string | null; ask: string; asking: 1 | 2 }
): string {
  const voice = lineVoice(opts.lines);
  const response = new twilio.twiml.VoiceResponse();
  if (opts.asking === 1) response.pause({ length: 1 });
  const gather = response.gather({
    input: ['dtmf'],
    numDigits: 1,
    timeout: LIST_KEY_SECONDS,
    actionOnEmptyResult: true,
    action: autoCallUrl(settings, AUTO_LIST_KEY_PATH, opts.callId, { ask: opts.asking }),
    method: 'POST',
  });
  if (opts.message) gather.say(voice, opts.message);
  gather.say(voice, opts.ask);
  return response.toString();
}

/** How long each wait before a list call's goodbye listens (C16). */
export const LIST_WAIT_SECONDS = 3;

/**
 * A list call waiting, in silence, for Twilio's verdict before its goodbye (C16):
 * a keys-only `<Gather>` of `LIST_WAIT_SECONDS`, nothing said, so a late 1 still
 * counts; back to `/auto/list-key` as the `wait`th wait (`ask=wait`).
 */
export function listWaitTwiml(settings: TwilioSettings, opts: { callId: number; wait: number }): string {
  const response = new twilio.twiml.VoiceResponse();
  response.gather({
    input: ['dtmf'],
    numDigits: 1,
    timeout: LIST_WAIT_SECONDS,
    actionOnEmptyResult: true,
    action: autoCallUrl(settings, AUTO_LIST_KEY_PATH, opts.callId, { ask: 'wait', wait: opts.wait }),
    method: 'POST',
  });
  return response.toString();
}

/**
 * The lines said in the call's voice, then the call ends - a busy line, a
 * transfer nobody took, Seri's goodbye when she failed (B51), a list call's
 * goodbye (C15). Nothing is listened for.
 */
export function endTwiml(lines: Pick<CallLines, 'voice'>, action: EndAction): string {
  const response = new twilio.twiml.VoiceResponse();
  const voice = lineVoice(lines);
  for (const line of action.say) response.say(voice, line);
  response.hangup();
  return response.toString();
}

/**
 * The automated call connected to Seri - A13, docs/AI-AGENT.md section 2.
 *
 * Twilio opens her relay's WebSocket and says `greeting` itself, warmly
 * (`greetingWithTone`), the moment it connects, with no wait on OpenAI. The
 * `<Parameter>` names our
 * row, which the relay reads in `setup`; the relay's address carries
 * nothing, since Twilio signs it as written (A02).
 * Her voice and how she listens are `RELAY_SETTINGS`, as heard on the dev
 * number. When her part ends - her action, a failure, or the lead hanging up -
 * Twilio asks `/auto/ai-after` (A14) with the session's status.
 */
export function seriTwiml(
  settings: TwilioSettings,
  opts: {
    callId: number;
    greeting: string;
    /** Why the call is hers (F10): her own call when not given - no `<Parameter>` written for it. */
    mode?: SeriMode;
    /** Her comeback on the call after a transfer nobody took (F10). */
    back?: boolean;
    /** Where her part's end goes; `/auto/ai-after` when not given - a call to us has its own (F18). */
    actionPath?: string;
  }
): string {
  const response = new twilio.twiml.VoiceResponse();
  const connect = response.connect({
    action: autoCallUrl(settings, opts.actionPath ?? AUTO_AI_AFTER_PATH, opts.callId),
    method: 'POST',
  });
  // Written as A02's test calls wrote them; the library's typings spell a few
  // differently (`ignorebackchannel`), and some not at all.
  const relay = connect.conversationRelay({
    url: relayUrl(settings.publicUrl),
    welcomeGreeting: greetingWithTone(opts.greeting),
    ...RELAY_SETTINGS,
  } as VoiceResponse.ConversationRelayAttributes);
  relay.parameter({ name: CALL_PARAMETER, value: String(opts.callId) });
  if (opts.mode && opts.mode !== 'sales') relay.parameter({ name: MODE_PARAMETER, value: opts.mode });
  if (opts.back) relay.parameter({ name: BACK_PARAMETER, value: '1' });
  return response.toString();
}

/**
 * Who a transfer's ring is for, as the browsers show it: a lead (T11), or a list
 * customer who pressed 1 (C14) - their first name and their list, never their
 * number, which a rep's screen reads from the customer's page (C23).
 */
export type RingParty =
  | { kind: 'lead'; lead: { id: number; name: string; phone: string } }
  | { kind: 'list'; customer: { id: number; firstName: string | null; listName: string } };

/**
 * A "yes" put through to people - T15a, AUTO-CALL-TRANSFER.md "The transfer".
 *
 * The lines, then - on a transfer's first ring of a recorded call - the
 * recording notice, then every person in `agentIds` rung together for
 * `ringSeconds`. The first to accept is connected; Twilio stops ringing the
 * rest. Each ring carries the lead and marks itself a transfer - `ring=group`,
 * `reason=transfer` - so the browsers show it as one (T11); a list customer's 1
 * carries `listCustomerId`, `customerName` and `listName`, `reason=list`, and
 * nothing of a lead (C14) - and the call's own id, `callId`, so the page the ring
 * opens knows it was opened from a live call (C23). `ring=group` goes on the lead's own agent rung alone first (T15b) as
 * well: the ring goes on without them if they do not take it, so their browser
 * treats it as it does any shared ring - it clears quietly, and is declined
 * while they are busy.
 *
 * Accepting runs `/auto/claim` on that person's leg before they are connected:
 * it makes the lead theirs. When the ringing is over, taken or not, Twilio
 * asks `/auto/after` - told who was rung: the lead's own agent
 * alone (`holder`, so the others are rung next), or everyone together
 * (`rung`) - so it can tell who let it ring out (T15c). No per-person status
 * reports: Twilio reports a ring cut short by someone else answering exactly
 * as one that ran out, so only the end of the whole ring can say. Recorded
 * from the moment a person answers, both sides apart - the lead on channel 1 -
 * as every call is.
 */
export function transferTwiml(
  settings: TwilioSettings,
  opts: {
    callId: number;
    /** The automated call's own id at Twilio - what its recording is reported against. */
    callSid: string;
    lines: Pick<CallLines, 'voice'>;
    say: string[];
    /** Say the recording notice before ringing: a transfer's first ring - by a second, the lead has heard it. */
    notice: boolean;
    agentIds: readonly number[];
    /** The one person rung is the lead's own agent, rung alone first (T15b). */
    holderFirst: boolean;
    /** The ring is a lead on hold offered to whoever came free (T17): the end names the offer. */
    offerId?: number;
    party: RingParty;
    ringSeconds: number;
  }
): string {
  const voice = lineVoice(opts.lines);
  const response = new twilio.twiml.VoiceResponse();
  for (const line of opts.say) response.say(voice, line);
  if (opts.notice && settings.transcriptionServiceSid) response.say(voice, RECORDING_NOTICE);
  // The end is told who was rung: an offer from hold, the lead's own agent
  // alone, or everyone together.
  const after: Record<string, string | number> = {};
  if (opts.offerId !== undefined) after.offer = opts.offerId;
  else if (opts.holderFirst) after.holder = opts.agentIds[0];
  else after.rung = opts.agentIds.join(',');
  const dial = response.dial({
    timeout: opts.ringSeconds,
    action: autoCallUrl(settings, AUTO_AFTER_PATH, opts.callId, after),
    method: 'POST',
    ...recordingAttributes(settings, opts.callSid),
  });
  for (const agentId of opts.agentIds) {
    const client = dial.client({ url: autoCallUrl(settings, AUTO_CLAIM_PATH, opts.callId), method: 'POST' });
    client.identity(identityFor(agentId, settings.identityPrefix));
    if (opts.party.kind === 'lead') {
      client.parameter({ name: 'leadId', value: String(opts.party.lead.id) });
      client.parameter({ name: 'leadName', value: opts.party.lead.name });
      client.parameter({ name: 'leadPhone', value: opts.party.lead.phone });
    } else {
      client.parameter({ name: 'listCustomerId', value: String(opts.party.customer.id) });
      client.parameter({ name: 'customerName', value: opts.party.customer.firstName ?? '' });
      client.parameter({ name: 'listName', value: opts.party.customer.listName });
      client.parameter({ name: 'callId', value: String(opts.callId) });
    }
    client.parameter({ name: 'ring', value: 'group' });
    client.parameter({ name: 'reason', value: opts.party.kind === 'lead' ? 'transfer' : 'list' });
  }
  return response.toString();
}

/**
 * The hold music - Twilio's own classical tracks, free to play on a call
 * (Jeel, 2026-10-20: these for now, more later if wanted). Each runs 5 to 10
 * minutes, and Twilio asks `/auto/hold` again only when one ends - so the hold
 * watcher checks every 30 seconds itself (`api/hold-watch.ts`).
 */
export const HOLD_MUSIC: readonly string[] = [
  'ClockworkWaltz.mp3',
  'BusyStrings.mp3',
  'ith_chopin-15-2.mp3',
  'MARKOVICHAMP-Borghestral.mp3',
  'ith_brahms-116-4.mp3',
  'Mellotroniac_-_Flight_Of_Young_Hearts_Flute.mp3',
].map((file) => `https://s3.amazonaws.com/com.twilio.music.classical/${file}`);

/** The `index`th track, round the list. */
export function holdTrack(index: number): string {
  const n = HOLD_MUSIC.length;
  return HOLD_MUSIC[((Math.trunc(index) % n) + n) % n];
}

/**
 * Which track a lead on hold hears now: the one after the last they heard,
 * counted on the hold page's own address (`track`), so each track ends into the
 * next and none plays twice running. Counted by minutes waited, a first track
 * ending between 6:00 and 6:59 began the list again (review M21, 2026-11-22).
 * Sent back to hold from elsewhere - an offer not taken, the watcher - there is
 * no count, and it goes by minutes waited, as before.
 */
export function holdTrackIndex(played: unknown, waitedSeconds: number): number {
  const n = typeof played === 'string' && /^\d+$/.test(played) ? Number(played) : NaN;
  return Number.isInteger(n) ? n : Math.floor(Math.max(0, waitedSeconds) / 60);
}

/**
 * A lead on hold - T16, AUTO-CALL-TRANSFER.md "The hold line". The lines, then - with
 * a `track` - the music, then back to `/auto/hold`, which says the place
 * again and decides whether they still wait. Without a track - a "yes" just
 * put on hold - straight on to `/auto/hold`.
 */
export function holdTwiml(
  settings: TwilioSettings,
  opts: {
    callId: number;
    lines: Pick<CallLines, 'voice'>;
    say: readonly string[];
    track: string | null;
    /** The count the hold page reads back after `track` ends - `holdTrackIndex` (review M21). */
    nextTrack?: number;
    /**
     * Say the recording notice after the lines: a "yes" put on hold before
     * any ring - whoever takes them later is recorded from the moment they
     * answer, so the lead is told now (T17). Only on a recorded call.
     */
    notice?: boolean;
  }
): string {
  const voice = lineVoice(opts.lines);
  const response = new twilio.twiml.VoiceResponse();
  for (const line of opts.say) response.say(voice, line);
  if (opts.notice && settings.transcriptionServiceSid) response.say(voice, RECORDING_NOTICE);
  if (opts.track) response.play(opts.track);
  const after: Record<string, number> = opts.track && opts.nextTrack !== undefined ? { track: opts.nextTrack } : {};
  response.redirect({ method: 'POST' }, autoCallUrl(settings, AUTO_HOLD_PATH, opts.callId, after));
  return response.toString();
}

/**
 * The voicemail message, left after the beep, then the call ends - T18,
 * AUTO-CALLS.md "Voicemail". Said in the call's voice - its bucket's (B53), with our number - the
 * one the lead saw - read out digit by digit. Replaces whatever the call was
 * doing (`replaceCall`), so nothing comes before it. A second's quiet before
 * hanging up: a voicemail can clip what was said just as the caller left - the
 * first real one's transcript stopped at "Thanks and have a" (call 58).
 */
export function voicemailTwiml(settings: TwilioSettings, lines: Pick<CallLines, 'voice' | 'voicemailBody'>): string {
  const response = new twilio.twiml.VoiceResponse();
  response.say(lineVoice(lines), voicemailLine(lines, settings.callerId));
  response.pause({ length: 1 });
  response.hangup();
  return response.toString();
}
