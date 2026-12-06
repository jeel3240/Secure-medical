/**
 * The robot's call for a lead, as a check or a dev script starts it - B15.
 *
 * A robot call is placed for a conversation (`calls.conversation_id`): the
 * dialler names the lead's newest, whose first question went unanswered
 * (`leadsToCall`, db/auto-dial.ts). A check that starts one by hand means the
 * same call, so this looks that conversation up and starts the call through
 * `startAutomatedCall`, the real write - every rule of it applies. A check about
 * the conversation itself - another lead's, an older one - calls
 * `startAutomatedCall` with the one it means.
 */
import type { Pool, PoolClient } from 'pg';
import { startAutomatedCall, type StartAutoCallResult } from '../src/db/auto-calls';
import { pool } from '../src/db/pool';

/**
 * The lead's newest conversation as SQL, for `lead` (an SQL expression) - for a
 * check that writes a robot call's row by hand, which names it as
 * `startAutomatedCall` does, rather than leaving it to 030's bridge, which B13
 * drops.
 */
export function newestConversationOf(lead: string): string {
  return `(SELECT c.id FROM conversations c WHERE c.lead_id = ${lead} ORDER BY c.created_at DESC, c.id DESC LIMIT 1)`;
}

/** The lead's newest conversation, by when it began, then id - `newestConversation`'s rule. Null when it has none. */
export async function newestConversationId(db: Pool | PoolClient, leadId: number): Promise<number | null> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT id FROM conversations WHERE lead_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
    [leadId]
  );
  return rows[0]?.id ?? null;
}

/**
 * Starts the robot's call for `leadId`'s newest conversation. Every number may
 * ring unless `mayRing` says otherwise. Throws for a lead with no conversation:
 * the robot never calls one, and a check that means to must seed it one.
 *
 * Every automated call is Seri's since B54, so she is taken as reachable - her
 * key set, OpenAI answering (`seriOn`) - and the call is placed only when the
 * lead's bucket has its calls on and a pack: a fresh database has antibiotics'
 * off - 044 joined them with her switch, off there (039) - so a check switches
 * them on first (`callsOnFor`). A check about her not being reachable calls
 * `startAutomatedCall` itself.
 */
export async function startRobotCall(leadId: number, mayRing: (phone: string) => boolean = () => true): Promise<StartAutoCallResult> {
  const conversationId = await newestConversationId(pool, leadId);
  if (conversationId === null) throw new Error(`startRobotCall: lead ${leadId} has no conversation - seed one`);
  return startAutomatedCall({ leadId, conversationId, mayRing, seriOn: true });
}

/**
 * The bucket's calls on - antibiotics when not given, whose pack 037 names - the
 * one switch for them, Seri's too since B58, as `npm run bucket -- calls <bucket>
 * on` turns it, but written directly, with no `bucket.switched` record and its
 * `calls_since` as it was: a check's setting, not an action anyone took. Its
 * robot calls can then be placed (`startRobotCall`), every one hers since B54.
 */
export async function callsOnFor(db: Pool | PoolClient, bucket = 'antibiotics'): Promise<void> {
  const { rowCount } = await db.query(`UPDATE buckets SET calls_on = true WHERE key = $1`, [bucket]);
  if (rowCount !== 1) throw new Error(`callsOnFor: no bucket '${bucket}'`);
}
