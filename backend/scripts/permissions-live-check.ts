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
 * `mayCallSql`) giving the pure rule's answer for every case.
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
import { grantPermission, mayCallSql, mayTextSql, permissionsOf } from '../src/db/permissions';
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

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
