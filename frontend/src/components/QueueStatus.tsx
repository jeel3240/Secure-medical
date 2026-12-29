import type { QueueTag } from '../api/leads';
import { formatDateTime, formatDayAndHour, formatTime } from '../lib/format';
import { StatusIcon, type StatusIconName } from './StatusIcon';

/**
 * The queue's STATUS column: an icon and the words.
 *
 * The backend decides *which* status a lead gets - `core/queue-tags.ts`, and
 * `QUEUE.md` says which one wins when several apply. This file only turns that
 * decision into words and an icon.
 *
 * Few exist - Jeel, 2026-09-28. New and Attempted 2x are gone (Callback came
 * back the next day, below): that history is the working agent's to remember, on My Callbacks
 * and the lead's timeline, and on the home page it gave every row something to
 * say, so nothing stood out. A lead with no status gets a hyphen from the queue
 * page, like any other empty cell.
 *
 * **An icon per status, not a dot** - Jeel's mockup, the same day. A dot said
 * only "something"; the icon says what: a half-filled circle for a lead
 * someone is partway through, a message bubble for a text from the lead, a
 * warning triangle for replies a person must read. Drawn in the text colour,
 * so a locked row greys its icon with its words.
 *
 * Inbound reply is also bold, because a lead has written to us and nobody has
 * read it.
 *
 * **Wants a call - 2026-10-05.** The lead said No to the first question and
 * then asked to hear from a rep. It says why a low-scoring lead is in the queue.
 * Since T22 also a "yes" on the robot's call that nobody took - the server
 * ranks that one higher, and the queue puts it first.
 *
 * **Wants a call · Tue 10 AM - F16, Jeel 2026-12-26** ("write clear tag they want
 * call"): they rang, nobody took it, and they gave Seri a time. Bold once it has
 * come, when the row is first.
 *
 * **Missed call - 2026-10-01.** The lead rang our number and nobody picked up.
 * Bold for the same reason, and it stays until someone calls or texts back.
 *
 * **Callback is back - Jeel, 2026-09-29**, naming whose it is: "Callback –
 * Maya Chen · 8:13 PM", with the date as well when it is not today. Without it
 * another agent could pick the lead up and call first.
 *
 * **One Seri booked - A16** reads "Callback · 3:00 PM" while it is nobody's:
 * the first agent to pick the lead up takes it. Once its time has come it is
 * bold and the row is first in the queue - the lead was promised a call then.
 *
 * **Needs review · 2 buckets - B28.** The person arrived in a second bucket
 * while active in their first, so nothing was sent for it; it clears once an
 * agent picks them up. A review, so the review's triangle - one picture for one
 * state (`StatusIcon.tsx`). Which buckets is on the lead page (B30).
 */

/** 8:13 PM today, Sep 30, 8:13 PM otherwise. */
function when(iso: string): string {
  const at = new Date(iso);
  return at.toDateString() === new Date().toDateString() ? formatTime(at) : formatDateTime(at);
}

export function tagText(tag: QueueTag): string {
  switch (tag.kind) {
    case 'working':
      // Naming the holder is what stops two agents racing for the same lead.
      // "Working", not "In progress" - Jeel, 2026-09-28: the same word as
      // Admin > Leads. The API's `kind` was renamed to match the same day.
      return tag.agentName ? `Working – ${tag.agentName}` : 'Working';
    case 'missed_call':
      return 'Missed call';
    case 'inbound_reply':
      return 'Inbound reply';
    case 'callback': {
      const at = tag.at ? ` · ${when(tag.at)}` : '';
      return tag.agentName ? `Callback – ${tag.agentName}${at}` : `Callback${at}`;
    }
    case 'wants_call':
      return tag.at ? `Wants a call · ${formatDayAndHour(new Date(tag.at))}` : 'Wants a call';
    case 'two_buckets':
      return 'Needs review · 2 buckets';
    case 'needs_review':
      return 'Needs review';
  }
}

/** The shared icon for each status - `StatusIcon.tsx`. */
const ICON: Record<QueueTag['kind'], StatusIconName> = {
  working: 'half',
  missed_call: 'missed',
  inbound_reply: 'inbound',
  callback: 'clock',
  wants_call: 'phone',
  two_buckets: 'warning',
  needs_review: 'warning',
};

/** The lead reached out and nobody has answered them yet: these are bold. */
const WAITING_ON_US = new Set<QueueTag['kind']>(['inbound_reply', 'missed_call']);

export function QueueStatus({ tag }: { tag: QueueTag }) {
  // A due call back Seri booked is waiting on us as much as a missed call is.
  const strong = WAITING_ON_US.has(tag.kind) || tag.due === true;
  return (
    <span className={`status${strong ? ' status--strong' : ''}`}>
      <StatusIcon name={ICON[tag.kind]} />
      {tagText(tag)}
    </span>
  );
}
