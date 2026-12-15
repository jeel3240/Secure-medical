/**
 * Proves migration 044 (B58) over a database in 043's shape: a bucket's calls
 * switch and Seri's switch for it joined into one, `calls_on` - on only where
 * both were, so nothing off is switched on; each bucket's two switches as they
 * were kept in the activity log, `bucket.switches_joined`, before Seri's column
 * goes; `calls_since` and every other column as they were. All four ways the
 * two can stand, each in its own bucket. The pattern: docs/TESTING.md, "Upgrade
 * checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh one-calls-switch-upgrade-check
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

/** Each bucket's two switches, set as the case needs. */
const set = (key: string, callsOn: boolean, seriOn: boolean) =>
  pool.query(`UPDATE buckets SET calls_on = $2, ai_agent_on = $3 WHERE key = $1`, [key, callsOn, seriOn]);

const callsOn = async () => (await pool.query(`SELECT key, calls_on FROM buckets ORDER BY id`)).rows;

async function main() {
  await refuseUnlessEmpty();

  console.log('to 043');
  check('migrated to 043, and stopped there', migrateTo('043'), 'applied 43 migration(s) up to 043');
  check('044 has not run: Seri has a switch of her own, ai_agent_on', await hasColumn('buckets', 'ai_agent_on'), true);

  // Every way the two can stand, a bucket each. Antibiotics as production has it: both on.
  await addBucket('weightloss', 'Weight loss');
  await addBucket('haircare', 'Hair care');
  await addBucket('skincare', 'Skin care');
  await set('antibiotics', true, true);
  await set('weightloss', true, false);
  await set('haircare', false, true);
  await set('skincare', false, false);
  // A start of its calls, to see it kept when they are switched off.
  await pool.query(`UPDATE buckets SET calls_since = '2026-11-01T12:00:00Z' WHERE key = 'weightloss'`);
  const before = await rowsOf('buckets');
  const recordsBefore = (await pool.query(`SELECT count(*)::int AS n FROM activity_log`)).rows[0].n;

  console.log('\n044');
  check('applied', migrateTo('044'), 'applied 1 migration(s) up to 044');
  check('calls on only where both were on - nothing off switched on', await callsOn(), [
    { key: 'antibiotics', calls_on: true },
    { key: 'weightloss', calls_on: false },
    { key: 'haircare', calls_on: false },
    { key: 'skincare', calls_on: false },
  ]);
  check('Seri\'s own switch gone: no ai_agent_on', await hasColumn('buckets', 'ai_agent_on'), false);

  const records = (
    await pool.query(
      `SELECT actor_id, lead_id, detail FROM activity_log WHERE action = 'bucket.switches_joined' ORDER BY (detail->>'bucketId')::int`
    )
  ).rows;
  const ids = Object.fromEntries(before.map((r) => [r.key, r.id]));
  check('each bucket\'s two switches as they were, and its calls now, kept - one record a bucket, the system\'s', records, [
    { actor_id: null, lead_id: null, detail: { bucketId: ids.antibiotics, callsOn: true, seriOn: true, callsOnNow: true } },
    { actor_id: null, lead_id: null, detail: { bucketId: ids.weightloss, callsOn: true, seriOn: false, callsOnNow: false } },
    { actor_id: null, lead_id: null, detail: { bucketId: ids.haircare, callsOn: false, seriOn: true, callsOnNow: false } },
    { actor_id: null, lead_id: null, detail: { bucketId: ids.skincare, callsOn: false, seriOn: false, callsOnNow: false } },
  ]);
  check('and nothing else written to the log', (await pool.query(`SELECT count(*)::int AS n FROM activity_log`)).rows[0].n, recordsBefore + 4);

  // Every column as it was - calls_since too - but Seri's, gone, and calls_on, joined.
  const expected = before.map((row) => {
    const { ai_agent_on: seri, ...rest } = row;
    return { ...rest, calls_on: Boolean(row.calls_on) && Boolean(seri) };
  });
  check('the buckets as they were, calls_since kept, apart from the two switches joined', asBefore(expected, await rowsOf('buckets')), expected);

  console.log('\nthe rest, over the same rows');
  // Not counted: each later migration would change the number (C02).
  check('every migration after it applies over them (B13 on)', /^applied \d+ migration\(s\)$/.test(migrateTo()), true);
  check('antibiotics\' calls still on', (await callsOn())[0], { key: 'antibiotics', calls_on: true });

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});
