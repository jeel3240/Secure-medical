/**
 * Proves migration 060 (F08) over a database in 059's shape: every callback keeps
 * every column - an agent's, a missed call's, Seri's - and afterwards a callback
 * may name a list customer instead of a lead, Seri's kind alone, one open each;
 * one naming both or neither is refused. The pattern: docs/TESTING.md, "Upgrade
 * checks".
 *
 *   scripts/live-checks.sh list-callbacks-upgrade-check
 */
import { check, failureCount, refusedBy, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const id = async (sql: string, values: unknown[] = []): Promise<number> => Number((await pool.query(sql, values)).rows[0].id);

async function main() {
  await refuseUnlessEmpty();

  console.log('to 059');
  check('migrated to 059, and stopped there', migrateTo('059'), 'applied 59 migration(s) up to 059');
  const bucket = await id(`SELECT id FROM buckets WHERE key = 'antibiotics'`);
  const flow = await id(`SELECT id FROM flows WHERE bucket_id = $1 AND is_active`, [bucket]);
  const agent = await id(`INSERT INTO users (email, password_hash, name, role) VALUES ('a@example.com', 'x', 'A', 'agent') RETURNING id`);
  const lead = await id(`INSERT INTO leads (phone, first_name) VALUES ('+15550005001', 'Lee') RETURNING id`);
  const conversation = await id(`INSERT INTO conversations (lead_id, flow_id, status, score) VALUES ($1, $2, 'open', 0) RETURNING id`, [lead, flow]);
  const seriCall = await id(
    `INSERT INTO calls (lead_id, conversation_id, direction, twilio_call_sid) VALUES ($1, $2, 'automated', 'CA-OLD-S') RETURNING id`,
    [lead, conversation]
  );
  await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at) VALUES ($1, $2, now() + interval '1 day')`, [lead, agent]);
  await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at, reason) VALUES ($1, $2, now(), 'missed_call')`, [lead, agent]);
  await pool.query(
    `INSERT INTO callbacks (lead_id, scheduled_at, reason, booked_by_call_id, note) VALUES ($1, now(), 'ai_booked', $2, 'Wants a call')`,
    [lead, seriCall]
  );
  const before = await rowsOf('callbacks');

  console.log('\n060');
  check('applied', migrateTo('060'), 'applied 1 migration(s) up to 060');
  check('every callback as it was', asBefore(before, await rowsOf('callbacks')), before);

  const list = await id(
    `INSERT INTO call_lists (name, bucket_id, file_name, caller_name, message, ask_line, form_sent_line, voicemail_line,
                             last_voicemail_line, goodbye_line, form_text, state, created_by)
     VALUES ('L', $1, 'l.csv', 'C', 'm', 'a', 'f', 'v', 'lv', 'g', 't {link}', 'calling', $2) RETURNING id`,
    [bucket, agent]
  );
  const customer = await id(
    `INSERT INTO list_customers (list_id, row_number, phone_given, phone) VALUES ($1, 1, '+15550005002', '+15550005002') RETURNING id`,
    [list]
  );
  const listCall = (sid: string) =>
    id(`INSERT INTO calls (list_customer_id, direction, twilio_call_sid, outcome) VALUES ($1, 'automated', $2, 'answered') RETURNING id`, [customer, sid]);
  const insert = (cols: string, values: unknown[]) =>
    refusedBy(() => pool.query(`INSERT INTO callbacks (${cols}) VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')})`, values));
  const seri = 'list_customer_id, scheduled_at, reason, booked_by_call_id';

  check('a list customer\'s, Seri\'s kind: accepted', await insert(seri, [customer, new Date(), 'ai_booked', await listCall('CA-L-1')]), 'allowed');
  check(
    'a second open one: refused',
    await insert(seri, [customer, new Date(), 'ai_booked', await listCall('CA-L-2')]),
    'callbacks_one_open_per_list_customer'
  );
  check(
    'an agent\'s kind for a list customer: refused',
    await insert('list_customer_id, agent_id, scheduled_at', [customer, agent, new Date()]),
    'callbacks_list_customer_ai_only'
  );
  check(
    'both a lead and a list customer: refused',
    await insert('lead_id, list_customer_id, scheduled_at, reason, booked_by_call_id', [lead, customer, new Date(), 'ai_booked', await listCall('CA-L-3')]),
    'callbacks_one_party'
  );
  check('neither: refused', await insert('agent_id, scheduled_at', [agent, new Date()]), 'callbacks_one_party');

  console.log('\nthe rest, over the same rows');
  migrateTo();
  check('the callbacks still there', (await rowsOf('callbacks')).length, before.length + 1);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
