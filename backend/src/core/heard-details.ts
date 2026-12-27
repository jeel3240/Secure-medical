/**
 * What a detail Seri heard on a call fills - F15, docs/MISSED-CALLS.md, "What is
 * saved". Pure: the transaction that keeps the detail (`saveHeard`,
 * `backend/src/ai/relay-store.ts`) asks this, then writes what it says.
 *
 * Nothing may be lost (docs/AUDIT.md): what she heard is always kept as heard
 * (`call_details_heard`); this decides only what it may also fill.
 *
 * - **A lead's empty field** - first name, last name, email - and never one that
 *   holds a value: a different value stays in what she heard, for the agent.
 * - **A list customer's email**, when it differs from the newest they have given -
 *   a new version of their details. Their name stays in what she heard: the list's
 *   file is kept as uploaded.
 * - **An email fills only once read back and confirmed** - she reads every email
 *   back (F12); one heard but not yet confirmed may still be corrected. A name is
 *   never read back, so a name fills as heard.
 * - **Only the person we hold:** once the first name heard on the call is not the
 *   one we hold - "No, this is her husband, Mark" - nothing more fills; what she
 *   heard is kept for the agent.
 * - **Only what an agent could have typed:** a name of up to 100 characters, an
 *   email of the usual shape (`checkLeadDetails`) - the list customer's too, whose
 *   shapes are the same.
 * - **A number heard** (a hidden number's, F24) fills neither.
 */

import { checkLeadDetails, type LeadDetails } from './lead-details';

/** A detail as Seri kept it (`HeardDetail`, F13). */
export interface Heard {
  field: 'first_name' | 'last_name' | 'email' | 'callback_number';
  value: string;
  confirmed: boolean;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Whether the details heard on a call are the held person's: we hold no first
 * name, none has been heard, or the one heard is the one we hold (case and spaces
 * aside).
 */
export function heardIsHeld(heldFirst: string | null, heardFirst: string | null): boolean {
  return heldFirst === null || heardFirst === null || same(heldFirst, heardFirst);
}

const LEAD_FIELD = { first_name: 'firstName', last_name: 'lastName', email: 'email' } as const;

/**
 * The lead field `heard` fills, with its value - empty when it fills none. `was` is
 * the lead's fields now; `heardFirst` the newest first name heard on the call, this
 * detail included.
 */
export function leadFill(was: LeadDetails, heard: Heard, heardFirst: string | null): Partial<LeadDetails> {
  if (heard.field === 'callback_number') return {};
  const field = LEAD_FIELD[heard.field];
  if (was[field] !== null) return {};
  if (field === 'email' && !heard.confirmed) return {};
  // The first name fills only an empty one, so it is theirs by then; the rest only for the person we hold.
  if (field !== 'firstName' && !heardIsHeld(was.firstName, heardFirst)) return {};
  const checked = checkLeadDetails({ [field]: heard.value });
  return checked.ok ? checked.details : {};
}

/**
 * A list customer's new email from `heard` - null when there is none: not an email,
 * not confirmed, not of the usual shape, not the person on the file, or the same as
 * `newest` - the newest they have given, else the file's.
 */
export function customerEmail(
  heard: Heard,
  held: { firstName: string | null; newestEmail: string | null },
  heardFirst: string | null
): string | null {
  if (heard.field !== 'email' || !heard.confirmed) return null;
  if (!heardIsHeld(held.firstName, heardFirst)) return null;
  const checked = checkLeadDetails({ email: heard.value });
  if (!checked.ok || !checked.details.email) return null;
  const email = checked.details.email;
  return held.newestEmail !== null && same(held.newestEmail, email) ? null : email;
}
