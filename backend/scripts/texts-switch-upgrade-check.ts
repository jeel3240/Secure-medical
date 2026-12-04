/**
 * Proves migration 043 (B26) over a database in 042's shape: antibiotics' texts
 * on - its texts go out today - and every other bucket's off, as a new bucket's
 * is, until a person switches them on; nothing else changes. The pattern:
 * docs/TESTING.md, "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh texts-switch-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { asBefore, hasColumn, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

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

const textsOn = async () => (await pool.query(`SELECT key, texts_on FROM buckets ORDER BY id`)).rows;

async function main() {
  await refuseUnlessEmpty();

  console.log('to 042');
  check('migrated to 042, and stopped there', migrateTo('042'), 'applied 42 migration(s) up to 042');
  check('043 has not run: buckets has no texts_on', await hasColumn('buckets', 'texts_on'), false);

  // 042's shape: a second bucket, as a later migration adds one.
  await addBucket('weightloss', 'Weight loss');
  const before = await rowsOf('buckets');

  console.log('\n043');
  check('applied', migrateTo('043'), 'applied 1 migration(s) up to 043');
  check('antibiotics\' texts on, as they go out today; the other bucket\'s off', await textsOn(), [
    { key: 'antibiotics', texts_on: true },
    { key: 'weightloss', texts_on: false },
  ]);
  await addBucket('later', 'Later');
  check('a bucket made afterwards: off, until switched on', (await textsOn()).at(-1), { key: 'later', texts_on: false });
  check('the buckets as they were, apart from the column', asBefore(before, await rowsOf('buckets')), before);

  console.log('\nthe rest, over the same rows');
  migrateTo();
  check('antibiotics\' texts still on', (await textsOn())[0], { key: 'antibiotics', texts_on: true });

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});
