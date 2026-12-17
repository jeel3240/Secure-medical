/**
 * Proves migration 047 (C01) over a database in 046's shape, as production holds
 * it: leads, their conversations, an agent's call and a robot call, notes,
 * activity rows and settings - and 047 applied over them adds the call lists'
 * tables, `activity_log.list_customer_id` and two settings rows, with every
 * existing row exactly as it was: list calls off, five tries. Then 049 (C03)
 * over 048's shape - a list, a customer called, its call, note and record - adds
 * the details and texts tables, every row as it was. Then 051 (C29) switches list
 * calls on, recorded once with the value it replaced, every other setting and
 * activity row as it was - and leaves a server already on alone.
 * The pattern: docs/TESTING.md, "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh call-lists-upgrade-check
 */
import { readFileSync } from 'fs';
import path from 'path';
import { check, failureCount, verdict } from './check';
import { asBefore, hasColumn, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const TABLES = ['users', 'leads', 'conversations', 'calls', 'notes', 'activity_log'];

const one = async (sql: string, values: unknown[] = []): Promise<number> => (await pool.query(sql, values)).rows[0].id;

async function main() {
  await refuseUnlessEmpty();

  console.log('to 046');
  check('migrated to 046, and stopped there', migrateTo('046'), 'applied 46 migration(s) up to 046');
  check('047 has not run: no call lists', (await pool.query(`SELECT to_regclass('public.call_lists') IS NULL AS none`)).rows[0].none, true);

  // Production's shape: an agent, two leads in antibiotics' flow, one called by an
  // agent and one by Seri, a note, and what the app wrote to the log about them.
  const agent = await one(`INSERT INTO users (email, password_hash, name, role) VALUES ('agent@example.com', 'x', 'Agent', 'agent') RETURNING id`);
  const flow = await one(`SELECT f.id FROM flows f JOIN buckets b ON b.id = f.bucket_id WHERE b.key = 'antibiotics' AND f.is_active`);
  const lead = (phone: string) => one(`INSERT INTO leads (phone, first_name) VALUES ($1, 'Test') RETURNING id`, [phone]);
  const conversation = (leadId: number) =>
    one(`INSERT INTO conversations (lead_id, flow_id, status, step) VALUES ($1, $2, 'open', 10) RETURNING id`, [leadId, flow]);
  const called = await lead('+15555550301');
  const robot = await lead('+15555550302');
  await conversation(called);
  const robotConversation = await conversation(robot);
  await pool.query(
    `INSERT INTO calls (lead_id, agent_id, direction, twilio_call_sid, outcome, duration_sec, started_at, ended_at)
     VALUES ($1, $2, 'outbound', 'CA-agent', 'answered', 42, now() - interval '1 hour', now() - interval '59 minutes')`,
    [called, agent]
  );
  await pool.query(
    `INSERT INTO calls (lead_id, direction, twilio_call_sid, conversation_id, answered_by, script_result, outcome, started_at, ended_at)
     VALUES ($1, 'automated', 'CA-robot', $2, 'human', 'transferred', 'answered', now() - interval '2 hours', now() - interval '118 minutes')`,
    [robot, robotConversation]
  );
  await pool.query(`INSERT INTO notes (lead_id, agent_id, body) VALUES ($1, $2, 'Called back')`, [called, agent]);
  await pool.query(`INSERT INTO activity_log (actor_id, action, lead_id, detail) VALUES ($1, 'lead.picked_up', $2, '{}')`, [agent, called]);
  await pool.query(`INSERT INTO activity_log (actor_id, action, lead_id, detail) VALUES (NULL, 'call.automated_started', $1, '{"callId": 2}')`, [robot]);

  const before = Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, await rowsOf(t)] as const)));
  const settingsBefore = (await pool.query(`SELECT key, value, updated_at FROM settings ORDER BY key`)).rows;

  console.log('\n047');
  check('applied', migrateTo('047'), 'applied 1 migration(s) up to 047');
  check(
    'the three tables made',
    (
      await pool.query(
        `SELECT to_regclass('public.call_lists') IS NOT NULL AND to_regclass('public.list_customers') IS NOT NULL
                AND to_regclass('public.list_customer_notes') IS NOT NULL AS made`
      )
    ).rows[0].made,
    true
  );
  check('the activity log names a list customer', await hasColumn('activity_log', 'list_customer_id'), true);
  for (const table of TABLES) {
    check(`every ${table} row as it was`, asBefore(before[table], await rowsOf(table)), before[table]);
  }
  check(
    'no activity row names a list customer',
    (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE list_customer_id IS NOT NULL`)).rows[0].n,
    0
  );

  const settingsAfter = (await pool.query(`SELECT key, value, updated_at FROM settings ORDER BY key`)).rows;
  const added = ['call_lists_on', 'list_call_tries'];
  check('every other setting as it was', settingsAfter.filter((s) => !added.includes(s.key)), settingsBefore);
  check(
    'list calls off, five tries',
    settingsAfter.filter((s) => added.includes(s.key)).map((s) => [s.key, s.value]),
    [
      ['call_lists_on', 'false'],
      ['list_call_tries', '5'],
    ]
  );

  console.log('\nto 048, a list called');
  check('048 applied', migrateTo('048'), 'applied 1 migration(s) up to 048');
  // A list as 048 leaves it: a customer called, ended, with a note and a record.
  const list = await one(
    `INSERT INTO call_lists (name, bucket_id, caller_name, message, ask_line, form_sent_line, voicemail_line, last_voicemail_line,
                             goodbye_line, form_text, state, created_by, started_at)
     SELECT 'A list', id, 'Test caller', 'm', 'a', 'f', 'v', 'l', 'g', '{link}', 'calling', $1, now() FROM buckets WHERE key = 'antibiotics'
     RETURNING id`,
    [agent]
  );
  const customer = await one(
    `INSERT INTO list_customers (list_id, row_number, first_name, phone_given, phone, tries, result, form_code, form_expires_at)
     VALUES ($1, 1, 'Test', '(555) 555-0321', '+15555550321', 1, 'form_sent', 'code-1', now() + interval '1 month') RETURNING id`,
    [list]
  );
  await pool.query(
    `INSERT INTO calls (list_customer_id, direction, twilio_call_sid, outcome, key_pressed, pressed_at, try_settled_at, started_at, ended_at)
     VALUES ($1, 'automated', 'CA-LIST', 'answered', '2', now(), now(), now() - interval '2 minutes', now())`,
    [customer]
  );
  await pool.query(`INSERT INTO list_customer_notes (list_customer_id, author_id, body) VALUES ($1, $2, 'Pressed 2')`, [customer, agent]);
  await pool.query(`INSERT INTO activity_log (action, list_customer_id, detail) VALUES ('list_customer.key_pressed', $1, '{"key": "2"}')`, [customer]);
  const lists = ['call_lists', 'list_customers', 'list_customer_notes', 'calls', 'activity_log'];
  const listsBefore = Object.fromEntries(await Promise.all(lists.map(async (t) => [t, await rowsOf(t)] as const)));

  console.log('\n049');
  check('applied', migrateTo('049'), 'applied 1 migration(s) up to 049');
  for (const table of lists) {
    check(`every ${table} row as it was`, await rowsOf(table), listsBefore[table]);
  }
  check(
    'the two tables made, empty',
    (await pool.query(`SELECT (SELECT count(*)::int FROM list_customer_details) AS details, (SELECT count(*)::int FROM list_texts) AS texts`)).rows[0],
    { details: 0, texts: 0 }
  );

  console.log('\n051, list calls switched on (C29)');
  check('050 applied', migrateTo('050'), 'applied 1 migration(s) up to 050');
  const switchOf = async () =>
    (await pool.query(`SELECT value FROM settings WHERE key = 'call_lists_on'`)).rows[0].value;
  const switchedRecords = async () =>
    (await pool.query(`SELECT actor_id, detail FROM activity_log WHERE action = 'list_calls.switched' ORDER BY id`)).rows;
  check('off before it, as production holds it', await switchOf(), 'false');
  const otherSettings = async () =>
    (await pool.query(`SELECT key, value, updated_at FROM settings WHERE key <> 'call_lists_on' ORDER BY key`)).rows;
  const settingsBefore051 = await otherSettings();
  const activityBefore051 = await rowsOf('activity_log');
  check('051 applied', migrateTo('051'), 'applied 1 migration(s) up to 051');
  check('on', await switchOf(), 'true');
  check('recorded once, with what it replaced, no person', await switchedRecords(), [
    { actor_id: null, detail: { from: 'false', to: 'true', via: 'migration' } },
  ]);
  check('every other setting as it was', await otherSettings(), settingsBefore051);
  check(
    'every earlier activity row as it was',
    asBefore(activityBefore051, await rowsOf('activity_log')),
    activityBefore051
  );
  // A server already on - switched by hand - is left alone: the file run again
  // over it, rolled back, changes and records nothing.
  const sql = readFileSync(path.join(__dirname, '../src/db/migrations/051_call_lists_on.sql'), 'utf8');
  const again = await pool.connect();
  try {
    await again.query('BEGIN');
    await again.query(sql);
    const { rows } = await again.query(
      `SELECT (SELECT value FROM settings WHERE key = 'call_lists_on') AS value,
              (SELECT count(*)::int FROM activity_log WHERE action = 'list_calls.switched') AS records`
    );
    check('already on: left on, nothing more recorded', rows[0], { value: 'true', records: 1 });
  } finally {
    await again.query('ROLLBACK');
    again.release();
  }

  // Every later migration over these rows too, so one that cannot run over them fails here.
  migrateTo();

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
