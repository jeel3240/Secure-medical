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

/**
 * A rep's version of a customer's details (C24): the form's fields but the way
 * they want to hear - a rep sets that as the customer's status instead.
 */
export type RepDetails = Omit<FormAnswers, 'contactBy'>;
export const DETAILS_FIELDS = ['phone', 'email', 'street', 'apt', 'city', 'state', 'zip'] as const;
export type DetailsField = (typeof DETAILS_FIELDS)[number];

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
  const body = bodyOf(raw);
  const faults: Partial<Record<FormField, FormFault>> = {};

  const way = textField(body, faults, 'contactBy');
  let contactBy: ContactBy | undefined;
  if (way === null) faults.contactBy = 'required';
  else if (way === 'sms' || way === 'email') contactBy = way;
  else if (way !== undefined) faults.contactBy = 'invalid';

  const d = readDetails(body, faults);
  if (d.phone === null && contactBy === 'sms') faults.phone = 'required';
  if (d.email === null && contactBy === 'email') faults.email = 'required';

  if (Object.keys(faults).length > 0 || contactBy === undefined) return { ok: false, faults };
  return { ok: true, answers: { contactBy, ...settled(d) } };
}

/**
 * A rep's details checked (C24) - each field as the form's (`checkFormAnswers`),
 * none of them needed, and no way to hear asked: a rep sets that as the status.
 * Every field empty is a version with nothing in it: `phone` `required`.
 */
export function checkRepDetails(raw: unknown): { ok: true; details: RepDetails } | { ok: false; faults: Partial<Record<DetailsField, FormFault>> } {
  const faults: Partial<Record<FormField, FormFault>> = {};
  const d = readDetails(bodyOf(raw), faults);
  if (Object.keys(faults).length === 0 && DETAILS_FIELDS.every((field) => d[field] === null)) faults.phone = 'required';
  if (Object.keys(faults).length > 0) return { ok: false, faults: faults as Partial<Record<DetailsField, FormFault>> };
  return { ok: true, details: settled(d) };
}

/** A body as fields, or none: a body that is not an object has no answers. */
function bodyOf(raw: unknown): Record<string, unknown> {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

/** A field trimmed, `null` for none, `undefined` once it has a fault: not text, or holding a control character. */
function textField(body: Record<string, unknown>, faults: Partial<Record<FormField, FormFault>>, field: FormField): string | null | undefined {
  const value = body[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || CONTROL.test(value)) {
    faults[field] = 'invalid';
    return undefined;
  }
  return value.trim() || null;
}

/** Each detail read and checked, a fault named in `faults`; `undefined` for one with a fault. */
function readDetails(body: Record<string, unknown>, faults: Partial<Record<FormField, FormFault>>): Record<DetailsField, string | null | undefined> {
  const upTo200 = (field: FormField): string | null | undefined => {
    const value = textField(body, faults, field);
    if (value && characters(value) > FORM_FIELD_MAX) {
      faults[field] = 'too_long';
      return undefined;
    }
    return value;
  };

  let phone = textField(body, faults, 'phone');
  if (phone) {
    phone = readPhone(phone);
    if (phone === null) {
      faults.phone = 'invalid';
      phone = undefined;
    }
  }

  const email = upTo200('email');
  if (email && !EMAIL_SHAPE.test(email)) faults.email = 'invalid';

  const street = upTo200('street');
  const apt = upTo200('apt');
  const city = upTo200('city');

  let state = textField(body, faults, 'state');
  if (state) {
    state = state.toUpperCase();
    if (!STATES.has(state)) faults.state = 'invalid';
  }

  let zip = textField(body, faults, 'zip');
  if (zip) {
    const parts = ZIP_SHAPE.exec(zip);
    if (parts) zip = parts[1] + (parts[2] ?? '');
    else faults.zip = 'invalid';
  }

  return { phone, email, street, apt, city, state, zip };
}

/** The details read, with no fault among them: each a value or none. */
function settled(d: Record<DetailsField, string | null | undefined>): RepDetails {
  return {
    phone: d.phone ?? null,
    email: d.email ?? null,
    street: d.street ?? null,
    apt: d.apt ?? null,
    city: d.city ?? null,
    state: d.state ?? null,
    zip: d.zip ?? null,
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
