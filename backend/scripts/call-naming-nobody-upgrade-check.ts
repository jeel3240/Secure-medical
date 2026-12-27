/**
 * Proves migration 064 (F24) over a database in 063's shape: every call as it was;
 * a call naming nobody accepted only when it is a call to us Seri could take
 * (`seri_ready_at`); one naming two parties, or nobody otherwise, still refused - by
 * the same named check, `calls_one_party`. The pattern: docs/TESTING.md, "Upgrade
 * checks".
 *
 *   scripts/live-checks.sh call-naming-nobody-upgrade-check
 */
import { check, failureCount, refusedBy, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { seedCallList, seedLead, seedListCustomer } from './seed';
import { pool } from '../src/db/pool';

/** The constraint an insert names, or 'allowed'. */
const insert = (sql: string, values: unknown[] = []) => refusedBy(() => pool.query(sql, values));

async function main() {
  await refuseUnlessEmpty();

  console.log('to 063');
  check('migrated to 063, and stopped there', migrateTo('063'), 'applied 63 migration(s) up to 063');
  const lead = (await seedLead(pool, { phone: '+15555550641', firstName: 'Lee', conversation: null })).leadId;
  const customer = await seedListCustomer(pool, await seedCallList(pool, { state: 'calling' }), { phone: '+15555550642', firstName: 'Cy' });
  await pool.query(`INSERT INTO calls (lead_id, direction, twilio_call_sid, started_at, outcome, ended_at) VALUES ($1, 'inbound', 'UP-064-1', now(), 'missed', now())`, [lead]);
  check(
    'before: a call to us naming nobody refused, Seri\'s or not',
    await insert(`INSERT INTO calls (direction, twilio_call_sid, started_at, seri_ready_at) VALUES ('inbound', 'UP-064-X', now(), now())`),
    'calls_one_party'
  );
  const before = await rowsOf('calls');

  console.log('\n064');
  check('applied', migrateTo('064'), 'applied 1 migration(s) up to 064');
  check('every call as it was', asBefore(before, await rowsOf('calls')), before);
  check(
    'a call to us Seri could take, naming nobody: allowed',
    await insert(`INSERT INTO calls (direction, twilio_call_sid, started_at, seri_ready_at) VALUES ('inbound', 'UP-064-2', now(), now())`),
    'allowed'
  );
  check(
    'a call to us naming nobody, not hers: refused',
    await insert(`INSERT INTO calls (direction, twilio_call_sid, started_at) VALUES ('inbound', 'UP-064-3', now())`),
    'calls_one_party'
  );
  check(
    'an agent\'s call naming nobody: refused',
    await insert(`INSERT INTO calls (direction, twilio_call_sid, started_at, seri_ready_at) VALUES ('outbound', 'UP-064-4', now(), now())`),
    'calls_one_party'
  );
  check(
    'a call naming both: refused',
    await insert(`INSERT INTO calls (lead_id, list_customer_id, direction, twilio_call_sid, started_at, seri_ready_at) VALUES ($1, $2, 'inbound', 'UP-064-5', now(), now())`, [lead, customer]),
    'calls_one_party'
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
