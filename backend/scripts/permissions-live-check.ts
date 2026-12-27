/**
 * The permissions list against a real database - F01, docs/PERMISSIONS.md;
 * docs/SCHEMA.md, `contact_permissions`.
 *
 * Each event that gives a permission writes it, in its own transaction: a contact
 * from EZ Texting taken in (`takeIn`) - call and text; someone we do not know
 * calling us (`startIncomingCall`) - call; a list uploaded (`createList`) - call
 * for each customer with a phone; a 2 pressed (`listCallResult`) - text. Then what
 * the table refuses - a kind its source does not give, an event that is not its
 * source's, any change, any delete - and the shared SQL (`mayTextSql`,
 * `mayCallSql`) giving the pure rule's answer for every case. Last, the grants
 * an event did not write - the code from before F01, during a deploy - caught up
 * by the worker's `grantMissing` (F30), each dated by its event, recorded, once.
 *
 *   scripts/live-checks.sh permissions
 */
import { check, failureCount, refusedBy, verdict } from './check';
import { antibiotics } from './live-flow';
import { seedCallList, seedListCall, seedListCustomer } from './seed';
import { mayCall, mayText, type PermissionKind } from '../src/core/permissions';
import { createList } from '../src/db/call-lists';
import { startIncomingCall } from '../src/db/calls';
import { listCallResult } from '../src/db/auto-calls';
import { blockNumber, DNC_REASONS } from '../src/db/dnc';
import { grantMissing, grantPermission, mayCallSql, mayTextSql, permissionsOf } from '../src/db/permissions';
import { pool } from '../src/db/pool';
import { takeIn } from '../src/db/take-in';

const kindsOf = async (phone: string) => (await permissionsOf(pool, phone)).map((g) => `${g.source}:${g.kind}`).sort();

async function main() {
  const bucket = await antibiotics();
  const uploader = (
    await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('up@example.com', 'x', 'Up', 'agent') RETURNING id`)
  ).rows[0].id as number;

  console.log('each event grants, in its own transaction');
  await takeIn(
    { phone: '+15550001001', firstName: 'Ezra', lastName: null, email: null, source: 'WebInterface', createdAt: new Date().toISOString(), optOut: false },
    bucket
  );
  check('a contact from EZ Texting - call and text', await kindsOf('+15550001001'), ['ezt_arrival:call', 'ezt_arrival:text']);

  const incoming = await startIncomingCall({ callSid: 'CA-PERM-NEW', fromPhone: '+15550001002', ringFree: false });
  check('someone we do not know calling us is made a lead', incoming.kind, 'missed');
  check('they may be called, not texted', await kindsOf('+15550001002'), ['called_us:call']);

  const listId = await createList({
    name: 'Permissions',
    bucketId: bucket,
    callerName: 'Seri',
    fileName: 'p.csv',
    by: uploader,
    rows: [
      { line: 1, customerId: 'A', firstName: 'Ana', email: null, phoneGiven: '555-000-1003', phone: '+15550001003', product: null },
      { line: 2, customerId: 'B', firstName: 'Bad', email: null, phoneGiven: 'not a phone', phone: null, product: null },
    ],
  });
  check('an uploaded customer with a phone - call', await kindsOf('+15550001003'), ['list_upload:call']);
  check(
    'one grant per customer with a phone, none for a bad number',
    (await pool.query(`SELECT count(*)::int AS n FROM contact_permissions p JOIN list_customers c ON c.id = p.list_customer_id WHERE c.list_id = $1`, [listId]))
      .rows[0].n,
    1
  );

  const customer = (await pool.query(`SELECT id FROM list_customers WHERE list_id = $1 AND phone IS NOT NULL`, [listId])).rows[0].id as number;
  const call = await seedListCall(pool, customer, { callSid: 'CA-PERM-2', answeredBy: 'human' });
  const two = await listCallResult(call, { key: '2', result: 'link_sent' });
  check('a 2 kept', two.keySaved, true);
  check('a 2 - text, from then', await kindsOf('+15550001003'), ['list_upload:call', 'pressed_2:text']);
  await listCallResult(call, { key: '2' });
  check('a second 2 on the same call writes nothing more', (await kindsOf('+15550001003')).length, 2);

  console.log('\nwhat the table refuses');
  const arrival = (await pool.query(`SELECT id FROM contact_permissions WHERE phone = '+15550001001' ORDER BY id LIMIT 1`)).rows[0].id;
  check(
    'a text from a call to us',
    await refusedBy(() =>
      pool.query(`INSERT INTO contact_permissions (phone, kind, source, arrival_id) SELECT '+15550001009', 'text', 'called_us', arrival_id FROM contact_permissions WHERE id = $1`, [arrival])
    ),
    'contact_permissions_source_gives_kind'
  );
  check(
    'an upload that names no customer',
    await refusedBy(() => pool.query(`INSERT INTO contact_permissions (phone, kind, source, call_id) VALUES ('+15550001009', 'call', 'list_upload', $1)`, [call])),
    'contact_permissions_names_its_event'
  );
  check(
    'a kind nobody knows',
    await refusedBy(() => pool.query(`INSERT INTO contact_permissions (phone, kind, source, call_id) VALUES ('+15550001009', 'email', 'pressed_2', $1)`, [call])),
    'contact_permissions_kind_known'
  );
  check('a change', await refusedBy(() => pool.query(`UPDATE contact_permissions SET phone = '+15550001009' WHERE id = $1`, [arrival])), 'contact_permissions is add-only: rows cannot be changed or deleted');
  check('a delete', await refusedBy(() => pool.query(`DELETE FROM contact_permissions WHERE id = $1`, [arrival])), 'contact_permissions is add-only: rows cannot be changed or deleted');

  console.log('\nthe shared SQL gives the rule\'s answer');
  // Every case: a phone with no grant, a call only, a text only, both - each on the DNC list and not.
  const otherList = await seedCallList(pool, { createdBy: uploader });
  const cases: { phone: string; grants: PermissionKind[]; dnc: boolean }[] = [];
  let n = 20;
  for (const grants of [[], ['call'], ['text'], ['call', 'text']] as PermissionKind[][]) {
    for (const dnc of [false, true]) {
      const phone = `+155500010${n++}`;
      const c = await seedListCustomer(pool, otherList, { phone: null, phoneGiven: phone });
      for (const kind of grants) {
        if (kind === 'call') await grantPermission(pool, phone, 'list_upload', { listCustomerId: c });
        else await grantPermission(pool, phone, 'pressed_2', { callId: await seedListCall(pool, c) });
      }
      if (dnc) await blockNumber(pool, phone, DNC_REASONS.smsStop);
      cases.push({ phone, grants, dnc });
    }
  }
  const sqlSays = await Promise.all(
    cases.map(async (k) => {
      const { rows } = await pool.query(`SELECT ${mayTextSql('$1')} AS text, ${mayCallSql('$1')} AS call`, [k.phone]);
      return [rows[0].text, rows[0].call];
    })
  );
  check(
    'mayTextSql and mayCallSql agree with mayText and mayCall, for all eight',
    sqlSays,
    cases.map((k) => [mayText(k.grants.map((kind) => ({ kind })), k.dnc), mayCall(k.grants.map((kind) => ({ kind })), k.dnc)])
  );

  console.log('what an event did not grant, caught up (F30)');
  // The code from before F01, between a deploy's migrate and up, wrote no grant: an arrival from EZ Texting, one from a call to us,
  // an upload and a 2 - each as it would have left them.
  const oldLead = async (phone: string, source: string) => {
    const leadId = (await pool.query(`INSERT INTO leads (phone) VALUES ($1) RETURNING id`, [phone])).rows[0].id as number;
    const arrival = (
      await pool.query(
        `INSERT INTO bucket_arrivals (lead_id, bucket_id, source, result, arrived_at) VALUES ($1, $2, $3, 'held', now() - interval '2 minutes') RETURNING id`,
        [leadId, bucket, source]
      )
    ).rows[0] as { id: number };
    return { leadId, arrival };
  };
  const fromEzt = await oldLead('+15550001090', 'WebInterface');
  const calledUs = await oldLead('+15550001091', 'called_in');
  const oldList = await seedCallList(pool, { createdBy: uploader });
  const oldCustomer = await seedListCustomer(pool, oldList, { phone: '+15550001092', grant: false });
  const oldTwo = await seedListCall(pool, oldCustomer, { callSid: 'CA-PERM-OLD2', answeredBy: 'human', outcome: 'answered' });
  await pool.query(`UPDATE calls SET key_pressed = '2', pressed_at = now() - interval '1 minute' WHERE id = $1`, [oldTwo]);
  // And what gives nothing: a customer with no phone, a call with no 2.
  const noPhone = await seedListCustomer(pool, oldList, { phone: null, phoneGiven: 'not a phone', grant: false });
  const noTwo = await seedListCall(pool, oldCustomer, { callSid: 'CA-PERM-OLD1', answeredBy: 'human', outcome: 'answered' });
  check('before: none of the four has a grant', [
    await kindsOf('+15550001090'), await kindsOf('+15550001091'), await kindsOf('+15550001092'),
  ], [[], [], []]);

  const caught = await grantMissing(pool);
  check('caught up: two arrivals, an upload, a 2 - and nothing already granted', caught, { arrivals: 2, listCustomers: 1, pressed2: 1 });
  check('by the events\' own rules: EZ Texting call and text, a call to us a call, an upload a call, a 2 a text', [
    await kindsOf('+15550001090'), await kindsOf('+15550001091'), await kindsOf('+15550001092'),
  ], [['ezt_arrival:call', 'ezt_arrival:text'], ['called_us:call'], ['list_upload:call', 'pressed_2:text']]);
  check('each dated by its event, naming it', (
    await pool.query(
      `SELECT p.kind, p.granted_at = a.arrived_at AS dated FROM contact_permissions p JOIN bucket_arrivals a ON a.id = p.arrival_id
       WHERE p.arrival_id = $1 ORDER BY p.kind`,
      [fromEzt.arrival.id]
    )
  ).rows, [{ kind: 'call', dated: true }, { kind: 'text', dated: true }]);
  const recorded = (
    await pool.query(
      `SELECT lead_id, list_customer_id, detail FROM activity_log WHERE action = 'permission.caught_up' ORDER BY id`
    )
  ).rows;
  check('one record per event, by the system, naming whom and what', recorded.map((r) => [r.lead_id, r.list_customer_id, r.detail.source, r.detail.kinds]), [
    [fromEzt.leadId, null, 'ezt_arrival', ['call', 'text']],
    [calledUs.leadId, null, 'called_us', ['call']],
    [null, oldCustomer, 'list_upload', ['call']],
    [null, oldCustomer, 'pressed_2', ['text']],
  ]);
  check('again: nothing more written, nothing recorded', [
    await grantMissing(pool),
    (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'permission.caught_up'`)).rows[0].n,
  ], [{ arrivals: 0, listCustomers: 0, pressed2: 0 }, 4]);
  check('a customer with no phone, and a call with no 2, are given nothing', (
    await pool.query(`SELECT count(*)::int AS n FROM contact_permissions WHERE list_customer_id = $1 OR call_id = $2`, [noPhone, noTwo])
  ).rows[0].n, 0);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
