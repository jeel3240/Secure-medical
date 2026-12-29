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
import { grantPermission } from '../src/db/permissions';
import { bucketByKey } from '../src/db/buckets';
import { startConversation } from '../src/db/flows';

/** A time: the database's now, a moment, or how long before or after now - the database's clock, not this process's. */
export type When = 'now' | Date | { ago: string } | { in: string };

/** A conversation written as a row, for a check that wants it at a given point. */
export interface ConversationRow {
  status: 'open' | 'completed' | 'expired' | 'suppressed' | 'review' | 'called_in';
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
  /**
   * The contact's source at EZ Texting - kept on its arrival. With no conversation
   * yet there is no arrival: held, in this process, for the arrival its first
   * conversation brings (`seedConversation`).
   */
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
   * while 028 was deploying, which 045 (B13) filled in, so production holds none
   * since; kept for the readers' fallback. Read as received when its row was made,
   * with no source (`RECEIVED_SQL`, B11).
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

/** A seeded lead's source, held for its first arrival while it has no conversation (B13: the lead no longer keeps one). */
const heldSource = new Map<number, string | null>();

const suppressedBy = (spec: ConversationSpec) => ('start' in spec ? spec.start : spec.status) === 'suppressed';

async function seedOn(q: PoolClient, lead: SeedLead): Promise<Seeded> {
  const bucketId = await bucketOf(q, lead.bucket);
  const received = await moment(q, lead.received);
  const source = lead.source ?? null;

  const leadId: number = (
    await q.query(
      // Only the person, made when it was received: its source and createdAt are its arrival's (B13).
      `INSERT INTO leads (phone, first_name, last_name, email, created_at, has_unread_inbound, assigned_to, assigned_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $7::int IS NULL THEN NULL ELSE now() END)
       RETURNING id`,
      [lead.phone, lead.firstName ?? null, lead.lastName ?? null, lead.email ?? null, received, lead.unread ?? false, lead.assignedTo ?? null]
    )
  ).rows[0].id;

  const spec = lead.conversation;
  if (spec === null) {
    heldSource.set(leadId, source);
    return { leadId, conversationId: null, arrivalId: null };
  }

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
  // The lead's first in the bucket arrives with it: dated with the lead's
  // "Received", its source and createdAt the person's first arrival's - or, with
  // none, the lead made when it arrived and the source it was seeded with (B13). A
  // later one is asking again, not arriving again (B09, `dev:ask-again`).
  const { rows } = await q.query(
    `SELECT first.source, COALESCE(first.ezt_added_at, l.created_at) AS ezt_added_at,
            COALESCE(first.ezt_added_at, l.created_at) AS received,
            EXISTS (SELECT 1 FROM bucket_arrivals a WHERE a.lead_id = l.id AND a.bucket_id = $2) AS arrived
     FROM leads l
     LEFT JOIN LATERAL (
       SELECT a.source, a.ezt_added_at FROM bucket_arrivals a WHERE a.lead_id = l.id ORDER BY a.arrived_at, a.id LIMIT 1
     ) first ON true
     WHERE l.id = $1`,
    [leadId, bucketId]
  );
  const lead = rows[0];
  if (lead.arrived) return { leadId, conversationId, arrivalId: null };
  const arrivalId = await recordArrival(q, {
    leadId,
    bucketId,
    eztAddedAt: lead.ezt_added_at?.toISOString() ?? null,
    source: lead.source ?? heldSource.get(leadId) ?? null,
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
  // moved to its "- In app" group (`bucket_arrivals_one_unmoved`, B24): moved here.
  await q.query(
    `UPDATE bucket_arrivals SET moved_at = $3 WHERE lead_id = $1 AND bucket_id = $2 AND moved_at IS NULL`,
    [leadId, bucketId, at]
  );
  const conversationId = arrival.conversation ? await writeConversation(q, leadId, bucketId, arrival.conversation, at) : null;
  // The same contact, so its first `createdAt`: a returning person keeps it (B24) -
  // their first arrival's, or when the lead was made.
  const { rows } = await q.query(
    `SELECT COALESCE(
       (SELECT a.ezt_added_at FROM bucket_arrivals a WHERE a.lead_id = l.id ORDER BY a.arrived_at, a.id LIMIT 1),
       l.created_at) AS ezt_added_at
     FROM leads l WHERE l.id = $1`,
    [leadId]
  );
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
 * stop line, voicemail, link text (B50), hold and busy lines (B53), next-day voicemail (F28) -
 * antibiotics', each starting with the bucket's name and a colon, as `seedBucket`
 * gives them, so a check can tell whose words are said; its stop words and voice
 * antibiotics' as they are. `key` and `name` are
 * the check's own words, never input. The database as it is now: an upgrade
 * check writes its buckets out itself.
 */
export function bucketInsertSql(key: string, name: string): string {
  const said = (column: string) => `'${name}: ' || ${column}`;
  return `INSERT INTO buckets (key, name, missed_call_text, missed_call_speech, opt_out_words, opt_out_body, voicemail_body, link_text,
                               voice, hold_body, hold_next_body, hold_place_body, busy_body, call_back_voicemail_body)
          SELECT '${key}', '${name}', ${said('missed_call_text')}, ${said('missed_call_speech')},
                 opt_out_words, ${said('opt_out_body')}, ${said('voicemail_body')}, ${said('link_text')},
                 voice, ${said('hold_body')}, ${said('hold_next_body')}, ${said('hold_place_body')}, ${said('busy_body')},
                 ${said('call_back_voicemail_body')}
          FROM buckets WHERE key = 'antibiotics'`;
}

/** A bucket of a check's own, for a check about several. */
export interface SeedBucket {
  key: string;
  name: string;
  /**
   * Antibiotics' knowledge pack named for it (`knowledge_key`, B36) - the only
   * one this build has - so Seri can take its calls. None when not given, as
   * every new bucket: since B54 none of its leads is called then, its calls on or
   * not.
   */
  pack?: boolean;
  /**
   * Its calls switched on (`buckets.calls_on`, B34) - the one switch for them,
   * Seri's too since B58 - as if from its start, no `calls_since`. Off when not
   * given, as every new bucket.
   */
  calls?: boolean;
  /**
   * Its texts switched on (`buckets.texts_on`, B26): the poller reads its group,
   * the opener retry and the resend take its conversations. Off when not given,
   * as every new bucket.
   */
  texts?: boolean;
}

/**
 * Makes a bucket, as a migration adding one would: its own missed-call text and
 * line and call lines (`bucketInsertSql`), its own flow, active, holding no
 * questions - a check gives that bucket's conversations as rows - and, when
 * asked, its texts on, a knowledge pack and its calls on. Never a robot script:
 * no bucket has one since B54. Returns their ids.
 */
export function seedBucket(db: Pool | PoolClient, bucket: SeedBucket): Promise<{ bucketId: number; flowId: number }> {
  return inTransaction(db, async (q) => {
    const bucketId: number = (await q.query(`${bucketInsertSql(bucket.key, bucket.name)} RETURNING id`)).rows[0].id;
    if (bucket.calls) await q.query(`UPDATE buckets SET calls_on = true WHERE id = $1`, [bucketId]);
    if (bucket.texts) await q.query(`UPDATE buckets SET texts_on = true WHERE id = $1`, [bucketId]);
    if (bucket.pack) await q.query(`UPDATE buckets SET knowledge_key = 'antibiotics' WHERE id = $1`, [bucketId]);
    const flowId: number = (
      await q.query(
        `INSERT INTO flows (key, name, responded_points, review_body, is_active, bucket_id) VALUES ($1, $2, 10, 'x', true, $3) RETURNING id`,
        [bucket.key, bucket.name, bucketId]
      )
    ).rows[0].id;
    return { bucketId, flowId };
  });
}

/** A call list's states (`call_lists_state_known`, C01). */
export type SeedListState = 'draft' | 'calling' | 'paused' | 'done' | 'cancelled';

/** A call list of a check's own (Phase 9, C01). */
export interface SeedCallList {
  /** 'Test list' when not given. */
  name?: string;
  /** Its key or id; antibiotics when not given. */
  bucket?: BucketRef;
  /** `draft` when not given. Calling, paused and done have started; done has finished. */
  state?: SeedListState;
  /** Who uploaded it; the seed's own agent, made once, when not given. */
  createdBy?: number;
}

/**
 * The user a seeded list is uploaded by when the check names none - made once
 * per database, found after.
 */
async function listUploader(q: PoolClient): Promise<number> {
  const found = await q.query(`SELECT id FROM users WHERE email = 'lists-seed@example.com'`);
  if (found.rows.length > 0) return found.rows[0].id;
  return (
    await q.query(
      `INSERT INTO users (email, password_hash, name, role) VALUES ('lists-seed@example.com', 'x', 'List seed', 'agent') RETURNING id`
    )
  ).rows[0].id;
}

/**
 * Makes a call list, as an upload would before C07 reads a file: its caller's
 * name and each line its own column's name, so a check can tell which line was
 * said - never the client's words, which C09 gives as the defaults. Returns its id.
 */
export function seedCallList(db: Pool | PoolClient, list: SeedCallList = {}): Promise<number> {
  return inTransaction(db, async (q) => {
    const bucketId = await bucketOf(q, list.bucket);
    const createdBy = list.createdBy ?? (await listUploader(q));
    const state = list.state ?? 'draft';
    const started = state === 'calling' || state === 'paused' || state === 'done';
    return (
      await q.query(
        `INSERT INTO call_lists (name, bucket_id, file_name, caller_name, message, ask_line, form_sent_line, voicemail_line,
                                 last_voicemail_line, goodbye_line, form_text, state, created_by, started_at, done_at)
         VALUES ($1, $2, 'test.csv', 'Test caller', 'message {caller_name}', 'ask line', 'form sent line',
                 'voicemail line {next_call}', 'last voicemail line', 'goodbye line', 'form text {link}',
                 $3, $4, CASE WHEN $5 THEN now() END, CASE WHEN $3 = 'done' THEN now() END)
         RETURNING id`,
        [list.name ?? 'Test list', bucketId, state, createdBy, started]
      )
    ).rows[0].id;
  });
}

/** A customer of a seeded list: the file's values, and where it stands. */
export interface SeedListCustomer {
  /** As read, E.164; `null` for a bad number, which is then set aside as one. */
  phone: string | null;
  /** The phone as the file gave it; the read phone, or 'not a phone', when not given. */
  phoneGiven?: string;
  firstName?: string;
  customerId?: string;
  email?: string;
  product?: string;
  /** Its line in the file; the next after the list's last when not given. */
  rowNumber?: number;
  /** Why it is never called; `bad_number` by itself for a `null` phone. */
  setAside?: 'dnc' | 'bad_number' | 'duplicate' | 'already_lead' | 'other_list';
  tries?: number;
  notPlaced?: number;
  result?: 'reached' | 'form_sent' | 'form_filled' | 'not_reached' | 'stopped_dnc' | 'stopped_lead';
  /** `false`: no permission to be called, which the upload would have given (F01) - for a check of the refusal (F04). */
  grant?: false;
}

/** Makes one customer in a list - a row of its file. Returns its id. */
export function seedListCustomer(db: Pool | PoolClient, listId: number, customer: SeedListCustomer): Promise<number> {
  return inTransaction(db, async (q) => {
    const setAside = customer.setAside ?? (customer.phone === null ? 'bad_number' : null);
    const id: number = (
      await q.query(
        `INSERT INTO list_customers (list_id, row_number, customer_id, first_name, email, phone_given, phone, product,
                                     set_aside, tries, not_placed, result)
         VALUES ($1, COALESCE($2, (SELECT COALESCE(max(row_number), 0) + 1 FROM list_customers WHERE list_id = $1)),
                 $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id`,
        [
          listId,
          customer.rowNumber ?? null,
          customer.customerId ?? null,
          customer.firstName ?? null,
          customer.email ?? null,
          customer.phoneGiven ?? customer.phone ?? 'not a phone',
          customer.phone,
          customer.product ?? null,
          setAside,
          customer.tries ?? 0,
          customer.notPlaced ?? 0,
          customer.result ?? null,
        ]
      )
    ).rows[0].id;
    // As the upload grants it (F01): a customer with a phone may be called.
    if (customer.phone !== null && customer.grant !== false) await grantPermission(q, customer.phone, 'list_upload', { listCustomerId: id });
    return id;
  });
}

/** A list customer's call, as a check wants it (C02). */
export interface SeedListCall {
  /** Twilio's id for it; none, as before Twilio confirms placing it, when not given. */
  callSid?: string;
  /** How it ended; none - under way - when not given. */
  outcome?: 'answered' | 'voicemail' | 'no_answer' | 'busy' | 'failed' | 'canceled';
  /** Its result (`calls.script_result`); none when not given. */
  scriptResult?: string;
  /** Who took its transfer. */
  agentId?: number;
  answeredBy?: 'human' | 'machine' | 'fax' | 'unknown';
  /** When it started; now when not given. Ended a minute after, when it has an outcome. */
  startedAt?: When;
  /** On hold since then. */
  heldAt?: When;
  /** The key pressed, now. */
  keyPressed?: '1' | '2';
}

/**
 * Makes a call for a list customer: automated, with no lead and no
 * conversation, never Seri's - written directly, as nothing places one before
 * C12. Returns its id.
 */
export function seedListCall(db: Pool | PoolClient, listCustomerId: number, call: SeedListCall = {}): Promise<number> {
  return inTransaction(db, async (q) => {
    const values: unknown[] = [listCustomerId, call.callSid ?? null, call.outcome ?? null, call.scriptResult ?? null,
      call.agentId ?? null, call.answeredBy ?? null, call.keyPressed ?? null];
    const started = at(call.startedAt ?? 'now', values);
    const held = call.heldAt ? at(call.heldAt, values) : 'NULL';
    const id: number = (
      await q.query(
        `INSERT INTO calls (list_customer_id, direction, twilio_call_sid, outcome, script_result, agent_id, answered_by,
                            key_pressed, pressed_at, started_at, ended_at, duration_sec, held_at)
         VALUES ($1, 'automated', $2, $3, $4, $5, $6, $7, CASE WHEN $7::text IS NOT NULL THEN now() END,
                 ${started}, CASE WHEN $3::text IS NOT NULL THEN ${started} + interval '1 minute' END,
                 CASE WHEN $3::text IS NOT NULL THEN CASE WHEN $3 = 'answered' THEN 60 ELSE 0 END END, ${held})
         RETURNING id`,
        values
      )
    ).rows[0].id;
    // As a 2 grants it (F01, `listCallResult`): the customer may be texted.
    if (call.keyPressed === '2') {
      const phone: string | null = (await q.query(`SELECT phone FROM list_customers WHERE id = $1`, [listCustomerId])).rows[0]?.phone ?? null;
      if (phone !== null) await grantPermission(q, phone, 'pressed_2', { callId: id });
    }
    return id;
  });
}

let besidePhone = 900;

/**
 * A list customer's call that has ended, in a list of its own, seeded beside a
 * check's leads' calls (C02): every read the check proves then runs with a call
 * that has no lead in the table, and must give the leads the same answer.
 * `uploadedBy` is one of the check's own users, so no other user is added. By
 * default nobody took it and nobody answered, an hour ago; `call` says otherwise.
 * Returns its id.
 */
export async function seedListCallBeside(db: Pool, uploadedBy: number, call: SeedListCall = {}): Promise<number> {
  const listId = await seedCallList(db, { state: 'calling', createdBy: uploadedBy });
  const customer = await seedListCustomer(db, listId, { phone: `+1555555${String(besidePhone++).padStart(4, '0')}` });
  return seedListCall(db, customer, {
    callSid: `LIST-BESIDE-${customer}`,
    outcome: 'no_answer',
    scriptResult: 'unanswered',
    startedAt: { ago: '1 hour' },
    ...call,
  });
}
