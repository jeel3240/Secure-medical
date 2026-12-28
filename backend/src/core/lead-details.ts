/**
 * A lead's name and email as an agent types them - E06, docs/PAY-PER-CALL.md,
 * "Name and email". A lead made by their own call (E08) has only a
 * phone; names otherwise come from EZ Texting, once.
 *
 * Pure: the body checked, and what a save changes worked out. The shapes are the
 * list customer's details' (`core/list-form.ts`), so a lead and a list customer
 * take the same email.
 */

export const LEAD_DETAILS_FIELDS = ['firstName', 'lastName', 'email'] as const;
export type LeadDetailsField = (typeof LEAD_DETAILS_FIELDS)[number];
export type LeadDetails = Record<LeadDetailsField, string | null>;

/** What is wrong with a field: `invalid` - not text, a control character, or not an email; `too_long`. */
export type LeadDetailsFault = 'invalid' | 'too_long';

export const NAME_MAX = 100;
export const EMAIL_MAX = 200;
/** The same shape the app's sign-in emails and a list customer's are checked against. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Whether text has an email's shape - a name, an @, a domain with a dot - as the app checks one everywhere. */
export function emailShaped(text: string): boolean {
  return EMAIL_SHAPE.test(text);
}
/** A control character - a NUL byte Postgres refuses, a line break no name holds. */
const CONTROL = /\p{Cc}/u;
/** Characters as Postgres counts them: code points. */
const characters = (s: string) => Array.from(s).length;

/**
 * The fields sent, checked: each trimmed, empty is none (cleared); a field not
 * sent is left as it is. A name up to `NAME_MAX` characters; an email of the usual
 * shape, up to `EMAIL_MAX`. Nothing sent at all, or a body that is no object, is
 * `firstName` `invalid` - a save of nothing is a mistake, not a no-op.
 */
export function checkLeadDetails(
  raw: unknown
): { ok: true; details: Partial<LeadDetails> } | { ok: false; faults: Partial<Record<LeadDetailsField, LeadDetailsFault>> } {
  const body = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const faults: Partial<Record<LeadDetailsField, LeadDetailsFault>> = {};
  const details: Partial<LeadDetails> = {};
  for (const field of LEAD_DETAILS_FIELDS) {
    if (!(field in body)) continue;
    const value = body[field];
    if (value === null) {
      details[field] = null;
      continue;
    }
    if (typeof value !== 'string' || CONTROL.test(value)) {
      faults[field] = 'invalid';
      continue;
    }
    const text = value.trim();
    if (text === '') {
      details[field] = null;
      continue;
    }
    if (characters(text) > (field === 'email' ? EMAIL_MAX : NAME_MAX)) faults[field] = 'too_long';
    else if (field === 'email' && !EMAIL_SHAPE.test(text)) faults[field] = 'invalid';
    else details[field] = text;
  }
  if (Object.keys(faults).length > 0) return { ok: false, faults };
  if (Object.keys(details).length === 0) return { ok: false, faults: { firstName: 'invalid' } };
  return { ok: true, details };
}

/** Each field a save changes, with what it was and becomes - the activity record's `changed`. Empty when nothing does. */
export function detailsChanged(
  was: LeadDetails,
  sent: Partial<LeadDetails>
): Partial<Record<LeadDetailsField, { from: string | null; to: string | null }>> {
  const changed: Partial<Record<LeadDetailsField, { from: string | null; to: string | null }>> = {};
  for (const field of LEAD_DETAILS_FIELDS) {
    if (field in sent && sent[field] !== was[field]) changed[field] = { from: was[field], to: sent[field] ?? null };
  }
  return changed;
}
