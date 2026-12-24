/**
 * Proves migration 056 (E12) over a database in 055's shape: every call to us saved
 * `answered` with nobody on it - a caller who hung up before anyone took it, closed
 * by the left-open sweep from Twilio's record of the caller's side - becomes
 * `missed`, no talk time, each with a `call.outcome_corrected` record keeping what
 * it was; every other call is as it was. The pattern: docs/TESTING.md, "Upgrade
 * checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh missed-calls-saved-answered-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

async function main() {
  await refuseUnlessEmpty();

  console.log('to 055');
  check('migrated to 055, and stopped there', migrateTo('055'), 'applied 55 migration(s) up to 055');

  // A lead, a list customer and their calls - written out by plain SQL as 055 has them.
  const user = (await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('up@example.com', 'x', 'Up', 'agent') RETURNING id`)).rows[0].id;
  const bucket = (await pool.query(`SELECT id FROM buckets WHERE key = 'antibiotics'`)).rows[0].id;
  const lead = (await pool.query(`INSERT INTO leads (phone, first_name) VALUES ('+15550000801', 'Caller') RETURNING id`)).rows[0].id;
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
      `INSERT INTO list_customers (list_id, row_number, customer_id, first_name, phone_given, phone)
       VALUES ($1, 2, 'C-1', 'Ana', '602-555-0130', '+16025550130') RETURNING id`,
      [list]
    )
  ).rows[0].id;
  const call = (sql: string, values: unknown[]) => pool.query(sql, values);
  // Wrong: answered, nobody on it - a list customer's call back and a lead's ring to everyone.
  await call(`INSERT INTO calls (list_customer_id, direction, twilio_call_sid, started_at, ended_at, outcome, duration_sec)
              VALUES ($1, 'inbound', 'UP-LIST-WRONG', now(), now(), 'answered', 4)`, [customer]);
  await call(`INSERT INTO calls (lead_id, direction, twilio_call_sid, started_at, ended_at, outcome, duration_sec)
              VALUES ($1, 'inbound', 'UP-LEAD-WRONG', now(), now(), 'answered', 7)`, [lead]);
  // Right, and left alone: taken; missed already; an agent's call; one still open.
  await call(`INSERT INTO calls (list_customer_id, agent_id, direction, twilio_call_sid, started_at, ended_at, outcome, duration_sec)
              VALUES ($1, $2, 'inbound', 'UP-LIST-TAKEN', now(), now(), 'answered', 60)`, [customer, user]);
  await call(`INSERT INTO calls (lead_id, direction, twilio_call_sid, started_at, ended_at, outcome, duration_sec)
              VALUES ($1, 'inbound', 'UP-LEAD-MISSED', now(), now(), 'missed', 0)`, [lead]);
  await call(`INSERT INTO calls (lead_id, agent_id, direction, twilio_call_sid, started_at, ended_at, outcome, duration_sec)
              VALUES ($1, $2, 'outbound', 'UP-AGENT', now(), now(), 'answered', 90)`, [lead, user]);
  await call(`INSERT INTO calls (lead_id, direction, twilio_call_sid, started_at) VALUES ($1, 'inbound', 'UP-OPEN', now())`, [lead]);
  const wrong = ['UP-LIST-WRONG', 'UP-LEAD-WRONG'];
  const before = (await rowsOf('calls')).filter((r) => !wrong.includes(String(r.twilio_call_sid)));

  console.log('\n056');
  check('applied', migrateTo('056'), 'applied 1 migration(s) up to 056');
  const calls = await rowsOf('calls');
  check('the two nobody took: missed, no talk time', calls.filter((r) => wrong.includes(String(r.twilio_call_sid))).map((r) => [r.twilio_call_sid, r.outcome, r.duration_sec]), [
    ['UP-LIST-WRONG', 'missed', 0],
    ['UP-LEAD-WRONG', 'missed', 0],
  ]);
  check('every other call as it was', asBefore(before, calls.filter((r) => !wrong.includes(String(r.twilio_call_sid)))), before);
  const records = await pool.query(
    `SELECT a.action, a.actor_id, a.lead_id, a.list_customer_id, a.detail - 'callId' AS detail, c.twilio_call_sid AS sid
     FROM activity_log a JOIN calls c ON c.id = (a.detail->>'callId')::int
     WHERE a.action = 'call.outcome_corrected' ORDER BY a.id`
  );
  check('each kept in the log: what it was, by nobody, naming whose call it was', records.rows, [
    { action: 'call.outcome_corrected', actor_id: null, lead_id: null, list_customer_id: customer, sid: 'UP-LIST-WRONG',
      detail: { from: 'answered', to: 'missed', durationSecWas: 4, because: 'nobody_took_it', migration: '056' } },
    { action: 'call.outcome_corrected', actor_id: null, lead_id: lead, list_customer_id: null, sid: 'UP-LEAD-WRONG',
      detail: { from: 'answered', to: 'missed', durationSecWas: 7, because: 'nobody_took_it', migration: '056' } },
  ]);

  console.log('\nthe rest, over the same rows');
  migrateTo();
  check('the calls still there', (await rowsOf('calls')).length, 6);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
