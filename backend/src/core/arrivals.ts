/**
 * Who an arrival is - B22, docs/BUCKETS.md: what happens when a person arrives
 * in a bucket. Pure: B23 gathers the facts, in the transaction that takes the
 * person in, and acts on the decision; every rule is here, proved by unit tests
 * (`arrivals.test.ts`), not spread over SQL.
 *
 * The rules, first that holds wins:
 *
 *   1. **Blocked** - the number blocked now, the contact opted out in EZ
 *      Texting, or the person's newest conversation suppressed: a suppressed
 *      number gets nothing, ever (STATE-MACHINE.md, "A number that comes back").
 *      A new person is saved, with a suppressed conversation, as the poller
 *      always has; someone known gets the arrival only. Either way the number is
 *      blocked when the contact opted out and no live block exists.
 *   2. **Wrong number** - their newest Closed, still in force, is a wrong number:
 *      `reason = 'wrong_number'`, or the retired value `wrong_number` (decision
 *      5). The phone is not that person: the arrival only.
 *   3. **Mid-flow** - their open conversation is this bucket's and not past its
 *      expiry: already answering its questions.
 *   4. **Active** (decision 2) - another bucket's questions open and not past
 *      expiry, an agent holding them, an open callback, or a conversation in
 *      review: nothing sent for this bucket. Active in another bucket - `held`,
 *      the **Needs review · 2 buckets** tag (B28). Active in this one - the
 *      agent, the callback or the review is this bucket's, its conversation their
 *      newest: `mid_flow`, as rule 3 - a re-delivery to a bucket already in hand,
 *      which makes them neither new nor two buckets (`MAKES_NEW`, db/arrivals.ts).
 *   5. **Started** - a new conversation in this bucket, its first question sent.
 *      A new person; or someone known whose buckets are finished or expired,
 *      closed as Sold, Not interested or with no reason (decision 5), or whose
 *      open conversation is past its expiry - expired first.
 *
 * Someone known who is held, blocked, a wrong number or mid-flow never gets a
 * conversation row: the reply flow and the screens read the newest
 * conversation, and a placeholder would capture the first bucket's replies.
 */

import type { CloseReason } from './dispositions';

/**
 * What taking a person in did - the check `bucket_arrivals_result_known`
 * (migration 028), and the arrival's `result`.
 */
export const ARRIVAL_RESULTS = ['started', 'held', 'blocked', 'wrong_number', 'mid_flow'] as const;
export type ArrivalResult = (typeof ARRIVAL_RESULTS)[number];

/** What B23 knows of the person as they arrive in a bucket - "here" is that bucket. */
export interface ArrivalFacts {
  /** No lead holds the phone yet. */
  newPerson: boolean;
  /** The number has a live block (`dnc_list`, not released). */
  blocked: boolean;
  /** EZ Texting says the contact opted out (`optOut`). */
  optedOut: boolean;
  /** Their newest conversation: whether it is this bucket's, and whether it is suppressed. Null for none. */
  newest: { here: boolean; suppressed: boolean } | null;
  /** Their open conversation - at most one (`one_open_conversation_per_lead`): this bucket's or another's, and past its expiry or not. */
  open: { here: boolean; pastExpiry: boolean } | null;
  /** A conversation of theirs in review - two unclear replies - this bucket's or another's. */
  review: { here: boolean } | null;
  /** An active agent holds them (`leads.assigned_to`). */
  agentHolds: boolean;
  /** They have an open callback. */
  openCallback: boolean;
  /**
   * Their newest disposition: its value, why it was Closed, and whether it is
   * still in force - saved against the conversation that is still their newest
   * (B19, `CLOSED_SQL`). Null for none.
   */
  disposition: { value: string; reason: CloseReason | null; inForce: boolean } | null;
}

/** What to do with the arrival - B23 does it, in one transaction. */
export interface ArrivalDecision {
  result: ArrivalResult;
  /** Save the lead: a new person only. */
  createLead: boolean;
  /** The conversation to start in this bucket: `open`, its first question sent; `suppressed`, a new blocked person's, nothing sent; or none. */
  conversation: 'open' | 'suppressed' | null;
  /** Expire their open conversation first: open, but past its expiry. */
  expireOpen: boolean;
  /** Block the number: the contact opted out in EZ Texting, and no live block exists. */
  blockNumber: boolean;
}

/** Their newest Closed, still in force, says the phone is not that person - the reason, or the retired value. */
function closedAsWrongNumber(disposition: ArrivalFacts['disposition']): boolean {
  if (!disposition?.inForce) return false;
  return disposition.value === 'wrong_number' || (disposition.value === 'closed' && disposition.reason === 'wrong_number');
}

export function decideArrival(f: ArrivalFacts): ArrivalDecision {
  const nothing = { createLead: false, conversation: null, expireOpen: false, blockNumber: false } as const;

  // 1. Blocked: nothing sent, ever.
  if (f.blocked || f.optedOut || f.newest?.suppressed) {
    const blockNumber = f.optedOut && !f.blocked;
    if (f.newPerson) return { result: 'blocked', createLead: true, conversation: 'suppressed', expireOpen: false, blockNumber };
    return { ...nothing, result: 'blocked', blockNumber };
  }
  // A new person has nothing else to look at: started.
  if (f.newPerson) return { result: 'started', createLead: true, conversation: 'open', expireOpen: false, blockNumber: false };

  // 2. A wrong number: the phone is not that person.
  if (closedAsWrongNumber(f.disposition)) return { ...nothing, result: 'wrong_number' };

  // 3. Already answering this bucket's questions. An open conversation past its expiry counts as expired.
  const openLive = f.open !== null && !f.open.pastExpiry;
  if (openLive && f.open?.here) return { ...nothing, result: 'mid_flow' };

  // 4. Active: in another bucket - held; in this one - mid-flow. An agent and a
  // callback are the person's, so theirs is the bucket of their newest conversation.
  const personBusy = f.agentHolds || f.openCallback;
  const newestHere = f.newest?.here ?? false;
  const activeElsewhere = openLive || (f.review !== null && !f.review.here) || (personBusy && !newestHere);
  if (activeElsewhere) return { ...nothing, result: 'held' };
  if (f.review?.here || personBusy) return { ...nothing, result: 'mid_flow' };

  // 5. Started - an open conversation past its expiry expired first.
  return { result: 'started', createLead: false, conversation: 'open', expireOpen: f.open !== null, blockNumber: false };
}
