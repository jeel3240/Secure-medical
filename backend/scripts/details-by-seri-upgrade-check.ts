/**
 * Proves migration 062 (F15) over a database in 061's shape: every version of a list
 * customer's details - the form's, a rep's - keeps every column, with no call; and
 * afterwards a version may be Seri's, naming the call she heard it on, with no user
 * and no "contact by"; one by Seri naming no call, a form's or a rep's naming one,
 * and an unknown source are refused. The pattern: docs/TESTING.md, "Upgrade checks".
 *
 *   scripts/live-checks.sh details-by-seri-upgrade-check
 */
import { check, failureCount, refusedBy, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const id = async (sql: string, values: unknown[] = []): Promise<number> => Number((await pool.query(sql, values)).rows[0].id);

async function main() {
  await refuseUnlessEmpty();

  console.log('to 061');
  check('migrated to 061, and stopped there', migrateTo('061'), 'applied 61 migration(s) up to 061');
  const bucket = await id(`SELECT id FROM buckets WHERE key = 'antibiotics'`);
  const rep = await id(`INSERT INTO users (email, password_hash, name, role) VALUES ('r@example.com', 'x', 'R', 'agent') RETURNING id`);
  const list = await id(
    `INSERT INTO call_lists (name, bucket_id, file_name, caller_name, message, ask_line, form_sent_line, voicemail_line,
                             last_voicemail_line, goodbye_line, form_text, state, created_by)
     VALUES ('L', $1, 'l.csv', 'C', 'm', 'a', 'f', 'v', 'lv', 'g', 't {link}', 'calling', $2) RETURNING id`,
    [bucket, rep]
  );
  const customer = await id(
    `INSERT INTO list_customers (list_id, row_number, phone_given, phone, first_name, email)
     VALUES ($1, 1, '+15550006201', '+15550006201', 'Ana', 'ana@example.com') RETURNING id`,
    [list]
  );
  await pool.query(
    `INSERT INTO list_customer_details (list_customer_id, source, phone, email, contact_by) VALUES ($1, 'form', '+15550006201', 'ana@example.com', 'email')`,
    [customer]
  );
  await pool.query(`INSERT INTO list_customer_details (list_customer_id, source, user_id, email, city) VALUES ($1, 'rep', $2, 'ana.rep@example.com', 'Testville')`, [
    customer,
    rep,
  ]);
  const call = await id(
    `INSERT INTO calls (list_customer_id, direction, twilio_call_sid, seri_ready_at) VALUES ($1, 'inbound', 'CA-OLD-IN', now()) RETURNING id`,
    [customer]
  );
  const before = await rowsOf('list_customer_details');

  console.log('\n062');
  check('applied', migrateTo('062'), 'applied 1 migration(s) up to 062');
  const after = await rowsOf('list_customer_details');
  check('every version as it was', asBefore(before, after), before);
  check('no call on any', after.map((r) => r.call_id), [null, null]);

  const insert = (cols: string, values: unknown[]) =>
    refusedBy(() => pool.query(`INSERT INTO list_customer_details (${cols}) VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')})`, values));
  check("Seri's, naming her call: accepted", await insert('list_customer_id, source, call_id, email', [customer, 'seri', call, 'ana.new@example.com']), 'allowed');
  check("Seri's naming no call: refused", await insert('list_customer_id, source, email', [customer, 'seri', 'x@example.com']), 'list_customer_details_seri_names_its_call');
  check(
    "a rep's naming a call: refused",
    await insert('list_customer_id, source, user_id, call_id, email', [customer, 'rep', rep, call, 'x@example.com']),
    'list_customer_details_seri_names_its_call'
  );
  check(
    "the form's naming a call: refused",
    await insert('list_customer_id, source, call_id, email, contact_by', [customer, 'form', call, 'x@example.com', 'sms']),
    'list_customer_details_seri_names_its_call'
  );
  check(
    "Seri's with a user: refused",
    await insert('list_customer_id, source, user_id, call_id, email', [customer, 'seri', rep, call, 'x@example.com']),
    'list_customer_details_by_whom'
  );
  check(
    "Seri's with \"contact by\": refused",
    await insert('list_customer_id, source, call_id, email, contact_by', [customer, 'seri', call, 'x@example.com', 'sms']),
    'list_customer_details_contact_by_form'
  );
  check('a call that does not exist: refused', await insert('list_customer_id, source, call_id, email', [customer, 'seri', 999999, 'x@example.com']), 'list_customer_details_call_fk');
  check('another source: refused', await insert('list_customer_id, source, email', [customer, 'agent', 'x@example.com']), 'list_customer_details_source_known');
  check(
    'still add-only',
    await refusedBy(() => pool.query(`UPDATE list_customer_details SET email = 'y@example.com'`)),
    'list_customer_details is add-only: rows cannot be changed or deleted'
  );

  console.log('\nthe rest, over the same rows');
  migrateTo();
  check('the versions still there', (await rowsOf('list_customer_details')).length, before.length + 1);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
