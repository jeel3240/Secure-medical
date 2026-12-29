/**
 * Whether Seri can take calls, asked before the robot places any - A17,
 * docs/AI-AGENT.md section 6 - per bucket since B41.
 *
 * Each lead gets one robot call, so a call that reaches a broken Seri spends
 * it on a goodbye at best. Before a look that would place calls, for
 * each bucket the robot may place a call of hers for - a knowledge pack and her
 * key, whatever its calls switch, as her next-day calls go either way (F48;
 * `seriBucketIds`, settings.ts):
 *
 * - **Its last three calls of hers did not all fall back** (`fallbackStreak`).
 *   Three in a row, the latest started within the pause - 15 minutes, as the
 *   robot pauses when Twilio refuses (T28) - and none of that bucket's leads is
 *   called; then OpenAI is checked again, and its next call tells. Each further
 *   fallback starts the pause again. A bucket's own: a pack that sends her wrong
 *   in one bucket holds back that bucket alone (B41).
 * - **OpenAI answers** - a one-word request to each of her two models, speak's
 *   and understand's, together (`openAiProbe`, since A30), at most once a
 *   minute (`cachedProbe`), and only for buckets not already paused. An error, a
 *   refused key or no answer in 5 seconds is down: every bucket of hers is held
 *   back, as OpenAI is the same for all, and it is asked again a minute on.
 *
 * A bucket she is off for - or every bucket, without her key - none of this is
 * asked for: none of its leads is called anyway. The worker wires it (`worker/index.ts`).
 */

import OpenAI from 'openai';
import type { Db } from '../db/flows';
import { SERI_MODEL, UNDERSTAND_EFFORT, UNDERSTAND_MODEL } from './model';
import { plainError } from './openai';
import { callBucketIdSql } from '../db/buckets';
import { onWithKey } from './settings';

/**
 * A bucket whose calls are held back for Seri: OpenAI did not answer, or
 * refused - `openai_down` - or its last three calls of hers all fell back, the
 * latest within the pause - `ai_fallbacks` (B41). The names the robot's stops
 * had when they stopped every call (A17).
 */
export interface SeriHold {
  bucketId: number;
  why: 'openai_down' | 'ai_fallbacks';
}

/** What the robot is told before it places calls. */
export interface SeriReadiness {
  /** The buckets held back, by id - none when she is ready, or off, everywhere. */
  held: SeriHold[];
  /** OpenAI's failure when it was down: its status and code, never its message (`plainError`). */
  err: string | null;
}

/** How long a check of OpenAI is trusted. */
export const PROBE_CACHE_MS = 60_000;
/** How long the check waits for OpenAI's answer. */
export const PROBE_TIMEOUT_MS = 5_000;
/** How many fallbacks in a row pause the robot. */
export const FALLBACK_STREAK = 3;

export type Probe = { ok: true } | { ok: false; err: string };

/**
 * The smallest requests that prove what a call needs: both her models - speak's
 * and the understand step's (A30) - answering, for this key; no retries.
 */
export function openAiProbe(apiKey: string): () => Promise<Probe> {
  let client: OpenAI | null = null;
  return async () => {
    client ??= new OpenAI({ apiKey, timeout: PROBE_TIMEOUT_MS, maxRetries: 0 });
    try {
      // Both models a reply needs since A30: the understand step's and speak's, asked together.
      await Promise.all([
        client.chat.completions.create({ model: SERI_MODEL, messages: [{ role: 'user', content: 'Say OK.' }], max_completion_tokens: 1 }),
        client.chat.completions.create({
          model: UNDERSTAND_MODEL,
          reasoning_effort: UNDERSTAND_EFFORT,
          messages: [{ role: 'user', content: 'Say OK.' }],
          max_completion_tokens: 16,
        }),
      ]);
      return { ok: true };
    } catch (err) {
      const plain = plainError(err);
      return { ok: false, err: plain instanceof Error ? plain.message : 'OpenAI failed' };
    }
  };
}

/**
 * A probe asked at most once per `ttlMs`, its answer - up or down - kept in
 * between. Two looks at once share one request. A probe that throws is down.
 */
export function cachedProbe(probe: () => Promise<Probe>, opts: { ttlMs?: number; now?: () => number } = {}): () => Promise<Probe> {
  const ttl = opts.ttlMs ?? PROBE_CACHE_MS;
  const now = opts.now ?? Date.now;
  let last: { at: number; result: Probe } | null = null;
  let pending: Promise<Probe> | null = null;
  return () => {
    if (last && now() - last.at < ttl) return Promise.resolve(last.result);
    pending ??= probe()
      .catch((): Probe => ({ ok: false, err: 'OpenAI failed' }))
      .then((result) => {
        last = { at: now(), result };
        pending = null;
        return result;
      });
    return pending;
  };
}

/**
 * Whether the last `FALLBACK_STREAK` calls of hers in the bucket `bucketId` whose
 * part has ended all ended with the fallback, the latest started within
 * `pauseMinutes` (B41: a bucket's own - a call's bucket is `callBucketIdSql`'s,
 * F09, so her calls to us and to list customers count too). A call the lead hung up on before she ended it has no `ai_ended_with`,
 * and neither breaks nor adds to the streak.
 */
export async function fallbackStreak(q: Db, pauseMinutes: number, bucketId: number): Promise<boolean> {
  const { rows } = await q.query(
    `SELECT count(*)::int AS n,
            count(*) FILTER (WHERE ai_ended_with = 'fallback')::int AS fallbacks,
            COALESCE(max(ai_started_at) > now() - make_interval(mins => $2), false) AS recent
     FROM (
       -- Every call of hers in the bucket: a lead's, a list customer's, a call to us
       -- (F09) - each by its own bucket (callBucketIdSql).
       SELECT c.ai_ended_with, c.ai_started_at FROM calls c
       WHERE c.ai_ended_with IS NOT NULL AND ${callBucketIdSql('c.id')} = $3
       ORDER BY c.ai_started_at DESC, c.id DESC
       LIMIT $1
     ) last`,
    [FALLBACK_STREAK, pauseMinutes, bucketId]
  );
  const r = rows[0];
  return r.n === FALLBACK_STREAK && r.fallbacks === FALLBACK_STREAK && r.recent;
}

/**
 * A probe never waited on - F11, for the api: a call to us cannot sit through
 * OpenAI's five seconds. Each look answers at once with the last answer - up when
 * none has come yet, since a failing call says goodbye and books a callback - and,
 * when that answer is older than `ttlMs`, asks again in the background. One
 * request at a time. A probe that throws is down.
 */
export function backgroundProbe(probe: () => Promise<Probe>, opts: { ttlMs?: number; now?: () => number } = {}): () => Probe {
  const ttl = opts.ttlMs ?? PROBE_CACHE_MS;
  const now = opts.now ?? Date.now;
  let last: { at: number; result: Probe } | null = null;
  let asking = false;
  return () => {
    if (!asking && (last === null || now() - last.at >= ttl)) {
      asking = true;
      void probe()
        .catch((): Probe => ({ ok: false, err: 'OpenAI failed' }))
        .then((result) => {
          last = { at: now(), result };
          asking = false;
        });
    }
    return last?.result ?? { ok: true };
  };
}

/**
 * Whether Seri can take a call that came to her with nobody to take it, for the
 * bucket `bucketId` now - F11, asked by the api inside the transaction that decides
 * the call, once its bucket is known: a call to us, a ring run out (F20), a list
 * customer's 1 nobody took (F22), her own transfer nobody took (F23). Automated
 * calls on (`enabled`), a pack this build holds, her key (`onWithKey`), her fallback
 * streak not holding the bucket back, and OpenAI up by the last answer of a probe
 * never waited on (`backgroundProbe`). Never the bucket's Calls switch (F47): it
 * stops her outgoing calls only - one bucket switched off once silenced her for
 * every caller, list customers too.
 */
export function seriCanTake(deps: {
  enabled: boolean;
  apiKey: string;
  packs: () => readonly string[];
  probe: () => Probe;
  pauseMinutes: number;
}): (q: Db, bucketId: number) => Promise<boolean> {
  return async (q, bucketId) => {
    if (!deps.enabled) return false;
    const { rows } = await q.query(`SELECT knowledge_key FROM buckets WHERE id = $1`, [bucketId]);
    const bucket = rows[0] as { knowledge_key: string | null } | undefined;
    if (!bucket || !onWithKey(true, deps.apiKey)) return false;
    if (bucket.knowledge_key === null || !deps.packs().includes(bucket.knowledge_key)) return false;
    if (await fallbackStreak(q, deps.pauseMinutes, bucketId)) return false;
    return deps.probe().ok;
  };
}

/**
 * Seri's readiness for the robot, per bucket, in order: the buckets whose calls
 * go to her - none, and nothing else is asked; each one paused after three
 * fallbacks - OpenAI not asked for it meanwhile; then OpenAI, once, for the rest:
 * down, and every one of them is held back.
 */
export function seriReadiness(deps: {
  /** The buckets the robot may place a call of hers for now (`seriBucketIds`). */
  buckets: () => Promise<number[]>;
  paused: (bucketId: number) => Promise<boolean>;
  probe: () => Promise<Probe>;
}): () => Promise<SeriReadiness> {
  return async () => {
    const held: SeriHold[] = [];
    const rest: number[] = [];
    for (const bucketId of await deps.buckets()) {
      if (await deps.paused(bucketId)) held.push({ bucketId, why: 'ai_fallbacks' });
      else rest.push(bucketId);
    }
    if (rest.length === 0) return { held, err: null };
    const probe = await deps.probe();
    if (probe.ok) return { held, err: null };
    const down: SeriHold[] = rest.map((bucketId) => ({ bucketId, why: 'openai_down' }));
    return { held: [...held, ...down].sort((a, b) => a.bucketId - b.bucketId), err: probe.err };
  };
}
