/**
 * A caller we hold no lead for - Phase 10, E04 and E08; docs/PAY-PER-CALL.md.
 *
 * Jeel, 2026-12-22: one number. Someone who rings it and is neither a lead nor a
 * call-list customer is made a lead as the call comes in and rings every agent
 * who is free, as any customer - a pay-per-call caller among them, since nothing
 * in a call says where the caller saw the number.
 *
 * Pure: the source such a lead arrives with, and whose number can be made one.
 */

/** The source a lead made by its own call arrives with: "Called in" on the screens. */
export const CALLED_IN_SOURCE = 'called_in';

/**
 * Whether a caller's number can be made a lead: a US or Canadian number, E.164. A
 * caller who hides their number reaches us as Twilio's stand-in - `+266696687`,
 * `anonymous` - which no one can call back or text: they hear the goodbye, as
 * before Phase 10.
 */
export function callerCanBeLead(from: string): boolean {
  return /^\+1\d{10}$/.test(from.trim());
}
