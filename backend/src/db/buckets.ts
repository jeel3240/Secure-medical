/**
 * Buckets in the database - docs/BUCKETS.md; the table is migration 026 (B07).
 *
 * A bucket is one campaign: its leads' EZ Texting group, its text questions, its
 * call lines, what Seri knows for it. The app runs one, antibiotics. Every flow
 * is in one, and a conversation is in its flow's.
 */
import type { Pool } from 'pg';
import type { SwitchedBy } from '../core/activity';
import { recordActivity } from './activity';
import type { Db } from './flows';

/**
 * There is more than one bucket, where the caller can only work with one - a dev
 * script giving a test lead a conversation. It stops rather than guess. The
 * poller read one group through this until B24; it reads every bucket's now.
 */
export class MoreThanOneBucket extends Error {
  constructor(readonly count: number) {
    super(`${count} buckets where only one is read yet - see docs/BUCKETS.md`);
    this.name = 'MoreThanOneBucket';
  }
}

/**
 * The id of the one bucket (B08) - for a dev script's test lead. Throws
 * `MoreThanOneBucket` when there are more, and an error when there is none:
 * migration 026 makes antibiotics, so none is a database not migrated.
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
 * Whether the bucket `b` (so aliased) has its calls taken by Seri: its calls on
 * (B34) - the one switch for them, hers too since B58 - and a knowledge pack
 * (B36). Her key, and whether OpenAI answers, are the caller's to add.
 */
export const SERI_CALLS_BUCKET_SQL = `(b.calls_on AND b.knowledge_key IS NOT NULL)`;

/**
 * Whether Seri can take a call for the bucket `b` (so aliased) at all: a knowledge
 * pack (B36, B40) - never its calls switch, which stops her calls to its leads only
 * (F47, F48): a call to us, and her next-day call to whoever hung up on her, are
 * hers whatever it says. Her key, and whether OpenAI answers, are the caller's to add.
 */
export const SERI_TAKES_BUCKET_SQL = `(b.knowledge_key IS NOT NULL)`;

/**
 * Whether the bucket of the conversation `conversation` (an SQL expression for
 * its id) names a knowledge pack (B36) - Seri takes its calls only with one: she
 * would know nothing of its brand or offer. False for no such conversation.
 */
export function conversationPackedSql(conversation: string): string {
  return `COALESCE((SELECT pb.knowledge_key IS NOT NULL FROM conversations pv JOIN flows pf ON pf.id = pv.flow_id
                    JOIN buckets pb ON pb.id = pf.bucket_id WHERE pv.id = ${conversation}), false)`;
}

/**
 * The bucket of the call `call` (an SQL expression for its id): a lead's automated
 * call's conversation's (B15); a list customer's call's, their list's (C13); a call
 * to us from a lead, the lead's newest conversation's (F09) - a new caller's
 * `called_in` one among them. Null for an agent's own call: it is about the person,
 * not a bucket.
 */
export function callBucketIdSql(call: string): string {
  // A call to us naming nobody yet - a hidden number (F24): the first bucket's, as a new caller's.
  return `(SELECT COALESCE(bf.bucket_id, bl.bucket_id, CASE WHEN bc.direction = 'inbound' THEN COALESCE(${leadBucketIdSql('bc.lead_id')},
             CASE WHEN bc.lead_id IS NULL AND bc.list_customer_id IS NULL THEN (SELECT fb.id FROM buckets fb ORDER BY fb.id LIMIT 1) END) END)
           FROM calls bc
           LEFT JOIN conversations bv ON bv.id = bc.conversation_id
           LEFT JOIN flows bf ON bf.id = bv.flow_id
           LEFT JOIN list_customers blc ON blc.id = bc.list_customer_id
           LEFT JOIN call_lists bl ON bl.id = blc.list_id
           WHERE bc.id = ${call})`;
}

/**
 * Whether the bucket of the call `call` (an SQL expression for its id) -
 * `callBucketIdSql` - has its calls on now: the one switch for them, Seri's too
 * since B58. False when the call has no bucket.
 */
export function callCallsOnSql(call: string): string {
  return `COALESCE((SELECT sb.calls_on FROM buckets sb WHERE sb.id = ${callBucketIdSql(call)}), false)`;
}

/**
 * The knowledge pack of the bucket of the call `call` (an SQL expression for its
 * id) - `callBucketIdSql` - by key (B36): the pack Seri takes the call with (B40).
 * Null when the bucket has none, or the call no bucket.
 */
export function callPackKeySql(call: string): string {
  return `(SELECT kb.knowledge_key FROM buckets kb WHERE kb.id = ${callBucketIdSql(call)})`;
}

/** A bucket's id by its key - `antibiotics`. Null when there is no such bucket. */
export async function bucketByKey(q: Db, key: string): Promise<number | null> {
  const { rows } = await q.query(`SELECT id FROM buckets WHERE key = $1`, [key]);
  return rows[0]?.id ?? null;
}

/** A bucket as the `bucket` command and the Admin routes show it. */
export interface BucketSwitches {
  id: number;
  key: string;
  name: string;
  /** Its texts switch (B26). */
  textsOn: boolean;
  /** Its calls switch (B34) - Seri's too since B58: on, she calls its leads. */
  callsOn: boolean;
  /** It names a knowledge pack (B36) - without one Seri cannot take its calls. */
  packed: boolean;
}

/** Every bucket, oldest first, with its switches. */
export async function listBuckets(q: Db): Promise<BucketSwitches[]> {
  const { rows } = await q.query(
    `SELECT b.id, b.key, b.name, b.texts_on AS "textsOn", b.calls_on AS "callsOn",
            b.knowledge_key IS NOT NULL AS packed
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
 * Switches a bucket's calls on or off (B34) - the one switch for them, Seri's
 * too since B58: on, she calls its leads; off, nobody does. Recorded in the
 * activity log in the same transaction - `bucket.switched`, `which: 'calls'`
 * (docs/AUDIT.md). Switched on, its `calls_since` is now: its leads already
 * waiting then are called after every bucket's new ones (`leadsToCall`); the
 * time it replaced is kept in the record. Switched off, it is left as it was.
 * Setting it to what it already says writes nothing. The bucket's row is
 * locked, so two at once take turns. Null when there is no such bucket.
 *
 * A call already going goes on: the switch is read when a call is placed
 * (`leadsToCall`, `startAutomatedCall`), and as Seri takes it (`seriGreeting`).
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
 * The buckets whose texts are switched off (B26) - the poller leaves their groups
 * alone. None, most of the time: antibiotics' are on.
 */
export async function bucketsWithTextsOff(q: Db): Promise<Set<number>> {
  const { rows } = await q.query(`SELECT id FROM buckets WHERE NOT texts_on`);
  return new Set(rows.map((r: { id: number }) => r.id));
}

/** What switching a bucket's texts did. */
export interface TextsSwitch {
  from: boolean;
  to: boolean;
  /** False when it already said so: nothing written, nothing recorded. */
  changed: boolean;
}

/**
 * Switches a bucket's texts on or off (B26; BUCKETS.md, "Switching a bucket
 * on"), and records it in the activity log in the same transaction -
 * `bucket.switched`, `which: 'texts'` (docs/AUDIT.md). Off, the poller leaves the
 * bucket's group alone and the first-question retry and the resend its
 * conversations (`pollOnce`, `findOpenersNeverSent`); on, the next read takes in
 * and texts everyone waiting in its group. Setting it to what it already says
 * writes nothing. The bucket's row is locked, so two at once take turns, as
 * `switchCalls`. Null when there is no such bucket.
 */
export async function switchTexts(
  pool: Pool,
  bucketId: number,
  on: boolean,
  by: SwitchedBy = { via: 'command' }
): Promise<TextsSwitch | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ texts_on: boolean }>(`SELECT texts_on FROM buckets WHERE id = $1 FOR UPDATE`, [bucketId]);
    const was = rows[0];
    if (!was || was.texts_on === on) {
      await client.query('COMMIT');
      return was ? { from: was.texts_on, to: on, changed: false } : null;
    }
    await client.query(`UPDATE buckets SET texts_on = $2::boolean WHERE id = $1`, [bucketId, on]);
    await recordActivity(client, {
      action: 'bucket.switched',
      actorId: by.via === 'website' ? by.userId : null,
      detail: { bucketId, which: 'texts', from: was.texts_on, to: on, via: by.via },
    });
    await client.query('COMMIT');
    return { from: was.texts_on, to: on, changed: true };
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
