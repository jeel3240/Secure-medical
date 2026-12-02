/**
 * Whether Seri, the AI agent, runs a bucket's automated calls - docs/AI-AGENT.md,
 * section 7.
 *
 * The switch is per bucket since B35, `buckets.ai_agent_on` (migration 039; it was
 * one `settings` row, `ai_agent`, which 039 copied to antibiotics): a new bucket's
 * Seri is switched on only once her answers for it have passed testing. It is
 * changed by the server command (`cli/ai-agent.ts`) or by a superadmin on Admin >
 * Configuration's Calls tab (`api/admin/config.ts`) - both through
 * `switchAiAgent` below; production's database is never edited by hand
 * (WORKFLOW.md). It is read on every call, so the next call follows it with no
 * restart, and a call already talking to Seri goes on.
 *
 * Seri also needs `OPENAI_API_KEY`: on without a key is off, and a knowledge pack
 * for the bucket (B36): on without one, she takes none of its calls.
 */

import type { Pool } from 'pg';
import type { SwitchedBy } from '../core/activity';
import { recordActivity } from '../db/activity';
import type { Db } from '../db/flows';
import { log } from '../lib/log';

export type AiAgentSwitch = 'on' | 'off';

let noKeyLogged = false;

/**
 * Whether a switch that says `on` can be followed: a key to reach OpenAI with.
 * On without a key - taken out of `.env` after switching on - is off: the call
 * gets the script, and the first such time logs `ai_agent.no_key`, once per
 * process.
 *
 * Never a reason to refuse to start, unlike a half-set Twilio group
 * (api/startup-checks.ts): the switch changes while the API runs, so a startup
 * check would only see it at the next restart, and would take down the queue,
 * the texts and every screen for something whose fallback is the script.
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
 * Whether Seri takes calls in any bucket now: switched on in one, with her key -
 * the dialler's question (`worker/index.ts`): whether to ask OpenAI if she is
 * ready, and whether a bucket with no script can be called. Each bucket's own
 * switch is read with each call (`callableBucketSql`, `startAutomatedCall`,
 * `seriGreeting`).
 */
export async function readAiAgentOnAnywhere(q: Db, apiKey: string): Promise<boolean> {
  const { rows } = await q.query(`SELECT EXISTS (SELECT 1 FROM buckets WHERE ai_agent_on) AS on`);
  return onWithKey(rows[0].on, apiKey);
}

/**
 * The buckets whose robot calls go to Seri now, by id, oldest first: their calls
 * switched on (B34), her switch on for them (B35) and a knowledge pack (B36) - so
 * an answered call there is hers. None without her key. What her health is asked
 * for, per bucket, before the robot places calls (`seriReadiness`, B41).
 */
export async function seriBucketIds(q: Db, apiKey: string): Promise<number[]> {
  const { rows } = await q.query(`SELECT id FROM buckets WHERE calls_on AND ai_agent_on AND knowledge_key IS NOT NULL ORDER BY id`);
  return onWithKey(rows.length > 0, apiKey) ? rows.map((r: { id: number }) => r.id) : [];
}

/** The command's arguments, `<bucket key> on|off` - the key in lower case. Null for anything else: the usage is printed. */
export function parseSwitchArgs(args: readonly string[]): { key: string; to: AiAgentSwitch } | null {
  if (args.length !== 2) return null;
  const key = args[0].trim().toLowerCase();
  const to = args[1];
  if (key === '' || (to !== 'on' && to !== 'off')) return null;
  return { key, to };
}

/**
 * Why the switch must not be made - on without a key, or for a bucket with no
 * knowledge pack: either would only send its calls to the script, or, with no
 * script, nowhere. Off is always allowed: she can always be stopped.
 */
export function switchRefusal(to: AiAgentSwitch, apiKey: string, packed: boolean): 'no_key' | 'no_pack' | null {
  if (to === 'off') return null;
  if (apiKey.trim() === '') return 'no_key';
  return packed ? null : 'no_pack';
}

export interface SwitchResult {
  /** What it said before. */
  from: AiAgentSwitch;
  to: AiAgentSwitch;
  /** False when it already said so: nothing written, nothing recorded. */
  changed: boolean;
}

/**
 * Sets the bucket `bucketId`'s switch, and records the change in the activity
 * log in the same transaction - `ai_agent.switched`, with `bucketId`
 * (docs/AUDIT.md): the column is overwritten, so the log keeps what it said
 * before. Setting it to what it already says writes nothing. The bucket's row is
 * locked, so two at once take turns. Null when there is no such bucket.
 *
 * `via` says how: the command, with no actor - someone on the server - or the
 * website, with the superadmin who clicked as the actor.
 */
export async function switchAiAgent(
  pool: Pool,
  bucketId: number,
  to: AiAgentSwitch,
  by: SwitchedBy = { via: 'command' }
): Promise<SwitchResult | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ ai_agent_on: boolean }>(`SELECT ai_agent_on FROM buckets WHERE id = $1 FOR UPDATE`, [bucketId]);
    if (!rows[0]) {
      await client.query('COMMIT');
      return null;
    }
    const from: AiAgentSwitch = rows[0].ai_agent_on ? 'on' : 'off';
    if (from === to) {
      await client.query('COMMIT');
      return { from, to, changed: false };
    }
    await client.query(`UPDATE buckets SET ai_agent_on = $2 WHERE id = $1`, [bucketId, to === 'on']);
    await recordActivity(client, {
      action: 'ai_agent.switched',
      actorId: by.via === 'website' ? by.userId : null,
      detail: { bucketId, from, to, via: by.via },
    });
    await client.query('COMMIT');
    return { from, to, changed: true };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
