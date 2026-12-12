/**
 * Proves migration 046 (B55) over a database in 045's shape: the old poller's two
 * settings rows, `ezt_poll_checkpoint` and `poll_overlap_minutes`, deleted once
 * every bucket's switch-over is finished and a `bucket.switched_over` record keeps
 * the checkpoint's value; nothing else changed. And it stops, changing nothing,
 * while a switch-over is unfinished, or while no record keeps the value. The
 * pattern: docs/TESTING.md, "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh retire-checkpoint-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const CHECKPOINT = '2026-12-01T10:00:00.000Z';

/** Whether 046 ran: recorded, and the two rows gone. */
const ran = async () => ({
  recorded: (await pool.query(`SELECT count(*)::int AS n FROM schema_migrations WHERE name LIKE '046_%'`)).rows[0].n,
  rows: (await pool.query(`SELECT key FROM settings WHERE key IN ('ezt_poll_checkpoint', 'poll_overlap_minutes') ORDER BY key`)).rows.map((r) => r.key),
});

/** Runs 046, returning how it failed, or '' when it ran. */
function tryMigrating(): string {
  try {
    migrateTo('046');
    return '';
  } catch (err) {
    return (err as Error).message;
  }
}

const switchedOver = (checkpoint: string | null) =>
  pool.query(
    `INSERT INTO activity_log (actor_id, action, detail)
     VALUES (NULL, 'bucket.switched_over', jsonb_build_object('bucketId', (SELECT id FROM buckets WHERE key = 'antibiotics'), 'checkpoint', $1::text, 'moved', 7, 'takenIn', 1, 'settled', 2))`,
    [checkpoint]
  );

async function main() {
  await refuseUnlessEmpty();

  console.log('to 045');
  check('migrated to 045, and stopped there', migrateTo('045'), 'applied 45 migration(s) up to 045');
  // Production's past: the date-based poller's checkpoint, and antibiotics' switch-over to run (042).
  await pool.query(`INSERT INTO settings (key, value) VALUES ('ezt_poll_checkpoint', $1)`, [CHECKPOINT]);
  await pool.query(`UPDATE buckets SET switched_over_at = NULL WHERE key = 'antibiotics'`);
  const unchanged = { recorded: 0, rows: ['ezt_poll_checkpoint', 'poll_overlap_minutes'] };

  console.log('\nthe switch-over not finished');
  check('046 stops, naming the bucket', /1 bucket\(s\) whose switch-over is not finished: antibiotics/.test(tryMigrating()), true);
  check('and changes nothing', await ran(), unchanged);

  console.log('\nfinished, but no record keeps the checkpoint');
  await pool.query(`UPDATE buckets SET switched_over_at = now() WHERE key = 'antibiotics'`);
  check('046 stops: the row would be its only record', /no bucket.switched_over record keeps the checkpoint 2026-12-01T10:00:00.000Z/.test(tryMigrating()), true);
  check('and changes nothing', await ran(), unchanged);

  console.log('\na record keeping another value');
  await switchedOver('2026-11-30T08:00:00.000Z');
  check('046 still stops', /keeps the checkpoint/.test(tryMigrating()), true);
  check('and changes nothing', await ran(), unchanged);

  console.log('\nthe record keeps it');
  await switchedOver(CHECKPOINT);
  const before = {
    settings: (await pool.query(`SELECT key, value FROM settings WHERE key NOT IN ('ezt_poll_checkpoint', 'poll_overlap_minutes') ORDER BY key`)).rows,
    activity: await rowsOf('activity_log'),
    buckets: await rowsOf('buckets'),
  };
  check('applied', migrateTo('046'), 'applied 1 migration(s) up to 046');
  check('the two rows gone', await ran(), { recorded: 1, rows: [] });
  check('every other setting as it was', (await pool.query(`SELECT key, value FROM settings ORDER BY key`)).rows, before.settings);
  check('the activity log as it was - the checkpoint kept in it', await rowsOf('activity_log'), before.activity);
  check('the buckets as they were', await rowsOf('buckets'), before.buckets);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
