/**
 * Proves migration 063 (F22) over a database in 062's shape: an index only - every
 * call row as it was - holding exactly the 1s nobody took (a list customer's robot
 * call, key 1, `transfer_missed`), and the Missed calls card reading them through it.
 * The pattern: docs/TESTING.md, "Upgrade checks".
 *
 *   scripts/live-checks.sh missed-ones-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { seedCallList, seedListCall, seedListCustomer } from './seed';
import { MISSED_LIST_CALLS_SQL } from '../src/db/missed-list-calls';
import { pool } from '../src/db/pool';

async function main() {
  await refuseUnlessEmpty();

  console.log('to 062');
  check('migrated to 062, and stopped there', migrateTo('062'), 'applied 62 migration(s) up to 062');
  const list = await seedCallList(pool, { state: 'calling' });
  const one = await seedListCustomer(pool, list, { phone: '+15555550631', firstName: 'One' });
  const two = await seedListCustomer(pool, list, { phone: '+15555550632', firstName: 'Two' });
  await seedListCall(pool, one, { callSid: 'UP-063-1', keyPressed: '1', scriptResult: 'transfer_missed', outcome: 'answered', answeredBy: 'human' });
  await seedListCall(pool, two, { callSid: 'UP-063-2', keyPressed: '2', scriptResult: 'link_sent', outcome: 'answered', answeredBy: 'human' });
  const before = await rowsOf('calls');

  console.log('\n063');
  check('applied', migrateTo('063'), 'applied 1 migration(s) up to 063');
  check('every call as it was', asBefore(before, await rowsOf('calls')), before);
  const index = (await pool.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'calls_list_ones_missed'`)).rows[0]?.indexdef ?? '';
  check('the index: a list customer\'s robot calls, key 1, transfer_missed', [
    index.includes('(list_customer_id)'),
    index.includes("direction = 'automated'"),
    index.includes("key_pressed = '1'"),
    index.includes("script_result = 'transfer_missed'"),
  ], [true, true, true, true]);
  await pool.query('SET enable_seqscan = off');
  const plan = (await pool.query(`EXPLAIN ${MISSED_LIST_CALLS_SQL}`, [100])).rows.map((r) => r['QUERY PLAN']).join('\n');
  await pool.query('SET enable_seqscan = on');
  check('the card reads the 1s through it', plan.includes('calls_list_ones_missed'), true);
  check(
    'the 1 nobody took on the card - the 2 not',
    (await pool.query(MISSED_LIST_CALLS_SQL, [100])).rows.map((r) => r.firstName),
    ['One']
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
