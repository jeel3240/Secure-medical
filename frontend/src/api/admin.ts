import { api, viewerTimeZone } from './client';

/**
 * The three read-only admin screens: Configuration, Overview and the DNC list.
 *
 * There are no writers here, deliberately - Jeel's decision of 2026-09-23 -
 * but a bucket's switches: Seri's (`setAiAgent`, Jeel 2026-11-24), its texts
 * and its calls (`setBucketTexts`, `setBucketCalls`, B32). Scoring, copy and
 * the DNC list are changed through a numbered migration and a PR, not from a
 * screen. `ADMIN.md` has the reasoning.
 */

/** Mirrors ConfiguredMessage in backend/src/db/admin-config.ts. */
export interface ConfiguredMessage {
  key: string;
  /** What the page calls it: "Question 1", "After Q1 · Yes". */
  name: string;
  /** When a lead gets it. */
  when: string;
  body: string;
  length: number;
  /** Longest this can be once a name is substituted - what decides the segments. */
  worstCaseLength: number;
  segments: number;
  costsExtraSegment: boolean;
  personalised: boolean;
}

export interface AdminConfig {
  /** The bucket shown - what every per-bucket part is (B31). */
  bucket: { key: string; name: string };
  /** Every bucket, oldest first: the picker's choices, shown with more than one. */
  buckets: { key: string; name: string }[];
  messages: ConfiguredMessage[];
  scoring: {
    awards: { code: string; label: string | null; points: number }[];
    questions: {
      question: number;
      key: string;
      /** What the screens call the question itself: 'Q3', 'Q1-a'. */
      short: string;
      /** What the screens call its answer: 'Next step'. */
      heading: string;
      choices: { choice: string; label: string | null; points: number }[];
    }[];
    maxScore: number;
  };
  /** The flow new leads get - what this page describes. */
  flow: { key: string; name: string } | null;
  tiers: { name: string; minScore: number; maxScore: number }[];
  settings: { expiryDays: number; maxInvalidBeforeReview: number; segmentLimit: number };
  /** The longest first name on file, which drives worstCaseLength. */
  longestFirstName: string;
  /** No name on file is longer than "there", the word used when a lead has none. */
  longestNameIsFallback: boolean;
  /** The bucket's own call lines - stop, the notice, hold, busy, the voicemail - said on any of its calls (B31). */
  callLines: { voice: string; lines: CallLine[] };
  callSettings: CallSettings;
  /**
   * Seri's switch as stored - the shown bucket's (B35) - whether her key is set
   * on the server (Jeel, 2026-11-24), and whether the bucket has a knowledge pack
   * for her. Mirrors backend/src/db/admin-config.ts.
   */
  aiAgent: { bucket: { key: string; name: string }; on: boolean; keySet: boolean; packed: boolean };
  /**
   * The shown bucket's texts switch (B26) as stored, its EZ Texting main group's
   * name - null until set - whether that group is missing on the account, and
   * whether this server sends texts at all (`EZT_SEND_GROUP`). B32.
   */
  texts: { on: boolean; group: string | null; groupMissing: boolean; sending: boolean };
  /** The shown bucket's calls switch (B34) as stored. B32. */
  calls: { on: boolean };
}

/** One thing the robot says - mirrors CallLine in backend/src/db/admin-config.ts. */
export interface CallLine {
  key: string;
  /** "Q1 · Offer", "After Q1 · Yes", "Busy". */
  name: string;
  /** When it is said: "When the lead picks up", "Then Q2". */
  when: string;
  /** As written: `{callback_number}` and `{place}` are filled in on the call. */
  body: string;
  /** The key that picks it - a choice, and stop. */
  press: string | null;
  /** What may be said for it. */
  words: string[];
}

/** Mirrors CallSettings in backend/src/db/admin-config.ts: as the robot reads them. */
export interface CallSettings {
  on: boolean;
  /** Minutes after midnight, in `timeZone`. */
  startMinute: number;
  endMinute: number;
  timeZone: string;
  days: string[];
  waitMinutes: number;
  ringSeconds: number;
  offerRingSeconds: number;
  holdMaxMinutes: number;
  callsPerPerson: number;
  callbackNumber: string | null;
}

/** Admin > Configuration for the bucket `bucket` - the first when not given (B31). */
export async function getConfig(bucket?: string): Promise<AdminConfig> {
  const { data } = await api.get<AdminConfig>('/admin/config', { params: bucket ? { bucket } : undefined });
  return data;
}

/**
 * Switches Seri on or off for a bucket (B35) - its next robot call follows it.
 * Superadmin only; on is refused without her key (`no_key`), or for a bucket with
 * no knowledge pack (`no_pack`).
 */
export async function setAiAgent(bucketKey: string, on: boolean): Promise<{ on: boolean; changed: boolean }> {
  return switchBucket(bucketKey, 'ai-agent', on);
}

/**
 * Switches a bucket's texts on or off (B26, B32) - the worker's next read follows
 * it. Superadmin only; on is refused until its EZ Texting group is set
 * (`no_group`).
 */
export async function setBucketTexts(bucketKey: string, on: boolean): Promise<{ on: boolean; changed: boolean }> {
  return switchBucket(bucketKey, 'texts', on);
}

/**
 * Switches a bucket's calls on or off (B34, B32) - the dialler's next look
 * follows it. Superadmin only; on is refused for a bucket with no knowledge pack
 * (`no_pack`): every call is Seri's.
 */
export async function setBucketCalls(bucketKey: string, on: boolean): Promise<{ on: boolean; changed: boolean }> {
  return switchBucket(bucketKey, 'calls', on);
}

async function switchBucket(bucketKey: string, which: 'ai-agent' | 'texts' | 'calls', on: boolean): Promise<{ on: boolean; changed: boolean }> {
  const { data } = await api.post<{ on: boolean; changed: boolean }>(`/admin/config/buckets/${encodeURIComponent(bucketKey)}/${which}`, { on });
  return data;
}

export type OverviewPeriod = 'today' | '7d' | '30d';

/** Mirrors Overview in backend/src/db/admin-overview.ts. */
export interface Overview {
  period: OverviewPeriod;
  since: string;
  kpis: {
    leadsReceived: number;
    /** Leads whose first reply came in the period. */
    responded: number;
    /** Leads who finished their flow's questions in the period, whichever way it ended. */
    completed: number;
    /** Leads closed in the period - leads, not presses. */
    closed: number;
    /** Of those, sold (B05): closed with the reason Sold, or the retired Sold. */
    sold: number;
  };
  agents: {
    agentId: number;
    name: string;
    /** Open callbacks due by the end of today, overdue included. */
    callbacksDue: number;
    holding: number;
    closed: number;
    /** Leads they closed as sold in the period (B05). */
    sold: number;
    lastActiveAt: string | null;
  }[];
  activity: {
    kind: 'disposition' | 'note' | 'callback' | 'agent_sms';
    at: string;
    agentName: string | null;
    leadId: number;
    leadName: string;
    detail: Record<string, unknown>;
  }[];
}

export async function getOverview(period: OverviewPeriod): Promise<Overview> {
  const { data } = await api.get<Overview>('/admin/overview', { params: { period, tz: viewerTimeZone() } });
  return data;
}

/** Mirrors DncRow in backend/src/db/admin-dnc.ts. */
export interface DncRow {
  phone: string;
  reason: string;
  addedAt: string;
  releasedAt: string | null;
  releasedReason: string | null;
  /** The live state, which is what the screen colours on. */
  blocked: boolean;
  /** Null when we hold no lead for the number, which the table allows. */
  lead: { id: number; name: string } | null;
}

export interface DncResult {
  rows: DncRow[];
  total: number;
  page: number;
  limit: number;
  counts: { all: number; blocked: number; released: number };
}

export type DncState = 'all' | 'blocked' | 'released';

export async function getDnc(query: { q?: string; page?: number; state?: DncState } = {}): Promise<DncResult> {
  const params: Record<string, string | number> = {};
  if (query.q) params.q = query.q;
  if (query.page && query.page > 1) params.page = query.page;
  if (query.state && query.state !== 'all') params.state = query.state;

  const { data } = await api.get<DncResult>('/admin/dnc', { params });
  return data;
}

/** Mirrors Health in backend/src/db/health.ts. */
export interface Health {
  status: 'ok' | 'degraded';
  checkedAt: string;
  checks: {
    name: string;
    /** `info` has no verdict - Incoming replies. Mirrors CheckStatus in db/health.ts. */
    status: 'ok' | 'degraded' | 'info';
    message: string | null;
    detail: Record<string, unknown>;
  }[];
}

export async function getHealth(): Promise<Health> {
  const { data } = await api.get<Health>('/admin/health');
  return data;
}
