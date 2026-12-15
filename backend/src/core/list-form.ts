/**
 * A list customer's form link (C17), and the answers the form takes (C18) -
 * docs/CALL-LISTS.md, "The form". Pure but for the random bytes a new code is made
 * of: no database, no network.
 *
 * A customer who presses 2 is texted their own link: the form's address, `/f/`,
 * and a code of 16 random bytes as base64url - 22 characters nobody can guess. The
 * code is stored on the customer (`list_customers.form_code`) with the moment the
 * link stops working, `FORM_LINK_LIFETIME` after the text.
 */

import { randomBytes } from 'node:crypto';
import { readPhone } from './call-list-file';
import { FORM_CODE_LENGTH } from './list-lines';

/** How long a link works after its text: a month (Jeel, 2026-12-14). A Postgres interval. */
export const FORM_LINK_LIFETIME = '1 month';

/** The path a form link opens, before its code. */
export const FORM_PATH = '/f/';

/** A new code: 16 random bytes as base64url - `FORM_CODE_LENGTH` characters. */
export function newFormCode(): string {
  return randomBytes(16).toString('base64url');
}

const FORM_CODE_SHAPE = new RegExp(`^[A-Za-z0-9_-]{${FORM_CODE_LENGTH}}$`);

/** Whether `s` has a code's shape - what the form's page and route check before any read (C18). */
export function isFormCode(s: unknown): s is string {
  return typeof s === 'string' && FORM_CODE_SHAPE.test(s);
}

/** The link a customer is texted: the form's address, no trailing slash, `/f/`, the code. */
export function formLink(baseUrl: string, code: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${FORM_PATH}${code}`;
}

// The form's answers - C18, docs/CALL-LISTS.md, "The form". ------------------------

/** The most answers one link takes (Jeel, 2026-12-14): a 21st is refused and recorded. */
export const FORM_MAX_SUBMISSIONS = 20;

/** The longest email, street, apt or city - `list_customer_details_lengths`, in characters. */
export const FORM_FIELD_MAX = 200;

/** The fifty states and DC, by their two letters: what the form's State takes. */
export const US_STATES = [
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS',
  'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC',
  'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY',
] as const;

/** How a customer wants to hear from the client - the form asks, SMS or Email. */
export type ContactBy = 'sms' | 'email';

/** A submission as saved: every field trimmed, an empty one none. */
export interface FormAnswers {
  contactBy: ContactBy;
  /** E.164, read as the file's phones are (`readPhone`). */
  phone: string | null;
  email: string | null;
  street: string | null;
  apt: string | null;
  city: string | null;
  /** Two capitals, one of `US_STATES`. */
  state: string | null;
  /** 5 digits, or 9 for a ZIP+4, with no dash. */
  zip: string | null;
}

/** The form's fields, as the page sends them. */
export const FORM_FIELDS = ['contactBy', 'phone', 'email', 'street', 'apt', 'city', 'state', 'zip'] as const;
export type FormField = (typeof FORM_FIELDS)[number];

/** What is wrong with a field: `required` - empty but needed; `invalid`; `too_long` - over `FORM_FIELD_MAX`. */
export type FormFault = 'required' | 'invalid' | 'too_long';

/** The same shape the app's sign-in emails are checked against (`api/users/rules.ts`). */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ZIP_SHAPE = /^(\d{5})(?:-?(\d{4}))?$/;
/** A control character - a NUL byte Postgres refuses in a text, a line break no field holds. */
const CONTROL = /\p{Cc}/u;
const STATES: ReadonlySet<string> = new Set(US_STATES);

/** Characters as Postgres counts them (`char_length`): code points, not UTF-16 units. */
const characters = (s: string) => Array.from(s).length;

/**
 * A submission checked - the answers to save, or each field's fault. Every fault
 * the database would find (`list_customer_details`'s checks) is found here first,
 * so a bad answer is a 400 naming its field, never a 500.
 *
 * - `contactBy`: `sms` or `email` - needed.
 * - `phone`: read by `readPhone`, the file's own reader (C06) - needed for SMS.
 * - `email`: an email of up to 200 characters - needed for Email.
 * - `street`, `apt`, `city`: up to 200 characters each - the address is never needed.
 * - `state`: one of `US_STATES`, in either case.
 * - `zip`: 5 digits, or 5 and 4 with or without the dash - given back with none.
 *
 * Each trimmed; empty, or not sent, is none. Not text at all, or holding a control
 * character, is `invalid`. A body that is not an object has no answers.
 */
export function checkFormAnswers(raw: unknown): { ok: true; answers: FormAnswers } | { ok: false; faults: Partial<Record<FormField, FormFault>> } {
  const body = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const faults: Partial<Record<FormField, FormFault>> = {};
  /** The field trimmed, `null` for none, `undefined` once it has a fault. */
  const text = (field: FormField): string | null | undefined => {
    const value = body[field];
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string' || CONTROL.test(value)) {
      faults[field] = 'invalid';
      return undefined;
    }
    return value.trim() || null;
  };
  const upTo200 = (field: FormField): string | null | undefined => {
    const value = text(field);
    if (value && characters(value) > FORM_FIELD_MAX) {
      faults[field] = 'too_long';
      return undefined;
    }
    return value;
  };

  const way = text('contactBy');
  let contactBy: ContactBy | undefined;
  if (way === null) faults.contactBy = 'required';
  else if (way === 'sms' || way === 'email') contactBy = way;
  else if (way !== undefined) faults.contactBy = 'invalid';

  let phone = text('phone');
  if (phone) {
    phone = readPhone(phone);
    if (phone === null) {
      faults.phone = 'invalid';
      phone = undefined;
    }
  } else if (phone === null && contactBy === 'sms') faults.phone = 'required';

  const email = upTo200('email');
  if (email && !EMAIL_SHAPE.test(email)) faults.email = 'invalid';
  else if (email === null && contactBy === 'email') faults.email = 'required';

  const street = upTo200('street');
  const apt = upTo200('apt');
  const city = upTo200('city');

  let state = text('state');
  if (state) {
    state = state.toUpperCase();
    if (!STATES.has(state)) faults.state = 'invalid';
  }

  let zip = text('zip');
  if (zip) {
    const parts = ZIP_SHAPE.exec(zip);
    if (parts) zip = parts[1] + (parts[2] ?? '');
    else faults.zip = 'invalid';
  }

  if (Object.keys(faults).length > 0 || contactBy === undefined) return { ok: false, faults };
  return {
    ok: true,
    answers: {
      contactBy,
      phone: phone ?? null,
      email: email ?? null,
      street: street ?? null,
      apt: apt ?? null,
      city: city ?? null,
      state: state ?? null,
      zip: zip ?? null,
    },
  };
}

/**
 * An email shown partly hidden: its first character, `•••`, then the `@` and the
 * domain - `maria.k@gmail.com` gives `m•••@gmail.com` (Jeel, 2026-12-15): enough
 * for the customer to know it, too little for a stranger to use. None for none,
 * nor for one with no name or domain around its `@`, which shows nothing safely.
 */
export function maskEmail(email: string | null): string | null {
  const e = email?.trim();
  if (!e) return null;
  const at = e.lastIndexOf('@');
  if (at < 1 || at === e.length - 1) return null;
  return `${Array.from(e)[0]}•••${e.slice(at)}`;
}
