/**
 * Buckets in the database - docs/BUCKETS.md; the table is migration 026 (B07).
 *
 * A bucket is one campaign: its leads' EZ Texting group, its text questions, its
 * call script, what Seri knows for it. The app runs one, antibiotics. Every flow
 * and call script is in one, and a conversation is in its flow's.
 */
import type { Pool } from 'pg';
import type { SwitchedBy } from '../core/activity';
import { recordActivity } from './activity';
import type { Db } from './flows';

/**
 * There is more than one bucket, where the code can only take in leads for one:
 * the poller reads one EZ Texting group, and has no way to tell which bucket a
 * contact arrived for until each arrival has a bucket of its own (B23, B24). So it
 * stops rather than give a second bucket's leads antibiotics' questions.
 */
export class MoreThanOneBucket extends Error {
  constructor(readonly count: number) {
    super(`${count} buckets where only one is read yet - see docs/BUCKETS.md`);
    this.name = 'MoreThanOneBucket';
  }
}

/**
 * The id of the one bucket - what the poller gives each lead it takes in (B08).
 * Throws `MoreThanOneBucket` when there are more, and an error when there is
 * none: migration 026 makes antibiotics, so none is a database not migrated.
 */
export async function onlyBucket(q: Db): Promise<number> {
  const { rows } = await q.query(`SELECT id, count(*) OVER ()::int AS buckets FROM buckets ORDER BY id LIMIT 1`);
  if (rows.length === 0) throw new Error('No bucket: the database has not run migration 026 - see docs/BUCKETS.md');
  if (rows[0].buckets > 1) throw new MoreThanOneBucket(rows[0].buckets);
  return rows[0].id;
}

/**
 * The bucket a lead is in now - its newest conversation's, by its flow - as SQL
 * for the bucket's id, for `lead`, an SQL expression for the lead's id. Null for a
 * lead with no conversation. What follows a lead outside a conversation reads it:
 * the missed-call text and line (B33).
 */
export function leadBucketIdSql(lead: string): string {
  return `(SELECT lf.bucket_id FROM conversations lc JOIN flows lf ON lf.id = lc.flow_id
           WHERE lc.lead_id = ${lead} ORDER BY lc.created_at DESC, lc.id DESC LIMIT 1)`;
}

/**
 * Whether the bucket of the conversation `conversation` (an SQL expression for
 * its id) has its robot calls switched on (B34) - false for no such
 * conversation.
 */
export function conversationCallsOnSql(conversation: string): string {
  return `COALESCE((SELECT cb.calls_on FROM conversations cv JOIN flows cf ON cf.id = cv.flow_id
                    JOIN buckets cb ON cb.id = cf.bucket_id WHERE cv.id = ${conversation}), false)`;
}

/**
 * Whether Seri takes the calls of the bucket of the conversation `conversation`
 * (an SQL expression for its id): her switch on for it (B35) and a knowledge pack
 * (B36) - without one she knows nothing of its brand or offer. Her key and
 * readiness are the caller's to add. False for no such conversation.
 */
export function conversationSeriOnSql(conversation: string): string {
  return `COALESCE((SELECT pb.ai_agent_on AND pb.knowledge_key IS NOT NULL FROM conversations pv JOIN flows pf ON pf.id = pv.flow_id
                    JOIN buckets pb ON pb.id = pf.bucket_id WHERE pv.id = ${conversation}), false)`;
}

/**
 * Whether Seri is switched on for the bucket of the call `call` (an SQL expression
 * for its id) - its conversation's (B15) - B35. False when the call has no
 * conversation.
 */
export function callAiAgentOnSql(call: string): string {
  return `COALESCE((SELECT sb.ai_agent_on FROM calls sc JOIN conversations sv ON sv.id = sc.conversation_id
                    JOIN flows sf ON sf.id = sv.flow_id JOIN buckets sb ON sb.id = sf.bucket_id WHERE sc.id = ${call}), false)`;
}

/**
 * The knowledge pack of the bucket of the call `call` (an SQL expression for its
 * id) - its conversation's (B15) - by key (B36): the pack Seri takes the call
 * with (B40). Null when the bucket has none, or the call no conversation.
 */
export function callPackKeySql(call: string): string {
  return `(SELECT kb.knowledge_key FROM calls kc JOIN conversations kv ON kv.id = kc.conversation_id
           JOIN flows kf ON kf.id = kv.flow_id JOIN buckets kb ON kb.id = kf.bucket_id WHERE kc.id = ${call})`;
}

/** A bucket's id by its key - `antibiotics`. Null when there is no such bucket. */
export async function bucketByKey(q: Db, key: string): Promise<number | null> {
  const { rows } = await q.query(`SELECT id FROM buckets WHERE key = $1`, [key]);
  return rows[0]?.id ?? null;
}

/** A bucket as the `bucket` and `ai-agent` commands show it. */
export interface BucketSwitches {
  id: number;
  key: string;
  name: string;
  callsOn: boolean;
  /** It has a call script active - without one its calls go nowhere (`leadsToCall`, B34). */
  scripted: boolean;
  /** Seri's switch for it (B35). */
  aiAgentOn: boolean;
  /** It names a knowledge pack (B36) - without one Seri cannot take its calls. */
  packed: boolean;
}

/** Every bucket, oldest first, with its switches. */
export async function listBuckets(q: Db): Promise<BucketSwitches[]> {
  const { rows } = await q.query(
    `SELECT b.id, b.key, b.name, b.calls_on AS "callsOn",
            EXISTS (SELECT 1 FROM call_scripts s WHERE s.bucket_id = b.id AND s.is_active) AS scripted,
            b.ai_agent_on AS "aiAgentOn", b.knowledge_key IS NOT NULL AS packed
     FROM buckets b ORDER BY b.id`
  );
  return rows;
}

/** What switching a bucket's robot calls did. */
export interface CallsSwitch {
  from: boolean;
  to: boolean;
  /** False when it already said so: nothing written, nothing recorded. */
  changed: boolean;
  /** When its calls were last switched on, as it stands now - null when never. */
  since: Date | null;
}

/**
 * Switches a bucket's robot calls on or off (B34), and records it in the
 * activity log in the same transaction - `bucket.switched`, `which: 'calls'`
 * (docs/AUDIT.md). Switched on, its `calls_since` is now: its leads already
 * waiting then are called after every bucket's new ones (`leadsToCall`); the
 * time it replaced is kept in the record. Switched off, it is left as it was.
 * Setting it to what it already says writes nothing. The bucket's row is
 * locked, so two at once take turns. Null when there is no such bucket.
 *
 * A call already going goes on: the switch is read when a call is placed
 * (`leadsToCall`, `startAutomatedCall`).
 */
export async function switchCalls(
  pool: Pool,
  bucketId: number,
  on: boolean,
  by: SwitchedBy = { via: 'command' }
): Promise<CallsSwitch | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ calls_on: boolean; calls_since: Date | null }>(
      `SELECT calls_on, calls_since FROM buckets WHERE id = $1 FOR UPDATE`,
      [bucketId]
    );
    const was = rows[0];
    if (!was || was.calls_on === on) {
      await client.query('COMMIT');
      return was ? { from: was.calls_on, to: on, changed: false, since: was.calls_since } : null;
    }
    const { rows: written } = await client.query<{ calls_since: Date | null }>(
      `UPDATE buckets SET calls_on = $2::boolean, calls_since = CASE WHEN $2::boolean THEN now() ELSE calls_since END
       WHERE id = $1 RETURNING calls_since`,
      [bucketId, on]
    );
    const since = written[0].calls_since;
    await recordActivity(client, {
      action: 'bucket.switched',
      actorId: by.via === 'website' ? by.userId : null,
      detail: {
        bucketId,
        which: 'calls',
        from: was.calls_on,
        to: on,
        via: by.via,
        ...(on ? { since, previousSince: was.calls_since } : {}),
      },
    });
    await client.query('COMMIT');
    return { from: was.calls_on, to: on, changed: true, since };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Every bucket that names a Seri pack, and the key it names (B36) - checked at the
 * API's start against the packs compiled in (`unknownPacks`, ai/knowledge.ts).
 */
export async function bucketPackKeys(q: Db): Promise<{ bucketId: number; knowledgeKey: string }[]> {
  const { rows } = await q.query(
    `SELECT id AS "bucketId", knowledge_key AS "knowledgeKey" FROM buckets WHERE knowledge_key IS NOT NULL ORDER BY id`
  );
  return rows;
}
