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
import { CALL_PARAMETER, RELAY_SETTINGS, relayUrl } from '../ai/relay-messages';
import { greetingWithTone } from '../ai/tone';
import { splitForListening, voicemailLine, type AskOrEnd, type CallLines, type CallStep } from '../core/call-script';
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
  callSid: string
): string {
  const response = new twilio.twiml.VoiceResponse();
  // A recorded call: the lead hears the notice first, then everyone rings.
  if (settings.transcriptionServiceSid) response.say(RECORDING_NOTICE);
  const dial = response.dial({
    timeout: INCOMING_RING_SECONDS,
    answerOnBridge: true,
    action: `${settings.publicUrl}${INCOMING_AFTER_PATH}?ring=group`,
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
/** The lead answered a question - or said nothing. */
export const AUTO_GATHER_PATH = '/api/webhooks/twilio/auto/gather';
export const AUTO_STATUS_PATH = '/api/webhooks/twilio/auto/status';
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

/**
 * How Twilio hears an answer - T13b, measured on recorded real calls
 * (2026-10-19): from the end of a spoken answer to Twilio reporting it.
 *
 * - Twilio's own model, `speechTimeout` auto: 3.3-3.4 s.
 * - Its own model, `speechTimeout` 1: 2.1 s, but 5.4 s when a noise on the
 *   line restarted the wait.
 * - **Deepgram's `nova-3`, `speechTimeout` 1: 1.6-1.7 s** on "yes", "no",
 *   "no thanks" and "stop calling me", and surer of them (0.53-0.999).
 * - Twilio's short-answer model, tried in T13: no faster, a clear "yes" 0.24.
 *
 * A provider's own model is not failed over by Twilio in an outage; a spoken
 * answer would then come back empty, and the call asks again for keys, which
 * need no speech service. Naming a model needs `speechTimeout` in whole
 * seconds (Twilio: "Don't use auto"): it stops after one second of quiet.
 */
const SPEECH_MODEL = 'deepgram_nova-3';
const SPEECH_TIMEOUT_SECONDS = '1';

/** The call's voice, for `<Say>` - its bucket's (B53). It is a row; Twilio's list of names is the type. */
function lineVoice(lines: Pick<CallLines, 'voice'>): VoiceResponse.SayAttributes {
  return { voice: lines.voice as VoiceResponse.SayAttributes['voice'] };
}

/** The words a step's answer may hold - its choices' and the bucket's stop words (B50). Twilio listens harder for them. */
function hintsFor(step: CallStep, stopWords: readonly string[]): string {
  const words = [...step.choices.flatMap((choice) => choice.words), ...stopWords];
  return [...new Set(words)].join(', ');
}

/**
 * What the automated call says and does next, in Twilio's words - T12.
 * `core/call-script.ts` decides it; this only writes it down.
 *
 * - **ask**: the lead-in said first, with nothing listening - a "Hello?" over
 *   the greeting is not the answer - then the question itself inside a
 *   `<Gather>` that listens for speech and one key from its first word
 *   (`splitForListening`; `bargeIn` on, so an answer over the end of the
 *   question is heard - T13, after answers were lost on the first real calls).
 *   `actionOnEmptyResult`: silence is reported too, so the server decides what
 *   silence means - ask again, or end. The answer goes to `/auto/gather`, with
 *   the step and which asking it was. Twilio listens harder for the step's
 *   words and the stop words, the call's bucket's (B50).
 * - **end**: the lines, then hang up (`endTwiml`).
 *
 * `pauseFirst`, when the lead has just picked up: a second of quiet first, so
 * the first words are not lost to a phone still coming to the ear.
 */
export function autoCallTwiml(
  settings: TwilioSettings,
  opts: { callId: number; lines: Pick<CallLines, 'voice' | 'optOutWords'>; action: AskOrEnd; pauseFirst?: boolean }
): string {
  const { lines, action } = opts;
  const voice = lineVoice(lines);
  const response = new twilio.twiml.VoiceResponse();
  if (opts.pauseFirst) response.pause({ length: 1 });

  if (action.kind === 'end') return endTwiml(lines, action, response);

  const { leadIn, question } = splitForListening(action.say);
  for (const line of leadIn) response.say(voice, line);
  const gather = response.gather({
    input: ['speech', 'dtmf'],
    numDigits: 1,
    speechModel: SPEECH_MODEL,
    speechTimeout: SPEECH_TIMEOUT_SECONDS,
    bargeIn: true,
    actionOnEmptyResult: true,
    hints: hintsFor(action.step, lines.optOutWords),
    action: autoCallUrl(settings, AUTO_GATHER_PATH, opts.callId, { step: action.step.id, try: action.attempt }),
    method: 'POST',
  });
  if (question) gather.say(voice, question);
  return response.toString();
}

/**
 * The lines said in the call's voice, then the call ends - a busy line, a
 * transfer nobody took, an answer that ends the call. Nothing is listened for.
 * After `response`'s own start when given - `autoCallTwiml`'s second of quiet.
 */
export function endTwiml(
  lines: Pick<CallLines, 'voice'>,
  action: Extract<AskOrEnd, { kind: 'end' }>,
  response = new twilio.twiml.VoiceResponse()
): string {
  const voice = lineVoice(lines);
  for (const line of action.say) response.say(voice, line);
  response.hangup();
  return response.toString();
}

/**
 * The automated call connected to Seri - A13, docs/AI-AGENT.md section 2. In
 * place of the script's first question, when she is switched on.
 *
 * Twilio opens her relay's WebSocket and says `greeting` itself, warmly
 * (`greetingWithTone`), the moment it connects, with no wait on OpenAI - so
 * no second of quiet first, unlike the script. The `<Parameter>` names our
 * row, which the relay reads in `setup`; the relay's address carries
 * nothing, since Twilio signs it as written (A02).
 * Her voice and how she listens are `RELAY_SETTINGS`, as heard on the dev
 * number. When her part ends - her action, a failure, or the lead hanging up -
 * Twilio asks `/auto/ai-after` (A14) with the session's status.
 */
export function seriTwiml(settings: TwilioSettings, opts: { callId: number; greeting: string }): string {
  const response = new twilio.twiml.VoiceResponse();
  const connect = response.connect({
    action: autoCallUrl(settings, AUTO_AI_AFTER_PATH, opts.callId),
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
  return response.toString();
}

/**
 * A "yes" put through to people - T15a, AUTO-CALL-TRANSFER.md "The transfer".
 *
 * The lines, then - on a transfer's first ring of a recorded call - the
 * recording notice, then every person in `agentIds` rung together for
 * `ringSeconds`. The first to accept is connected; Twilio stops ringing the
 * rest. Each ring carries the lead and marks itself a transfer - `ring=group`,
 * `reason=transfer`, and the step said yes to - so the browsers show it as one
 * (T11). `ring=group` goes on the lead's own agent rung alone first (T15b) as
 * well: the ring goes on without them if they do not take it, so their browser
 * treats it as it does any shared ring - it clears quietly, and is declined
 * while they are busy.
 *
 * Accepting runs `/auto/claim` on that person's leg before they are connected:
 * it makes the lead theirs. When the ringing is over, taken or not, Twilio
 * asks `/auto/after` - told the step, and who was rung: the lead's own agent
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
    lead: { id: number; name: string; phone: string };
    /**
     * The step the lead said yes to: its heading ("Offer") is shown on the ring.
     * None on a call of Seri's with no script (B53): the ring says only "said yes".
     */
    step: { id: number | null; heading: string };
    ringSeconds: number;
  }
): string {
  const voice = lineVoice(opts.lines);
  const response = new twilio.twiml.VoiceResponse();
  for (const line of opts.say) response.say(voice, line);
  if (opts.notice && settings.transcriptionServiceSid) response.say(voice, RECORDING_NOTICE);
  // The end is told the step, when there is one, and who was rung: an offer from
  // hold, the lead's own agent alone, or everyone together.
  const after: Record<string, string | number> = opts.step.id === null ? {} : { step: opts.step.id };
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
    client.parameter({ name: 'leadId', value: String(opts.lead.id) });
    client.parameter({ name: 'leadName', value: opts.lead.name });
    client.parameter({ name: 'leadPhone', value: opts.lead.phone });
    client.parameter({ name: 'ring', value: 'group' });
    client.parameter({ name: 'reason', value: 'transfer' });
    client.parameter({ name: 'step', value: opts.step.heading });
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
 * AUTO-CALL-SCRIPT.md "Voicemail". Said in the call's voice - its bucket's (B53), with our number - the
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
