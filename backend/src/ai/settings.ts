/**
 * Which buckets' automated calls Seri, the AI agent, takes - docs/AI-AGENT.md,
 * section 7.
 *
 * Every call is hers since B54, so a bucket's calls switch is the one switch for
 * them (B58, Jeel 2026-12-06): with `buckets.calls_on` on and a knowledge pack
 * for the bucket (B36), she calls its leads; with it off, nobody does. Her own
 * switch per bucket (B35, `buckets.ai_agent_on`) said the same thing twice and was
 * joined into it by migration 044. The switch is changed by the server command
 * (`npm run bucket -- calls`) or on Admin > Configuration's Calls card - both
 * through `switchCalls` (`db/buckets.ts`); it is read on every call, so the next
 * call follows it with no restart, and a call already talking to her goes on.
 *
 * She also needs `OPENAI_API_KEY`: without it, nobody is called.
 *
 * The switch stops her calls to its leads only: a call to us (F47) and her
 * next-day call to whoever hung up on her (F48) are hers whatever it says, while
 * the bucket has a pack and she has her key (`readSeriTakesAnywhere`).
 */

import { SERI_CALLS_BUCKET_SQL, SERI_TAKES_BUCKET_SQL } from '../db/buckets';
import type { Db } from '../db/flows';
import { log } from '../lib/log';

let noKeyLogged = false;

/**
 * Whether something switched on can be followed: a key to reach OpenAI with. On
 * without a key - taken out of `.env` after switching on - is off: nobody is
 * called, and the first such time logs `ai_agent.no_key`, once per process.
 *
 * Never a reason to refuse to start, unlike a half-set Twilio group
 * (api/startup-checks.ts): the switch changes while the API runs, so a startup
 * check would only see it at the next restart, and would take down the queue,
 * the texts and every screen for something that only stops the calls.
 */
export function onWithKey(on: boolean, apiKey: string): boolean {
  if (!on) return false;
  if (apiKey.trim() !== '') return true;
  if (!noKeyLogged) {
    noKeyLogged = true;
    log.warn('ai_agent.no_key');
  }
  return false;
}

/**
 * Whether Seri takes calls in any bucket now: one with its calls on and a pack,
 * and her key - the dialler's question (`worker/index.ts`): whether to ask OpenAI
 * if she is ready, and whether any bucket can be called. Each bucket's own switch
 * is read with each call (`callableBucketSql`, `startAutomatedCall`,
 * `seriGreeting`).
 */
export async function readSeriCallsAnywhere(q: Db, apiKey: string): Promise<boolean> {
  const { rows } = await q.query(`SELECT EXISTS (SELECT 1 FROM buckets b WHERE ${SERI_CALLS_BUCKET_SQL}) AS on`);
  return onWithKey(rows[0].on, apiKey);
}

/**
 * Whether Seri takes calls for any bucket now, its calls switch aside: one with a
 * pack, and her key - the dialler's question for her next-day calls (F48), which
 * go whatever any bucket's switch says. Each call's own bucket is read with it
 * (`callBacksDue`, `startCallBack`).
 */
export async function readSeriTakesAnywhere(q: Db, apiKey: string): Promise<boolean> {
  const { rows } = await q.query(`SELECT EXISTS (SELECT 1 FROM buckets b WHERE ${SERI_TAKES_BUCKET_SQL}) AS on`);
  return onWithKey(rows[0].on, apiKey);
}

/**
 * The buckets whose calls the robot may place for Seri now, by id, oldest first:
 * those with a knowledge pack, whatever their calls switch - her next-day calls go
 * either way (F48), and her calls to its leads are held to the switch by
 * `callableBucketSql`. None without her key. What her health is asked for, per
 * bucket, before the robot places calls (`seriReadiness`, B41).
 */
export async function seriBucketIds(q: Db, apiKey: string): Promise<number[]> {
  const { rows } = await q.query(`SELECT b.id FROM buckets b WHERE ${SERI_TAKES_BUCKET_SQL} ORDER BY b.id`);
  return onWithKey(rows.length > 0, apiKey) ? rows.map((r: { id: number }) => r.id) : [];
}
