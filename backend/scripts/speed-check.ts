/**
 * How long each screen's read takes with a lot of leads - the number behind
 * "How fast it is" in docs/QUEUE.md, docs/ADMIN-LEADS.md and docs/DASHBOARD.md.
 *
 * Loads fake leads into an empty scratch database - with their conversations,
 * answers, messages, calls - the robot's too, and the call backs Seri books -
 * notes, callbacks, outcomes, pick-ups and people held for a second bucket, in the proportions
 * a year or two of real use would leave - and a call list of 100,000 customers
 * beside them, uploaded and worked for a few weeks (C26) - then times the
 * function behind each screen, and the reply path, the way the API calls them.
 *
 *   docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE speed'
 *   DATABASE_URL=postgres://app:app@localhost:5433/speed node scripts/migrate.js
 *   DATABASE_URL=postgres://app:app@localhost:5433/speed JWT_SECRET=x EZT_USERNAME=x \
 *     EZT_PASSWORD=x EZT_SEND_GROUP=weightloss npm run speed -- 50000
 *
 * It writes rows, so it refuses a database that already holds leads. Nothing
 * is sent anywhere. The numbers depend on the machine: compare runs on the
 * same one, before and after a change.
 */
import type { PoolClient } from 'pg';
import { applyReply } from '../src/api/reply-flow';
import { writeResultsCsv, type FileRow } from '../src/core/call-list-file';
import { getAdminConfig } from '../src/db/admin-config';
import { createList, finishDoneLists, listCustomers, listResults, lists, listSummary } from '../src/db/call-lists';
import { listCustomersToCall, stopUnreachableListCustomers } from '../src/db/list-dial';
import { leadsToCall } from '../src/db/auto-dial';
import { getOverview } from '../src/db/admin-overview';
import { listCallbacks } from '../src/db/callbacks';
import { getDashboard } from '../src/db/dashboard';
import { getLeadDetail } from '../src/db/lead-detail';
import { listAdminLeads } from '../src/db/leads';
import { pool } from '../src/db/pool';
import { missedListCalls } from '../src/db/missed-list-calls';
import { listQueue, queueByBucket } from '../src/db/queue';
import { getTimeline } from '../src/db/timeline';
import { bucketInsertSql } from './seed';

const LEADS = Math.max(1000, Number(process.argv[2]) || 50_000);

/**
 * `kind` (0-100) decides how far a lead got: 0-29 never answered, 30-39
 * partway, 40-74 finished, 75-82 offers only, 83-87 asked for a rep, 88-94
 * expired, 95-97 needs review, 98-100 blocked on arrival. Most finished leads
 * older than three days have been closed, as they would be.
 */
async function load(): Promise<void> {
  const q = (sql: string) => pool.query(sql);
  const flow = `(SELECT id FROM flows WHERE key = 'antibiotics')`;
  const question = (key: string) =>
    `(SELECT fq.id FROM flow_questions fq JOIN flows f ON f.id = fq.flow_id WHERE f.key = 'antibiotics' AND fq.key = '${key}')`;

  await q(`INSERT INTO users (email, password_hash, name, role)
           SELECT 'agent' || g || '@example.com', 'x', 'Agent ' || g, CASE WHEN g = 1 THEN 'superadmin' ELSE 'agent' END
           FROM generate_series(1, 10) g`);
  await q(`CREATE TABLE speed_plan AS
           SELECT g AS n, now() - (random() * interval '540 days') AS at, (random() * 100)::int AS kind
           FROM generate_series(1, ${LEADS}) g`);
  // In bulk, not through `seedLead` (scripts/seed.ts): 50,000 one at a time would
  // take minutes. The same three rows each - lead, conversation, arrival - B10.
  await q(`INSERT INTO leads (id, phone, first_name, last_name, created_at)
           SELECT n, '+1555' || lpad(n::text, 7, '0'), 'Lead' || n, 'Test', at FROM speed_plan`);
  await q(`SELECT setval('leads_id_seq', ${LEADS})`);
  await q(`INSERT INTO conversations (id, lead_id, status, step, flow_id, current_question_id, end_outcome, score, tier,
                                      invalid_count, expires_at, question_sent_at, completed_at, created_at, updated_at)
           SELECT n, n,
             CASE WHEN kind < 40 THEN (CASE WHEN at < now() - interval '7 days' THEN 'expired' ELSE 'open' END)
                  WHEN kind < 88 THEN 'completed' WHEN kind < 95 THEN 'expired' WHEN kind < 98 THEN 'review' ELSE 'suppressed' END,
             CASE WHEN kind < 30 THEN 10 WHEN kind < 40 THEN 20 WHEN kind < 88 THEN NULL WHEN kind < 98 THEN 10 END,
             ${flow},
             CASE WHEN kind < 30 THEN ${question('q1')} WHEN kind < 40 THEN ${question('q2')}
                  WHEN kind >= 88 AND kind < 98 THEN ${question('q1')} END,
             CASE WHEN kind >= 40 AND kind < 75 THEN 'completed' WHEN kind >= 75 AND kind < 83 THEN 'offers'
                  WHEN kind >= 83 AND kind < 88 THEN 'wants_contact' END,
             CASE WHEN kind < 30 THEN 0 WHEN kind < 40 THEN 30 WHEN kind < 75 THEN 55 + (n % 46) WHEN kind < 88 THEN 10
                  WHEN kind < 95 THEN 0 WHEN kind < 98 THEN 10 ELSE 0 END,
             CASE WHEN kind >= 40 AND kind < 75 THEN (CASE WHEN 55 + (n % 46) >= 75 THEN 'HOT' ELSE 'WARM' END)
                  WHEN kind >= 30 AND kind < 88 THEN 'LOW' WHEN kind >= 95 AND kind < 98 THEN 'LOW' END,
             CASE WHEN kind >= 95 AND kind < 98 THEN 2 ELSE 0 END,
             at + interval '7 days',
             at,
             CASE WHEN kind >= 40 AND kind < 88 THEN at + interval '20 minutes' END,
             at, at + interval '20 minutes'
           FROM speed_plan`);
  await q(`SELECT setval('conversations_id_seq', ${LEADS})`);
  // Each lead's arrival, as the poller writes it: `blocked` for a suppressed one.
  await q(`INSERT INTO bucket_arrivals (lead_id, bucket_id, arrived_at, ezt_added_at, source, result, conversation_id)
           SELECT n, (SELECT bucket_id FROM flows WHERE id = ${flow}), at, at, 'API',
                  CASE WHEN kind >= 98 THEN 'blocked' ELSE 'started' END, n
           FROM speed_plan`);

  const answer = (key: string, position: number, heading: string, choice: string, label: string, points: string, where: string, after: string) =>
    q(`INSERT INTO conversation_answers (conversation_id, lead_id, question_id, question_key, position, heading, choice, label, points, created_at)
       SELECT n, n, ${question(key)}, '${key}', ${position}, '${heading}', ${choice}, ${label}, ${points}, at + interval '${after}'
       FROM speed_plan WHERE ${where}`);
  await answer('q1', 10, 'Requested info', `CASE WHEN kind < 75 THEN '1' ELSE '2' END`, `CASE WHEN kind < 75 THEN 'Yes' ELSE 'No' END`,
    `CASE WHEN kind < 75 THEN 20 ELSE 0 END`, 'kind >= 30 AND kind < 88', '5 minutes');
  await answer('q2', 20, 'Used telemedicine', `'1'`, `'Yes'`, '15', 'kind >= 40 AND kind < 75', '10 minutes');
  await answer('q3', 30, 'Next step', `'2'`, `'Talk to an agent'`, '45', 'kind >= 40 AND kind < 75', '20 minutes');
  await answer('q1-a', 11, 'Offers', `CASE WHEN kind < 83 THEN '1' ELSE '2' END`,
    `CASE WHEN kind < 83 THEN 'Special offers' ELSE 'Learn more' END`, '0', 'kind >= 75 AND kind < 88', '20 minutes');

  await q(`INSERT INTO messages (lead_id, direction, body, ezt_message_id, delivery_status, created_at)
           SELECT n, 'outbound', 'eDrugstore: Hi Lead, did you recently request more info about ordering antibiotics online? Reply 1. Yes, 2. No.', 'o' || n, NULL, at
           FROM speed_plan WHERE kind < 98`);
  await q(`INSERT INTO messages (lead_id, direction, body, from_number, received_at, created_at)
           SELECT a.lead_id, 'inbound', a.choice, '1555' || lpad(a.lead_id::text, 7, '0'), a.created_at, a.created_at FROM conversation_answers a`);
  await q(`INSERT INTO messages (lead_id, direction, body, ezt_message_id, delivery_status, created_at)
           SELECT a.lead_id, 'outbound', 'Great. The next question follows here for the lead to answer.', 'r' || a.id, NULL, a.created_at + interval '2 seconds'
           FROM conversation_answers a`);

  // Why each was closed, and its conversation, as the app writes them since B04.
  await q(`INSERT INTO dispositions (lead_id, agent_id, value, reason, conversation_id, created_at)
           SELECT n, 1 + (n % 10), 'closed', (ARRAY['sold', 'not_interested', 'wrong_number'])[1 + n % 3], n, at + interval '1 day' FROM speed_plan
           WHERE kind >= 40 AND kind < 88 AND kind NOT BETWEEN 75 AND 82 AND at < now() - interval '3 days' AND n % 20 <> 0`);
  await q(`INSERT INTO notes (lead_id, agent_id, body, created_at)
           SELECT n, 1 + (n % 10), 'Spoke to the lead, will call back.', at + interval '1 hour' FROM speed_plan
           WHERE kind >= 40 AND kind < 75 AND n % 2 = 0`);
  await q(`INSERT INTO calls (lead_id, agent_id, twilio_call_sid, started_at, ended_at, duration_sec, outcome, direction, created_at)
           SELECT n, 1 + (n % 10), 'CA' || n || '-' || k, at + interval '1 hour' * k, at + interval '1 hour' * k + interval '2 minutes', 120,
                  CASE WHEN k = 1 THEN 'no_answer' ELSE 'answered' END, 'outbound', at + interval '1 hour' * k
           FROM speed_plan, generate_series(1, 2) k WHERE kind >= 40 AND kind < 75`);
  // The robot's call to every lead who never answered, an hour after the first
  // text (AUTO-CALLS.md), ending as such calls do. A "yes" nobody took was
  // called back by an agent an hour later - except in the last day, so a few
  // are still waiting, first in the queue (T22). Each for the lead's one
  // conversation, whose id is the lead's here (B15).
  await q(`INSERT INTO calls (lead_id, conversation_id, agent_id, twilio_call_sid, started_at, ended_at, duration_sec, outcome, direction,
                              script_result, created_at)
           SELECT n, n, CASE WHEN n % 20 = 18 THEN 1 + (n % 10) END, 'RB' || n, at + interval '1 hour',
                  at + interval '1 hour 1 minute', 60,
                  CASE WHEN n % 20 < 8 THEN 'no_answer' WHEN n % 20 < 12 THEN 'voicemail' ELSE 'answered' END, 'automated',
                  CASE WHEN n % 20 < 8 THEN 'unanswered' WHEN n % 20 < 12 THEN 'voicemail_left' WHEN n % 20 < 14 THEN 'not_interested'
                       WHEN n % 20 = 14 THEN 'callback_booked'
                       WHEN n % 20 = 15 THEN 'link_sent' WHEN n % 20 = 16 THEN 'no_response' WHEN n % 20 = 17 THEN 'hung_up'
                       WHEN n % 20 = 18 THEN 'transferred' ELSE 'transfer_missed' END,
                  at + interval '1 hour'
           FROM speed_plan WHERE kind < 30`);
  // A call back Seri booked on one robot call in twenty (A15), a day on: done
  // by an agent, except those booked in the last two days - some due now,
  // first in the queue, some still ahead; nobody's until someone picks the
  // lead up (A16).
  await q(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at, done_at, reason, booked_by_call_id, note, created_at)
           SELECT p.n, CASE WHEN p.at < now() - interval '2 days' THEN 1 + (p.n % 10) END, p.at + interval '1 day',
                  CASE WHEN p.at < now() - interval '2 days' THEN p.at + interval '1 day' END,
                  'ai_booked', c.id, 'Wants to order', p.at + interval '1 hour'
           FROM speed_plan p JOIN calls c ON c.twilio_call_sid = 'RB' || p.n
           WHERE p.kind < 30 AND p.n % 20 = 14`);
  await q(`INSERT INTO calls (lead_id, agent_id, twilio_call_sid, started_at, ended_at, duration_sec, outcome, direction, created_at)
           SELECT n, 1 + (n % 10), 'CB' || n, at + interval '2 hours', at + interval '2 hours 3 minutes', 180, 'answered', 'outbound',
                  at + interval '2 hours'
           FROM speed_plan WHERE kind < 30 AND n % 20 = 19 AND at < now() - interval '1 day'`);
  await q(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at, done_at, created_at)
           SELECT n, 1 + (n % 10), at + interval '2 days', CASE WHEN n % 3 = 0 THEN NULL ELSE at + interval '2 days' END, at + interval '1 hour'
           FROM speed_plan WHERE kind >= 40 AND kind < 75 AND n % 10 = 0`);
  await q(`UPDATE leads SET assigned_to = 1 + (id % 10), assigned_at = now() - interval '10 minutes' WHERE id % 500 = 0`);
  await q(`UPDATE leads SET has_unread_inbound = true WHERE id % 700 = 0`);
  // The rest of the activity log, a dozen records a lead - texts, calls, replies
  // read, notes, outcomes (docs/AUDIT.md) - so a read of it is timed against a log
  // of the size real use leaves, not one of pick-ups alone: with those only,
  // Postgres read the whole log for the held people's pick-ups (B28).
  await q(`INSERT INTO activity_log (at, actor_id, action, lead_id, detail)
           SELECT p.at + k * interval '10 minutes', 1 + (p.n % 10),
                  (ARRAY['sms.sent', 'call.started', 'call.ended', 'call.answered_by', 'call.recorded', 'call.transcribed',
                         'reply.read', 'note.added', 'callback.booked', 'callback.done', 'outcome.set', 'lead.released'])[k],
                  p.n, '{}'::jsonb
           FROM speed_plan p, generate_series(1, 12) k`);
  await q(`ANALYZE`);
}

/**
 * A second bucket with its held people, and the log's pick-ups that clear them -
 * loaded once Admin > Configuration has been timed: it reads the one bucket, and
 * refuses two until B31 (`onlyBucket`).
 */
async function loadSecondBucket(): Promise<void> {
  const q = (sql: string) => pool.query(sql);
  // A second bucket, and one person in a hundred sent to it while busy in the
  // first: held (B28), halfway between their arrival and now. Those held more
  // than two days ago have been picked up since; the rest wait, tagged Needs
  // review · 2 buckets.
  await q(bucketInsertSql('weightloss', 'Weight loss'));
  await q(`INSERT INTO bucket_arrivals (lead_id, bucket_id, arrived_at, ezt_added_at, source, result)
           SELECT n, (SELECT id FROM buckets WHERE key = 'weightloss'), at + (now() - at) / 2, at, 'API', 'held'
           FROM speed_plan WHERE n % 100 = 1 AND kind < 98`);
  // Every pick-up in the log, as the app writes one (db/claims.ts): each lead an
  // agent worked, an hour in, and each held one picked up since.
  await q(`INSERT INTO activity_log (at, actor_id, action, lead_id, detail)
           SELECT at + interval '1 hour', 1 + (n % 10), 'lead.picked_up', n, '{}'::jsonb FROM speed_plan WHERE kind >= 40 AND kind < 75
           UNION ALL
           SELECT a.arrived_at + interval '1 hour', 1 + (a.lead_id % 10), 'lead.picked_up', a.lead_id, '{}'::jsonb FROM bucket_arrivals a
           WHERE a.result = 'held' AND a.arrived_at < now() - interval '2 days'`);
  // And whoever holds a lead now picked it up, as the app records.
  await q(`INSERT INTO activity_log (at, actor_id, action, lead_id, detail)
           SELECT assigned_at, assigned_to, 'lead.picked_up', id, '{}'::jsonb FROM leads WHERE assigned_to IS NOT NULL`);
  await q(`DROP TABLE speed_plan`);
  // Vacuumed as well as analysed - the state autovacuum keeps a live database
  // in. Bulk-loaded and only analysed, every page looks unvisited: Postgres
  // prices each index-only read as a read of the table too, and chose worse
  // plans than production would (B28).
  await q(`VACUUM ANALYZE`);
}

/** A call list's customers, as the client's lists hold at most (`CALL-LISTS.md`, "The file"). */
const LIST_ROWS = 100_000;

/**
 * A file of `LIST_ROWS` customers - numbers in the 555 range, none a lead's but
 * every hundredth (set aside as already a lead), every 250th the row before's
 * number again (a duplicate), every 500th none at all (a bad number).
 */
function listFile(): FileRow[] {
  const rows: FileRow[] = [];
  for (let line = 1; line <= LIST_ROWS; line++) {
    const own = `+1555${String(1_000_000 + line).padStart(7, '0')}`;
    const phone =
      line % 500 === 0
        ? null
        : line % 250 === 0
          ? `+1555${String(1_000_000 + line - 1).padStart(7, '0')}`
          : line % 100 === 0
            ? `+1555${String(line / 100).padStart(7, '0')}`
            : own;
    rows.push({
      line,
      customerId: `C-${line}`,
      firstName: `Customer${line % 997}`,
      email: line % 3 === 0 ? null : `c${line}@example.com`,
      phoneGiven: phone ?? 'not a phone',
      phone,
      product: line % 2 === 0 ? 'Amoxicillin' : 'Doxycycline',
    });
  }
  return rows;
}

/**
 * Where a list's customers stand after a few weeks of calls: started; of those
 * still to call, a share tried, reached with a status, sent the form - its text
 * and code - and filling it in, or not reached after five tries; each try a call.
 */
async function workTheList(listId: number, by: number): Promise<void> {
  const q = (sql: string, values: unknown[] = []) => pool.query(sql, values);
  await q(`UPDATE call_lists SET state = 'calling', started_at = now() - interval '20 days' WHERE id = $1`, [listId]);
  const waiting = `list_id = $1 AND set_aside IS NULL`;
  await q(`UPDATE list_customers SET tries = 1 + row_number % 4, next_try_at = now() + interval '1 day' WHERE ${waiting} AND row_number % 20 IN (1, 2)`, [listId]);
  await q(
    `UPDATE list_customers SET tries = 1, result = 'reached',
            status = (ARRAY['sms', 'email', 'remove'])[1 + row_number % 3], status_from = 'rep', status_by = $2, status_at = now() - interval '5 days'
     WHERE ${waiting} AND row_number % 20 IN (3, 4, 5, 6)`,
    [listId, by]
  );
  await q(
    `UPDATE list_customers SET tries = 1, result = 'form_sent', form_code = md5(id::text), form_expires_at = now() + interval '20 days'
     WHERE ${waiting} AND row_number % 20 IN (7, 8, 9)`,
    [listId]
  );
  await q(
    `INSERT INTO list_texts (list_customer_id, body, state, created_at)
     SELECT id, 'eDrugstore: https://example.com/f/' || form_code, 'sent', now() - interval '10 days' FROM list_customers WHERE list_id = $1 AND form_code IS NOT NULL`,
    [listId]
  );
  // A third of those sent the form filled it in.
  await q(
    `INSERT INTO list_customer_details (list_customer_id, source, phone, email, street, city, state, zip, contact_by, created_at)
     SELECT id, 'form', phone, 'new' || id || '@example.com', '1 Test St', 'Testville', 'AZ', '85001', 'email', now() - interval '9 days'
     FROM list_customers WHERE list_id = $1 AND form_code IS NOT NULL AND row_number % 20 = 7`,
    [listId]
  );
  await q(
    `UPDATE list_customers SET result = 'form_filled', status = 'email', status_from = 'form', status_by = NULL, status_at = now() - interval '9 days'
     WHERE list_id = $1 AND form_code IS NOT NULL AND row_number % 20 = 7`,
    [listId]
  );
  await q(`UPDATE list_customers SET tries = 5, result = 'not_reached' WHERE ${waiting} AND row_number % 20 = 10`, [listId]);
  // A call for each try: placed, ended, its try settled.
  await q(
    `INSERT INTO calls (list_customer_id, direction, twilio_call_sid, started_at, ended_at, outcome, duration_sec, script_result, try_settled_at)
     SELECT lc.id, 'automated', 'CA-SPEED-' || lc.id || '-' || t, now() - make_interval(days => 15 - t), now() - make_interval(days => 15 - t),
            CASE WHEN lc.result IN ('reached', 'form_sent', 'form_filled') AND t = lc.tries THEN 'answered' ELSE 'no_answer' END, 0,
            CASE WHEN lc.result = 'reached' AND t = lc.tries THEN 'transferred'
                 WHEN lc.result IN ('form_sent', 'form_filled') AND t = lc.tries THEN 'link_sent' ELSE 'unanswered' END,
            now() - make_interval(days => 15 - t)
     FROM list_customers lc CROSS JOIN generate_series(1, 5) t
     WHERE lc.list_id = $1 AND t <= lc.tries`,
    [listId]
  );
  // Call backs nobody took (E10): one customer in a thousand rang back and was missed, and a rep has called half of
  // them back since - the Missed calls card lists the other half.
  await q(
    `INSERT INTO calls (list_customer_id, direction, twilio_call_sid, started_at, ended_at, outcome, duration_sec, created_at)
     SELECT lc.id, 'inbound', 'CA-SPEED-BACK-' || lc.id, now() - interval '2 days', now() - interval '2 days', 'missed', 0, now() - interval '2 days'
     FROM list_customers lc WHERE lc.list_id = $1 AND lc.phone IS NOT NULL AND lc.row_number % 1000 = 3`,
    [listId]
  );
  await q(
    `INSERT INTO calls (list_customer_id, agent_id, direction, twilio_call_sid, started_at, ended_at, outcome, duration_sec, created_at)
     SELECT lc.id, $2, 'outbound', 'CA-SPEED-REP-' || lc.id, now() - interval '1 day', now() - interval '1 day', 'answered', 60, now() - interval '1 day'
     FROM list_customers lc WHERE lc.list_id = $1 AND lc.phone IS NOT NULL AND lc.row_number % 2000 = 3`,
    [listId, by]
  );
  await q(`VACUUM ANALYZE`);
}

/** Runs `fn` in a transaction it rolls back: a write timed without keeping what it wrote. */
async function rolledBack(fn: (client: PoolClient) => Promise<unknown>): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
    await client.query('ROLLBACK');
  } finally {
    client.release();
  }
}

/** `fn`'s times over `runs` runs, fastest first. */
async function measure(fn: () => Promise<unknown>, runs = 7): Promise<number[]> {
  const ms: number[] = [];
  for (let i = 0; i < runs; i++) {
    const started = process.hrtime.bigint();
    await fn();
    ms.push(Number(process.hrtime.bigint() - started) / 1e6);
  }
  return ms.sort((a, b) => a - b);
}

function report(name: string, ms: number[]): void {
  const fmt = (n: number) => n.toFixed(1).padStart(8);
  console.log(`  ${name.padEnd(40)} median ${fmt(ms[Math.floor(ms.length / 2)])} ms   slowest ${fmt(ms[ms.length - 1])} ms`);
}

async function time(name: string, fn: () => Promise<unknown>): Promise<void> {
  report(name, await measure(fn));
}

async function main(): Promise<void> {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM leads');
  if (rows[0].n > 0) {
    console.error(`Refusing: this database already holds ${rows[0].n} leads. Give it an empty one.`);
    process.exit(1);
  }

  console.log(`loading ${LEADS.toLocaleString()} leads...`);
  await load();
  const config = await measure(() => getAdminConfig());
  await loadSecondBucket();
  const count = async (table: string) => (await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n.toLocaleString();
  console.log(
    `  ${await count('leads')} leads, ${await count('conversation_answers')} answers, ${await count('messages')} messages, ` +
      `${await count('calls')} calls, ${await count('dispositions')} outcomes`
  );

  // The list, loaded before anything is timed, so every read below runs beside it (C26).
  console.log(`loading a list of ${LIST_ROWS.toLocaleString()} customers...`);
  const by: number = (await pool.query(`SELECT id FROM users ORDER BY id LIMIT 1`)).rows[0].id;
  const bucketId: number = (await pool.query(`SELECT id FROM buckets WHERE key = 'antibiotics'`)).rows[0].id;
  // One customer's own number in 400 blocked already: set aside as DNC. Not a
  // multiple of 100, whose number is a lead's, or of 250, the row before's.
  await pool.query(
    `INSERT INTO dnc_list (phone, reason)
     SELECT '+1555' || lpad((1000000 + g)::text, 7, '0'), 'sms_stop' FROM generate_series(7, ${LIST_ROWS}, 400) g ON CONFLICT DO NOTHING`
  );
  const file = listFile();
  let listId = 0;
  const upload = await measure(async () => {
    listId = await createList({ name: 'Speed list', bucketId, callerName: 'Test caller', fileName: 'speed.csv', rows: file, by });
  }, 1);
  await workTheList(listId, by);
  const standing = (await pool.query(
    `SELECT count(*) FILTER (WHERE set_aside IS NOT NULL)::int AS aside, count(*) FILTER (WHERE result IS NOT NULL)::int AS results,
            count(*) FILTER (WHERE set_aside IS NULL AND result IS NULL)::int AS to_call FROM list_customers WHERE list_id = $1`,
    [listId]
  )).rows[0];
  console.log(
    `  ${LIST_ROWS.toLocaleString()} customers: ${standing.aside.toLocaleString()} set aside, ${standing.results.toLocaleString()} with a result, ` +
      `${standing.to_call.toLocaleString()} to call; ${await count('list_customer_details')} details, ${await count('list_texts')} texts, ${await count('calls')} calls in all`
  );

  const finished = (await pool.query(`SELECT lead_id FROM conversations WHERE end_outcome = 'completed' ORDER BY id DESC LIMIT 1`)).rows[0].lead_id;
  const partway = (await pool.query(`SELECT lead_id FROM conversations WHERE status = 'open' AND step = 20 ORDER BY id DESC LIMIT 1`)).rows[0]?.lead_id;

  console.log('\nthe queue - asked every five seconds by every agent');
  const queue = await listQueue();
  console.log(`  (${queue.total.toLocaleString()} leads in it)`);
  await time('as it opens', () => listQueue());
  await time('one tier', () => listQueue({ tier: ['HOT'] }));
  await time('a name search', () => listQueue({ q: 'Lead123' }));
  await time('the last 7 days', () => listQueue({ since: new Date(Date.now() - 7 * 864e5) }));
  await time('one bucket (B27)', () => listQueue({ bucket: ['antibiotics'] }));
  await time('the Missed calls card beside it (E10)', () => missedListCalls());

  console.log('\nAdmin > Leads');
  await time('every lead, first page', () => listAdminLeads({}));
  await time('one status', () => listAdminLeads({ status: 'ready' }));
  await time('a late page', () => listAdminLeads({ page: 400 }));
  await time('a name search', () => listAdminLeads({ q: 'Lead4999' }));
  await time('one call result (T23)', () => listAdminLeads({ call: 'voicemail_left' }));
  await time('Seri\'s call backs (A15)', () => listAdminLeads({ call: 'callback_booked' }));
  await time('one bucket (B29)', () => listAdminLeads({ bucket: ['antibiotics'] }));
  await time('Needs review, held people with it (B29)', () => listAdminLeads({ status: 'needs_review' }));

  console.log('\none lead');
  await time('the lead card', () => getLeadDetail(finished));
  await time('its timeline', () => getTimeline(finished));
  if (partway) {
    await time('a reply from the lead (not saved)', async () => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await applyReply(client, partway, '+15550000000', 'Test', { text: 'yes', optOut: false });
        await client.query('ROLLBACK');
      } finally {
        client.release();
      }
    });
  }

  console.log('\nthe robot - a look every half minute (AUTO-CALLS.md)');
  const now = new Date();
  await time('the leads due (B17)', () => leadsToCall({ now, since: new Date(now.getTime() - 864e5), waitMinutes: 60, only: null, limit: 50 }));

  console.log('\na call list of 100,000 customers (CALL-LISTS.md, C26)');
  report('the upload - createList, once', upload);
  await time('every list - the Lists page', () => lists());
  await time("one list's numbers", () => listSummary(listId));
  await time('its customers, first page', () => listCustomers(listId));
  await time('a Result filter', () => listCustomers(listId, { result: 'reached' }));
  await time('a late page', () => listCustomers(listId, { page: 1500 }));
  await time('a search', () => listCustomers(listId, { q: 'C-5000' }));
  await time('the pick of who is due', () => listCustomersToCall(50, null));
  await time("the look's stops (rolled back)", () => rolledBack((client) => stopUnreachableListCustomers(client)));
  await time('finishing done lists (rolled back)', () => rolledBack((client) => finishDoneLists(client)));
  report(
    'the results file, read and written',
    await measure(async () => {
      const results = await listResults(listId, by);
      writeResultsCsv(results!.header, results!.rows);
    }, 3)
  );

  console.log('\nthe dashboard - every person, every 30 seconds (DASHBOARD.md)');
  await time('today', () => getDashboard({ id: 3 }, 'today', 'America/Phoenix'));
  await time('7 days', () => getDashboard({ id: 3 }, '7d', 'America/Phoenix'));
  await time('30 days', () => getDashboard({ id: 3 }, '30d', 'America/Phoenix'));
  await time('its queue part alone', () => queueByBucket());

  console.log('\nthe rest');
  await time('My Callbacks, today', () => listCallbacks({ agentId: 3, when: 'today', timeZone: 'America/Phoenix' }));
  await time('Admin > Overview, 30 days', () => getOverview('30d', 'America/Phoenix'));
  report('Admin > Configuration (one bucket)', config);

  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
