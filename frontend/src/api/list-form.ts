/**
 * A list customer's form - `/api/form/:code`, docs/CALL-LISTS.md, "The form"
 * (C18, C19). Opened by whoever holds the link texted to the customer, with no
 * sign-in: no session cookie is needed, and none is read.
 */
import axios from 'axios';
import { api } from './client';

/** How a customer wants to hear from the client. */
export type ContactBy = 'sms' | 'email';

/** Mirrors the body of `GET /api/form/:code` - backend/src/api/list-form.ts, built from `FormView` in backend/src/db/list-form.ts. */
export interface FormValues {
  /** E.164: the answers last sent through this link, else the phone we called. */
  phone: string | null;
  /** Only an email sent through this link - never the one we hold, which is `emailHint`. */
  email: string | null;
  street: string | null;
  apt: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  contactBy: ContactBy | null;
  /** The email we hold, partly hidden: "m•••@gmail.com". */
  emailHint: string | null;
  /** The client's name the customer heard on the call - the list's bucket's brand. */
  brand: string | null;
  expiresAt: string;
  /** The link has taken its 20 answers. */
  full: boolean;
}

/** Mirrors `FORM_FIELDS` in backend/src/core/list-form.ts. */
export type FormField = 'contactBy' | 'phone' | 'email' | 'street' | 'apt' | 'city' | 'state' | 'zip';

/** Mirrors `FormFault` in backend/src/core/list-form.ts. */
export type FormFault = 'required' | 'invalid' | 'too_long';

export type FormFaults = Partial<Record<FormField, FormFault>>;

/** What the page sends: each field as typed - the server trims and reads them (`checkFormAnswers`). */
export type FormSubmission = Record<Exclude<FormField, 'contactBy'>, string> & { contactBy: ContactBy | null };

/**
 * The fifty states and DC - mirrors `US_STATES` in backend/src/core/list-form.ts,
 * with the names the picker shows.
 */
export const US_STATES: readonly (readonly [code: string, name: string])[] = [
  ['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'], ['CA', 'California'],
  ['CO', 'Colorado'], ['CT', 'Connecticut'], ['DE', 'Delaware'], ['DC', 'District of Columbia'], ['FL', 'Florida'],
  ['GA', 'Georgia'], ['HI', 'Hawaii'], ['ID', 'Idaho'], ['IL', 'Illinois'], ['IN', 'Indiana'],
  ['IA', 'Iowa'], ['KS', 'Kansas'], ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'],
  ['MD', 'Maryland'], ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'], ['MS', 'Mississippi'],
  ['MO', 'Missouri'], ['MT', 'Montana'], ['NE', 'Nebraska'], ['NV', 'Nevada'], ['NH', 'New Hampshire'],
  ['NJ', 'New Jersey'], ['NM', 'New Mexico'], ['NY', 'New York'], ['NC', 'North Carolina'], ['ND', 'North Dakota'],
  ['OH', 'Ohio'], ['OK', 'Oklahoma'], ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['RI', 'Rhode Island'],
  ['SC', 'South Carolina'], ['SD', 'South Dakota'], ['TN', 'Tennessee'], ['TX', 'Texas'], ['UT', 'Utah'],
  ['VT', 'Vermont'], ['VA', 'Virginia'], ['WA', 'Washington'], ['WV', 'West Virginia'], ['WI', 'Wisconsin'],
  ['WY', 'Wyoming'],
];

const path = (code: string) => `/form/${encodeURIComponent(code)}`;

export async function getForm(code: string): Promise<FormValues> {
  return (await api.get<FormValues>(path(code))).data;
}

export async function sendForm(code: string, answers: FormSubmission): Promise<void> {
  await api.post(path(code), answers);
}

/** Each field's fault from a 400 `invalid_answers`, or none for any other failure. */
export function formFaults(err: unknown): FormFaults | null {
  if (!axios.isAxiosError(err) || err.response?.status !== 400) return null;
  const body = err.response.data as { error?: string; faults?: FormFaults } | undefined;
  return body?.error === 'invalid_answers' && body.faults ? body.faults : null;
}
