/**
 * Browser calling's settings, read from the environment - Phase 4, TWILIO.md.
 *
 * Calling is optional: with none of these set the app runs exactly as before
 * and the Call button explains that calling is not set up. It is on only when
 * every one is set. A partial set is the dangerous case - it looks configured
 * but every call fails - so it is reported by name rather than quietly treated
 * as "off"; production refuses to start on it (api/startup-checks.ts).
 *
 * Pure, and kept apart from src/config.ts, so it is tested without the process
 * exiting over some unrelated missing variable.
 */

import { PAY_PER_CALL_VARIABLE, readPayPerCallNumbers, type PayPerCallNumber } from './core/pay-per-call';

export interface TwilioSettings {
  accountSid: string;
  /** Checks that requests to our voice webhooks really come from Twilio. */
  authToken: string;
  /** API key and secret: sign the short-lived token a browser calls with. */
  apiKey: string;
  apiSecret: string;
  /** The TwiML App whose Voice URL is our /api/webhooks/twilio/voice. */
  twimlAppSid: string;
  /** The number leads see, E.164. */
  callerId: string;
  /**
   * The app's public https address, no trailing slash. Twilio signs each
   * webhook against the exact URL it requested, so the URL is rebuilt from
   * this rather than from request headers a proxy may have rewritten.
   */
  publicUrl: string;
  /**
   * The transcription service, GA... Optional, and apart from the seven:
   * without it calls work exactly as before and are neither recorded nor
   * transcribed. With it, every call is recorded and transcribed - TWILIO.md,
   * "Recordings and transcripts". `npm run twilio:configure -- --transcription`
   * creates one.
   */
  transcriptionServiceSid?: string | null;
  /**
   * Put in front of every browser's name at Twilio: `dev-` makes user 21
   * `dev-agent-21`. Empty in production, so its names are `agent-21` as they
   * always were. Optional, and apart from the seven.
   *
   * Any other copy of the app on the same Twilio account must set one. Twilio
   * rings every browser on the account that has the name it is given, whichever
   * number the call came in on - so a laptop whose user 21 is named like
   * production's would ring for production's calls, and production's agent for
   * the laptop's test calls. A different number does not separate them; a
   * different name does. TWILIO-SETUP.md, "What it needs on the Twilio account".
   */
  identityPrefix: string;
  /**
   * The address a list customer's form link opens (C17, `FORM_PUBLIC_URL`), no
   * trailing slash - when the page is not served at `publicUrl`. Unset in
   * production, where Caddy serves the page and the API at one address; locally,
   * a tunnel to Vite, as the API's port serves no page. Optional, and apart from
   * the seven. `formAddress` reads it.
   */
  formPublicUrl?: string;
  /**
   * The pay-per-call numbers, each with its bucket's key - Phase 10, E01,
   * `TWILIO_PAY_PER_CALL_NUMBERS` (`core/pay-per-call.ts`). Absent, there are
   * none: a stranger on any number hears the neutral goodbye. Optional, and
   * apart from the seven.
   */
  payPerCall?: readonly PayPerCallNumber[];
}

/** The seven that switch calling on - all or none. */
type RequiredKey = Exclude<keyof TwilioSettings, 'transcriptionServiceSid' | 'identityPrefix' | 'formPublicUrl' | 'payPerCall'>;

export const FORM_PUBLIC_URL_VARIABLE = 'FORM_PUBLIC_URL';

/** The address a form link starts with (C17): `FORM_PUBLIC_URL`, else `PUBLIC_URL`. */
export function formAddress(settings: Pick<TwilioSettings, 'publicUrl' | 'formPublicUrl'>): string {
  return settings.formPublicUrl ?? settings.publicUrl;
}

export const TRANSCRIPTION_VARIABLE = 'TWILIO_TRANSCRIPTION_SERVICE_SID';
const TRANSCRIPTION_SHAPE = /^GA[0-9a-f]{32}$/;

export const IDENTITY_PREFIX_VARIABLE = 'TWILIO_IDENTITY_PREFIX';
/** Lower-case letters and digits, ending in a hyphen: `dev-`, `jeel-`. */
const IDENTITY_PREFIX_SHAPE = /^[a-z0-9]{1,19}-$/;

const VARIABLES = {
  accountSid: 'TWILIO_ACCOUNT_SID',
  authToken: 'TWILIO_AUTH_TOKEN',
  apiKey: 'TWILIO_API_KEY',
  apiSecret: 'TWILIO_API_SECRET',
  twimlAppSid: 'TWILIO_TWIML_APP_SID',
  callerId: 'TWILIO_PHONE_NUMBER',
  publicUrl: 'PUBLIC_URL',
} as const satisfies Record<RequiredKey, string>;

export type TwilioSettingsResult =
  | { status: 'off' }
  | { status: 'on'; settings: TwilioSettings }
  /** Some set, some not. `missing` names the unset or malformed variables. */
  | { status: 'incomplete'; missing: readonly string[] };

/** What each value must look like. A typo here is a call that fails later, with a worse error. */
const SHAPES: Record<RequiredKey, RegExp> = {
  accountSid: /^AC[0-9a-f]{32}$/,
  authToken: /^[0-9a-f]{32}$/,
  apiKey: /^SK[0-9a-f]{32}$/,
  apiSecret: /^[A-Za-z0-9]{32}$/,
  twimlAppSid: /^AP[0-9a-f]{32}$/,
  callerId: /^\+[1-9]\d{7,14}$/,
  publicUrl: /^https:\/\/[^\s/]+(\/[^\s]*)?$/,
};

export function readTwilioSettings(env: Record<string, string | undefined>): TwilioSettingsResult {
  const keys = Object.keys(VARIABLES) as RequiredKey[];
  const values = Object.fromEntries(
    keys.map((key) => [key, (env[VARIABLES[key]] ?? '').trim()])
  ) as Record<RequiredKey, string>;

  // PUBLIC_URL alone is not a Twilio setting; it does not switch calling on.
  const twilioKeys = keys.filter((key) => key !== 'publicUrl');
  if (twilioKeys.every((key) => values[key] === '')) return { status: 'off' };

  const missing: string[] = keys.filter((key) => !SHAPES[key].test(values[key])).map((key) => VARIABLES[key]);
  // Optional, but a typo is still a failure later, with a worse error.
  const transcription = (env[TRANSCRIPTION_VARIABLE] ?? '').trim();
  if (transcription !== '' && !TRANSCRIPTION_SHAPE.test(transcription)) missing.push(TRANSCRIPTION_VARIABLE);
  // Optional too. A malformed one is refused rather than used: a name Twilio
  // rejects is every call failing, and one quietly dropped is the clash it
  // exists to prevent.
  const identityPrefix = (env[IDENTITY_PREFIX_VARIABLE] ?? '').trim();
  if (identityPrefix !== '' && !IDENTITY_PREFIX_SHAPE.test(identityPrefix)) missing.push(IDENTITY_PREFIX_VARIABLE);
  // Optional too, the same shape as PUBLIC_URL: a malformed one would text every
  // customer a link that opens nothing.
  const formPublicUrl = (env[FORM_PUBLIC_URL_VARIABLE] ?? '').trim();
  if (formPublicUrl !== '' && !SHAPES.publicUrl.test(formPublicUrl)) missing.push(FORM_PUBLIC_URL_VARIABLE);
  // Optional too (E01). A malformed one is refused whole: half the numbers
  // answered would be callers lost without a word.
  const payPerCall = readPayPerCallNumbers(env[PAY_PER_CALL_VARIABLE]);
  if (payPerCall === null) missing.push(PAY_PER_CALL_VARIABLE);
  if (missing.length > 0) return { status: 'incomplete', missing };

  return {
    status: 'on',
    settings: {
      ...values,
      publicUrl: values.publicUrl.replace(/\/+$/, ''),
      transcriptionServiceSid: transcription || null,
      identityPrefix,
      ...(formPublicUrl === '' ? {} : { formPublicUrl: formPublicUrl.replace(/\/+$/, '') }),
      ...(payPerCall && payPerCall.length > 0 ? { payPerCall } : {}),
    },
  };
}
