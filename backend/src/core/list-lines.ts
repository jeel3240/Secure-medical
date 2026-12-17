/**
 * A call list's lines - C09, docs/CALL-LISTS.md, "The lines". Pure: no database,
 * no network.
 *
 * Each list keeps its own seven lines (`call_lists`), written at upload from
 * these defaults and changeable; the steps of a call never change (Jeel,
 * 2026-12-14). Every list's calls give one name, Seri's - the voice is a
 * woman's, and a name typed at upload could be a man's (Jeel, 2026-12-16).
 */

import { WEEKDAYS, type CallHours, type Weekday } from './auto-dial';
import { SEGMENT_LIMIT } from './messages';

/** A list's seven lines. */
export interface ListLines {
  /** Said when a person answers. */
  message: string;
  /** Said after the message, and once more after silence: the two keys. */
  ask: string;
  /** Said after a 2. */
  formSent: string;
  /** Left on a machine, not on the last try. */
  voicemail: string;
  /** Left on a machine on the last try: no promise of another call. */
  lastVoicemail: string;
  /** Said when no key came after the ask was said twice. */
  goodbye: string;
  /** The text after a 2, holding the form's link. */
  formText: string;
}

export type LineName = keyof ListLines;

export const LINE_NAMES: readonly LineName[] = ['message', 'ask', 'formSent', 'voicemail', 'lastVoicemail', 'goodbye', 'formText'];

/**
 * The name every list's calls give - `call_lists.caller_name`, `{caller_name}`
 * in a line - Seri's, as on her own calls: the voice is a woman's (Jeel,
 * 2026-12-16). Lists stored before kept the name typed at their upload.
 */
export const LIST_CALLER_NAME = 'Seri';

/**
 * The defaults: the client's message and ask, said the way a person would say
 * them - "Hey, this is Seri from eDrugstore" - heard on a real phone in C28's walk
 * (Jeel, 2026-12-16); the client's words of 2026-12-14 before. Seri's name is
 * written out, so a list's page shows what is said. The one source, as
 * `CALL-LISTS.md`, "The lines" shows them.
 */
export const DEFAULT_LIST_LINES: ListLines = {
  message:
    "Hey, this is Seri from eDrugstore. We're updating our past customers' contact details, so I just wanted to check your phone number, email and mailing address, and how you'd like to hear from us.",
  ask: "To talk to someone now, press 1. Or press 2, and I'll text you a quick link to update them yourself.",
  formSent: "Great, I've just texted you the link. Thanks so much, bye!",
  voicemail:
    "Hey, this is Seri from eDrugstore. We're updating our past customers' contact details, like your phone number, email and mailing address. I'll give you a call back {next_call}. Thanks!",
  lastVoicemail:
    "Hey, this is Seri from eDrugstore. We're updating our past customers' contact details, like your phone number, email and mailing address. Thanks, and have a great day!",
  goodbye: 'No worries, thanks for your time. Bye!',
  formText: 'eDrugstore: please update your contact details here: {link}',
};

/** The placeholders a line may hold. */
export const LINE_PLACEHOLDERS = ['caller_name', 'first_name', 'product', 'next_call', 'link'] as const;

/** Said before a list customer's 1 is put through (C15) - the step's, not a line of the list's. */
export const LIST_CONNECTING_LINE = 'Connecting you now.';

/** What a customer with none is called, and what their product is said as. */
export const NO_FIRST_NAME = 'there';
export const NO_PRODUCT = 'past';

/** At most this many characters a line. */
export const MAX_LINE_LENGTH = 500;

/** The form's code: 22 base64url characters, 16 random bytes (C17). */
export const FORM_CODE_LENGTH = 22;

/** What a line is filled with, for one customer and one call. */
export interface LineValues {
  callerName: string;
  firstName: string | null;
  product: string | null;
  /** `nextCallWords`: "tomorrow", "on Monday". */
  nextCall: string;
  /** The customer's form link (C17). */
  link: string;
}

/** A line with its placeholders filled; a customer's missing name or product read as "there" and "past". */
export function fillLine(line: string, values: LineValues): string {
  const by: Record<(typeof LINE_PLACEHOLDERS)[number], string> = {
    caller_name: values.callerName,
    first_name: values.firstName?.trim() || NO_FIRST_NAME,
    product: values.product?.trim() || NO_PRODUCT,
    next_call: values.nextCall,
    link: values.link,
  };
  return line.replace(/\{([a-z_]+)\}/g, (whole, name: string) => (name in by ? by[name as keyof typeof by] : whole));
}

/** Monday, as said: "on Monday". */
const DAY_NAMES: Record<Weekday, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

/**
 * When the next call comes, as the voicemail says it: "tomorrow" when the next
 * calling day - one of `hours.days`, after today in `hours.timeZone` - is
 * tomorrow, else "on Monday" and so on. A day's name never depends on the clock's
 * hour, so a change to or from daylight saving moves nothing.
 */
export function nextCallWords(now: Date, hours: Pick<CallHours, 'days' | 'timeZone'>): string {
  const today = new Intl.DateTimeFormat('en-US', { timeZone: hours.timeZone, weekday: 'short' }).format(now).toLowerCase() as Weekday;
  const index = WEEKDAYS.indexOf(today);
  for (let ahead = 1; ahead <= 7; ahead++) {
    const day = WEEKDAYS[(index + ahead) % 7];
    if (hours.days.has(day)) return ahead === 1 ? 'tomorrow' : `on ${DAY_NAMES[day]}`;
  }
  return 'tomorrow';
}

/** Why a list's lines are refused. */
export type LineFault =
  | 'empty'
  | 'too_long'
  /** The ask does not name both keys, 1 and 2. */
  | 'ask_keys'
  /** A `{...}` that is not one of `LINE_PLACEHOLDERS`. */
  | 'unknown_placeholder'
  /** `{link}` in a line that is said, not texted. */
  | 'link_elsewhere'
  | 'form_text_no_link'
  /** The form text holds a placeholder but `{link}`: a name or a product has no fixed length. */
  | 'form_text_placeholder'
  /** The form text with its link is longer than one text. */
  | 'form_text_too_long';

/** The length of a form link: the address, `/f/` and the code (C17's `formLink`). */
export function linkLength(baseUrl: string): number {
  return `${baseUrl.replace(/\/+$/, '')}/f/`.length + FORM_CODE_LENGTH;
}

/**
 * Whether a list's lines can be saved - null when they can, else the first fault
 * and its line. Each 1 to 500 characters; the ask names 1 and 2; no placeholder
 * but the five; `{link}` in the form text and nowhere else, which holds no other
 * placeholder, so its length is known: with a link of `linkLength` characters it
 * fits one text (`SEGMENT_LIMIT`) for every customer, checked once, here.
 */
export function checkLines(lines: ListLines, linkLength: number): { line: LineName; fault: LineFault } | null {
  for (const line of LINE_NAMES) {
    const text = lines[line];
    const fault = ((): LineFault | null => {
      if (text.trim() === '') return 'empty';
      if (text.length > MAX_LINE_LENGTH) return 'too_long';
      const placeholders = [...text.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
      if (placeholders.some((p) => !(LINE_PLACEHOLDERS as readonly string[]).includes(p))) return 'unknown_placeholder';
      if (line === 'formText') {
        if (!placeholders.includes('link')) return 'form_text_no_link';
        if (placeholders.some((p) => p !== 'link')) return 'form_text_placeholder';
        const linked = text.replace(/\{link\}/g, 'x'.repeat(linkLength));
        if (linked.length > SEGMENT_LIMIT) return 'form_text_too_long';
        return null;
      }
      if (placeholders.includes('link')) return 'link_elsewhere';
      if (line === 'ask' && !(/(^|\D)1(\D|$)/.test(text) && /(^|\D)2(\D|$)/.test(text))) return 'ask_keys';
      return null;
    })();
    if (fault) return { line, fault };
  }
  return null;
}

/**
 * Where Twilio's verdict on a list call stands (C16, `listCallVerdict`): `taken` -
 * the voicemail has the call, or a fax was hung up on; `machine` - a machine or a
 * fax heard, the takeover not yet done; `person` - a person, or Twilio not sure;
 * `none` - no verdict yet.
 */
export type ListVerdict = 'taken' | 'machine' | 'person' | 'none';

/**
 * How many waits before the goodbye (C16), each `LIST_WAIT_SECONDS`
 * (`integrations/twilio.ts`): with no verdict yet - a margin over
 * `LIST_AMD_TIMEOUT_SECONDS`, which the keys outlast already; and with a machine's
 * verdict written but its voicemail not yet begun - `/auto/amd` writes
 * `answered_by` before it replaces the call.
 */
export const LIST_WAITS_FOR_VERDICT = 3;
export const LIST_WAITS_FOR_TAKEOVER = 10;

/** Which asking a list call's key answers: the first, the second, or a wait before the goodbye. */
export type ListAsking = 1 | 2 | 'wait';

/**
 * What a list call does after a silence, or a key that is not 1 (C15, C16) - the
 * steps of `CALL-LISTS.md`, "The call". Once the voicemail has the call, nothing.
 * After the first ask, the ask again. After the second, the goodbye - but a
 * machine must hear its voicemail, never the goodbye, so while no verdict has
 * come, or a machine's voicemail is about to take the call, it waits in silence,
 * a key still heard, up to `waits` waits.
 */
export function afterSilence(asking: ListAsking, waits: number, verdict: ListVerdict): 'taken' | 'ask_again' | 'wait' | 'goodbye' {
  if (verdict === 'taken') return 'taken';
  if (asking === 1) return 'ask_again';
  if (verdict === 'none' && waits < LIST_WAITS_FOR_VERDICT) return 'wait';
  if (verdict === 'machine' && waits < LIST_WAITS_FOR_TAKEOVER) return 'wait';
  return 'goodbye';
}
