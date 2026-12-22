/**
 * How a lead arrived, in words - the lead's header, the queue and Admin > Leads
 * all say it the same way (E05, docs/PAY-PER-CALL.md, "On the screen"). The raw
 * value stays the filters' value: only what is shown changes.
 */

/** A lead made by their own call to our number (`CALLED_IN_SOURCE`, backend/src/core/new-caller.ts - E08). */
export const CALLED_IN_SOURCE = 'called_in';

/** "WEBINTERFACE" -> "Web interface", "called_in" -> "Called in"; any other value as it is. EZ Texting's own words, and ours. */
export function sourceLabel(source: string | null): string | null {
  if (!source) return null;
  const known: Record<string, string> = { WEBINTERFACE: 'Web interface', API: 'API', CALLED_IN: 'Called in' };
  return known[source.toUpperCase()] ?? source;
}
