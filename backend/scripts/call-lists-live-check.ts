/**
 * Proves the call lists' tables - docs/CALL-LISTS.md, "Data"; docs/SCHEMA.md,
 * `call_lists`, `list_customers`, `list_customer_notes` - against a real
 * Postgres: each named check refuses its bad row; the file's values and a form's
 * code once set cannot be written over; a list or a customer cannot be deleted,
 * nor a note changed; a good list, its customers and a note go in; an activity
 * row naming a list customer reads back (C01).
 *
 * It writes rows, so it refuses to run against a database that holds any list:
 * `scripts/live-checks.sh call-lists` gives it a scratch database.
 */
import { check, failureCount, refusedBy, verdict } from './check';
import { seedCallList, seedListCustomer } from './seed';
import { pool } from '../src/db/pool';

type Values = Record<string, unknown>;

let nextRow = 1000;
let nextPhone = 100;

/**
 * Writes one list customer with `values` over a good row's - its list, a row
 * number and a phone of its own. The column names are the check's own, never input.
 */
function insertCustomer(listId: number, values: Values = {}): Promise<unknown> {
  const phone = `+1555555${String(nextPhone++).padStart(4, '0')}`;
  const row: Values = { list_id: listId, row_number: nextRow++, phone, phone_given: phone, ...values };
  const columns = Object.keys(row);
  return pool.query(
    `INSERT INTO list_customers (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    Object.values(row)
  );
}

/** A list's row with `values` over a good one's. */
function insertList(values: Values, bucketId: number, userId: number): Promise<unknown> {
  const row: Values = {
    name: 'A list',
    bucket_id: bucketId,
    caller_name: 'Test caller',
    message: 'm',
    ask_line: 'a',
    form_sent_line: 'f',
    voicemail_line: 'v',
    last_voicemail_line: 'l',
    goodbye_line: 'g',
    form_text: '{link}',
    created_by: userId,
    ...values,
  };
  const columns = Object.keys(row);
  return pool.query(
    `INSERT INTO call_lists (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
    Object.values(row)
  );
}

const customer = async (id: number) =>
  (await pool.query(`SELECT * FROM list_customers WHERE id = $1`, [id])).rows[0] as Values;

async function main(): Promise<void> {
  const { rows: existing } = await pool.query(`SELECT count(*)::int AS n FROM call_lists`);
  if (existing[0].n > 0) {
    console.error('Refusing to run: this database already holds call lists. Use a scratch database.');
    process.exit(1);
  }

  const bucketId: number = (await pool.query(`SELECT id FROM buckets WHERE key = 'antibiotics'`)).rows[0].id;
  const agent: number = (
    await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('rep@example.com', 'x', 'Rep', 'agent') RETURNING id`)
  ).rows[0].id;

  console.log('\nthe settings rows');
  check(
    'list_call_tries 5, call_lists_on false',
    (await pool.query(`SELECT key, value FROM settings WHERE key IN ('list_call_tries', 'call_lists_on') ORDER BY key`)).rows,
    [
      { key: 'call_lists_on', value: 'false' },
      { key: 'list_call_tries', value: '5' },
    ]
  );

  console.log('\na good list, its customers and a note go in');
  const listId = await seedCallList(pool, { name: 'December customers' });
  check('a list, a draft by default', (await pool.query(`SELECT name, state, started_at FROM call_lists WHERE id = $1`, [listId])).rows[0], {
    name: 'December customers',
    state: 'draft',
    started_at: null,
  });
  const first = await seedListCustomer(pool, listId, {
    phone: '+15555550101',
    phoneGiven: '(555) 555-0101',
    firstName: 'Test',
    customerId: 'C-1',
    email: 'test@example.com',
    product: 'Amoxicillin',
  });
  const bad = await seedListCustomer(pool, listId, { phone: null, phoneGiven: 'none' });
  const second = await seedListCustomer(pool, listId, { phone: '+15555550102' });
  check(
    'three rows, in the file\'s order; a number that could not be read set aside as a bad number',
    (await pool.query(`SELECT id, row_number, phone, set_aside, tries, not_placed FROM list_customers WHERE list_id = $1 ORDER BY row_number`, [listId])).rows,
    [
      { id: first, row_number: 1, phone: '+15555550101', set_aside: null, tries: 0, not_placed: 0 },
      { id: bad, row_number: 2, phone: null, set_aside: 'bad_number', tries: 0, not_placed: 0 },
      { id: second, row_number: 3, phone: '+15555550102', set_aside: null, tries: 0, not_placed: 0 },
    ]
  );
  const noteId: number = (
    await pool.query(`INSERT INTO list_customer_notes (list_customer_id, author_id, body) VALUES ($1, $2, 'Asked for email') RETURNING id`, [
      first,
      agent,
    ])
  ).rows[0].id;
  check('a note reads back', (await pool.query(`SELECT body, author_id FROM list_customer_notes WHERE id = $1`, [noteId])).rows[0], {
    body: 'Asked for email',
    author_id: agent,
  });
  check(
    'a list can be uploaded in every state',
    await Promise.all(
      (['calling', 'paused', 'done', 'cancelled'] as const).map(async (state) =>
        (await pool.query(`SELECT state FROM call_lists WHERE id = $1`, [await seedCallList(pool, { state })])).rows[0].state
      )
    ),
    ['calling', 'paused', 'done', 'cancelled']
  );

  console.log('\na list\'s checks');
  check('no name', await refusedBy(() => insertList({ name: '' }, bucketId, agent)), 'call_lists_name_length');
  check('a name of 101 characters', await refusedBy(() => insertList({ name: 'x'.repeat(101) }, bucketId, agent)), 'call_lists_name_length');
  check('a name of 100 characters', await refusedBy(() => insertList({ name: 'x'.repeat(100) }, bucketId, agent)), 'allowed');
  check('no caller\'s name', await refusedBy(() => insertList({ caller_name: '' }, bucketId, agent)), 'call_lists_caller_name_length');
  check('a caller\'s name of 51 characters', await refusedBy(() => insertList({ caller_name: 'x'.repeat(51) }, bucketId, agent)), 'call_lists_caller_name_length');
  check('a state not known', await refusedBy(() => insertList({ state: 'running' }, bucketId, agent)), 'call_lists_state_known');
  check('a bucket that is not one', await refusedBy(() => insertList({}, 9999, agent)), 'call_lists_bucket_fk');
  check('an uploader who is not one', await refusedBy(() => insertList({}, bucketId, 9999)), 'call_lists_created_by_fk');

  console.log('\na customer\'s checks');
  check('a good row', await refusedBy(() => insertCustomer(listId)), 'allowed');
  check('a list that is not one', await refusedBy(() => insertCustomer(9999)), 'list_customers_list_fk');
  check('the same row of the file twice', await refusedBy(() => insertCustomer(listId, { row_number: 1 })), 'list_customers_one_per_row');
  check('a reason set aside not known', await refusedBy(() => insertCustomer(listId, { set_aside: 'later' })), 'list_customers_set_aside_known');
  check('tries below 0', await refusedBy(() => insertCustomer(listId, { tries: -1 })), 'list_customers_tries_counted');
  check('calls not placed below 0', await refusedBy(() => insertCustomer(listId, { not_placed: -1 })), 'list_customers_not_placed_counted');
  check('a result not known', await refusedBy(() => insertCustomer(listId, { result: 'maybe' })), 'list_customers_result_known');
  check(
    'a status not known',
    await refusedBy(() => insertCustomer(listId, { status: 'post', status_from: 'form', status_at: new Date() })),
    'list_customers_status_known'
  );
  check(
    'a status from nobody known',
    await refusedBy(() => insertCustomer(listId, { status: 'sms', status_from: 'robot', status_at: new Date() })),
    'list_customers_status_from_known'
  );
  check('no phone, not set aside', await refusedBy(() => insertCustomer(listId, { phone: null })), 'list_customers_phone_read');
  check('no phone, set aside as a duplicate', await refusedBy(() => insertCustomer(listId, { phone: null, set_aside: 'duplicate' })), 'list_customers_phone_read');
  check('a bad number with a phone', await refusedBy(() => insertCustomer(listId, { set_aside: 'bad_number' })), 'list_customers_phone_read');
  check('set aside, but tried', await refusedBy(() => insertCustomer(listId, { set_aside: 'dnc', tries: 1 })), 'list_customers_set_aside_never_called');
  check('set aside, but a call not placed', await refusedBy(() => insertCustomer(listId, { set_aside: 'dnc', not_placed: 1 })), 'list_customers_set_aside_never_called');
  check('set aside, with a result', await refusedBy(() => insertCustomer(listId, { set_aside: 'duplicate', result: 'not_reached' })), 'list_customers_set_aside_never_called');
  check(
    'set aside, with a form',
    await refusedBy(() => insertCustomer(listId, { set_aside: 'already_lead', form_code: 'set-aside-code', form_expires_at: new Date() })),
    'list_customers_set_aside_never_called'
  );
  check('a status with no source', await refusedBy(() => insertCustomer(listId, { status: 'sms', status_at: new Date() })), 'list_customers_status_by_whom');
  check('a status with no time', await refusedBy(() => insertCustomer(listId, { status: 'sms', status_from: 'form' })), 'list_customers_status_by_whom');
  check(
    'a rep\'s status with no rep',
    await refusedBy(() => insertCustomer(listId, { status: 'email', status_from: 'rep', status_at: new Date() })),
    'list_customers_status_by_whom'
  );
  check(
    'the form\'s status naming a rep',
    await refusedBy(() => insertCustomer(listId, { status: 'sms', status_from: 'form', status_at: new Date(), status_by: agent })),
    'list_customers_status_by_whom'
  );
  check('a rep with no status', await refusedBy(() => insertCustomer(listId, { status_by: agent })), 'list_customers_status_by_whom');
  check(
    'a rep\'s status, whole',
    await refusedBy(() => insertCustomer(listId, { status: 'remove', status_from: 'rep', status_at: new Date(), status_by: agent })),
    'allowed'
  );
  check('the form\'s status, whole', await refusedBy(() => insertCustomer(listId, { status: 'email', status_from: 'form', status_at: new Date() })), 'allowed');
  check('an email confirmed by nobody', await refusedBy(() => insertCustomer(listId, { email_checked: 'a@example.com' })), 'list_customers_email_checked_by_whom');
  check(
    'an email confirmed with no time',
    await refusedBy(() => insertCustomer(listId, { email_checked: 'a@example.com', email_checked_by: agent })),
    'list_customers_email_checked_by_whom'
  );
  check(
    'an email confirmed, whole',
    await refusedBy(() => insertCustomer(listId, { email_checked: 'a@example.com', email_checked_by: agent, email_checked_at: new Date() })),
    'allowed'
  );
  check('a form\'s code with no end', await refusedBy(() => insertCustomer(listId, { form_code: 'code-alone' })), 'list_customers_form_whole');
  check('a form\'s end with no code', await refusedBy(() => insertCustomer(listId, { form_expires_at: new Date() })), 'list_customers_form_whole');
  check('a form, whole', await refusedBy(() => insertCustomer(listId, { form_code: 'code-one', form_expires_at: new Date() })), 'allowed');
  check('a code another customer has', await refusedBy(() => insertCustomer(listId, { form_code: 'code-one', form_expires_at: new Date() })), 'list_customers_form_code_key');
  check('a rep who is not one', await refusedBy(() => insertCustomer(listId, { status: 'sms', status_from: 'rep', status_at: new Date(), status_by: 9999 })), 'list_customers_status_by_fk');

  console.log('\nthe file\'s values are kept');
  const fileKept = 'list_customers: the file\'s values cannot be changed';
  for (const [column, value] of [
    ['first_name', 'Other'],
    ['email', 'other@example.com'],
    ['phone', '+15555550199'],
    ['phone_given', '555 0199'],
    ['customer_id', 'C-2'],
    ['product', 'Other'],
    ['row_number', 99],
  ] as const) {
    check(`${column} cannot be written over`, await refusedBy(() => pool.query(`UPDATE list_customers SET ${column} = $2 WHERE id = $1`, [first, value])), fileKept);
  }
  check('nor emptied', await refusedBy(() => pool.query(`UPDATE list_customers SET email = NULL WHERE id = $1`, [first])), fileKept);
  const otherList = await seedCallList(pool);
  check('nor the row moved to another list', await refusedBy(() => pool.query(`UPDATE list_customers SET list_id = $2 WHERE id = $1`, [first, otherList])), fileKept);
  check(
    'the rest of the row changes as the list runs',
    await refusedBy(() =>
      pool.query(
        `UPDATE list_customers SET tries = 1, next_try_at = now(), result = 'reached',
                status = 'sms', status_from = 'rep', status_by = $2, status_at = now() WHERE id = $1`,
        [first, agent]
      )
    ),
    'allowed'
  );
  check('a form\'s code given once', await refusedBy(() => pool.query(`UPDATE list_customers SET form_code = 'code-two', form_expires_at = now() + interval '1 month' WHERE id = $1`, [second])), 'allowed');
  check('its month renewed', await refusedBy(() => pool.query(`UPDATE list_customers SET form_expires_at = now() + interval '2 months' WHERE id = $1`, [second])), 'allowed');
  check(
    'but not its code',
    await refusedBy(() => pool.query(`UPDATE list_customers SET form_code = 'code-three' WHERE id = $1`, [second])),
    'list_customers: a form\'s code cannot be changed'
  );
  check(
    'nor taken away',
    await refusedBy(() => pool.query(`UPDATE list_customers SET form_code = NULL, form_expires_at = NULL WHERE id = $1`, [second])),
    'list_customers: a form\'s code cannot be changed'
  );
  check('the row as it was given', await customer(first), {
    ...(await customer(first)),
    first_name: 'Test',
    email: 'test@example.com',
    phone: '+15555550101',
    phone_given: '(555) 555-0101',
    customer_id: 'C-1',
    product: 'Amoxicillin',
    row_number: 1,
    list_id: listId,
  });
  check('the code as it was given', (await customer(second)).form_code, 'code-two');

  console.log('\nnothing deleted');
  check('a customer', await refusedBy(() => pool.query(`DELETE FROM list_customers WHERE id = $1`, [bad])), 'list_customers is add-only: rows cannot be changed or deleted');
  check('a list', await refusedBy(() => pool.query(`DELETE FROM call_lists WHERE id = $1`, [otherList])), 'call_lists is add-only: rows cannot be changed or deleted');
  check(
    'a note changed',
    await refusedBy(() => pool.query(`UPDATE list_customer_notes SET body = 'x' WHERE id = $1`, [noteId])),
    'list_customer_notes is add-only: rows cannot be changed or deleted'
  );
  check(
    'a note deleted',
    await refusedBy(() => pool.query(`DELETE FROM list_customer_notes WHERE id = $1`, [noteId])),
    'list_customer_notes is add-only: rows cannot be changed or deleted'
  );
  check('a note on no customer', await refusedBy(() => pool.query(`INSERT INTO list_customer_notes (list_customer_id, author_id, body) VALUES (9999, $1, 'x')`, [agent])), 'list_customer_notes_customer_fk');
  check(
    'the rows all there',
    (await pool.query(`SELECT (SELECT count(*)::int FROM call_lists) AS lists, (SELECT count(*)::int FROM list_customer_notes) AS notes`)).rows[0],
    { lists: 7, notes: 1 }
  );

  console.log('\nthe activity log names a list customer');
  const activityId: number = (
    await pool.query(
      `INSERT INTO activity_log (actor_id, action, list_customer_id, detail) VALUES ($1, 'list_customer.noted', $2, '{"noteId": 1}') RETURNING id`,
      [agent, first]
    )
  ).rows[0].id;
  check(
    'it reads back, naming no lead',
    (await pool.query(`SELECT action, lead_id, list_customer_id FROM activity_log WHERE id = $1`, [activityId])).rows[0],
    { action: 'list_customer.noted', lead_id: null, list_customer_id: first }
  );
  check(
    'a customer\'s history, by the index\'s columns',
    (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE list_customer_id = $1`, [first])).rows[0].n,
    1
  );
  check(
    'a customer who is not one',
    await refusedBy(() => pool.query(`INSERT INTO activity_log (action, list_customer_id) VALUES ('list_customer.noted', 9999)`)),
    'activity_log_list_customer_fk'
  );

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
