/**
 * The status an agent sees against a lead in the queue.
 *
 * Pure: the caller passes the facts, this decides. Statuses are computed,
 * never stored, so they stay true as conversations advance - QUEUE.md, "The tag".
 *
 * The shape is structured rather than a finished string: the API returns what
 * is true, the screen decides how to word it ("Working – Michael"). That
 * keeps wording changes out of the backend.
 *
 * **Few, and most rows have none** - Jeel, 2026-09-28. The queue once
 * also said New, Attempted 2x and Callback 3:00 PM. That history belongs to the
 * agent working the lead - their callbacks are on My Callbacks, every call is
 * in the lead's timeline - and on the home page it made every row say
 * something, so nothing stood out. What is left answers the two questions an
 * agent scanning the queue actually has: is somebody already on this, and why
 * is it here? A lead with no status is simply waiting to be picked up.
 *
 * **Callback came back, naming whose it is - Jeel, 2026-09-29.** A lead
 * waiting on a callback sat in the queue saying nothing, so another agent could
 * pick it up and call first, not knowing Maya had promised to at 8:13. It now
 * says "Callback – Maya Chen · 8:13 PM": whose call it is, answering the same
 * question as Working - is somebody already on this?
 */

import type { ConversationStatus } from './state-machine';

/**
 * `working` was `in_progress` until 2026-09-28: the screen says "Working –
 * name", and one state with two names was one more thing to translate.
 */
export type QueueTagKind = 'working' | 'missed_call' | 'inbound_reply' | 'callback' | 'wants_call' | 'two_buckets' | 'needs_review';

export interface QueueTag {
  kind: QueueTagKind;
  /**
   * `working`: who holds it - the id to compare with, the name to show.
   * `callback`: whose callback it is - absent for one Seri booked that nobody
   * has taken yet (A16).
   */
  agentId?: number;
  agentName?: string;
  /** `callback`: when it is due, ISO. `wants_call`: the time they gave Seri on a call to us (F16). */
  at?: string;
  /**
   * `callback`: a call back Seri booked whose time has come - shown bold, first in
   * the queue (A16). `wants_call`: the time they gave her has come (F16).
   */
  due?: true;
}

export interface QueueFacts {
  conversationStatus: ConversationStatus;
  /** The active agent holding the lead, if any. */
  holder: { id: number; name: string } | null;
  hasUnreadInbound: boolean;
  /** The lead rang us, nobody answered, and nobody has called or texted back since. */
  missedCall?: boolean;
  /**
   * The lead said yes on the robot's call, nobody took it, and nobody has
   * called or texted back since - T22, `MISSED_YES_SQL`.
   */
  missedYes?: boolean;
  /**
   * The earliest callback not yet done, if any. No agent: one Seri booked that
   * nobody has taken yet (A16).
   */
  nextCallback?: { agentId: number | null; agentName: string | null; at: string } | null;
  /** A call back Seri booked whose time has come, the earliest - A16. */
  dueCallback?: { agentId: number | null; agentName: string | null; at: string } | null;
  /** The lead asked to hear from a rep - the flow ended `wants_contact`. */
  wantsContact?: boolean;
  /**
   * Held for a second bucket and nobody has picked them up since - B28,
   * `TWO_BUCKETS_SQL`.
   */
  twoBuckets?: boolean;
  /**
   * The call back Seri booked on a call to us nobody took, the earliest open -
   * F16, `calledUsCallback`: the time they gave, and whether it has come.
   */
  wantsCall?: { at: string; due: boolean } | null;
}

/**
 * Only one status is shown per row, so the order here is the order of urgency:
 *
 * 1. someone already has it - nobody else should call;
 * 2. the lead rang us and nobody answered - they want to talk now, which
 *    outranks a text waiting to be read (2026-10-01). When they gave Seri a
 *    time on that call or a later one, "Wants a call · Tue 10 AM" instead: the
 *    words of 3, with the time (F16, Jeel 2026-12-26: "write clear tag they
 *    want call") - bold once the time has come, when it is first;
 * 3. the lead said yes on the robot's call and nobody took it - they too
 *    want to talk now, and were told an agent would call back (T22). "Wants a
 *    call", the words of 7: it is what both leads asked for;
 * 4. a call back Seri booked has come due - the lead was promised a person's
 *    call at that time (A16). A callback, shown as one, but bold and first;
 * 5. the lead has texted and nobody has read it;
 * 6. an agent has promised to call - it is theirs;
 * 7. the lead asked to hear from a rep - why a low-scoring lead is here at
 *    all (2026-10-05, docs/FLOWS.md);
 * 8. they arrived in a second bucket while active in their first, so nothing
 *    was sent for it and a person must look - "Needs review · 2 buckets" (B28,
 *    BUCKETS.md decision 1). A review, above one of replies: often partway
 *    through the first bucket's questions, it is why the person is here at all;
 * 9. their replies could not be understood, so a person must read them.
 *
 * Otherwise `null`: nothing to say, the lead is waiting.
 */
export function queueTag(facts: QueueFacts): QueueTag | null {
  if (facts.holder) {
    return { kind: 'working', agentId: facts.holder.id, agentName: facts.holder.name };
  }

  if (facts.missedCall && facts.wantsCall) {
    return { kind: 'wants_call', at: facts.wantsCall.at, ...(facts.wantsCall.due ? { due: true as const } : {}) };
  }

  if (facts.missedCall) {
    return { kind: 'missed_call' };
  }

  if (facts.missedYes) {
    return { kind: 'wants_call' };
  }

  if (facts.dueCallback) {
    return { ...callbackTag(facts.dueCallback), due: true };
  }

  if (facts.hasUnreadInbound) {
    return { kind: 'inbound_reply' };
  }

  if (facts.nextCallback) {
    return callbackTag(facts.nextCallback);
  }

  if (facts.wantsContact) {
    return { kind: 'wants_call' };
  }

  if (facts.twoBuckets) {
    return { kind: 'two_buckets' };
  }

  if (facts.conversationStatus === 'review') {
    return { kind: 'needs_review' };
  }

  return null;
}

/** A callback as a tag: when, and whose - nobody's yet for one Seri booked (A16). */
function callbackTag(callback: { agentId: number | null; agentName: string | null; at: string }): QueueTag {
  return callback.agentId === null
    ? { kind: 'callback', at: callback.at }
    : { kind: 'callback', agentId: callback.agentId, agentName: callback.agentName ?? 'Another agent', at: callback.at };
}
