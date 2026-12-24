/**
 * Proves the call lists' tables - docs/CALL-LISTS.md, "Data"; docs/SCHEMA.md,
 * `call_lists`, `list_customers`, `list_customer_notes` - against a real
 * Postgres: each named check refuses its bad row; the file's values and a form's
 * code once set cannot be written over; a list or a customer cannot be deleted,
 * nor a note changed; a good list, its customers and a note go in; an activity
 * row naming a list customer reads back (C01). A customer's details - every
 * version, from the form or a rep - and the form's text: each check refuses its
 * bad row, details are never changed, a text's state only once from `sending`
 * (C03). The form (C18): what a link shows - never the first name, an email or an
 * address in full but what came through it - and what a submission writes, in one
 * transaction, with its record; a late or a 21st refused and recorded. A list's
 * customers (C21): each Result filter, each status, the search, the pages. A
 * customer's page (C22): every part read back in its order, the form's code
 * hidden in its text; a note and its record in one statement. A rep's status,
 * email and details (C24): each change recorded with what it replaced; Remove's
 * block in the same transaction; every version kept; the file never written. The
 * results file (C25): every row in the file's order, each column, the download
 * recorded.
 *
 * It writes rows, so it refuses to run against a database that holds any list:
 * `scripts/live-checks.sh call-lists` gives it a scratch database.
 */
import { check, failureCount, refusedBy, verdict } from './check';
import { seedCallList, seedLead, seedListCall, seedListCustomer } from './seed';
import type { FileRow } from '../src/core/call-list-file';
import type { ResultFilter } from '../src/core/call-lists';
import { DEFAULT_LIST_LINES } from '../src/core/list-lines';
import { changeLines, createList, LIST_START_LOCK, listCustomers, listResults, lists, listSummary, moveList, readListWords, resultsHeader } from '../src/db/call-lists';
import { ALL_RESULT_COLUMNS, writeResultsCsv } from '../src/core/call-list-file';
import { FORM_MAX_SUBMISSIONS, newFormCode, type FormAnswers } from '../src/core/list-form';
import { formFor, saveFormAnswers } from '../src/db/list-form';
import { addListCustomerNote, confirmEmail, HIDDEN_CODE, listCustomerPage, saveDetails, setListStatus } from '../src/db/list-customers';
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
    'list_call_tries 5, call_lists_on true - off from 047, on from 051 (C29)',
    (await pool.query(`SELECT key, value FROM settings WHERE key IN ('list_call_tries', 'call_lists_on') ORDER BY key`)).rows,
    [
      { key: 'call_lists_on', value: 'true' },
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

  console.log("\na customer's details (C03)");
  const details = (values: Values) => {
    const columns = Object.keys(values);
    return pool.query(
      `INSERT INTO list_customer_details (list_customer_id, ${columns.join(', ')})
       VALUES ($1, ${columns.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING id`,
      [first, ...Object.values(values)]
    );
  };
  const formAnswer = { source: 'form', contact_by: 'email', phone: '+15555550101', email: 'test@example.com' };
  check(
    "the form's, whole: an address too, a ZIP+4 with no dash",
    await refusedBy(() => details({ ...formAnswer, street: '1 Main St', apt: '2B', city: 'Phoenix', state: 'AZ', zip: '850041234' })),
    'allowed'
  );
  check("a rep's, whole", await refusedBy(() => details({ source: 'rep', user_id: agent, email: 'new@example.com' })), 'allowed');
  check("a rep's with no rep", await refusedBy(() => details({ source: 'rep', email: 'x@example.com' })), 'list_customer_details_by_whom');
  check("the form's naming a rep", await refusedBy(() => details({ ...formAnswer, user_id: agent })), 'list_customer_details_by_whom');
  check(
    "the form's with no way to hear from us",
    await refusedBy(() => details({ source: 'form', email: 'x@example.com' })),
    'list_customer_details_contact_by_form'
  );
  check("a rep's with one", await refusedBy(() => details({ source: 'rep', user_id: agent, contact_by: 'sms' })), 'list_customer_details_contact_by_form');
  check('a way not known', await refusedBy(() => details({ ...formAnswer, contact_by: 'post' })), 'list_customer_details_contact_by_known');
  check('a source not known', await refusedBy(() => details({ source: 'import' })), 'list_customer_details_source_known');
  check('a state not two capitals', await refusedBy(() => details({ ...formAnswer, state: 'Arizona' })), 'list_customer_details_state_shape');
  check('a state in small letters', await refusedBy(() => details({ ...formAnswer, state: 'az' })), 'list_customer_details_state_shape');
  check('a ZIP of 4 digits', await refusedBy(() => details({ ...formAnswer, zip: '8500' })), 'list_customer_details_zip_shape');
  check('a ZIP+4 with its dash', await refusedBy(() => details({ ...formAnswer, zip: '85004-1234' })), 'list_customer_details_zip_shape');
  check('a phone not read', await refusedBy(() => details({ ...formAnswer, phone: '555-0101' })), 'list_customer_details_phone_shape');
  check(
    'an email of 201 characters',
    await refusedBy(() => details({ ...formAnswer, email: `${'x'.repeat(189)}@example.com` })),
    'list_customer_details_lengths'
  );
  check('an empty street', await refusedBy(() => details({ ...formAnswer, street: '' })), 'list_customer_details_lengths');
  check(
    'a customer who is not one',
    await refusedBy(() => pool.query(`INSERT INTO list_customer_details (list_customer_id, source, contact_by) VALUES (9999, 'form', 'sms')`)),
    'list_customer_details_customer_fk'
  );
  const addOnly = 'list_customer_details is add-only: rows cannot be changed or deleted';
  check(
    'a version cannot be changed',
    await refusedBy(() => pool.query(`UPDATE list_customer_details SET email = 'other@example.com' WHERE list_customer_id = $1`, [first])),
    addOnly
  );
  check('nor deleted', await refusedBy(() => pool.query(`DELETE FROM list_customer_details WHERE list_customer_id = $1`, [first])), addOnly);
  check(
    'both versions kept, newest first',
    (await pool.query(`SELECT source, email FROM list_customer_details WHERE list_customer_id = $1 ORDER BY created_at DESC, id DESC`, [first])).rows,
    [
      { source: 'rep', email: 'new@example.com' },
      { source: 'form', email: 'test@example.com' },
    ]
  );

  console.log("\nthe form's text (C03)");
  const text = (customerId: number, state?: string) =>
    state
      ? pool.query(`INSERT INTO list_texts (list_customer_id, body, state) VALUES ($1, 'link: https://example.com/f/x', $2) RETURNING id`, [customerId, state])
      : pool.query(`INSERT INTO list_texts (list_customer_id, body) VALUES ($1, 'link: https://example.com/f/x') RETURNING id`, [customerId]);
  const onlyState = "list_texts: only a text's state and EZ Texting's id can be written";
  const once = "list_texts: a text's state changes once, from sending";
  const sent: number = (await text(second)).rows[0].id;
  check('a text goes in, sending', (await pool.query(`SELECT state, ezt_message_id FROM list_texts WHERE id = $1`, [sent])).rows[0], {
    state: 'sending',
    ezt_message_id: null,
  });
  check('a state not known', await refusedBy(() => text(bad, 'queued')), 'list_texts_state_known');
  check('a second while the first has not failed', await refusedBy(() => text(second)), 'list_texts_one_live_per_customer');
  check('a customer who is not one', await refusedBy(() => text(9999)), 'list_texts_customer_fk');
  check('its words cannot be changed', await refusedBy(() => pool.query(`UPDATE list_texts SET body = 'other' WHERE id = $1`, [sent])), onlyState);
  check('nor its customer', await refusedBy(() => pool.query(`UPDATE list_texts SET list_customer_id = $2 WHERE id = $1`, [sent, first])), onlyState);
  check('refused by EZ Texting: failed', await refusedBy(() => pool.query(`UPDATE list_texts SET state = 'failed' WHERE id = $1`, [sent])), 'allowed');
  check('and never back to sending', await refusedBy(() => pool.query(`UPDATE list_texts SET state = 'sending' WHERE id = $1`, [sent])), once);
  check('nor on to sent', await refusedBy(() => pool.query(`UPDATE list_texts SET state = 'sent' WHERE id = $1`, [sent])), once);
  const again: number = (await text(second)).rows[0].id;
  check('after a failed one, a new text', again > sent, true);
  check(
    "sent, with EZ Texting's id",
    await refusedBy(() => pool.query(`UPDATE list_texts SET state = 'sent', ezt_message_id = 'ezt-1' WHERE id = $1`, [again])),
    'allowed'
  );
  check(
    'its id cannot be changed',
    await refusedBy(() => pool.query(`UPDATE list_texts SET ezt_message_id = 'ezt-2' WHERE id = $1`, [again])),
    "list_texts: EZ Texting's id cannot be changed"
  );
  check('a third while the second was sent', await refusedBy(() => text(second)), 'list_texts_one_live_per_customer');
  check(
    'a text cannot be deleted',
    await refusedBy(() => pool.query(`DELETE FROM list_texts WHERE id = $1`, [sent])),
    'list_texts is add-only: rows cannot be changed or deleted'
  );
  check(
    'both kept',
    (await pool.query(`SELECT state FROM list_texts WHERE list_customer_id = $1 ORDER BY id`, [second])).rows.map((r) => r.state),
    ['failed', 'sent']
  );

  console.log("\na list's lines changed (C09)");
  {
    const words = await seedCallList(pool, { createdBy: agent });
    const records = async () =>
      (await pool.query(`SELECT actor_id, detail FROM activity_log WHERE action = 'list.lines_changed' AND (detail->>'listId')::int = $1 ORDER BY id`, [words]))
        .rows;
    const before = (await readListWords(pool, words))!;
    check('nothing different: nothing written, nothing recorded', await changeLines(words, before.lines, agent), { changed: [] });
    check('no record', await records(), []);

    const lines = { ...before.lines, ask: DEFAULT_LIST_LINES.ask, goodbye: 'Bye now.' };
    check('two lines changed: each named', await changeLines(words, lines, agent), { changed: ['ask', 'goodbye'] });
    check('written - the caller\'s name as it was: no longer changed here (Jeel, 2026-12-16)', await readListWords(pool, words), {
      lines,
      callerName: before.callerName,
    });
    check('the record keeps the words each replaced, with who did it - and nothing that did not change', await records(), [
      {
        actor_id: agent,
        detail: {
          listId: words,
          lines: { ask: { from: before.lines.ask, to: DEFAULT_LIST_LINES.ask }, goodbye: { from: before.lines.goodbye, to: 'Bye now.' } },
        },
      },
    ]);
    check('the same again: nothing recorded', [await changeLines(words, lines, agent), (await records()).length], [{ changed: [] }, 1]);
    check('no such list', await changeLines(999999, lines, agent), null);
    await pool.query(`UPDATE call_lists SET state = 'done' WHERE id = $1`, [words]);
    check('in any state: done too', await changeLines(words, { ...lines, goodbye: 'Goodbye.' }, agent), { changed: ['goodbye'] });
  }

  console.log('\nan upload: every row kept, each set aside or to call (C07)');
  {
    const bucketId: number = (await pool.query(`SELECT id FROM buckets WHERE key = 'antibiotics'`)).rows[0].id;
    // A number on the DNC list that is also a lead; a lead; a block since lifted.
    await seedLead(pool, { phone: '+15555550201', firstName: 'Lead', conversation: { start: 'open' } });
    await seedLead(pool, { phone: '+15555550202', firstName: 'Lead', conversation: { start: 'open' } });
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ('+15555550201', 'sms_stop')`);
    await pool.query(`INSERT INTO dnc_list (phone, reason, released_at, released_reason) VALUES ('+15555550204', 'sms_stop', now(), 'sms_start')`);
    // The same numbers waiting in other lists, in every state.
    const waitingIn = async (state: 'calling' | 'paused' | 'draft' | 'done' | 'cancelled', phone: string, opts: { result?: 'reached' } = {}) =>
      seedListCustomer(pool, await seedCallList(pool, { state, createdBy: agent }), { phone, ...opts });
    await waitingIn('calling', '+15555550205');
    await waitingIn('paused', '+15555550206');
    await waitingIn('draft', '+15555550207');
    await waitingIn('done', '+15555550208');
    await waitingIn('cancelled', '+15555550209');
    await waitingIn('calling', '+15555550210', { result: 'reached' });

    const row = (line: number, phone: string | null, firstName = `Row ${line}`): FileRow => ({
      line,
      customerId: `C-${line}`,
      firstName,
      email: null,
      phoneGiven: phone ?? 'none',
      phone,
      product: null,
    });
    const rows = [
      row(1, '+15555550201'),
      row(2, '+15555550202'),
      row(3, null),
      row(4, '+15555550203', 'First'),
      row(6, '+15555550203', 'Second'),
      row(7, '+15555550204'),
      row(8, '+15555550205'),
      row(9, '+15555550206'),
      row(10, '+15555550207'),
      row(11, '+15555550208'),
      row(12, '+15555550209'),
      row(13, '+15555550210'),
    ];
    const listsBefore = (await pool.query(`SELECT count(*)::int AS n FROM call_lists`)).rows[0].n;
    const uploaded = await createList({ name: 'Upload', bucketId, callerName: 'Test caller', fileName: 'upload.csv', rows, by: agent });
    check(
      'every row stored with its line - each set aside, in order, or to call',
      (await pool.query(`SELECT row_number, first_name, phone, set_aside FROM list_customers WHERE list_id = $1 ORDER BY row_number`, [uploaded])).rows,
      [
        { row_number: 1, first_name: 'Row 1', phone: '+15555550201', set_aside: 'dnc' },
        { row_number: 2, first_name: 'Row 2', phone: '+15555550202', set_aside: 'already_lead' },
        { row_number: 3, first_name: 'Row 3', phone: null, set_aside: 'bad_number' },
        { row_number: 4, first_name: 'First', phone: '+15555550203', set_aside: null },
        { row_number: 6, first_name: 'Second', phone: '+15555550203', set_aside: 'duplicate' },
        { row_number: 7, first_name: 'Row 7', phone: '+15555550204', set_aside: null },
        { row_number: 8, first_name: 'Row 8', phone: '+15555550205', set_aside: 'other_list' },
        { row_number: 9, first_name: 'Row 9', phone: '+15555550206', set_aside: 'other_list' },
        { row_number: 10, first_name: 'Row 10', phone: '+15555550207', set_aside: null },
        { row_number: 11, first_name: 'Row 11', phone: '+15555550208', set_aside: null },
        { row_number: 12, first_name: 'Row 12', phone: '+15555550209', set_aside: null },
        { row_number: 13, first_name: 'Row 13', phone: '+15555550210', set_aside: null },
      ]
    );
    check(
      'a draft, with the default lines and the caller typed at upload',
      [(await pool.query(`SELECT state FROM call_lists WHERE id = $1`, [uploaded])).rows[0].state, await readListWords(pool, uploaded)],
      ['draft', { lines: DEFAULT_LIST_LINES, callerName: 'Test caller' }]
    );
    check(
      'list.uploaded, with its numbers',
      (await pool.query(`SELECT actor_id, detail FROM activity_log WHERE action = 'list.uploaded' AND (detail->>'listId')::int = $1`, [uploaded])).rows,
      [
        {
          actor_id: agent,
          detail: {
            listId: uploaded,
            fileName: 'upload.csv',
            rows: 12,
            toCall: 6,
            setAside: { dnc: 1, bad_number: 1, duplicate: 1, already_lead: 1, other_list: 2 },
          },
        },
      ]
    );
    const summary = (await listSummary(uploaded))!;
    check('its summary', [summary.state, summary.rows, summary.toCall, summary.setAside, summary.uploadedBy, summary.bucket.key, summary.fileName], [
      'draft',
      12,
      6,
      { dnc: 1, bad_number: 1, duplicate: 1, already_lead: 1, other_list: 2 },
      { id: agent, name: 'Rep' },
      'antibiotics',
      'upload.csv',
    ]);
    check('every list, the newest first', (await lists())[0].id, uploaded);
    check('no such list: none', await listSummary(999999), null);

    const records = (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'list.uploaded'`)).rows[0].n;
    check(
      'a failure part-way - two rows on one line: refused',
      await refusedBy(() => createList({ name: 'Broken', bucketId, callerName: 'Test caller', fileName: null, rows: [row(1, '+15555550211'), row(1, '+15555550212')], by: agent })),
      'list_customers_one_per_row'
    );
    check(
      'and neither list nor record stored',
      [(await pool.query(`SELECT count(*)::int AS n FROM call_lists`)).rows[0].n, (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'list.uploaded'`)).rows[0].n],
      [listsBefore + 1, records]
    );
  }

  console.log('\nstart, pause, resume, cancel (C08)');
  {
    const stateOf = async (id: number) =>
      (await pool.query(`SELECT state, started_at IS NOT NULL AS started FROM call_lists WHERE id = $1`, [id])).rows[0];
    const moves = async (id: number) =>
      (
        await pool.query(
          `SELECT action, actor_id, detail FROM activity_log WHERE action LIKE 'list.%' AND action NOT IN ('list.uploaded', 'list.lines_changed')
             AND (detail->>'listId')::int = $1 ORDER BY id`,
          [id]
        )
      ).rows;
    const switchLists = (on: boolean) => pool.query(`UPDATE settings SET value = $1 WHERE key = 'call_lists_on'`, [String(on)]);

    const list = await seedCallList(pool, { createdBy: agent });
    await seedListCustomer(pool, list, { phone: '+15555550301' });
    await switchLists(false);
    check('list calls off - as on every server before 051: a start refused', await moveList(list, 'start', agent), { ok: false, reason: 'lists_off' });
    check('nothing changed, nothing recorded', [await stateOf(list), await moves(list)], [{ state: 'draft', started: false }, []]);

    await switchLists(true);
    check('on: started', await moveList(list, 'start', agent), { ok: true, from: 'draft', to: 'calling', setAside: 0 });
    check('calling, its start written', await stateOf(list), { state: 'calling', started: true });
    check('a second start: wrong_state, nothing recorded', [await moveList(list, 'start', agent), (await moves(list)).length], [{ ok: false, reason: 'wrong_state' }, 1]);
    check('paused', await moveList(list, 'pause', agent), { ok: true, from: 'calling', to: 'paused', setAside: 0 });
    await switchLists(false);
    check('switched off: a resume refused', await moveList(list, 'resume', agent), { ok: false, reason: 'lists_off' });
    await switchLists(true);
    check('on again: resumed', await moveList(list, 'resume', agent), { ok: true, from: 'paused', to: 'calling', setAside: 0 });
    await switchLists(false);
    check('pausing needs no switch: lists can always be stopped', await moveList(list, 'pause', agent), { ok: true, from: 'calling', to: 'paused', setAside: 0 });
    await switchLists(true);
    check('a paused list cannot be cancelled', await moveList(list, 'cancel', agent), { ok: false, reason: 'wrong_state' });
    check('each move recorded with who, from and to', await moves(list), [
      { action: 'list.started', actor_id: agent, detail: { listId: list, from: 'draft', to: 'calling', setAside: 0 } },
      { action: 'list.paused', actor_id: agent, detail: { listId: list, from: 'calling', to: 'paused' } },
      { action: 'list.resumed', actor_id: agent, detail: { listId: list, from: 'paused', to: 'calling' } },
      { action: 'list.paused', actor_id: agent, detail: { listId: list, from: 'calling', to: 'paused' } },
    ]);

    const draft = await seedCallList(pool, { createdBy: agent });
    check('a draft cancelled', await moveList(draft, 'cancel', agent), { ok: true, from: 'draft', to: 'cancelled', setAside: 0 });
    check('and never started after', await moveList(draft, 'start', agent), { ok: false, reason: 'wrong_state' });
    check('no such list', await moveList(999999, 'start', agent), { ok: false, reason: 'not_found' });

    // A phone uploaded to call here, now waiting in a list that started since.
    const later = await seedCallList(pool, { createdBy: agent });
    const kept = await seedListCustomer(pool, later, { phone: '+15555550302' });
    const shared = await seedListCustomer(pool, later, { phone: '+15555550303' });
    await seedListCustomer(pool, await seedCallList(pool, { state: 'calling', createdBy: agent }), { phone: '+15555550303' });
    check('a start sets aside a phone now waiting in another calling list - and says how many', await moveList(later, 'start', agent), {
      ok: true,
      from: 'draft',
      to: 'calling',
      setAside: 1,
    });
    check(
      'that one other_list, the rest to call',
      (await pool.query(`SELECT id, set_aside FROM list_customers WHERE id = ANY($1) ORDER BY id`, [[kept, shared]])).rows,
      [
        { id: kept, set_aside: null },
        { id: shared, set_aside: 'other_list' },
      ]
    );

    // Two lists sharing a phone, started at the same moment from two connections.
    // Made certain rather than left to timing: another connection is part-way
    // through starting the first - holding the start lock, the list calling but
    // not yet committed - when the second's start comes. Without the lock the
    // second would go straight on, not see the first's uncommitted start, and
    // keep the phone: called twice.
    const first = await seedCallList(pool, { createdBy: agent });
    const second = await seedCallList(pool, { createdBy: agent });
    await seedListCustomer(pool, first, { phone: '+15555550304' });
    const secondsRow = await seedListCustomer(pool, second, { phone: '+15555550304' });
    const starting = await pool.connect();
    await starting.query('BEGIN');
    await starting.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [LIST_START_LOCK]);
    await starting.query(`UPDATE call_lists SET state = 'calling', started_at = now() WHERE id = $1`, [first]);
    let settled = false;
    const secondStart = moveList(second, 'start', agent).then((m) => {
      settled = true;
      return m;
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    check('the second start waits while the first holds the start lock', settled, false);
    await starting.query('COMMIT');
    starting.release();
    check('then goes on, and sees the first calling: the shared phone set aside', await secondStart, {
      ok: true,
      from: 'draft',
      to: 'calling',
      setAside: 1,
    });
    check(
      'kept by the first, never called twice',
      (await pool.query(`SELECT set_aside FROM list_customers WHERE id = $1`, [secondsRow])).rows[0].set_aside,
      'other_list'
    );

    // One list started twice at once.
    const twice = await seedCallList(pool, { createdBy: agent });
    const racing = await Promise.all([moveList(twice, 'start', agent), moveList(twice, 'start', agent)]);
    check(
      'one start wins, the other is wrong_state',
      racing.map((m) => (m.ok ? 'started' : m.reason)).sort(),
      ['started', 'wrong_state']
    );
    check('recorded once', (await moves(twice)).length, 1);
    await switchLists(false);
  }

  console.log("\nthe form: what a link shows, and what a submission writes (C18)");
  {
    const list = await seedCallList(pool, { createdBy: agent });
    let phones = 400;
    /** A customer texted their link - Form sent, the code and a month on it - or one past its month. */
    const linked = async (opts: { expired?: boolean } = {}) => {
      const id = await seedListCustomer(pool, list, {
        phone: `+1555555${String(phones++).padStart(4, '0')}`,
        firstName: 'Maria',
        email: 'maria.k@gmail.com',
        result: 'form_sent',
      });
      const code = newFormCode();
      await pool.query(`UPDATE list_customers SET form_code = $2, form_expires_at = now() + $3::interval WHERE id = $1`, [
        id,
        code,
        opts.expired ? '-1 minute' : '1 month',
      ]);
      return { id, code, phone: `+1555555${String(phones - 1).padStart(4, '0')}` };
    };
    const answers = (values: Partial<FormAnswers> = {}): FormAnswers => ({
      contactBy: 'email',
      phone: '+15555550499',
      email: 'new.address@example.com',
      street: '1 Main St',
      apt: '4B',
      city: 'Phoenix',
      state: 'AZ',
      zip: '850041234',
      ...values,
    });
    const versions = async (id: number) =>
      (
        await pool.query(
          `SELECT source, user_id, phone, email, street, apt, city, state, zip, contact_by FROM list_customer_details WHERE list_customer_id = $1 ORDER BY id`,
          [id]
        )
      ).rows;
    const standing = async (id: number) =>
      (
        await pool.query(
          `SELECT status, status_from, status_by, status_at IS NOT NULL AS status_at, result FROM list_customers WHERE id = $1`,
          [id]
        )
      ).rows[0];
    const recordsOf = async (id: number) =>
      (
        await pool.query(
          `SELECT action, actor_id, detail FROM activity_log WHERE list_customer_id = $1 AND action LIKE 'list_customer.form_%' ORDER BY id`,
          [id]
        )
      ).rows;
    const shownOf = (view: Awaited<ReturnType<typeof formFor>>) => (view.kind === 'open' ? { ...view, expiresAt: typeof view.expiresAt } : view);

    check('a code no one holds: unknown', await formFor(newFormCode()), { kind: 'unknown' });
    const late = await linked({ expired: true });
    check('a link past its month: expired, nothing shown', await formFor(late.code), { kind: 'expired' });

    const ann = await linked();
    const fresh = await formFor(ann.code);
    check("before any submission: the phone we called, no email or address, the file's email only as a hint", shownOf(fresh), {
      kind: 'open',
      expiresAt: 'object',
      full: false,
      knowledgeKey: 'antibiotics',
      emailHint: 'm•••@gmail.com',
      shown: { phone: ann.phone, email: null, street: null, apt: null, city: null, state: null, zip: null, contactBy: null },
    });
    check("no first name, nor the file's email, anywhere in it", /Maria|maria\.k/.test(JSON.stringify(fresh)), false);

    await pool.query(
      `INSERT INTO list_customer_details (list_customer_id, source, user_id, email, street, city) VALUES ($1, 'rep', $2, 'rep.typed@example.com', '9 Rep St', 'Tempe')`,
      [ann.id, agent]
    );
    const afterRep = await formFor(ann.code);
    check('after a rep\'s details: still no email or address in full, the hint from the rep\'s email', shownOf(afterRep), {
      kind: 'open',
      expiresAt: 'object',
      full: false,
      knowledgeKey: 'antibiotics',
      emailHint: 'r•••@example.com',
      shown: { phone: ann.phone, email: null, street: null, apt: null, city: null, state: null, zip: null, contactBy: null },
    });
    check('none of the rep\'s words in it', /rep\.typed|Rep St|Tempe/.test(JSON.stringify(afterRep)), false);

    const saved = await saveFormAnswers(ann.code, answers());
    check('a submission saved', saved.kind, 'saved');
    const detailsId = saved.kind === 'saved' ? saved.detailsId : -1;
    check(
      'the version the form\'s, no rep, every answer as given',
      (await versions(ann.id)).at(-1),
      {
        source: 'form',
        user_id: null,
        phone: '+15555550499',
        email: 'new.address@example.com',
        street: '1 Main St',
        apt: '4B',
        city: 'Phoenix',
        state: 'AZ',
        zip: '850041234',
        contact_by: 'email',
      }
    );
    check('the status Email, by the form, no rep; Form filled', await standing(ann.id), {
      status: 'email',
      status_from: 'form',
      status_by: null,
      status_at: true,
      result: 'form_filled',
    });
    check('recorded with it, no actor: the version, the way, the status and result each from and to', await recordsOf(ann.id), [
      {
        action: 'list_customer.form_filled',
        actor_id: null,
        detail: { listId: list, detailsId, contactBy: 'email', status: { from: null, to: 'email' }, result: { from: 'form_sent', to: 'form_filled' } },
      },
    ]);
    check('opened again: that submission\'s answers in full, the hint from its email', shownOf(await formFor(ann.code)), {
      kind: 'open',
      expiresAt: 'object',
      full: false,
      knowledgeKey: 'antibiotics',
      emailHint: 'n•••@example.com',
      shown: {
        phone: '+15555550499',
        email: 'new.address@example.com',
        street: '1 Main St',
        apt: '4B',
        city: 'Phoenix',
        state: 'AZ',
        zip: '850041234',
        contactBy: 'email',
      },
    });

    await saveFormAnswers(ann.code, answers({ contactBy: 'sms', email: null, street: null, apt: null, city: null, state: null, zip: null }));
    check('a second submission: a new version, the first kept', (await versions(ann.id)).map((v) => [v.source, v.contact_by]), [
      ['rep', null],
      ['form', 'email'],
      ['form', 'sms'],
    ]);
    check('the status changed again; Form filled kept', await standing(ann.id), {
      status: 'sms',
      status_from: 'form',
      status_by: null,
      status_at: true,
      result: 'form_filled',
    });
    check('recorded: email to sms', (await recordsOf(ann.id)).at(-1).detail.status, { from: 'email', to: 'sms' });
    check(
      'opened now: the newest submission, which left the email and address empty; the hint from the newest email held',
      shownOf(await formFor(ann.code)),
      {
        kind: 'open',
        expiresAt: 'object',
        full: false,
        knowledgeKey: 'antibiotics',
        emailHint: 'n•••@example.com',
        shown: { phone: '+15555550499', email: null, street: null, apt: null, city: null, state: null, zip: null, contactBy: 'sms' },
      }
    );

    const bea = await linked();
    await pool.query(`UPDATE list_customers SET status = 'remove', status_from = 'rep', status_by = $2, status_at = now() WHERE id = $1`, [bea.id, agent]);
    await saveFormAnswers(bea.code, answers());
    check('a rep\'s Remove stands: the submission kept, the status not touched', [await standing(bea.id), (await versions(bea.id)).length], [
      { status: 'remove', status_from: 'rep', status_by: agent, status_at: true, result: 'form_filled' },
      1,
    ]);
    check('recorded: remove to remove', (await recordsOf(bea.id))[0].detail.status, { from: 'remove', to: 'remove' });

    const lateRecords = (await recordsOf(late.id)).length;
    check('a late submission: refused, nothing saved', [await saveFormAnswers(late.code, answers()), await versions(late.id), await standing(late.id)], [
      { kind: 'expired', listCustomerId: late.id },
      [],
      { status: null, status_from: null, status_by: null, status_at: false, result: 'form_sent' },
    ]);
    check('and recorded, naming the customer', (await recordsOf(late.id)).slice(lateRecords), [
      { action: 'list_customer.form_refused', actor_id: null, detail: { listId: list, why: 'expired' } },
    ]);

    const before = (await pool.query(`SELECT count(*)::int AS n FROM activity_log`)).rows[0].n;
    check('a code no one holds: unknown, nothing saved or recorded', [
      await saveFormAnswers(newFormCode(), answers()),
      (await pool.query(`SELECT count(*)::int AS n FROM activity_log`)).rows[0].n,
    ], [{ kind: 'unknown' }, before]);

    const cal = await linked();
    for (let i = 0; i < FORM_MAX_SUBMISSIONS; i++) await saveFormAnswers(cal.code, answers({ apt: String(i) }));
    check(`${FORM_MAX_SUBMISSIONS} taken, and the form says it is full`, [(await versions(cal.id)).length, (await formFor(cal.code)).kind === 'open' && (await formFor(cal.code) as { full: boolean }).full], [
      FORM_MAX_SUBMISSIONS,
      true,
    ]);
    check('the 21st refused, nothing saved', [await saveFormAnswers(cal.code, answers()), (await versions(cal.id)).length], [
      { kind: 'too_many', listCustomerId: cal.id },
      FORM_MAX_SUBMISSIONS,
    ]);
    check('and recorded, naming the customer', (await recordsOf(cal.id)).at(-1), {
      action: 'list_customer.form_refused',
      actor_id: null,
      detail: { listId: list, why: 'too_many' },
    });

    // Two submissions at once with one left: the customer's lock counts them one
    // after the other - one saved, the other the 21st.
    const dee = await linked();
    for (let i = 0; i < FORM_MAX_SUBMISSIONS - 1; i++) await saveFormAnswers(dee.code, answers());
    const both = await Promise.all([saveFormAnswers(dee.code, answers()), saveFormAnswers(dee.code, answers())]);
    check('two at once with one left: one saved, the other too_many', [both.map((b) => b.kind).sort(), (await versions(dee.id)).length], [
      ['saved', 'too_many'],
      FORM_MAX_SUBMISSIONS,
    ]);

    // One transaction: a record that cannot be written takes the version, the
    // status and the result back with it. A trigger on this scratch database
    // refuses the record for the run, and is dropped after.
    const eve = await linked();
    await pool.query(`CREATE FUNCTION c18_refuse_record() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'c18: record refused'; END; $$ LANGUAGE plpgsql`);
    await pool.query(
      `CREATE TRIGGER c18_refuse_record BEFORE INSERT ON activity_log FOR EACH ROW WHEN (NEW.action = 'list_customer.form_filled') EXECUTE FUNCTION c18_refuse_record()`
    );
    const failed = await saveFormAnswers(eve.code, answers()).then(() => 'saved', (e: Error) => e.message);
    await pool.query(`DROP TRIGGER c18_refuse_record ON activity_log`);
    await pool.query(`DROP FUNCTION c18_refuse_record()`);
    check('the record refused: the submission fails whole - no version, the status and result as they were', [failed, await versions(eve.id), await standing(eve.id)], [
      'c18: record refused',
      [],
      { status: null, status_from: null, status_by: null, status_at: false, result: 'form_sent' },
    ]);
  }

  console.log("\na list's customers: each filter, the search, the pages (C21)");
  {
    const listId = await seedCallList(pool, { state: 'calling', createdBy: agent });
    let phone = 700;
    const add = (customer: Omit<Parameters<typeof seedListCustomer>[2], 'phone'> & { phone?: string | null }) =>
      seedListCustomer(pool, listId, { phone: `+1555555${String(phone++).padStart(4, '0')}`, ...customer });
    // Where each stands, one of each; rows written out of the file's order.
    const toCall = await add({ rowNumber: 3, firstName: 'Test', customerId: 'C-003', tries: 2 });
    const reached = await add({ rowNumber: 1, firstName: 'Sample', customerId: 'C-001', tries: 1, result: 'reached' });
    const formSent = await add({ rowNumber: 2, firstName: 'test', customerId: 'C-002', tries: 1, result: 'form_sent' });
    const formFilled = await add({ rowNumber: 4, firstName: 'Demo', customerId: 'C-004', tries: 1, result: 'form_filled' });
    const notReached = await add({ rowNumber: 5, firstName: 'Trial', customerId: 'C-005', tries: 5, result: 'not_reached' });
    const stoppedDnc = await add({ rowNumber: 6, firstName: 'Pilot', customerId: 'C-006', tries: 1, result: 'stopped_dnc' });
    const stoppedLead = await add({ rowNumber: 7, firstName: 'Probe', customerId: 'C-007', result: 'stopped_lead' });
    const badNumber = await add({ rowNumber: 8, firstName: 'Bad', customerId: 'C-008', phone: null, phoneGiven: 'not a phone' });
    const dnc = await add({ rowNumber: 9, firstName: 'Aside', customerId: 'C-009', setAside: 'dnc' });
    const duplicate = await add({ rowNumber: 10, firstName: 'Twice', customerId: 'C-010', setAside: 'duplicate' });
    const alreadyLead = await add({ rowNumber: 11, firstName: 'Known', customerId: 'C-011', setAside: 'already_lead' });
    const otherList = await add({ rowNumber: 12, firstName: 'Elsewhere', customerId: 'C-012', setAside: 'other_list' });
    // What is typed is taken as itself: a % or _ is that character, not a wildcard.
    const percent = await add({ rowNumber: 13, firstName: '100% Sure', customerId: 'X_1' });
    const noName = await add({ rowNumber: 14, customerId: 'XA1' });
    // Statuses: the form set two, a rep one.
    const status = (id: number, value: 'sms' | 'email' | 'remove', by: number | null) =>
      pool.query(`UPDATE list_customers SET status = $2, status_from = $3, status_by = $4, status_at = now() WHERE id = $1`, [
        id,
        value,
        by === null ? 'form' : 'rep',
        by,
      ]);
    await status(reached, 'sms', agent);
    await status(formFilled, 'email', null);
    await status(stoppedDnc, 'remove', agent);
    await status(formSent, 'email', null);
    // Another list's customer with the same name and Customer ID: never this list's.
    await seedListCustomer(pool, await seedCallList(pool, { state: 'calling', createdBy: agent }), {
      phone: '+15555550799',
      firstName: 'Test',
      customerId: 'C-003',
    });

    const ids = async (query: Parameters<typeof listCustomers>[1]) => (await listCustomers(listId, query))?.customers.map((c) => c.id);
    const every = await listCustomers(listId);
    check("every customer, in the file's order, whatever order they were written in", every?.customers.map((c) => c.row), [
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
    ]);
    check('the total, the page and its size', [every?.total, every?.page, every?.pageSize], [14, 1, 50]);
    check("a row as the page shows it: the file's values, its tries, result and status", every?.customers[0], {
      id: reached,
      row: 1,
      customerId: 'C-001',
      firstName: 'Sample',
      phone: '+15555550701',
      phoneGiven: '+15555550701',
      tries: 1,
      result: 'reached',
      setAside: null,
      status: 'sms',
    });
    check('a bad number: no phone read, the one the file gave, set aside', every?.customers.find((c) => c.id === badNumber), {
      id: badNumber,
      row: 8,
      customerId: 'C-008',
      firstName: 'Bad',
      phone: null,
      phoneGiven: 'not a phone',
      tries: 0,
      result: null,
      setAside: 'bad_number',
      status: null,
    });

    check('to call: not set aside and no result - tried or not', await ids({ result: 'to_call' }), [toCall, percent, noName]);
    const byResult: [ResultFilter, number][] = [
      ['reached', reached],
      ['form_sent', formSent],
      ['form_filled', formFilled],
      ['not_reached', notReached],
      ['stopped_dnc', stoppedDnc],
      ['stopped_lead', stoppedLead],
      ['dnc', dnc],
      ['bad_number', badNumber],
      ['duplicate', duplicate],
      ['already_lead', alreadyLead],
      ['other_list', otherList],
    ];
    for (const [result, id] of byResult) {
      check(`result ${result}: that customer alone`, await ids({ result }), [id]);
    }
    check('status Email: the two the form set', await ids({ status: 'email' }), [formSent, formFilled]);
    check('status SMS and Remove: the ones a rep set', [await ids({ status: 'sms' }), await ids({ status: 'remove' })], [[reached], [stoppedDnc]]);
    check('a result and a status together: both must hold', await ids({ result: 'form_filled', status: 'email' }), [formFilled]);
    check('a result and a status no one has together: none, total 0', await listCustomers(listId, { result: 'reached', status: 'remove' }), {
      customers: [],
      total: 0,
      page: 1,
      pageSize: 50,
    });

    check('search: the first name, case ignored, in this list only', await ids({ q: 'TEST' }), [formSent, toCall]);
    check('search: part of a Customer ID', await ids({ q: 'c-01' }), [duplicate, alreadyLead, otherList]);
    check('search: part of a first name', await ids({ q: 'else' }), [otherList]);
    check('search: a % is a %, not anything', await ids({ q: '%' }), [percent]);
    check('search: an _ is an _, not any one character', await ids({ q: 'X_' }), [percent]);
    check('search with a filter: both must hold', await ids({ q: 'test', result: 'to_call' }), [toCall]);
    check('search matching nothing: none, total 0', (await listCustomers(listId, { q: 'nobody' }))?.total, 0);

    // The pages: 120 customers, 50 a page.
    const paged = await seedCallList(pool, { state: 'draft', createdBy: agent });
    await pool.query(
      `INSERT INTO list_customers (list_id, row_number, first_name, phone_given, phone)
       SELECT $1, n, 'Row ' || n, '+1555555' || lpad((1000 + n)::text, 4, '0'), '+1555555' || lpad((1000 + n)::text, 4, '0')
       FROM generate_series(120, 1, -1) n`,
      [paged]
    );
    const rowsOn = async (page: number) => {
      const found = await listCustomers(paged, { page });
      return { rows: found?.customers.map((c) => c.row), total: found?.total, page: found?.page };
    };
    const first = await rowsOn(1);
    check('page 1: rows 1 to 50 of 120', [first.rows?.[0], first.rows?.at(-1), first.rows?.length, first.total], [1, 50, 50, 120]);
    const third = await rowsOn(3);
    check('page 3: rows 101 to 120, the rest', [third.rows?.[0], third.rows?.at(-1), third.rows?.length, third.total, third.page], [101, 120, 20, 120, 3]);
    check('a page past the last: none, the total still counted', await rowsOn(4), { rows: [], total: 120, page: 4 });
    check('a filter counts across every page', (await listCustomers(paged, { q: 'row 1', page: 2 }))?.total, 32);

    check('no such list: none', await listCustomers(999999), null);
    check('a list with no customers: none, total 0', await listCustomers(await seedCallList(pool, { createdBy: agent })), {
      customers: [],
      total: 0,
      page: 1,
      pageSize: 50,
    });
  }

  console.log("\na customer's page: each part in its order, the code hidden; a note and its record together (C22)");
  {
    const rep = (await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('c22@example.com', 'x', 'Page Rep', 'agent') RETURNING id`)).rows[0]
      .id as number;
    const listId = await seedCallList(pool, { name: 'Page list', state: 'calling', createdBy: rep });
    const id = await seedListCustomer(pool, listId, {
      phone: '+15555550801',
      phoneGiven: '555-555-0801',
      firstName: 'Test',
      customerId: 'C-801',
      email: 'test@example.com',
      product: 'Amoxicillin',
      tries: 2,
      result: 'form_sent',
    });
    const code = newFormCode();
    await pool.query(`UPDATE list_customers SET form_code = $2, form_expires_at = now() + interval '30 days' WHERE id = $1`, [id, code]);

    // Three calls: one Twilio never placed - no try, not shown - one machine, one
    // a 2 the rep's side recorded.
    await seedListCall(pool, id, { callSid: 'C22-NP', outcome: 'failed', scriptResult: 'not_placed', startedAt: { ago: '3 days' } });
    const machine = await seedListCall(pool, id, {
      callSid: 'C22-VM',
      outcome: 'voicemail',
      scriptResult: 'voicemail_left',
      answeredBy: 'machine',
      startedAt: { ago: '2 days' },
    });
    const pressed = await seedListCall(pool, id, {
      callSid: 'C22-2',
      outcome: 'answered',
      scriptResult: 'link_sent',
      answeredBy: 'human',
      keyPressed: '2',
      startedAt: { ago: '1 day' },
    });
    const recording = (await pool.query(`INSERT INTO call_recordings (call_id, recording_sid) VALUES ($1, 'RE-C22') RETURNING id`, [pressed])).rows[0].id;
    await pool.query(
      `INSERT INTO call_transcripts (call_id, recording_id, status, sentences) VALUES ($1, $2, 'completed', $3::jsonb)`,
      [pressed, recording, JSON.stringify([{ speaker: 'lead', text: 'Two.', startSec: 1 }])]
    );
    // The form's text twice: refused, then sent - each holding the link.
    const link = `https://forms.example.com/f/${code}`;
    await pool.query(`INSERT INTO list_texts (list_customer_id, body, state, created_at) VALUES ($1, $2, 'failed', now() - interval '20 hours')`, [
      id,
      `eDrugstore: ${link}`,
    ]);
    await pool.query(`INSERT INTO list_texts (list_customer_id, body, state, created_at) VALUES ($1, $2, 'sent', now() - interval '19 hours')`, [
      id,
      `eDrugstore: ${link} Reply STOP to opt out.`,
    ]);
    // Details: the form's, then a rep's.
    await pool.query(
      `INSERT INTO list_customer_details (list_customer_id, source, phone, email, street, city, state, zip, contact_by, created_at)
       VALUES ($1, 'form', '+15555550802', 'new@example.com', '1 Test St', 'Testville', 'AZ', '85001', 'email', now() - interval '18 hours')`,
      [id]
    );
    await pool.query(
      `INSERT INTO list_customer_details (list_customer_id, source, user_id, phone, email, created_at)
       VALUES ($1, 'rep', $2, '+15555550803', 'rep@example.com', now() - interval '1 hour')`,
      [id, rep]
    );
    await pool.query(`INSERT INTO activity_log (action, list_customer_id, detail, at) VALUES ('list_call.pressed', $1, '{"key":"2"}', now() - interval '1 day')`, [id]);

    const first = await addListCustomerNote(id, rep, 'Wants email only.');
    const second = await addListCustomerNote(id, rep, 'Asked to call after 5.');
    const page = await listCustomerPage(id);

    check("the customer: the file's values and where they stand", page?.customer, {
      id,
      row: 1,
      customerId: 'C-801',
      firstName: 'Test',
      email: 'test@example.com',
      phone: '+15555550801',
      phoneGiven: '555-555-0801',
      product: 'Amoxicillin',
      setAside: null,
      tries: 2,
      nextTryAt: null,
      result: 'form_sent',
      status: null,
      statusFrom: null,
      statusBy: null,
      statusAt: null,
      emailChecked: null,
      blocked: false,
    });
    await pool.query(
      `UPDATE list_customers SET status = 'sms', status_from = 'rep', status_by = $2, status_at = now(),
              email_checked = 'test@example.com', email_checked_by = $2, email_checked_at = now() WHERE id = $1`,
      [id, rep]
    );
    const set = (await listCustomerPage(id))?.customer;
    check('a status a rep set, and the email a rep confirmed: each with the rep\'s name', [set?.status, set?.statusFrom, set?.statusBy, set?.emailChecked?.email, set?.emailChecked?.by], [
      'sms',
      'rep',
      'Page Rep',
      'test@example.com',
      'Page Rep',
    ]);
    check('the list it is in', page?.list, { id: listId, name: 'Page list', state: 'calling', bucket: { key: 'antibiotics', name: 'Antibiotics' } });
    check('the form: filled, with when its link expires', page?.form?.state, 'filled');
    check("the form's texts, oldest first: the code nowhere, hidden in each link", page?.texts.map((t) => [t.state, t.body]), [
      ['failed', `eDrugstore: https://forms.example.com/f/${HIDDEN_CODE}`],
      ['sent', `eDrugstore: https://forms.example.com/f/${HIDDEN_CODE} Reply STOP to opt out.`],
    ]);
    check('the code is nowhere on the page', JSON.stringify(page).includes(code), false);
    check('the calls, oldest first - the one never placed left out', page?.calls.map((c) => [c.id, c.scriptResult, c.keyPressed, c.answeredBy]), [
      [machine, 'voicemail_left', null, 'machine'],
      [pressed, 'link_sent', '2', 'human'],
    ]);
    check('a recorded call carries its transcript; the other none', page?.calls.map((c) => c.transcript), [
      null,
      { status: 'completed', lines: [{ speaker: 'lead', text: 'Two.', startSec: 1 }] },
    ]);
    check("the details' versions, newest first, with who saved each", page?.details.map((d) => [d.source, d.by, d.phone, d.email, d.contactBy]), [
      ['rep', 'Page Rep', '+15555550803', 'rep@example.com', null],
      ['form', null, '+15555550802', 'new@example.com', 'email'],
    ]);
    check('the notes, newest first, with who wrote them', page?.notes.map((n) => [n.id, n.author, n.body]), [
      [second?.id, 'Page Rep', 'Asked to call after 5.'],
      [first?.id, 'Page Rep', 'Wants email only.'],
    ]);
    check('the history, oldest first: every record naming them, with who', page?.history.map((h) => [h.action, h.actor]), [
      ['list_call.pressed', null],
      ['list_customer.note_added', 'Page Rep'],
      ['list_customer.note_added', 'Page Rep'],
    ]);

    // The note and its record: one statement.
    const record = (await pool.query(`SELECT actor_id, lead_id, list_customer_id, detail FROM activity_log WHERE action = 'list_customer.note_added' AND (detail->>'noteId')::int = $1`, [first?.id])).rows;
    check('a note: its record names the customer, the note and the list, by who wrote it', record, [
      { actor_id: rep, lead_id: null, list_customer_id: id, detail: { noteId: first?.id, listId } },
    ]);
    await pool.query(`CREATE FUNCTION c22_refuse_record() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'c22: record refused'; END; $$ LANGUAGE plpgsql`);
    await pool.query(
      `CREATE TRIGGER c22_refuse_record BEFORE INSERT ON activity_log FOR EACH ROW WHEN (NEW.action = 'list_customer.note_added') EXECUTE FUNCTION c22_refuse_record()`
    );
    const failed = await addListCustomerNote(id, rep, 'Never kept.').then(() => 'saved', (e: Error) => e.message);
    await pool.query(`DROP TRIGGER c22_refuse_record ON activity_log`);
    await pool.query(`DROP FUNCTION c22_refuse_record()`);
    const kept = (await pool.query(`SELECT count(*)::int AS n FROM list_customer_notes WHERE list_customer_id = $1`, [id])).rows[0].n;
    check('the record refused: the note is not kept either', [failed, kept], ['c22: record refused', 2]);

    const notes = async () => (await pool.query(`SELECT count(*)::int AS n FROM list_customer_notes`)).rows[0].n;
    const before = await notes();
    check('no such customer: no page, no note, no record', [await listCustomerPage(999999), await addListCustomerNote(999999, rep, 'x'), await notes()], [
      null,
      null,
      before,
    ]);

    // The link's state: sent, then expired, unfilled; and no link before a 2.
    const waiting = await seedListCustomer(pool, listId, { phone: '+15555550804', result: 'form_sent', tries: 1 });
    await pool.query(`UPDATE list_customers SET form_code = $2, form_expires_at = now() + interval '30 days' WHERE id = $1`, [waiting, newFormCode()]);
    check('a link sent and not filled: sent', (await listCustomerPage(waiting))?.form?.state, 'sent');
    await pool.query(`UPDATE list_customers SET form_expires_at = now() - interval '1 minute' WHERE id = $1`, [waiting]);
    check('past its month, unfilled: expired', (await listCustomerPage(waiting))?.form?.state, 'expired');
    const none = await listCustomerPage(await seedListCustomer(pool, listId, { phone: '+15555550805' }));
    check('no 2 pressed: no form, no texts, no calls, no details, no notes, no history', [none?.form, none?.texts, none?.calls, none?.details, none?.notes, none?.history], [
      null,
      [],
      [],
      [],
      [],
      [],
    ]);
  }

  console.log("\na rep's status, email and details: each recorded with what it replaced (C24)");
  {
    const rep = (await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('c24@example.com', 'x', 'Status Rep', 'agent') RETURNING id`)).rows[0]
      .id as number;
    const listId = await seedCallList(pool, { name: 'Status list', state: 'calling', createdBy: rep });
    const records = async (id: number, action: string) =>
      (await pool.query(`SELECT actor_id, detail FROM activity_log WHERE list_customer_id = $1 AND action = $2 ORDER BY id`, [id, action])).rows;
    const row = async (id: number) =>
      (await pool.query(`SELECT status, status_from, status_by, email, email_checked, email_checked_by FROM list_customers WHERE id = $1`, [id])).rows[0];
    const dnc = async (phone: string) => (await pool.query(`SELECT reason, released_at IS NULL AS live FROM dnc_list WHERE phone = $1`, [phone])).rows;

    // The status: a rep's over none, over the form's, the same again.
    const ann = await seedListCustomer(pool, listId, { phone: '+15555550901', firstName: 'Test', email: 'file@example.com', result: 'reached', tries: 1 });
    check('SMS by a rep: set, from a rep, by whom', [await setListStatus(ann, 'sms', rep), await row(ann)], [
      { changed: true, blocked: false },
      { status: 'sms', status_from: 'rep', status_by: rep, email: 'file@example.com', email_checked: null, email_checked_by: null },
    ]);
    check('recorded with what it replaced - nothing', await records(ann, 'list_customer.status_set'), [{ actor_id: rep, detail: { listId, from: null, to: 'sms' } }]);
    check('the same again: nothing changed, nothing recorded', [await setListStatus(ann, 'sms', rep), (await records(ann, 'list_customer.status_set')).length], [
      { changed: false, blocked: false },
      1,
    ]);
    await pool.query(`UPDATE list_customers SET status = 'email', status_from = 'form', status_by = NULL, status_at = now() WHERE id = $1`, [ann]);
    await setListStatus(ann, 'sms', rep);
    check("the form's status replaced by a rep's: the record names the form", (await records(ann, 'list_customer.status_set')).at(-1), {
      actor_id: rep,
      detail: { listId, from: 'email', fromWho: 'form', to: 'sms' },
    });

    // Remove: the block and its records in one transaction, naming the customer.
    check('Remove: set, and the number on the DNC list as list_removed', [await setListStatus(ann, 'remove', rep), await dnc('+15555550901')], [
      { changed: true, blocked: true },
      [{ reason: 'list_removed', live: true }],
    ]);
    const blockRecord = (await pool.query(`SELECT actor_id, lead_id, list_customer_id, detail->>'reason' AS reason FROM activity_log WHERE action = 'dnc.blocked' AND detail->>'phone' = '+15555550901'`)).rows;
    check("the block's record: by the rep, naming the customer, no lead", blockRecord, [{ actor_id: rep, lead_id: null, list_customer_id: ann, reason: 'list_removed' }]);
    check("Remove's own record says it blocked", (await records(ann, 'list_customer.status_set')).at(-1)?.detail, {
      listId,
      from: 'sms',
      fromWho: 'rep',
      fromBy: rep,
      to: 'remove',
      blocked: true,
    });
    await setListStatus(ann, 'email', rep);
    check('a later status leaves the number on the DNC list', [(await row(ann)).status, await dnc('+15555550901')], ['email', [{ reason: 'list_removed', live: true }]]);

    const ben = await seedListCustomer(pool, listId, { phone: '+15555550902', result: 'reached', tries: 1 });
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ('+15555550902', 'sms_stop')`);
    check('Remove on a number already blocked: not blocked again, its reason kept', [await setListStatus(ben, 'remove', rep), await dnc('+15555550902')], [
      { changed: true, blocked: false },
      [{ reason: 'sms_stop', live: true }],
    ]);
    const bad = await seedListCustomer(pool, listId, { phone: null, phoneGiven: 'not a phone' });
    check('Remove with no number: the status set, nothing to block', [await setListStatus(bad, 'remove', rep), (await row(bad)).status], [
      { changed: true, blocked: false },
      'remove',
    ]);

    // One transaction: a record that cannot be written takes the status and the block back with it.
    const cal = await seedListCustomer(pool, listId, { phone: '+15555550903', result: 'reached', tries: 1 });
    await pool.query(`CREATE FUNCTION c24_refuse_record() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'c24: record refused'; END; $$ LANGUAGE plpgsql`);
    await pool.query(
      `CREATE TRIGGER c24_refuse_record BEFORE INSERT ON activity_log FOR EACH ROW WHEN (NEW.action = 'list_customer.status_set') EXECUTE FUNCTION c24_refuse_record()`
    );
    const failed = await setListStatus(cal, 'remove', rep).then(() => 'set', (e: Error) => e.message);
    await pool.query(`DROP TRIGGER c24_refuse_record ON activity_log`);
    await pool.query(`DROP FUNCTION c24_refuse_record()`);
    check('the record refused: no status, no block', [failed, (await row(cal)).status, await dnc('+15555550903')], ['c24: record refused', null, []]);

    // The email: the file's confirmed; a newer one is not; confirmed again, the first kept in the record.
    check("the file's email confirmed, by whom", [await confirmEmail(ann, rep), (await row(ann)).email_checked, (await row(ann)).email_checked_by], [
      { email: 'file@example.com', changed: true },
      'file@example.com',
      rep,
    ]);
    check('the same again: nothing', [await confirmEmail(ann, rep), (await records(ann, 'list_customer.email_checked')).length], [
      { email: 'file@example.com', changed: false },
      1,
    ]);

    // Details: a rep's first version, from the file's own phone; the same again; a form's beside it.
    const first = await saveDetails(ann, { phone: '+15555550901', email: 'file@example.com', street: null, apt: null, city: null, state: null, zip: null }, rep);
    check("a rep's first version, even of the file's own phone and email: kept, each field from none", [
      first?.changed,
      (await records(ann, 'list_customer.details_saved'))[0]?.detail.changed,
    ], [
      ['phone', 'email'],
      { phone: { from: null, to: '+15555550901' }, email: { from: null, to: 'file@example.com' } },
    ]);
    check('the same again: no version, nothing recorded', await saveDetails(ann, { phone: '+15555550901', email: 'file@example.com', street: null, apt: null, city: null, state: null, zip: null }, rep), {
      detailsId: null,
      changed: [],
    });
    await pool.query(
      `INSERT INTO list_customer_details (list_customer_id, source, phone, email, street, city, state, zip, contact_by, created_at)
       VALUES ($1, 'form', '+15555550904', 'form@example.com', '1 Test St', 'Testville', 'AZ', '85001', 'email', clock_timestamp())`,
      [ann]
    );
    const second = await saveDetails(ann, { phone: '+15555550904', email: 'new@example.com', street: '1 Test St', apt: 'Apt 2', city: 'Testville', state: 'AZ', zip: '85001' }, rep);
    check("a rep's version after the form's: only what differs from the form's", second?.changed, ['email', 'apt']);
    const page = await listCustomerPage(ann);
    check("every version kept, newest first: the rep's, the form's, the rep's first", page?.details.map((d) => [d.source, d.email]), [
      ['rep', 'new@example.com'],
      ['form', 'form@example.com'],
      ['rep', 'file@example.com'],
    ]);
    check("the file's email never written", (await row(ann)).email, 'file@example.com');
    check('the email confirmed no longer the newest: the page can tell', [page?.customer.emailChecked?.email, page?.details[0].email], ['file@example.com', 'new@example.com']);
    await confirmEmail(ann, rep);
    check('the newest confirmed, the one it replaced kept in the record', (await records(ann, 'list_customer.email_checked')).at(-1)?.detail.previous.email, 'file@example.com');

    const quiet = await seedListCustomer(pool, listId, { phone: '+15555550905' });
    check('no email anywhere: nothing to confirm', await confirmEmail(quiet, rep), { refused: 'no_email' });
    const none = { phone: '+15555550905', email: null, street: null, apt: null, city: null, state: null, zip: null };
    check('no such customer: nothing set, confirmed or saved', [await setListStatus(999999, 'sms', rep), await confirmEmail(999999, rep), await saveDetails(999999, none, rep)], [
      null,
      null,
      null,
    ]);
  }

  console.log('\nthe results file: every row in the order, each column, the download recorded (C25)');
  {
    const rep = (await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('c25@example.com', 'x', 'Results Rep', 'agent') RETURNING id`)).rows[0]
      .id as number;
    const zone = (await pool.query(`SELECT value FROM settings WHERE key = 'auto_call_time_zone'`)).rows[0].value as string;
    const listId = await seedCallList(pool, { name: 'Results list', state: 'calling', createdBy: rep });
    const at = (iso: string) => new Date(iso);

    // Written out of the file's order.
    await seedListCustomer(pool, listId, { rowNumber: 4, phone: '+15555551104', phoneGiven: '555-555-1104', customerId: '=1+1', firstName: 'Test' });
    const reached = await seedListCustomer(pool, listId, {
      rowNumber: 1,
      phone: '+15555551101',
      phoneGiven: '(555) 555-1101',
      customerId: 'C-1',
      firstName: 'Sample',
      email: 'one@example.com',
      product: 'Amoxicillin',
      tries: 1,
      result: 'reached',
    });
    const filled = await seedListCustomer(pool, listId, {
      rowNumber: 2,
      phone: '+15555551102',
      customerId: 'C-2',
      firstName: 'Demo',
      email: 'file@example.com',
      tries: 2,
      result: 'form_filled',
    });
    await seedListCustomer(pool, listId, { rowNumber: 3, phone: null, phoneGiven: 'not a phone', customerId: 'C-3' });
    const stopped = await seedListCustomer(pool, listId, { rowNumber: 5, phone: '+15555551105', customerId: 'C-5', tries: 1, result: 'form_sent' });

    // Calls: the last placed is the date; one Twilio never placed is not.
    await seedListCall(pool, reached, { callSid: 'C25-1', outcome: 'answered', scriptResult: 'transferred', agentId: rep, keyPressed: '1', startedAt: at('2026-12-14T17:30:00Z') });
    await seedListCall(pool, reached, { callSid: 'C25-NP', outcome: 'failed', scriptResult: 'not_placed', startedAt: at('2026-12-15T17:30:00Z') });
    await pool.query(`UPDATE list_customers SET status = 'sms', status_from = 'rep', status_by = $2, status_at = '2026-12-14T17:35:00Z' WHERE id = $1`, [reached, rep]);
    // The form's text, then the form, then a rep's details - the newest winning; the email confirmed an older one.
    await pool.query(`INSERT INTO list_texts (list_customer_id, body, state, created_at) VALUES ($1, 'x', 'failed', '2026-12-13T17:00:00Z'), ($1, 'x', 'sent', '2026-12-13T18:00:00Z')`, [filled]);
    await pool.query(
      `INSERT INTO list_customer_details (list_customer_id, source, phone, email, street, city, state, zip, contact_by, created_at)
       VALUES ($1, 'form', '+15555551112', 'form@example.com', '1 Test St', 'Testville', 'AZ', '850011234', 'email', '2026-12-13T19:00:00Z'),
              ($1, 'form', '+15555551113', 'form2@example.com', NULL, NULL, NULL, NULL, 'sms', '2026-12-13T19:30:00Z')`,
      [filled]
    );
    await pool.query(
      `INSERT INTO list_customer_details (list_customer_id, source, user_id, phone, email, street, apt, city, state, zip, created_at)
       VALUES ($1, 'rep', $2, '+15555551114', 'rep@example.com', '2 Test Ave', 'Apt 9', 'Testville', 'AZ', '85002', '2026-12-14T10:00:00Z')`,
      [filled, rep]
    );
    await pool.query(
      `UPDATE list_customers SET status = 'email', status_from = 'form', status_at = '2026-12-13T19:00:00Z',
              email_checked = 'form@example.com', email_checked_by = $2, email_checked_at = '2026-12-13T20:00:00Z' WHERE id = $1`,
      [filled, rep]
    );
    // The first customer's email confirmed - the file's, still the newest.
    await pool.query(`UPDATE list_customers SET email_checked = 'one@example.com', email_checked_by = $2, email_checked_at = '2026-12-14T17:40:00Z' WHERE id = $1`, [
      reached,
      rep,
    ]);
    // Blocked after the form's text: STOP.
    await pool.query(`INSERT INTO list_texts (list_customer_id, body, state, created_at) VALUES ($1, 'x', 'sent', '2026-12-14T09:00:00Z')`, [stopped]);
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ('+15555551105', 'sms_stop')`);
    // A block lifted is not on the list now.
    await pool.query(`INSERT INTO dnc_list (phone, reason, released_at, released_reason) VALUES ('+15555551104', 'sms_stop', now(), 'sms_start')`);

    const downloadsBefore = (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'list.downloaded'`)).rows[0].n;
    const results = await listResults(listId, rep);
    const date = (iso: string) => {
      const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
          .formatToParts(new Date(iso))
          .map((p) => [p.type, p.value])
      );
      return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
    };
    check('the header: the columns of "The results", each date named with the calling zone', results?.header, resultsHeader(zone));
    check("the list's name, for the file's", results?.name, 'Results list');
    check("every row, in the file's order", results?.rows.map((r) => r[0]), ['C-1', 'C-2', 'C-3', '=1+1', 'C-5']);
    check('reached: the file as given, the phone in its one shape, the last call placed - not the one never placed - the status by the rep, the email confirmed', results?.rows[0], [
      'C-1',
      'Sample',
      '(555) 555-1101',
      'one@example.com',
      'Amoxicillin',
      'reached',
      1,
      date('2026-12-14T17:30:00Z'),
      null,
      null,
      'SMS',
      'Results Rep',
      date('2026-12-14T17:35:00Z'),
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      'Results Rep',
      date('2026-12-14T17:40:00Z'),
      'no',
    ]);
    check("form filled: the text first sent, both phones in the one shape, the form first filled, the status from the form, the rep's newer details winning, the file's email beside them - an older email's confirmation not shown", results?.rows[1], [
      'C-2',
      'Demo',
      '(555) 555-1102',
      'file@example.com',
      null,
      'form filled',
      2,
      null,
      date('2026-12-13T18:00:00Z'),
      date('2026-12-13T19:00:00Z'),
      'Email',
      'Form',
      date('2026-12-13T19:00:00Z'),
      '(555) 555-1114',
      'rep@example.com',
      '2 Test Ave',
      'Apt 9',
      'Testville',
      'AZ',
      '85002',
      'Results Rep',
      date('2026-12-14T10:00:00Z'),
      null,
      null,
      'no',
    ]);
    check('set aside: the reason in words, the phone as the file gave it', [results?.rows[2][2], results?.rows[2][5], results?.rows[2][24]], ['not a phone', 'set aside · bad number', 'no']);
    check('to call; a block since lifted is not on the list now', [results?.rows[3][5], results?.rows[3][24]], ['to call', 'no']);
    check('the file\'s phones in mixed shapes come back in one', [results?.rows[0][2], results?.rows[1][2], results?.rows[3][2]], [
      '(555) 555-1101',
      '(555) 555-1102',
      '(555) 555-1104',
    ]);
    check('blocked after the form\'s text: On DNC now, yes', [results?.rows[4][5], results?.rows[4][8], results?.rows[4][24]], ['form sent', date('2026-12-14T09:00:00Z'), 'yes']);
    const recorded = (await pool.query(`SELECT actor_id, detail FROM activity_log WHERE action = 'list.downloaded' ORDER BY id DESC LIMIT 1`)).rows;
    check('the download recorded, with who and how many rows', [(await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'list.downloaded'`)).rows[0].n - downloadsBefore, recorded], [
      1,
      [{ actor_id: rep, detail: { listId, rows: 5 } }],
    ]);
    check('no such list: nothing, nothing recorded', [await listResults(999999, rep), (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'list.downloaded'`)).rows[0].n - downloadsBefore], [null, 1]);
    check('a list with no customers: the header, no rows', (await listResults(await seedCallList(pool, { createdBy: rep }), rep))?.rows, []);
    check('the file written: guarded and quoted', writeResultsCsv(results!.header, results!.rows).split('\r\n')[4].slice(0, 25), "'=1+1,Test,(555) 555-1104");

    // Some columns (C30): those alone, in the file's order, the record naming them.
    const some = await listResults(listId, rep, ['customer_id', 'result', 'last_call', 'on_dnc']);
    check('some columns: their headers alone, a date still named with the zone', some?.header, ['Customer ID', 'Result', `Last Call (${zone})`, 'On DNC Now']);
    check('some columns: each row those values alone, the same as in the whole file', some?.rows, results!.rows.map((r) => [r[0], r[5], r[7], r[24]]));
    check(
      'some columns: the download recorded with the columns it held',
      (await pool.query(`SELECT actor_id, detail FROM activity_log WHERE action = 'list.downloaded' ORDER BY id DESC LIMIT 1`)).rows[0],
      { actor_id: rep, detail: { listId, rows: 5, columns: ['customer_id', 'result', 'last_call', 'on_dnc'] } }
    );
    check('every column asked for by name: the whole file, recorded as the whole file', [
      (await listResults(listId, rep, [...ALL_RESULT_COLUMNS]))?.header,
      (await pool.query(`SELECT detail FROM activity_log WHERE action = 'list.downloaded' ORDER BY id DESC LIMIT 1`)).rows[0].detail,
    ], [resultsHeader(zone), { listId, rows: 5 }]);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
