import { api } from './client';

/** Mirrors LeadStatus in backend/src/db/leads.ts. */
export type LeadStatus =
  | 'awaiting_reply'
  | 'answering'
  | 'ready'
  /** Asked for special offers only: not a call to make. */
  | 'offers'
  /** Wants neither offers nor a rep. */
  | 'declined'
  | 'working'
  | 'closed'
  | 'needs_review'
  | 'opted_out'
  | 'expired';

export interface AdminLead {
  id: number;
  phone: string;
  firstName: string | null;
  lastName: string | null;
  source: string | null;
  receivedAt: string | null;
  status: LeadStatus | null;
  /**
   * The question the lead is on now or stopped at, as the server names it -
   * "Q2", "Q1-a" - or `done` once the questions are finished.
   */
  step: string | null;
  score: number | null;
  tier: string | null;
  lastActivityAt: string | null;
  lastActivityDirection: 'inbound' | 'outbound' | null;
  /**
   * The robot's call (T23): how its script ended, `calling` while it has no
   * result, `unknown` when it has none an hour on. Null when it never called.
   * Mirrors `LeadCall` in backend/src/db/leads.ts.
   */
  call: string | null;
  /** The bucket of the lead's newest conversation (B29); null for a lead with none. */
  bucket: AdminLeadBucket | null;
}

/** A bucket as Admin > Leads names it - AdminLeadBucket in backend/src/db/leads.ts. */
export interface AdminLeadBucket {
  key: string;
  name: string;
}

export interface AdminLeadsResponse {
  leads: AdminLead[];
  total: number;
  counts: Record<string, number>;
  page: number;
  pageSize: number;
  sources: string[];
  /** Every bucket, in the order they were made - the Bucket filter's choices (B29). */
  buckets: AdminLeadBucket[];
  poll: { at: string | null; intervalSeconds: number };
}

export interface AdminLeadsQuery {
  status?: string;
  source?: string[];
  since?: string;
  /** '' or absent: every lead. `none`: not called. */
  call?: string;
  /** Bucket keys (B29). */
  bucket?: string[];
  q?: string;
  page?: number;
}

export async function listAdminLeads(query: AdminLeadsQuery): Promise<AdminLeadsResponse> {
  const params: Record<string, string | number> = {};
  if (query.status && query.status !== 'all') params.status = query.status;
  if (query.source?.length) params.source = query.source.join(',');
  if (query.since && query.since !== 'all') params.since = query.since;
  if (query.call) params.call = query.call;
  if (query.bucket?.length) params.bucket = query.bucket.join(',');
  if (query.q) params.q = query.q;
  if (query.page && query.page > 1) params.page = query.page;

  const { data } = await api.get<AdminLeadsResponse>('/admin/leads', { params });
  return data;
}

/** Mirrors QueueTag in backend/src/core/queue-tags.ts. */
export type QueueTagKind = 'working' | 'missed_call' | 'inbound_reply' | 'callback' | 'wants_call' | 'two_buckets' | 'needs_review';

export interface QueueTag {
  kind: QueueTagKind;
  /** `working`: who holds it - the id to match on. */
  agentId?: number;
  /** `working`: who holds it - the name to show. `callback`: whose it is - absent for one Seri booked that nobody has taken. */
  agentName?: string;
  /** `callback`: when it is due, ISO. `wants_call`: the time they gave Seri on a call to us (F16). */
  at?: string;
  /** `callback`: one Seri booked whose time has come - bold, first in the queue (A16). `wants_call`: their time has come (F16). */
  due?: true;
}

/** A bucket, as the queue names it - QueueBucketName in backend/src/db/queue.ts. */
export interface QueueBucketName {
  key: string;
  name: string;
}

/** Mirrors QueueRow in backend/src/db/queue.ts. */
export interface QueueLead {
  id: number;
  phone: string;
  firstName: string | null;
  lastName: string | null;
  source: string | null;
  /** The bucket of the lead's newest conversation (B27). */
  bucket: QueueBucketName;
  receivedAt: string | null;
  score: number;
  tier: string | null;
  /**
   * What the lead answered, in their flow's order - as many as it asked and
   * they answered. The word is the one saved with the answer. FLOWS.md.
   */
  answers: { key: string; heading: string; label: string }[];
  /** `called_in`: someone we did not know who rang us, never asked anything (PAY-PER-CALL.md). */
  conversationStatus: 'open' | 'completed' | 'review' | 'expired' | 'suppressed' | 'called_in';
  /** `null` when there is nothing to say: the lead is waiting to be picked up. */
  tag: QueueTag | null;
}

/**
 * A call-list customer whose call back nobody took, on the Queue page's Missed
 * calls card (E10) - mirrors `MissedListCall` in backend/src/db/missed-list-calls.ts.
 */
export interface MissedListCall {
  listCustomerId: number;
  firstName: string | null;
  phone: string | null;
  listId: number;
  listName: string;
  /** When they last rang and nobody took it - or, with only a call back, the call it was booked on. */
  calledAt: string;
  /** Their call backs nobody took since anyone got back to them; 0 with only a call back. */
  calls: number;
  /** Seri's call back, open: the time they gave (F16). */
  callbackAt: string | null;
  /** Its time has come: first on the card. */
  due: boolean;
}

export interface QueueResponse {
  leads: QueueLead[];
  /** Per tier plus `all`, ignoring the tier filter, so the pills keep their numbers. */
  counts: Record<string, number>;
  sources: string[];
  /** Every bucket, each with how many are queued in it, ignoring the bucket filter (B27). */
  buckets: (QueueBucketName & { n: number })[];
  total: number;
  limit: number;
  /** The Missed calls card, whatever the filters (E10). */
  missedListCalls: MissedListCall[];
}

export interface QueueQuery {
  tier?: string[];
  source?: string[];
  /** Bucket keys (B27). */
  bucket?: string[];
  since?: string;
  q?: string;
}

export async function listQueue(query: QueueQuery = {}): Promise<QueueResponse> {
  const params: Record<string, string> = {};
  if (query.tier?.length) params.tier = query.tier.join(',');
  if (query.source?.length) params.source = query.source.join(',');
  if (query.bucket?.length) params.bucket = query.bucket.join(',');
  if (query.since && query.since !== 'all') params.since = query.since;
  if (query.q) params.q = query.q;

  const { data } = await api.get<QueueResponse>('/leads', { params });
  return data;
}

/**
 * Claims a lead for the signed-in agent.
 *
 * Throws on 409 `already_claimed`, which is not an error in the usual sense -
 * someone was simply first. The caller reads `toApiError(err).code` and shows
 * the holder's name from the message.
 */
export async function claimLead(id: number): Promise<void> {
  await api.post(`/leads/${id}/claim`);
}

/** Releases your own claim. A superadmin may release anyone's. */
export async function releaseLead(id: number): Promise<void> {
  await api.post(`/leads/${id}/release`);
}
