/**
 * Proves migration 034 (B34) over a database in 033's shape: antibiotics' robot
 * calls on, from the start automated calls had (`settings.auto_calls_since`) -
 * so the dialler's order is what it was - and every other bucket's off, with no
 * start; nothing else changed. A start that is missing, or not a time, leaves
 * none rather than failing the deploy: the dialler writes or refuses it as it
 * always has (`autoCallsSince`) - and none changes nothing, the dialler taking
 * the later of the two starts. A word Postgres reads as a time, 'yesterday', the
 * code does not: only the worker's own form is copied. The pattern:
 * docs/TESTING.md, "Upgrade checks".
 *
 * The two odd starts are tried by running 034's own file in a transaction that
 * is rolled back; then it is migrated for real over the start production has.
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh calls-switch-upgrade-check
 */
import fs from 'fs';
import path from 'path';
import { check, failureCount, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const MIGRATION = fs.readFileSync(path.join(__dirname, '../src/db/migrations/034_calls_per_bucket.sql'), 'utf8');

/** A time as the worker writes it (`NOW_TEXT`, db/auto-dial.ts). */
const SINCE = '2026-10-20T16:04:05.678Z';

/**
 * A bucket as 033 has them, written out - `bucketInsertSql` writes the database as
 * it is now, with columns later migrations add.
 */
const bucketAt033 = (key: string, name: string) =>
  `INSERT INTO buckets (key, name, missed_call_text, missed_call_speech) VALUES ('${key}', '${name}', '${name}: text', '${name}: line')`;

type Switch = { key: string; calls_on: boolean; calls_since: Date | null };
const switches = async (q: { query: typeof pool.query } = pool): Promise<Switch[]> =>
  (await q.query(`SELECT key, calls_on, calls_since FROM buckets ORDER BY id`)).rows;

/** 034 run with `auto_calls_since` as given - null: no row - and rolled back: what it would leave. */
async function wouldLeave(since: string | null): Promise<Switch[]> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DELETE FROM settings WHERE key = 'auto_calls_since'`);
    if (since !== null) await client.query(`INSERT INTO settings (key, value) VALUES ('auto_calls_since', $1)`, [since]);
    await client.query(MIGRATION);
    return await switches(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

async function main() {
  await refuseUnlessEmpty();

  console.log('to 033');
  check('migrated to 033, and stopped there', migrateTo('033'), 'applied 33 migration(s) up to 033');
  // A second bucket, as a migration adding one would make it before 034.
  await pool.query(bucketAt033('weightloss', 'Weight loss'));

  console.log('\nthe start, as the worker may have left it');
  check('no start - automated calls never switched on: antibiotics on, with none', await wouldLeave(null), [
    { key: 'antibiotics', calls_on: true, calls_since: null },
    { key: 'weightloss', calls_on: false, calls_since: null },
  ]);
  check('a start the code cannot read - a word Postgres takes for a time: on, with none - the deploy not stopped for it', await wouldLeave('yesterday'), [
    { key: 'antibiotics', calls_on: true, calls_since: null },
    { key: 'weightloss', calls_on: false, calls_since: null },
  ]);

  await pool.query(`INSERT INTO settings (key, value) VALUES ('auto_calls_since', $1)`, [SINCE]);
  const before = {
    buckets: await rowsOf('buckets'),
    settings: (await pool.query(`SELECT key, value FROM settings ORDER BY key`)).rows,
  };

  console.log('\n034');
  check('applied', migrateTo('034'), 'applied 1 migration(s) up to 034');
  check('antibiotics on, from the start automated calls had - to the millisecond; weight loss off, with none', await switches(), [
    { key: 'antibiotics', calls_on: true, calls_since: new Date(SINCE) },
    { key: 'weightloss', calls_on: false, calls_since: null },
  ]);
  check('every setting as it was', (await pool.query(`SELECT key, value FROM settings ORDER BY key`)).rows, before.settings);
  check('each bucket as it was, apart from its switch', asBefore(before.buckets, await rowsOf('buckets')), before.buckets);
  await pool.query(bucketAt033('skincare', 'Skin care'));
  check('a bucket made after it starts off', (await switches()).at(-1), { key: 'skincare', calls_on: false, calls_since: null });

  console.log('\nthe rest, over the same rows');
  // The two made here have no script, so no call lines for 035 to copy (B50): gone first.
  await pool.query(`DELETE FROM buckets WHERE key <> 'antibiotics'`);
  // Seri on, as production has her: 044 (B58) joins her switch into calls, so on keeps them on.
  await pool.query(`UPDATE settings SET value = 'on' WHERE key = 'ai_agent'`);
  migrateTo();
  check('antibiotics still on, from the same start', (await switches())[0], { key: 'antibiotics', calls_on: true, calls_since: new Date(SINCE) });

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
