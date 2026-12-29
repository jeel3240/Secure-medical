/**
 * Proves migration 065 (F25) over a database in 064's shape: every call as it was;
 * `call_back_of` set only on an automated call, once per call it returns; the robot's
 * one call per conversation still held, with next-day calls left out of it; and the
 * candidates' index. The pattern: docs/TESTING.md, "Upgrade checks".
 *
 *   scripts/live-checks.sh next-day-calls-upgrade-check
 */
import { check, failureCount, refusedBy, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { seedLead } from './seed';
import { pool } from '../src/db/pool';

async function main() {
  await refuseUnlessEmpty();

  console.log('to 064');
  check('migrated to 064, and stopped there', migrateTo('064'), 'applied 64 migration(s) up to 064');
  const { leadId, conversationId } = await seedLead(pool, { phone: '+15555550651', firstName: 'Lee', conversation: { start: 'open' } });
  const missed = Number(
    (await pool.query(`INSERT INTO calls (lead_id, direction, outcome, seri_ready_at, started_at, ended_at) VALUES ($1, 'inbound', 'missed', now(), now(), now()) RETURNING id`, [leadId])).rows[0].id
  );
  await pool.query(`INSERT INTO calls (lead_id, conversation_id, direction, started_at) VALUES ($1, $2, 'automated', now())`, [leadId, conversationId]);
  const before = await rowsOf('calls');

  console.log('\n065');
  check('applied', migrateTo('065'), 'applied 1 migration(s) up to 065');
  check('every call as it was - none returning another', asBefore(before, await rowsOf('calls')), before);
  const nextDay = () =>
    refusedBy(() =>
      pool.query(`INSERT INTO calls (lead_id, conversation_id, direction, call_back_of, started_at) VALUES ($1, $2, 'automated', $3, now())`, [leadId, conversationId, missed])
    );
  check('a next-day call for it, beside the robot\'s call for the conversation: allowed', await nextDay(), 'allowed');
  check('a second for the same missed call: refused', await nextDay(), 'calls_one_call_back_per_call');
  check(
    'one on a call that is not automated: refused',
    await refusedBy(() => pool.query(`INSERT INTO calls (lead_id, direction, call_back_of, started_at) VALUES ($1, 'inbound', $2, now())`, [leadId, missed])),
    'calls_call_back_automated'
  );
  check(
    'the robot\'s one call per conversation still held',
    await refusedBy(() => pool.query(`INSERT INTO calls (lead_id, conversation_id, direction, started_at) VALUES ($1, $2, 'automated', now())`, [leadId, conversationId])),
    'calls_one_automated_per_conversation'
  );
  check('the candidates\' index', (await pool.query(`SELECT 1 FROM pg_indexes WHERE indexname = 'calls_seri_ready'`)).rows.length, 1);

  console.log('\nthe rest, over the same rows');
  migrateTo();
  check('the calls still there', (await rowsOf('calls')).length, 3);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
