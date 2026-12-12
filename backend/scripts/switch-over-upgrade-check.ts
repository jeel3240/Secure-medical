/**
 * Proves migration 042 (B25) over a database in 041's shape with production's
 * past - leads the old poller took in and its checkpoint: antibiotics is left to
 * switch over, every other bucket is not, and a bucket made afterwards is read
 * the new way from the start; the checkpoint and everything else stay as they
 * were. A database with no past - a scratch one, every live check's - has
 * antibiotics filled in by 042 too: `scripts/poller-live-check.ts` checks that
 * first. The pattern: docs/TESTING.md, "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh switch-over-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { asBefore, hasColumn, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const CHECKPOINT = '2026-12-01T17:42:10.000Z';

/**
 * A bucket besides antibiotics, as a migration adding one would make it: its
 * required words copied from antibiotics' - whichever columns this version
 * requires with no default, read from the database.
 */
async function addBucket(key: string, name: string): Promise<void> {
  const required = (
    await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'buckets' AND is_nullable = 'NO' AND column_default IS NULL
         AND column_name NOT IN ('id', 'key', 'name')`
    )
  ).rows.map((r) => r.column_name);
  const columns = required.join(', ');
  await pool.query(
    `INSERT INTO buckets (key, name${columns ? `, ${columns}` : ''}) SELECT $1, $2${columns ? `, ${columns}` : ''} FROM buckets WHERE key = 'antibiotics'`,
    [key, name]
  );
}

const switchedOver = async () =>
  (await pool.query(`SELECT key, switched_over_at IS NOT NULL AS done FROM buckets ORDER BY id`)).rows;

async function main() {
  await refuseUnlessEmpty();

  console.log('to 041');
  check('migrated to 041, and stopped there', migrateTo('041'), 'applied 41 migration(s) up to 041');
  check('042 has not run: buckets has no switched_over_at', await hasColumn('buckets', 'switched_over_at'), false);

  // 041's shape, by hand: production's past - a lead the old poller took in, its
  // checkpoint - and a second bucket, as a later migration adds one.
  await addBucket('weightloss', 'Weight loss');
  await pool.query(`INSERT INTO leads (phone, first_name, source, ezt_added_at) VALUES ('+15555550301', 'Rae', 'API', now() - interval '2 days')`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('ezt_poll_checkpoint', $1)`, [CHECKPOINT]);
  const before = {
    buckets: await rowsOf('buckets'),
    leads: await rowsOf('leads'),
    settings: (await pool.query(`SELECT key, value FROM settings ORDER BY key`)).rows,
  };

  console.log('\n042');
  check('applied', migrateTo('042'), 'applied 1 migration(s) up to 042');
  check('antibiotics left to switch over; the other bucket not - it never read a group the old way', await switchedOver(), [
    { key: 'antibiotics', done: false },
    { key: 'weightloss', done: true },
  ]);
  await addBucket('later', 'Later');
  check('a bucket made afterwards: read the new way from the start', (await switchedOver()).at(-1), { key: 'later', done: true });
  check('the buckets as they were, apart from the column', asBefore(before.buckets, await rowsOf('buckets')), before.buckets);
  check('the leads as they were', asBefore(before.leads, await rowsOf('leads')), before.leads);
  check(
    'every setting as it was - the checkpoint kept: the switch-over reads it, and the code still running while this deploys',
    (await pool.query(`SELECT key, value FROM settings ORDER BY key`)).rows,
    before.settings
  );

  console.log('\nthe rest, over the same rows');
  // To 044: these rows hold a lead with a source and no conversation, which production never had and 045 (B13)
  // rightly refuses to drop - 045 proves itself in remove-moved-upgrade-check.
  migrateTo('044');
  check('antibiotics still to switch over', (await switchedOver())[0], { key: 'antibiotics', done: false });

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});
