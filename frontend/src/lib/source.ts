/**
 * How a lead arrived, in words - the lead's header, the queue and Admin > Leads
 * all say it the same way (E05, docs/PAY-PER-CALL.md, "On the screen"). The raw
 * value stays the filters' value: only what is shown changes.
 */

/** A lead made by a call to a pay-per-call number (`PAY_PER_CALL_SOURCE`, backend/src/core/pay-per-call.ts). */
export const PAY_PER_CALL_SOURCE = 'pay_per_call';

/** "WEBINTERFACE" -> "Web interface", "pay_per_call" -> "Pay per call"; any other value as it is. EZ Texting's own words, and ours. */
export function sourceLabel(source: string | null): string | null {
  if (!source) return null;
  const known: Record<string, string> = { WEBINTERFACE: 'Web interface', API: 'API', PAY_PER_CALL: 'Pay per call' };
  return known[source.toUpperCase()] ?? source;
}
