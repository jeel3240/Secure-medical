/**
 * Proves migration 061 (F13) over a database in 060's shape: every call keeps every
 * column, and afterwards `call_details_heard` takes a detail for a call - one of the
 * four fields, a value of 1 to 200 characters - and refuses any other field, an
 * empty value, a call that does not exist, and every change and delete. The
 * pattern: docs/TESTING.md, "Upgrade checks".
 *
 *   scripts/live-checks.sh call-details-heard-upgrade-check
 */
import { check, failureCount, refusedBy, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const id = async (sql: string, values: unknown[] = []): Promise<number> => Number((await pool.query(sql, values)).rows[0].id);

async function main() {
  await refuseUnlessEmpty();

  console.log('to 060');
  check('migrated to 060, and stopped there', migrateTo('060'), 'applied 60 migration(s) up to 060');
  const lead = await id(`INSERT INTO leads (phone, first_name) VALUES ('+15550006001', 'Lee') RETURNING id`);
  const call = await id(`INSERT INTO calls (lead_id, direction, twilio_call_sid, outcome) VALUES ($1, 'inbound', 'CA-OLD-IN', 'missed') RETURNING id`, [lead]);
  const before = await rowsOf('calls');

  console.log('\n061');
  check('applied', migrateTo('061'), 'applied 1 migration(s) up to 061');
  check('every call as it was', asBefore(before, await rowsOf('calls')), before);

  const insert = (field: string, value: string, forCall = call) =>
    refusedBy(() => pool.query(`INSERT INTO call_details_heard (call_id, field, value) VALUES ($1, $2, $3)`, [forCall, field, value]));
  check('a name for the call: accepted', await insert('first_name', 'Lee'), 'allowed');
  check('each of the four fields', await Promise.all(['last_name', 'email', 'callback_number'].map((f) => insert(f, 'x'))), ['allowed', 'allowed', 'allowed']);
  check('another field: refused', await insert('card_number', '4111'), 'call_details_heard_field_known');
  check('an empty value: refused', await insert('email', ''), 'call_details_heard_value_length');
  check('a call that does not exist: refused', await insert('email', 'x', 999999), 'call_details_heard_call_fk');
  check(
    'a change: refused',
    await refusedBy(() => pool.query(`UPDATE call_details_heard SET value = 'y'`)),
    'call_details_heard is add-only: rows cannot be changed or deleted'
  );
  check('a delete: refused', await refusedBy(() => pool.query(`DELETE FROM call_details_heard`)), 'call_details_heard is add-only: rows cannot be changed or deleted');

  console.log('\nthe rest, over the same rows');
  migrateTo();
  check('the details still there', (await pool.query(`SELECT count(*)::int AS n FROM call_details_heard`)).rows[0].n, 4);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
