/**
 * The switch-over's rules - B25; docs/POLLER.md, "The switch-over". Pure: the
 * poller reads the group and moves people (`worker/poller.ts`), the database
 * keeps what was done (`db/switch-over.ts`).
 *
 * Before the two-group read (B24) the poller found people by `createdAt`, newer
 * than its checkpoint, and left everyone in the group. So a bucket's main group
 * holds, from before, every lead it took in and older contacts it never took in.
 * A contact created after the old checkpoint is one the old poller had not read
 * yet: that one is taken in as on any read.
 */

/**
 * People from before moved in one cycle. A move is two of the account's 200
 * requests a minute (EZTEXTING-API.md, "Rate limit"): 25 every 30 seconds is
 * 100 a minute, with a page read or two - half the account's, so production's
 * texts and reads go on beside it.
 */
export const SWITCH_OVER_BATCH = 25;

/**
 * How long the switch-over passes over someone it moved from before (B56). The
 * contacts list lags behind a move: it listed a contact in the group it was just
 * moved out of for 45 s, and for over a minute, on the test account (2026-12-05;
 * EZTEXTING-API.md, "The list lags behind a move") - so the next cycles would
 * find the 25 just moved, move them again, and get no further. Ten minutes, to
 * spare; past it someone still listed is moved again - two requests, no text.
 */
export const MOVED_LATELY_MS = 10 * 60_000;

/** Whether a move made at `movedAt` - milliseconds, or never - is recent enough at `now` that the list may not show it yet. */
export function movedLately(movedAt: number | undefined, now: number): boolean {
  return movedAt !== undefined && now - movedAt < MOVED_LATELY_MS;
}

/**
 * The old poller's checkpoint as a time - `settings.ezt_poll_checkpoint`, an
 * ISO time it wrote. Null when there is none, or it is not a time.
 */
export function checkpointTime(value: string | null): Date | null {
  if (value === null) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * Whether a contact is from before: created at or before the old checkpoint -
 * the old poller read up to it, and took in a contact created exactly then. With
 * no checkpoint, everyone is: nothing tells a contact the old poller had not
 * read. A `createdAt` that is not a time is from before too - moved without a
 * text, never texted by mistake.
 */
export function fromBefore(createdAt: string, checkpoint: Date | null): boolean {
  if (checkpoint === null) return true;
  const at = Date.parse(createdAt);
  return Number.isNaN(at) || at <= checkpoint.getTime();
}
