/**
 * Pay-per-call numbers - Phase 10, E01; docs/PAY-PER-CALL.md, "The numbers".
 *
 * A pay-per-call number is a Twilio number of our own that a pay-per-call
 * vendor sends callers to, tied to one bucket. They are the account's numbers,
 * so they live in the server's `.env` only - `TWILIO_PAY_PER_CALL_NUMBERS`, pairs
 * of a bucket's key and a number, comma-separated:
 *
 *   antibiotics:+14805550100
 *
 * Pure: reading the variable, and telling which bucket a dialled number is.
 */

export const PAY_PER_CALL_VARIABLE = 'TWILIO_PAY_PER_CALL_NUMBERS';

export interface PayPerCallNumber {
  /** The bucket's `key` - `antibiotics`. */
  bucketKey: string;
  /** E.164 - the number the vendor's callers dial. */
  number: string;
}

/** A bucket's key as the buckets are keyed: lower-case letters, digits, `_` and `-`. */
const KEY_SHAPE = /^[a-z0-9][a-z0-9_-]{0,49}$/;
/** E.164, as `TWILIO_PHONE_NUMBER`. */
const NUMBER_SHAPE = /^\+[1-9]\d{7,14}$/;

/**
 * The pairs in `raw`, in its order; `[]` for none. Null when any part is
 * malformed - a pair without its colon, a key or number of the wrong shape, an
 * empty part (a stray comma), or one number twice: a number belongs to one
 * bucket. A malformed variable is refused whole rather than partly used, as the
 * other optional Twilio variables are (`twilio-settings.ts`).
 */
export function readPayPerCallNumbers(raw: string | undefined): PayPerCallNumber[] | null {
  const text = (raw ?? '').trim();
  if (text === '') return [];
  const pairs: PayPerCallNumber[] = [];
  for (const part of text.split(',')) {
    const colon = part.indexOf(':');
    if (colon < 0) return null;
    const bucketKey = part.slice(0, colon).trim();
    const number = part.slice(colon + 1).trim();
    if (!KEY_SHAPE.test(bucketKey) || !NUMBER_SHAPE.test(number)) return null;
    if (pairs.some((p) => p.number === number)) return null;
    pairs.push({ bucketKey, number });
  }
  return pairs;
}

/** A lead made by a call to a pay-per-call number arrives with this source (E04): "Pay per call" on the screens (E05). */
export const PAY_PER_CALL_SOURCE = 'pay_per_call';

/**
 * Whether a caller's number can be made a lead (E04): a US or Canadian number,
 * E.164. A caller who hides their number reaches us as Twilio's stand-in -
 * `+266696687`, `anonymous` - which no one can call back or text: they are left
 * an unknown caller, as on the main number.
 */
export function callerCanBeLead(from: string): boolean {
  return /^\+1\d{10}$/.test(from.trim());
}

/** The bucket key of the number a call came in on - Twilio's `To` - or null when it is no pay-per-call number. */
export function payPerCallKey(to: string, numbers: readonly PayPerCallNumber[]): string | null {
  const dialled = to.trim();
  return numbers.find((n) => n.number === dialled)?.bucketKey ?? null;
}

/**
 * The pay-per-call numbers that are not the main number - the ones
 * `twilio:configure` points and the health check checks beside it. The main
 * number may be a pay-per-call number too (a laptop's dev number, its only one):
 * it is pointed and checked once, as the main number.
 */
export function numbersBesideMain(callerId: string, numbers: readonly PayPerCallNumber[]): PayPerCallNumber[] {
  return numbers.filter((n) => n.number !== callerId);
}
