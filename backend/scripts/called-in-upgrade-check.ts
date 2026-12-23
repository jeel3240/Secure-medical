/**
 * Proves migration 052 (E02) over a database in 051's shape: a conversation of
 * every status there was keeps every column, `called_in` is accepted from here,
 * a status nobody knows is still refused, and the check has its own name. The
 * pattern: docs/TESTING.md, "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh called-in-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const STATUSES = ['open', 'completed', 'expired', 'suppressed', 'review'] as const;

/** The constraint a refused status names, or 'accepted'. */
const tryStatus = (status: string) =>
  pool
    .query(`UPDATE conversations SET status = $1 WHERE id = (SELECT min(id) FROM conversations)`, [status])
    .then(() => 'accepted')
    .catch((err: { constraint?: string }) => err.constraint ?? 'refused');

async function main() {
  await refuseUnlessEmpty();

  console.log('to 051');
  check('migrated to 051, and stopped there', migrateTo('051'), 'applied 51 migration(s) up to 051');

  // A conversation of each status, written out by plain SQL as the database is at 051.
  const flow = (await pool.query(`SELECT id FROM flows WHERE is_active ORDER BY id LIMIT 1`)).rows[0].id;
  for (const [i, status] of STATUSES.entries()) {
    const lead = (await pool.query(`INSERT INTO leads (phone, first_name) VALUES ($1, $2) RETURNING id`, [`+1555000070${i}`, status])).rows[0].id;
    await pool.query(`INSERT INTO conversations (lead_id, status, flow_id, score) VALUES ($1, $2, $3, $4)`, [lead, status, flow, i * 10]);
  }
  check('before: called_in refused by the inline check', await tryStatus('called_in'), 'conversations_status_check');
  const before = await rowsOf('conversations');

  console.log('\n052');
  check('applied', migrateTo('052'), 'applied 1 migration(s) up to 052');
  check('every conversation as it was', asBefore(before, await rowsOf('conversations')), before);
  check('called_in accepted', await tryStatus('called_in'), 'accepted');
  check('every status before it still accepted', await Promise.all(STATUSES.map(tryStatus)), STATUSES.map(() => 'accepted'));
  check('a status nobody knows still refused, by the named check', await tryStatus('called-in'), 'conversations_status_known');

  console.log('\nthe rest, over the same rows');
  migrateTo();
  check('the rows still there', (await rowsOf('conversations')).length, STATUSES.length);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
