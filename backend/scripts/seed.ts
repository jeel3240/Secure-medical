/**
 * Every lead a check or a script makes - B10, docs/TESTING.md, "Seeding a lead".
 *
 * A lead the poller takes in has three rows, written together: the lead, its
 * conversation, and its arrival in the bucket (`bucket_arrivals`, B09). A check's
 * lead has the same three, from here, so a reader that moves from one to another
 * - "Received" and "Source" to the arrival (B11), the columns dropped (B13) -
 * changes this file, not every check.
 *
 * Nothing is sent, and nothing is read from EZ Texting.
 */
import { Pool, type PoolClient } from 'pg';
import { recordArrival, type ArrivalResult } from '../src/db/arrivals';
import { bucketByKey } from '../src/db/buckets';
import { startConversation } from '../src/db/flows';

/** A time: the database's now, a moment, or how long before or after now - the database's clock, not this process's. */
export type When = 'now' | Date | { ago: string } | { in: string };

/** A conversation written as a row, for a check that wants it at a given point. */
export interface ConversationRow {
  status: 'open' | 'completed' | 'expired' | 'suppressed' | 'review';
  step?: number | null;
  q1?: string | null;
  q2?: string | null;
  q3?: string | null;
  /** Replies not understood - the column's default, 0, when not given. */
  invalidCount?: number;
  /** The column's default, 0, when not given. */
  score?: number;
  tier?: 'HOT' | 'WARM' | 'LOW' | null;
  completedAt?: When | null;
  expiresAt?: When | null;
  /** When an agent's text took over from the questions. */
  agentTookOverAt?: When | null;
  /**
   * When it began - `created_at`. When not given: with a lead, when it was
   * received; with an arrival, when that arrived - as the poller starts it (B14);
   * on its own (`seedConversation`), now. For a check where a lead's
   * conversations follow one another in time, as the timeline reads them (B12).
   */
  startedAt?: When;
}

/**
 * A conversation, either way:
 * - `{ start: 'open' }` or `{ start: 'suppressed' }`: started the way the poller
 *   starts it - on the first question of the bucket's active flow, or blocked on
 *   none (`startConversation`) - and begun as a `ConversationRow`'s `startedAt`
 *   says;
 * - a `ConversationRow`: written as given, on the bucket's active flow.
 */
export type ConversationSpec = { start: 'open' | 'suppressed'; startedAt?: When } | ConversationRow;

export interface SeedLead {
  phone: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  /** The contact's source at EZ Texting. */
  source?: string | null;
  /**
   * When it arrived - the contact's `createdAt`, when the row was made, its
   * arrival and when its conversation began, all four, as the poller writes them
   * a moment apart. Now when not given.
   */
  received?: When;
  /** Its key or id; antibiotics when not given - the bucket every lead is in today. */
  bucket?: BucketRef;
  /** Held by this agent, since now. */
  assignedTo?: number | null;
  /** A reply waiting to be read - `has_unread_inbound`. */
  unread?: boolean;
  /**
   * Required, so a check says which it means: a `ConversationSpec`, or `null` -
   * none, and so no arrival, a lead only a script makes, never intake. A check
   * that starts it later gives `null` here, then `seedConversation`.
   */
  conversation: ConversationSpec | null;
  /**
   * `false`: its conversation, but no arrival - a lead the old poller took in
   * while 028 was deploying, which B13 fills in. Read as received when its row
   * was made, with no source (`RECEIVED_SQL`, B11).
   */
  arrival?: false;
}

/** A later arrival of a lead made earlier - a person coming back, or a re-delivery. */
export interface SeedArrival {
  result: ArrivalResult;
  /** When it arrived. */
  at: When;
  /** The contact's source at EZ Texting, this time. */
  source?: string | null;
  /** Its key or id; antibiotics when not given. */
  bucket?: BucketRef;
  /**
   * The conversation it starts, which `started` needs. None for a re-delivery
   * that starts nothing - to someone mid-flow, blocked, or a wrong number.
   */
  conversation?: ConversationSpec;
}

export interface Seeded {
  leadId: number;
  conversationId: number | null;
  arrivalId: number | null;
}

/** A `When` as SQL, its value appended to `values`. */
function at(when: When, values: unknown[]): string {
  if (when === 'now') return 'now()';
  if (when instanceof Date) {
    values.push(when);
    return `$${values.length}::timestamptz`;
  }
  if ('in' in when) {
    values.push(when.in);
    return `now() + $${values.length}::interval`;
  }
  values.push(when.ago);
  return `now() - $${values.length}::interval`;
}

/** `when` as one timestamp, read from the database - so the lead, its row and its arrival all carry the same value. */
async function moment(q: PoolClient, when: When | undefined): Promise<Date> {
  const values: unknown[] = [];
  const sql = when === undefined ? 'now()' : at(when, values);
  return (await q.query(`SELECT ${sql} AS t`, values)).rows[0].t;
}

/** A bucket: its key, or its id. */
export type BucketRef = string | number;

/** The bucket's id - antibiotics when not given. */
async function bucketOf(q: PoolClient, bucket: BucketRef = 'antibiotics'): Promise<number> {
  if (typeof bucket === 'number') return bucket;
  const id = await bucketByKey(q, bucket);
  if (id === null) throw new Error(`seed: no bucket '${bucket}'`);
  return id;
}

/**
 * Writes the conversation: through `startConversation`, or as the row given.
 * It begins at the spec's `startedAt`, else at `began` - the moment it was taken
 * in with - else now. Returns its id.
 */
async function writeConversation(q: PoolClient, leadId: number, bucketId: number, spec: ConversationSpec, began?: Date): Promise<number> {
  const startedAt = spec.startedAt ?? began;
  if ('start' in spec) {
    const id = await startConversation(q, leadId, spec.start, bucketId);
    if (startedAt) {
      const values: unknown[] = [id];
      await q.query(`UPDATE conversations SET created_at = ${at(startedAt, values)} WHERE id = $1`, values);
    }
    return id;
  }
  const values: unknown[] = [
    leadId, bucketId, spec.status, spec.step ?? null, spec.q1 ?? null, spec.q2 ?? null, spec.q3 ?? null,
    spec.invalidCount ?? 0, spec.score ?? 0, spec.tier ?? null,
  ];
  const time = (when: When | null | undefined) => (when ? at(when, values) : 'NULL');
  const times = [time(spec.completedAt), time(spec.expiresAt), time(spec.agentTookOverAt), startedAt ? at(startedAt, values) : 'now()'].join(', ');
  return (
    await q.query(
      `INSERT INTO conversations (lead_id, flow_id, status, step, q1, q2, q3, invalid_count, score, tier, completed_at, expires_at, agent_took_over_at, created_at)
       VALUES ($1, (SELECT id FROM flows WHERE bucket_id = $2 AND is_active), $3, $4, $5, $6, $7, $8, $9, $10, ${times})
       RETURNING id`,
      values
    )
  ).rows[0].id;
}

const suppressedBy = (spec: ConversationSpec) => ('start' in spec ? spec.start : spec.status) === 'suppressed';

async function seedOn(q: PoolClient, lead: SeedLead): Promise<Seeded> {
  const bucketId = await bucketOf(q, lead.bucket);
  const received = await moment(q, lead.received);
  const source = lead.source ?? null;

  const leadId: number = (
    await q.query(
      `INSERT INTO leads (phone, first_name, last_name, email, source, ezt_added_at, created_at, has_unread_inbound, assigned_to, assigned_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, CASE WHEN $8::int IS NULL THEN NULL ELSE now() END)
       RETURNING id`,
      [lead.phone, lead.firstName ?? null, lead.lastName ?? null, lead.email ?? null, source, received, lead.unread ?? false, lead.assignedTo ?? null]
    )
  ).rows[0].id;

  const spec = lead.conversation;
  if (spec === null) return { leadId, conversationId: null, arrivalId: null };

  // Begun as the lead was received: the poller writes the two together.
  const conversationId = await writeConversation(q, leadId, bucketId, spec, received);
  if (lead.arrival === false) return { leadId, conversationId, arrivalId: null };
  // Dated as the lead was received, as 028 dated every lead before it.
  const arrivalId = await recordArrival(q, {
    leadId,
    bucketId,
    eztAddedAt: received.toISOString(),
    source,
    result: suppressedBy(spec) ? 'blocked' : 'started',
    conversationId,
    arrivedAt: received,
  });
  return { leadId, conversationId, arrivalId };
}

async function conversationOn(q: PoolClient, leadId: number, spec: ConversationSpec, bucket?: BucketRef): Promise<Seeded> {
  const bucketId = await bucketOf(q, bucket);
  const conversationId = await writeConversation(q, leadId, bucketId, spec);
  // The lead's first in the bucket arrives with it, by 028's rule: dated with the
  // lead's "Received", its source and createdAt from the lead. A later one is
  // asking again, not arriving again (B09, `dev:ask-again`).
  const { rows } = await q.query(
    `SELECT l.source, l.ezt_added_at, COALESCE(l.ezt_added_at, l.created_at) AS received,
            EXISTS (SELECT 1 FROM bucket_arrivals a WHERE a.lead_id = l.id AND a.bucket_id = $2) AS arrived
     FROM leads l WHERE l.id = $1`,
    [leadId, bucketId]
  );
  const lead = rows[0];
  if (lead.arrived) return { leadId, conversationId, arrivalId: null };
  const arrivalId = await recordArrival(q, {
    leadId,
    bucketId,
    eztAddedAt: lead.ezt_added_at?.toISOString() ?? null,
    source: lead.source,
    result: suppressedBy(spec) ? 'blocked' : 'started',
    conversationId,
    arrivedAt: lead.received,
  });
  return { leadId, conversationId, arrivalId };
}

async function arrivalOn(q: PoolClient, leadId: number, arrival: SeedArrival): Promise<Seeded> {
  const bucketId = await bucketOf(q, arrival.bucket);
  const at = await moment(q, arrival.at);
  // A person arrives in a bucket again only once their arrival before has been
  // moved to its "- taken" group (`bucket_arrivals_one_unmoved`, B24): moved here.
  await q.query(
    `UPDATE bucket_arrivals SET moved_at = $3 WHERE lead_id = $1 AND bucket_id = $2 AND moved_at IS NULL`,
    [leadId, bucketId, at]
  );
  const conversationId = arrival.conversation ? await writeConversation(q, leadId, bucketId, arrival.conversation, at) : null;
  // The same contact, so its first `createdAt`: a returning person keeps it (B24).
  const { rows } = await q.query(`SELECT ezt_added_at FROM leads WHERE id = $1`, [leadId]);
  const arrivalId = await recordArrival(q, {
    leadId,
    bucketId,
    eztAddedAt: rows[0].ezt_added_at?.toISOString() ?? null,
    source: arrival.source ?? null,
    result: arrival.result,
    conversationId,
    arrivedAt: at,
  });
  return { leadId, conversationId, arrivalId };
}

/** On a pool, in a transaction of its own, as the poller's; on a client, inside the caller's. */
async function inTransaction<T>(db: Pool | PoolClient, fn: (q: PoolClient) => Promise<T>): Promise<T> {
  if (!(db instanceof Pool)) return fn(db);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Makes one lead, with its conversation and arrival when it has a conversation. */
export function seedLead(db: Pool | PoolClient, lead: SeedLead): Promise<Seeded> {
  return inTransaction(db, (q) => seedOn(q, lead));
}

/**
 * Gives a lead made earlier a conversation in the bucket - antibiotics when not
 * given - for a check that starts it later: after a call, say, or through
 * `startFlow`. With it, the lead's arrival, unless it has one in the bucket.
 */
export function seedConversation(db: Pool | PoolClient, leadId: number, spec: ConversationSpec, bucket?: BucketRef): Promise<Seeded> {
  return inTransaction(db, (q) => conversationOn(q, leadId, spec, bucket));
}

/**
 * Another arrival for a lead made earlier, at a time of the check's own - a
 * person who comes back (`started`, with the conversation it starts), or a
 * re-delivery that does not make them new (`mid_flow`) - for a check about
 * "Received" (B11). Written directly until B23 takes a person in; the arrival
 * before it in the bucket is marked moved first, as B24 will have.
 */
export function seedArrival(db: Pool | PoolClient, leadId: number, arrival: SeedArrival): Promise<Seeded> {
  return inTransaction(db, (q) => arrivalOn(q, leadId, arrival));
}

/**
 * A bucket's row as SQL, for a check that writes it inside a transaction of its
 * own (`rolledBack`): its missed-call text and line (B33) and its call lines -
 * stop line, voicemail, link text (B50), hold and busy lines (B53) -
 * antibiotics', each starting with the bucket's name and a colon, as `seedBucket`
 * gives them, so a check can tell whose words are said; its stop words and voice
 * antibiotics' as they are. `key` and `name` are
 * the check's own words, never input. The database as it is now: an upgrade
 * check writes its buckets out itself.
 */
export function bucketInsertSql(key: string, name: string): string {
  const said = (column: string) => `'${name}: ' || ${column}`;
  return `INSERT INTO buckets (key, name, missed_call_text, missed_call_speech, opt_out_words, opt_out_body, voicemail_body, link_text,
                               voice, hold_body, hold_next_body, hold_place_body, busy_body)
          SELECT '${key}', '${name}', ${said('missed_call_text')}, ${said('missed_call_speech')},
                 opt_out_words, ${said('opt_out_body')}, ${said('voicemail_body')}, ${said('link_text')},
                 voice, ${said('hold_body')}, ${said('hold_next_body')}, ${said('hold_place_body')}, ${said('busy_body')}
          FROM buckets WHERE key = 'antibiotics'`;
}

/** A bucket of a check's own, for a check about several. */
export interface SeedBucket {
  key: string;
  name: string;
  /**
   * Its own robot script, active (B18): antibiotics' copied, each line it says or
   * texts starting with the bucket's name and a colon, so a check can tell whose
   * words a call speaks. None when not given, as every new bucket (Jeel,
   * 2026-11-27).
   */
  script?: boolean;
  /**
   * Its robot calls switched on (`buckets.calls_on`, B34), as if from its start -
   * no `calls_since`. Off when not given, as every new bucket.
   */
  calls?: boolean;
}

/**
 * Makes a bucket, as a migration adding one would: its own missed-call text and
 * line (`bucketInsertSql`), its own flow, active, holding no questions - a check
 * gives that bucket's conversations as rows - and, when asked, its own robot
 * script and its calls on. Returns their ids.
 */
export function seedBucket(
  db: Pool | PoolClient,
  bucket: SeedBucket
): Promise<{ bucketId: number; flowId: number; scriptId: number | null }> {
  return inTransaction(db, async (q) => {
    const bucketId: number = (await q.query(`${bucketInsertSql(bucket.key, bucket.name)} RETURNING id`)).rows[0].id;
    if (bucket.calls) await q.query(`UPDATE buckets SET calls_on = true WHERE id = $1`, [bucketId]);
    const flowId: number = (
      await q.query(
        `INSERT INTO flows (key, name, responded_points, review_body, is_active, bucket_id) VALUES ($1, $2, 10, 'x', true, $3) RETURNING id`,
        [bucket.key, bucket.name, bucketId]
      )
    ).rows[0].id;
    if (!bucket.script) return { bucketId, flowId, scriptId: null };

    const said = (column: string) => `$2::text || ': ' || ${column}`;
    const antibiotics = `(SELECT id FROM call_scripts WHERE key = 'antibiotics')`;
    const scriptId: number = (
      await q.query(
        `INSERT INTO call_scripts (key, name, voice, opt_out_words, opt_out_body, no_response_body, voicemail_body, busy_body,
                                   hold_body, hold_next_body, hold_place_body, link_text, is_active, bucket_id)
         SELECT $1, $2, voice, opt_out_words, ${said('opt_out_body')}, ${said('no_response_body')}, ${said('voicemail_body')},
                ${said('busy_body')}, ${said('hold_body')}, ${said('hold_next_body')}, ${said('hold_place_body')}, ${said('link_text')},
                true, $3
         FROM call_scripts WHERE id = ${antibiotics}
         RETURNING id`,
        [bucket.key, bucket.name, bucketId]
      )
    ).rows[0].id;
    await q.query(
      `INSERT INTO call_steps (script_id, key, position, heading, body, repeat_body)
       SELECT $1, key, position, heading, ${said('body')}, ${said('repeat_body')} FROM call_steps WHERE script_id = ${antibiotics}`,
      [scriptId, bucket.name]
    );
    // Each choice on its own script's step, leading to its own script's next.
    await q.query(
      `INSERT INTO call_choices (script_id, step_id, key, label, words, reply_body, next_step_id, ending)
       SELECT $1, ns.id, c.key, c.label, c.words, ${said('c.reply_body')},
              (SELECT nn.id FROM call_steps nn JOIN call_steps nx ON nx.key = nn.key WHERE nn.script_id = $1 AND nx.id = c.next_step_id),
              c.ending
       FROM call_choices c
       JOIN call_steps os ON os.id = c.step_id
       JOIN call_steps ns ON ns.script_id = $1 AND ns.key = os.key
       WHERE c.script_id = ${antibiotics}`,
      [scriptId, bucket.name]
    );
    return { bucketId, flowId, scriptId };
  });
}
