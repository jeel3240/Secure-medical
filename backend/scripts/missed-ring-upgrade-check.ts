/**
 * Proves migration 058 (F06) over a database in 057's shape: every user keeps
 * every column, `missed_ring` is accepted from here beside `missed_transfer`, a
 * reason nobody knows is still refused, and the check has its own name. The
 * pattern: docs/TESTING.md, "Upgrade checks".
 *
 *   scripts/live-checks.sh missed-ring-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const WHYS = ['by_hand', 'sign_in', 'sign_out', 'missed_transfer'] as const;

/** The constraint a refused reason names, or 'accepted'. */
const tryWhy = (why: string) =>
  pool
    .query(`UPDATE users SET taking_calls_why = $1 WHERE id = (SELECT min(id) FROM users)`, [why])
    .then(() => 'accepted')
    .catch((err: { constraint?: string }) => err.constraint ?? 'refused');

async function main() {
  await refuseUnlessEmpty();

  console.log('to 057');
  check('migrated to 057, and stopped there', migrateTo('057'), 'applied 57 migration(s) up to 057');
  for (const [i, why] of WHYS.entries()) {
    await pool.query(
      `INSERT INTO users (email, password_hash, name, role, taking_calls, taking_calls_why) VALUES ($1, 'x', $2, 'agent', $3, $4)`,
      [`u${i}@example.com`, `U${i}`, why === 'by_hand', why]
    );
  }
  check('before: missed_ring refused by the inline check', await tryWhy('missed_ring'), 'users_taking_calls_why_check');
  const before = await rowsOf('users');

  console.log('\n058');
  check('applied', migrateTo('058'), 'applied 1 migration(s) up to 058');
  check('every user as they were', asBefore(before, await rowsOf('users')), before);
  check('missed_ring accepted', await tryWhy('missed_ring'), 'accepted');
  check('every reason before it still accepted', await Promise.all(WHYS.map(tryWhy)), WHYS.map(() => 'accepted'));
  check('a reason nobody knows still refused, by the named check', await tryWhy('missed'), 'users_taking_calls_why_known');

  console.log('\nthe rest, over the same rows');
  migrateTo();
  check('the users still there', (await rowsOf('users')).length, WHYS.length);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
