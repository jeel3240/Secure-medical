/**
 * What Seri heard fills the record, against a real database - F15,
 * docs/MISSED-CALLS.md, "What is saved"; the rule `core/heard-details.ts`.
 *
 * `saveHeard` keeps every detail as heard and, in the same transaction:
 *
 * - a lead's empty first name, last name or email filled - an email only once read
 *   back and confirmed - each fill `lead.details_saved` by nobody, `by: 'seri'`,
 *   naming the call; a field that holds a value left as it is; someone else on the
 *   line ("No, this is her husband, Mark") fills nothing more;
 * - a list customer's confirmed email, when it differs from the newest they have
 *   given (else the file's), a new version by Seri - naming the call, its other
 *   fields copied from their newest version, the file's phone when there is none -
 *   recorded; the same one, an unconfirmed one, a name: none; the file kept as
 *   uploaded; the results file says the version is Seri's;
 * - on the list customer's page, her part on the call and what she heard (F17).
 *
 *   scripts/live-checks.sh details-heard
 */
import { check, failureCount, refusedBy, verdict } from './check';
import { antibiotics } from './live-flow';
import { seedCallList, seedLead, seedListCustomer } from './seed';
import { saveHeard, saveTurn, startAiCall } from '../src/ai/relay-store';
import type { HeardDetail } from '../src/ai/openai';
import { listCustomerPage, saveDetails } from '../src/db/list-customers';
import { listResults } from '../src/db/call-lists';
import { pool } from '../src/db/pool';

const id = async (sql: string, values: unknown[] = []): Promise<number> => Number((await pool.query(sql, values)).rows[0].id);

/** A call to us, nobody took it, Seri on it - written directly: nothing hands her one before F19. */
const callToUs = (party: { leadId?: number; listCustomerId?: number }, sid: string) =>
  id(
    `INSERT INTO calls (lead_id, list_customer_id, direction, twilio_call_sid, seri_ready_at)
     VALUES ($1, $2, 'inbound', $3, now()) RETURNING id`,
    [party.leadId ?? null, party.listCustomerId ?? null, sid]
  );

const heard = (field: HeardDetail['field'], value: string, confirmed = false): HeardDetail => ({ field, value, confirmed });

const leadNow = async (leadId: number) =>
  (await pool.query(`SELECT first_name, last_name, email FROM leads WHERE id = $1`, [leadId])).rows[0];

/** A lead's `lead.details_saved` records, oldest first: who, and what. */
const leadSaves = async (leadId: number) =>
  (await pool.query(`SELECT actor_id, detail FROM activity_log WHERE action = 'lead.details_saved' AND lead_id = $1 ORDER BY id`, [leadId])).rows;

const heardOn = async (callId: number) =>
  (await pool.query(`SELECT field, value, confirmed FROM call_details_heard WHERE call_id = $1 ORDER BY id`, [callId])).rows;

/** A list customer's versions, newest first. */
const versions = async (customerId: number) =>
  (
    await pool.query(
      `SELECT source, user_id, call_id, phone, email, street, city FROM list_customer_details
       WHERE list_customer_id = $1 ORDER BY created_at DESC, id DESC`,
      [customerId]
    )
  ).rows;

async function main() {
  await antibiotics();
  const maya = await id(`INSERT INTO users (email, password_hash, name, role) VALUES ('maya@example.com', 'x', 'Maya', 'agent') RETURNING id`);

  console.log("a lead's empty fields, filled");
  const ben = (await seedLead(pool, { phone: '+15550006101', conversation: null })).leadId;
  const benCall = await callToUs({ leadId: ben }, 'CA-F15-BEN');
  await saveHeard(pool, benCall, heard('first_name', 'Ben'));
  await saveHeard(pool, benCall, heard('last_name', 'Cole'));
  check('the name, as heard - a name is never read back', await leadNow(ben), { first_name: 'Ben', last_name: 'Cole', email: null });
  await saveHeard(pool, benCall, heard('email', 'ben@example.com'));
  check('an email not yet confirmed: not filled', (await leadNow(ben)).email, null);
  await saveHeard(pool, benCall, heard('email', 'ben@example.com', true));
  check('read back and confirmed: filled', (await leadNow(ben)).email, 'ben@example.com');
  check('each fill recorded, by nobody, by Seri, naming the call', await leadSaves(ben), [
    { actor_id: null, detail: { changed: { firstName: { from: null, to: 'Ben' } }, by: 'seri', callId: benCall } },
    { actor_id: null, detail: { changed: { lastName: { from: null, to: 'Cole' } }, by: 'seri', callId: benCall } },
    { actor_id: null, detail: { changed: { email: { from: null, to: 'ben@example.com' } }, by: 'seri', callId: benCall } },
  ]);
  check('every detail kept as heard', await heardOn(benCall), [
    { field: 'first_name', value: 'Ben', confirmed: false },
    { field: 'last_name', value: 'Cole', confirmed: false },
    { field: 'email', value: 'ben@example.com', confirmed: false },
    { field: 'email', value: 'ben@example.com', confirmed: true },
  ]);

  console.log('\na field that holds a value');
  const ana = (await seedLead(pool, { phone: '+15550006102', firstName: 'Ana', email: 'ana@example.com', conversation: null })).leadId;
  const anaCall = await callToUs({ leadId: ana }, 'CA-F15-ANA');
  await saveHeard(pool, anaCall, heard('first_name', 'Anna'));
  await saveHeard(pool, anaCall, heard('email', 'ana.new@example.com', true));
  check('left as it is', await leadNow(ana), { first_name: 'Ana', last_name: null, email: 'ana@example.com' });
  check('nothing recorded as saved', await leadSaves(ana), []);
  check('the heard ones kept, for the agent', (await heardOn(anaCall)).map((h) => h.value), ['Anna', 'ana.new@example.com']);

  console.log('\nsomeone else on the line');
  const dee = (await seedLead(pool, { phone: '+15550006103', firstName: 'Dee', conversation: null })).leadId;
  const deeCall = await callToUs({ leadId: dee }, 'CA-F15-DEE');
  await saveHeard(pool, deeCall, heard('first_name', 'Mark'));
  await saveHeard(pool, deeCall, heard('last_name', 'Cole'));
  await saveHeard(pool, deeCall, heard('email', 'mark@example.com', true));
  check('"No, this is her husband, Mark": nothing fills', [await leadNow(dee), await leadSaves(dee)], [{ first_name: 'Dee', last_name: null, email: null }, []]);

  console.log('\nonly what an agent could have typed');
  const eve = (await seedLead(pool, { phone: '+15550006104', conversation: null })).leadId;
  const eveCall = await callToUs({ leadId: eve }, 'CA-F15-EVE');
  await saveHeard(pool, eveCall, heard('first_name', 'E'.repeat(150)));
  await saveHeard(pool, eveCall, heard('callback_number', '+15550006199', true));
  check('a name too long, and a number: kept as heard, nothing filled', [(await heardOn(eveCall)).length, await leadNow(eve)], [
    2,
    { first_name: null, last_name: null, email: null },
  ]);
  check(
    'one transaction: a detail refused fills nothing',
    [await refusedBy(() => saveHeard(pool, eveCall, { field: 'card_number' as 'email', value: '4111', confirmed: true })), await leadSaves(eve)],
    ['call_details_heard_field_known', []]
  );

  console.log("\na list customer's email, a new version by Seri");
  const list = await seedCallList(pool, { state: 'calling', createdBy: maya });
  // No name on the file: the one she hears is kept in what she heard, never written to it.
  const cal = await seedListCustomer(pool, list, { phone: '+15550006110', email: 'cal@example.com' });
  const calCall = await callToUs({ listCustomerId: cal }, 'CA-F15-CAL');
  await saveHeard(pool, calCall, heard('first_name', 'Cal'));
  await saveHeard(pool, calCall, heard('email', 'cal@example.com', true));
  check('a name, and the file\'s own email confirmed: no version', await versions(cal), []);
  await saveHeard(pool, calCall, heard('email', 'cal.new@example.com'));
  check('an email not yet confirmed: none', await versions(cal), []);
  await saveHeard(pool, calCall, heard('email', 'cal.new@example.com', true));
  check('confirmed and new: a version by Seri, naming the call, the file\'s phone', await versions(cal), [
    { source: 'seri', user_id: null, call_id: calCall, phone: '+15550006110', email: 'cal.new@example.com', street: null, city: null },
  ]);
  check(
    'recorded, by nobody, by Seri, the email from the file\'s',
    (await pool.query(`SELECT actor_id, detail - 'detailsId' - 'listId' AS detail FROM activity_log WHERE action = 'list_customer.details_saved' AND list_customer_id = $1`, [cal]))
      .rows,
    [{ actor_id: null, detail: { by: 'seri', callId: calCall, changed: { email: { from: 'cal@example.com', to: 'cal.new@example.com' } } } }]
  );
  await saveHeard(pool, calCall, heard('email', 'CAL.NEW@example.com', true));
  check('the same again, case aside: none', (await versions(cal)).length, 1);
  check(
    'the file kept as uploaded',
    (await pool.query(`SELECT first_name, email FROM list_customers WHERE id = $1`, [cal])).rows[0],
    { first_name: null, email: 'cal@example.com' }
  );

  console.log('\nthe other fields, from their newest version');
  const dot = await seedListCustomer(pool, list, { phone: '+15550006111', firstName: 'Dot' });
  await saveDetails(dot, { phone: '+15550006112', email: null, street: '1 Test St', apt: null, city: 'Testville', state: 'AZ', zip: '85001' }, maya);
  const dotCall = await callToUs({ listCustomerId: dot }, 'CA-F15-DOT');
  await saveHeard(pool, dotCall, heard('email', 'dot@example.com', true));
  check('copied - a rep\'s phone and address - the email hers', (await versions(dot))[0], {
    source: 'seri', user_id: null, call_id: dotCall, phone: '+15550006112', email: 'dot@example.com', street: '1 Test St', city: 'Testville',
  });

  console.log('\nsomeone else on a list customer\'s line');
  const fay = await seedListCustomer(pool, list, { phone: '+15550006113', firstName: 'Fay' });
  const fayCall = await callToUs({ listCustomerId: fay }, 'CA-F15-FAY');
  await saveHeard(pool, fayCall, heard('first_name', 'Mark'));
  await saveHeard(pool, fayCall, heard('email', 'mark@example.com', true));
  check('no version', await versions(fay), []);

  console.log('\nwhat the table refuses');
  check(
    'a version by Seri naming no call',
    await refusedBy(() => pool.query(`INSERT INTO list_customer_details (list_customer_id, source, email) VALUES ($1, 'seri', 'x@example.com')`, [fay])),
    'list_customer_details_seri_names_its_call'
  );
  check(
    'a rep\'s naming a call',
    await refusedBy(() =>
      pool.query(`INSERT INTO list_customer_details (list_customer_id, source, user_id, call_id, email) VALUES ($1, 'rep', $2, $3, 'x@example.com')`, [fay, maya, fayCall])
    ),
    'list_customer_details_seri_names_its_call'
  );
  check(
    'one by Seri with a user',
    await refusedBy(() =>
      pool.query(`INSERT INTO list_customer_details (list_customer_id, source, user_id, call_id, email) VALUES ($1, 'seri', $2, $3, 'x@example.com')`, [fay, maya, fayCall])
    ),
    'list_customer_details_by_whom'
  );

  console.log("\nwhat she heard, on the list customer's page (F17)");
  await startAiCall(pool, { callId: calCall, callSid: 'CA-F15-CAL', knowledgeKey: 'antibiotics', knowledgeVersion: 'v' });
  await saveTurn(pool, { callId: calCall, who: 'seri', text: 'Thanks for calling. What is your email?' });
  await saveTurn(pool, { callId: calCall, who: 'lead', text: 'cal dot new at example dot com' });
  const calPage = (await listCustomerPage(cal))!;
  check(
    'her part on the call: what was said, and what she heard - the newest of each; the email saved, as it made a version (case aside)',
    calPage.calls.find((k) => k.id === calCall)?.seri,
    {
      turns: [
        { who: 'seri', text: 'Thanks for calling. What is your email?' },
        { who: 'lead', text: 'cal dot new at example dot com' },
      ],
      ended: null,
      heard: [
        { field: 'first_name', value: 'Cal', confirmed: false, saved: false },
        { field: 'email', value: 'CAL.NEW@example.com', confirmed: true, saved: true },
      ],
    }
  );
  check(
    'a call she was not on, though she heard on it: none - her part is a call she took',
    (await listCustomerPage(dot))!.calls.find((k) => k.id === dotCall)?.seri,
    null
  );

  console.log('\nthe results file');
  const results = await listResults(list, maya, ['phone', 'details_email', 'details_from']);
  check('the version is Seri\'s', results?.rows.find((r) => r[1] === 'cal.new@example.com')?.[2], 'Seri');

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
