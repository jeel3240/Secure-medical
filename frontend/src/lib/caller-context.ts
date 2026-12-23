import type { TimelineEntry } from '../api/workspace';
import { formatRelative } from './format';
import { CALLED_IN_SOURCE } from './source';

/**
 * Why this lead is probably calling, in one line for the incoming-call card -
 * "Calling back · you tried 2× today". Pure: it reads the lead's timeline.
 *
 * Calls an agent placed come first - not one the lead placed, and not the
 * server's automated call (T5, docs/AUTO-CALLS.md): "you tried 2×" and "Sam
 * tried" are about people. With none, the automated call is what they are
 * returning - its voicemail asks them to call back (T19): "Calling back ·
 * automated call, 2h ago". Null when we never called them: the card then says
 * nothing rather than guessing - unless the lead was made by their own call
 * (`source`, E05, E08, PAY-PER-CALL.md): "New caller", until someone calls them.
 */
export function callerContext(entries: TimelineEntry[], me: { id: number }, now: Date, source: string | null = null): string | null {
  const placed = entries.filter((e) => e.kind === 'call' && e.detail.direction === 'outbound');
  if (placed.length === 0) {
    const robot = entries.filter((e) => e.kind === 'call' && e.detail.direction === 'automated');
    if (robot.length === 0) return source === CALLED_IN_SOURCE ? 'New caller' : null;
    const last = robot.reduce((a, b) => (a.at > b.at ? a : b));
    return `Calling back · automated call, ${formatRelative(last.at, now)}`;
  }

  const today = placed.filter((e) => new Date(e.at).toDateString() === now.toDateString());
  // By id, not by name: two agents who share a name both read "you" (review M32, 2026-11-22).
  const mine = today.filter((e) => e.detail.agentId === me.id).length;
  if (mine > 0) return `Calling back · you tried ${mine}× today`;

  if (today.length > 0) {
    const who = today[today.length - 1].author;
    return `Calling back · ${who ?? 'an agent'} tried ${today.length}× today`;
  }

  const last = placed.reduce((a, b) => (a.at > b.at ? a : b));
  return `Calling back · last called ${formatRelative(last.at, now)}`;
}

/**
 * The line in place of "Calling back" when the call is a transfer from the
 * automated call - T11, AUTO-CALLS.md: "Transfer · said yes to the offer", from
 * the heading of the question the lead said yes to. A transfer is not a lead
 * returning anyone's call, so it never says "Calling back".
 */
export function transferContext(step: string): string {
  const what = step.trim().toLowerCase();
  return what ? `Transfer · said yes to the ${what}` : 'Transfer · said yes';
}

/**
 * The line in place of "Calling back" for a list customer put through - C23,
 * CALL-LISTS.md, "What a list call shares with Seri's": they pressed 1 on a list
 * call. Their name and their list's are on the card beside it.
 */
export function listContext(callBack = false): string {
  // They rang us back (E09): not a 1 pressed on the robot's call.
  return callBack ? 'List · calling back' : 'List · pressed 1';
}
