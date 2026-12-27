import axios from 'axios';
import { api, viewerTimeZone } from './client';

/**
 * The agent workspace, the lead timeline and My Callbacks.
 *
 * Every type here mirrors a backend one; the file name beside each says which,
 * so a change on the server has an obvious counterpart here.
 */

/** Mirrors AnswerChip in backend/src/core/score-breakdown.ts. */
export interface AnswerChip {
  /** The question's order in the lead's flow. */
  question: number;
  /** 'q1', 'q1-a'. */
  key: string;
  heading: string;
  /** One chip per question answered, so there is always an answer. */
  answer: string;
  /** The choice's number - `1`, `2` or `3` - whatever the lead typed to pick it. */
  choice: string;
}

/** Mirrors BreakdownLine in backend/src/core/score-breakdown.ts. */
export interface BreakdownLine {
  code: string;
  label: string;
  /** For an answer, what was asked: "Requested info". */
  heading?: string;
  points: number;
}

/** Mirrors LeadDetail in backend/src/db/lead-detail.ts. */
/** A bucket the person arrived in (B30). */
export interface LeadBucket {
  key: string;
  name: string;
  current: boolean;
  held: boolean;
}

export interface LeadDetail {
  id: number;
  phone: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  source: string | null;
  receivedAt: string | null;
  conversation: {
    id: number;
    status: string;
    step: number | null;
    /** The question the lead is on or stopped at, as the screens say it: "Q2", "Q1-a". */
    question: string | null;
    score: number;
    tier: string | null;
    expiresAt: string | null;
    /** Set once an agent takes over - STATE-MACHINE.md 2b. */
    agentTookOverAt: string | null;
    /** When a phone call stopped the questions - the lead answered the robot's call, or rang us (2d). */
    phoneTookOverAt: string | null;
    /** Which flow the lead is in: 'antibiotics'. FLOWS.md. */
    flow: string | null;
    /** How the flow ended: completed, offers, wants_contact, declined - or null. */
    endOutcome: string | null;
  } | null;
  chips: AnswerChip[];
  breakdown: BreakdownLine[];
  /**
   * Every bucket the person arrived in (B30), the current one - their newest
   * conversation's - first, then newest arrival first. `held`: their newest
   * arrival there was held, as they were active in another bucket.
   */
  buckets: LeadBucket[];
  /** How many buckets there are: a screen names buckets only with more than one (`namesBuckets`). */
  bucketCount: number;
  claimedBy: { id: number; name: string; at: string } | null;
  /** Set while the lead is closed: who closed it, when, and why - null for one closed before that was asked (B04). */
  closed: { by: string | null; at: string; reason: CloseReason | null } | null;
  /**
   * The call back Seri booked, while open (A15): when, her one-line reason,
   * and whose it is - null while it is open to everyone.
   */
  aiCallback: { at: string; note: string | null; agentName: string | null } | null;
  flags: {
    /** A live dnc_list row: blocks every action, not just SMS. */
    dnc: boolean;
    needsReview: boolean;
    unread: boolean;
    expired: boolean;
    /** They rang us, nobody answered, and nobody has called or texted back. */
    missedCall: boolean;
    /** They said yes on the robot's call, nobody took it, and nobody has called or texted back (T22). */
    missedYes: boolean;
    /** A permission to be texted: a lead from EZ Texting has one, one who called us none (F03). */
    mayText: boolean;
  };
}

export async function getLead(id: number): Promise<LeadDetail> {
  const { data } = await api.get<{ lead: LeadDetail }>(`/leads/${id}`);
  return data.lead;
}

/** Mirrors TimelineKind in backend/src/db/timeline.ts. */
export type TimelineKind =
  | 'system'
  | 'sms'
  | 'inbound'
  | 'agent_sms'
  | 'call'
  | 'note'
  | 'callback'
  | 'disposition'
  /** From the activity log: a pick-up, a release, a moved callback - AUDIT.md. */
  | 'activity';

/**
 * Which way a call went - a call entry's `detail.direction`. Mirrors
 * `CallDirection` in backend/src/core/calls.ts: an agent called from the
 * browser, the lead called us, or the server placed it - an automated call
 * (T4, docs/AUTO-CALLS.md), which has an agent only once someone takes it.
 */
export type CallDirection = 'outbound' | 'inbound' | 'automated';

// Seri's part of a call, in a call entry's `detail.seri` and on a list customer's
// call (`db/seri-part.ts`, A19, F17) - SeriConversation.tsx shows it.

/** One line of hers or the lead's, as the server sends it (`db/seri-part.ts`, `seriPart`). */
export interface SeriTurn {
  who: 'lead' | 'seri';
  text: string;
}

/** A detail she heard (F13): the newest of its field, as the server sends it (`db/seri-part.ts`). */
export interface SeriHeard {
  field: 'first_name' | 'last_name' | 'email' | 'callback_number';
  value: string;
  /** Read back and confirmed (F12). */
  confirmed: boolean;
  /** Went into the record from this call (F15). */
  saved: boolean;
}

/** How her part ended - the action she ended with (`Handoff`, backend `ai/actions.ts`), or null. */
export interface SeriEnded {
  action: string;
  reason?: string;
  why?: string;
  /** A call back's time, ISO. */
  at?: string;
}

/** Her part of a call, as the server sends it (`seriPart`, `db/seri-part.ts`): her comeback and what she heard only when there are any. */
export interface SeriPart {
  turns: SeriTurn[];
  ended: SeriEnded | null;
  back?: { turns: SeriTurn[]; ended: SeriEnded | null };
  heard?: SeriHeard[];
}

export interface TimelineEntry {
  kind: TimelineKind;
  at: string;
  /** The agent, where one acted - by name; a call carries their id too, `detail.agentId`. Null where nobody did. */
  author: string | null;
  /** Free-form per kind - the screen knows what to read. */
  detail: Record<string, unknown>;
}

export async function getTimeline(id: number): Promise<TimelineEntry[]> {
  const { data } = await api.get<{ entries: TimelineEntry[] }>(`/leads/${id}/timeline`);
  return data.entries;
}

/** Clears has_unread_inbound. Idempotent; 204. */
export async function markRead(id: number): Promise<void> {
  await api.post(`/leads/${id}/read`);
}

/** Mirrors Note in backend/src/db/notes.ts - `author`, not an agent id. */
export interface Note {
  id: number;
  leadId: number;
  author: string;
  body: string;
  createdAt: string;
}

export async function addNote(id: number, body: string): Promise<Note> {
  const { data } = await api.post<{ note: Note }>(`/leads/${id}/notes`, { body });
  return data.note;
}

/** Mirrors core/dispositions.ts: the two an agent can record. */
export const DISPOSITIONS = ['closed', 'dnc'] as const;

export type Disposition = (typeof DISPOSITIONS)[number];

/**
 * Words for every value a timeline may hold - the two recorded now, and the
 * ones retired on 2026-09-28, which stay in old rows.
 */
export const DISPOSITION_LABEL: Record<string, string> = {
  closed: 'Closed',
  sold: 'Sold',
  interested: 'Interested',
  callback_set: 'Callback set',
  no_answer: 'No answer',
  voicemail: 'Voicemail',
  not_interested: 'Not interested',
  wrong_number: 'Wrong number',
  dnc: 'DNC',
};

/** Mirrors core/dispositions.ts: why a lead was closed, in the popup's order (B04). */
export const CLOSE_REASONS = ['sold', 'not_interested', 'wrong_number'] as const;

export type CloseReason = (typeof CLOSE_REASONS)[number];

export const CLOSE_REASON_LABEL: Record<CloseReason, string> = {
  sold: 'Sold',
  not_interested: 'Not interested',
  wrong_number: 'Wrong number',
};

/**
 * An outcome as every screen names it: "Closed · Sold", or "Closed" alone for
 * one saved before the reason was asked (B04). A word it does not know is
 * shown as it is.
 */
export function outcomeLabel(value: string, reason?: unknown): string {
  const label = DISPOSITION_LABEL[value] ?? value;
  if (typeof reason !== 'string' || !reason) return label;
  return `${label} · ${CLOSE_REASON_LABEL[reason as CloseReason] ?? reason}`;
}

export interface DispositionRow {
  id: number;
  leadId: number;
  agentId: number;
  agentName: string | null;
  value: Disposition;
  /** Why it was closed (B04); null on DNC. */
  reason: CloseReason | null;
  /** The conversation it was saved against: the lead's newest. */
  conversationId: number | null;
  createdAt: string;
  /** True when this disposition blocked the number. Only ever for `dnc`. */
  blockedNumber: boolean;
  /** Saving an outcome lets go of the lead - both values do. */
  released: boolean;
}

/**
 * `dnc` needs `confirmDnc: true` or the API refuses it - the block is lifted
 * only by a START from the lead, so a mis-click must not be able to set it.
 * `closed` carries why (B04); nothing else does.
 */
export async function setDisposition(
  id: number,
  value: Disposition,
  { confirmDnc = false, reason }: { confirmDnc?: boolean; reason?: CloseReason } = {}
): Promise<DispositionRow> {
  const { data } = await api.post<{ disposition: DispositionRow }>(`/leads/${id}/dispositions`, {
    value,
    ...(value === 'dnc' ? { confirmDnc } : {}),
    ...(value === 'closed' && reason ? { reason } : {}),
  });
  return data.disposition;
}

/** Mirrors Callback in backend/src/db/callbacks.ts. */
export interface Callback {
  id: number;
  leadId: number;
  /** Null only for one Seri booked that nobody has taken yet (A16). */
  agentId: number | null;
  agentName: string;
  scheduledAt: string;
  doneAt: string | null;
  /**
   * `missed_call`: booked by the system because the lead rang and this agent
   * did not pick up. `ai_booked`: Seri booked it on the automated call (A15).
   */
  reason: 'booked' | 'missed_call' | 'ai_booked';
  /** Seri's one-line reason, on one she booked (A15). */
  note: string | null;
}

/**
 * Mirrors CallbackListRow. The lead carries no id of its own - `leadId` on the
 * callback is the one to link with - and no score, only the tier.
 */
export interface CallbackRow extends Callback {
  lead: {
    phone: string;
    firstName: string | null;
    lastName: string | null;
    source: string | null;
    tier: string | null;
  };
  /** The most recent note on the lead, for the excerpt column. */
  latestNote: string | null;
  /** Who holds the lead right now, if anyone. */
  holder: { id: number; name: string } | null;
  /** A missed call's callback: how many calls it stands for, and when the latest was. */
  missedCalls: { count: number; lastAt: string } | null;
}

export type CallbackWhen = 'today' | 'upcoming' | 'overdue' | 'all';

export interface CallbackList {
  callbacks: CallbackRow[];
  /** Every tab's count, whichever tab was asked for. */
  counts: Record<string, number>;
}

export async function createCallback(
  id: number,
  scheduledAt: string,
  agentId?: number
): Promise<Callback> {
  const { data } = await api.post<{ callback: Callback }>(`/leads/${id}/callbacks`, {
    scheduledAt,
    ...(agentId ? { agentId } : {}),
  });
  return data.callback;
}

export async function listCallbacks(
  when: CallbackWhen = 'today',
  /** Another agent's id, or 'all' for everyone's - superadmin only. Omit for your own. */
  agentId?: number | 'all'
): Promise<CallbackList> {
  const params: Record<string, string | number> = { when, tz: viewerTimeZone() };
  if (agentId) params.agentId = agentId;
  const { data } = await api.get<CallbackList>('/callbacks', { params });
  return data;
}

export async function updateCallback(
  callbackId: number,
  changes: { scheduledAt?: string; done?: boolean }
): Promise<Callback> {
  const { data } = await api.patch<{ callback: Callback }>(`/callbacks/${callbackId}`, changes);
  return data.callback;
}

export interface AgentMessage {
  id: number;
  leadId: number;
  body: string;
  sentBy: number;
  agentName: string | null;
  eztMessageId: string | null;
  createdAt: string;
  /** True when this send is what stopped the automated questions. */
  tookOver: boolean;
}

/** One SMS segment. Longer costs a second segment on every send. */
export const SMS_LIMIT = 160;

export async function sendAgentSms(id: number, body: string): Promise<AgentMessage> {
  const { data } = await api.post<{ message: AgentMessage }>(`/leads/${id}/messages`, { body });
  return data.message;
}

/** A lead's name and email, as the agent holding it types them (E06, PAY-PER-CALL.md "Name and email"). */
export type LeadDetailsField = 'firstName' | 'lastName' | 'email';
export type LeadDetailsFaults = Partial<Record<LeadDetailsField, 'invalid' | 'too_long'>>;

/** Saves them - empty is none; every change is kept in the activity log. */
export async function saveLeadDetails(id: number, details: Record<LeadDetailsField, string>): Promise<void> {
  await api.post(`/leads/${id}/details`, details);
}

/** The faults of a 400 `invalid_details`, by field - or null for any other error. */
export function leadDetailsFaults(err: unknown): LeadDetailsFaults | null {
  if (!axios.isAxiosError(err) || err.response?.status !== 400) return null;
  const body = err.response.data as { error?: string; faults?: LeadDetailsFaults } | undefined;
  return body?.error === 'invalid_details' && body.faults ? body.faults : null;
}
