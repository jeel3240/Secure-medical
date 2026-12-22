/**
 * Proves migration 053 (E09) over a database in 052's shape: every list call - the
 * robot's, its try settled - kept as it was; from here a list customer's call may
 * be inbound, a call back, but never settles a try, and an agent's outbound call
 * to them is still refused. The pattern: docs/TESTING.md, "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh list-call-backs-upgrade-check
 */
import { check, failureCount, refusedBy, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

async function main() {
  await refuseUnlessEmpty();

  console.log('to 052');
  check('migrated to 052, and stopped there', migrateTo('052'), 'applied 52 migration(s) up to 052');

  // A list, a customer and the robot's call to them, its try settled - written out by plain SQL as 052 has them.
  const user = (await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('up@example.com', 'x', 'Up', 'agent') RETURNING id`)).rows[0].id;
  const bucket = (await pool.query(`SELECT id FROM buckets WHERE key = 'antibiotics'`)).rows[0].id;
  const list = (
    await pool.query(
      `INSERT INTO call_lists (name, bucket_id, file_name, caller_name, message, ask_line, form_sent_line, voicemail_line,
                               last_voicemail_line, goodbye_line, form_text, state, created_by, started_at)
       VALUES ('Old list', $1, 'old.csv', 'Caller', 'message', 'ask', 'sent', 'voicemail {next_call}', 'last', 'bye', 'form {link}', 'calling', $2, now())
       RETURNING id`,
      [bucket, user]
    )
  ).rows[0].id;
  const customer = (
    await pool.query(
      `INSERT INTO list_customers (list_id, row_number, customer_id, first_name, email, phone_given, product, phone)
       VALUES ($1, 2, 'C-1', 'Ana', 'ana@example.com', '602-555-0130', 'Amoxicillin', '+16025550130') RETURNING id`,
      [list]
    )
  ).rows[0].id;
  await pool.query(
    `INSERT INTO calls (list_customer_id, direction, twilio_call_sid, started_at, outcome, script_result, ended_at, try_settled_at)
     VALUES ($1, 'automated', 'UP-ROBOT', now(), 'no_answer', 'unanswered', now(), now())`,
    [customer]
  );
  check(
    'before: a list customer\'s call back refused',
    await refusedBy(() => pool.query(`INSERT INTO calls (list_customer_id, direction, twilio_call_sid) VALUES ($1, 'inbound', 'UP-BEFORE')`, [customer])),
    'calls_list_call_is_automated'
  );
  const before = await rowsOf('calls');

  console.log('\n053');
  check('applied', migrateTo('053'), 'applied 1 migration(s) up to 053');
  check('every call as it was', asBefore(before, await rowsOf('calls')), before);
  await pool.query(`INSERT INTO calls (list_customer_id, direction, twilio_call_sid, started_at) VALUES ($1, 'inbound', 'UP-BACK', now())`, [customer]);
  check('a list customer\'s call back accepted', (await pool.query(`SELECT direction FROM calls WHERE twilio_call_sid = 'UP-BACK'`)).rows, [{ direction: 'inbound' }]);
  check(
    'but never settling a try',
    await refusedBy(() => pool.query(`UPDATE calls SET outcome = 'answered', ended_at = now(), try_settled_at = now() WHERE twilio_call_sid = 'UP-BACK'`)),
    'calls_try_settled_only_list'
  );
  check(
    'an agent\'s outbound call to them still refused',
    await refusedBy(() => pool.query(`INSERT INTO calls (list_customer_id, agent_id, direction) VALUES ($1, $2, 'outbound')`, [customer, user])),
    'calls_list_call_automated_or_inbound'
  );

  console.log('\nthe rest, over the same rows');
  migrateTo();
  check('the calls still there', (await rowsOf('calls')).length, 2);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
