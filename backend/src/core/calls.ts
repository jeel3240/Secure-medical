/**
 * Browser calling's rules, pure - Phase 4, TWILIO.md.
 *
 * No database and no Twilio here: who a browser is, what a finished call is
 * recorded as, and what an agent hears when a call is refused. The routes and
 * the SQL call these.
 */

/**
 * The browser's identity inside Twilio. It is written into the signed access
 * token we mint, so when Twilio later sends `From: client:agent-21` to our voice
 * webhook - itself signed - the agent id in it can be trusted.
 *
 * `prefix` is this server's `TWILIO_IDENTITY_PREFIX` - empty in production,
 * `dev-` on a laptop sharing the Twilio account - so two copies of the app never
 * hand out the same name (twilio-settings.ts says why that matters). It has no
 * default on purpose: a caller that forgot it would quietly use production's
 * names.
 */
export function identityFor(userId: number, prefix: string): string {
  return `${prefix}agent-${userId}`;
}

/**
 * `client:agent-21` (as Twilio sends it) or `agent-21` -> 21, for this server's
 * prefix. Anything else -> null - including another copy's names: production
 * does not take `dev-agent-21` for user 21, nor a laptop `agent-21`.
 */
export function agentIdFromIdentity(raw: unknown, prefix: string): number | null {
  if (typeof raw !== 'string') return null;
  const name = raw.startsWith('client:') ? raw.slice('client:'.length) : raw;
  if (!name.startsWith(prefix)) return null;
  const match = /^agent-([1-9]\d*)$/.exec(name.slice(prefix.length));
  return match ? Number(match[1]) : null;
}

/**
 * Which way a call went - `calls.direction`. An agent placed it from the
 * browser, a lead called us, or the server placed it: an automated call (T4,
 * 2026-10-18, `AUTO-CALLS.md`), which has no agent until a person takes it.
 */
export type CallDirection = 'outbound' | 'inbound' | 'automated';

/**
 * What a finished call is recorded as, in `calls.outcome`. `missed` is an
 * incoming call nobody answered, whatever the reason - the agent was away,
 * declined, was not signed in, or the lead hung up first. For the lead and for
 * the agent who has to ring back, those are all the same thing.
 *
 * `voicemail` is a call we placed that was picked up by a machine, not a
 * person - `answeredBy`, below. Twilio never reports it as an ending; it
 * reports `completed`, and the detection verdict is what turns `answered`
 * into `voicemail`.
 */
export const CALL_OUTCOMES = ['answered', 'voicemail', 'no_answer', 'busy', 'failed', 'canceled', 'missed'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

/**
 * The lead's leg of the call, as Twilio reports it when it ends. `completed`
 * means it was answered and then hung up, by either side. Statuses Twilio sends
 * along the way (`ringing`, `in-progress`) are not endings and map to null.
 */
const OUTCOME_FOR_STATUS: Record<string, CallOutcome> = {
  completed: 'answered',
  'no-answer': 'no_answer',
  busy: 'busy',
  failed: 'failed',
  canceled: 'canceled',
};

export function outcomeForStatus(status: unknown): CallOutcome | null {
  return typeof status === 'string' ? (OUTCOME_FOR_STATUS[status] ?? null) : null;
}

/**
 * How a call to us ended, when its own end never reached us (E12; TWILIO.md,
 * "Calls whose end never came"). Twilio's record of the caller's side reads
 * `completed` whatever happened - our server picked it up to play the recording
 * notice and ring - so it says nothing about a person. Answered only when someone
 * took it - `takenBy`, the browser of `calls.agent_id`: the person it rang, or the
 * first to accept a ring to everyone - and their ring was answered (`completed`),
 * the talk time that ring's. Otherwise missed: nobody took it, or the caller hung
 * up first - while it rang, or before anything rang, during the notice.
 */
export function incomingEnd(
  rings: readonly { to: string; status: string; durationSec: number }[],
  takenBy: string | null
): { outcome: CallOutcome; durationSec: number } {
  const taken = takenBy === null ? undefined : rings.find((r) => r.to === `client:${takenBy}` && r.status === 'completed');
  return taken ? { outcome: 'answered', durationSec: talkSeconds('answered', taken.durationSec) } : { outcome: 'missed', durationSec: 0 };
}

/**
 * How long a call to us is open before Twilio is asked whether it is over (E12):
 * longer than the recording notice and a ring together, so one that rang out has
 * had its own end reported, and a caller who hung up first - which nothing reports
 * - shows as missed in a minute or two, not after `LEFT_OPEN_MINUTES`.
 */
export const INCOMING_LEFT_OPEN_MINUTES = 2;

/** Seconds of conversation. Only an answered call has any; Twilio's value is trusted no further. */
export function talkSeconds(outcome: CallOutcome, rawDuration: unknown): number {
  if (outcome !== 'answered') return 0;
  const seconds = Number(rawDuration);
  return Number.isInteger(seconds) && seconds >= 0 ? seconds : 0;
}

/**
 * Who picked up a call we placed, from Twilio's answering machine detection -
 * approved 2026-10-02. Twilio's values are finer than we need: every
 * `machine_*` is a machine. `unknown` is Twilio not being sure, and is kept as
 * that rather than guessed either way.
 */
export const ANSWERED_BY = ['human', 'machine', 'fax', 'unknown'] as const;
export type AnsweredBy = (typeof ANSWERED_BY)[number];

export function answeredByFor(raw: unknown): AnsweredBy | null {
  if (typeof raw !== 'string') return null;
  if (raw.startsWith('machine')) return 'machine';
  return (ANSWERED_BY as readonly string[]).includes(raw) ? (raw as AnsweredBy) : null;
}

/**
 * Why a call was not placed. The screen stops all of these before the call
 * starts; the voice webhook checks again because the screen is a courtesy and
 * the server is the lock - the same split as every other write on a lead.
 */
export type CallRefusal = 'not_found' | 'not_holder' | 'blocked' | 'bad_request';

/**
 * How long an incoming call rings the agent before it is a missed call. Long
 * enough to finish a sentence and click; short enough that the lead is not
 * left listening to ringing.
 */
export const INCOMING_RING_SECONDS = 20;

/**
 * Said when nobody answered a call from a number we hold no lead for, or when who
 * is calling could not be read (B33). No brand - we do not know which campaign they
 * are calling about - and no promise to call back: nothing books one for a number
 * we hold no lead for. A lead hears their own bucket's line
 * (`buckets.missed_call_speech`, `missedCallSpeech`), and is texted its words.
 */
export const NEUTRAL_MISSED_CALL_SPEECH = 'Thank you for calling. Our team member is not available right now. Goodbye.';

/**
 * Said to the lead before they are connected, on every recorded call - the
 * client's wording, 2026-10-05. Calls are recorded for their transcripts
 * (TWILIO.md, "Recordings and transcripts"), and some US states require
 * everyone on a call to be told. Until then no notice was played, by decision.
 */
export const RECORDING_NOTICE =
  'This call may be recorded and transcribed for quality, training, and service purposes. By continuing, you consent to the recording and transcription.';

/** Spoken to the agent in the browser, then the call ends. Short: they are listening, not reading. */
export const REFUSAL_SPEECH: Record<CallRefusal, string> = {
  not_found: 'This lead could not be found. The call was not placed.',
  not_holder: 'Pick up this lead before calling it. The call was not placed.',
  blocked: 'This number is on the do not call list. The call was not placed.',
  bad_request: 'The call could not be placed.',
};

/**
 * Why a rep's call to a list customer was not placed (E11). The page stops the
 * ones it can see - the DNC list, no phone - before the call starts; the voice
 * webhook checks every one again. A number that is a lead's now is the lead's to
 * call, from its page (CALL-LISTS.md, rule 3). A list customer is held by nobody, so anyone
 * signed in and active may call one.
 */
export type CustomerCallRefusal = 'not_found' | 'no_phone' | 'blocked' | 'lead' | 'under_way' | 'not_active';

/** Spoken to the rep in the browser, then the call ends - as `REFUSAL_SPEECH` is for a lead. */
export const CUSTOMER_REFUSAL_SPEECH: Record<CustomerCallRefusal, string> = {
  not_found: 'This customer could not be found. The call was not placed.',
  no_phone: 'This customer has no phone number to call. The call was not placed.',
  blocked: 'This number is on the do not call list. The call was not placed.',
  lead: "This number is a lead's now. Call it from the lead's page. The call was not placed.",
  under_way: 'This customer is on another call with us. The call was not placed.',
  not_active: 'This account cannot place calls. The call was not placed.',
};

/**
 * How long a call is open before Twilio is asked whether it is over - longer than
 * a ring and a hold together (`api/left-open.ts`, review H4). Here, in `core/`,
 * since C10: a list call open longer holds its customer until the sweep closes it,
 * and the list's dialling counts those (`listCustomersToCall`).
 */
export const LEFT_OPEN_MINUTES = 15;
