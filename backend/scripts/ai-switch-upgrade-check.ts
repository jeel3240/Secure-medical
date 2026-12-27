/**
 * Proves migration 039 (B35) over a database in 038's shape: antibiotics takes
 * Seri's switch from `settings.ai_agent` - on only when it says exactly `on`, as
 * the code read it - and every other bucket's starts off; the settings row stays,
 * for the old code still running while it deploys; nothing else changes. And it
 * stops, changing nothing, when there is no antibiotics bucket, or the copy is
 * not the row's. The pattern: docs/TESTING.md, "Upgrade checks".
 *
 * Each stored value, and each way of stopping, is tried by running 039's own file
 * in a transaction that is rolled back; then it is migrated for real over `on`,
 * as production has it.
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh ai-switch-upgrade-check
 */
import fs from 'fs';
import path from 'path';
import type { PoolClient } from 'pg';
import { check, failureCount, verdict } from './check';
import { asBefore, hasColumn, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';

/**
 * A bucket as 038 and 039 hold one - antibiotics' lines, each starting with the
 * bucket's name - written by this check itself: `bucketInsertSql` (`seed.ts`) writes
 * the database as it is now, with columns these versions do not have (066's, F28).
 * `key` and `name` are the check's own words, never input.
 */
function bucketAsOf038(key: string, name: string): string {
  const said = (column: string) => `'${name}: ' || ${column}`;
  return `INSERT INTO buckets (key, name, missed_call_text, missed_call_speech, opt_out_words, opt_out_body, voicemail_body, link_text,
                               voice, hold_body, hold_next_body, hold_place_body, busy_body)
          SELECT '${key}', '${name}', ${said('missed_call_text')}, ${said('missed_call_speech')},
                 opt_out_words, ${said('opt_out_body')}, ${said('voicemail_body')}, ${said('link_text')},
                 voice, ${said('hold_body')}, ${said('hold_next_body')}, ${said('hold_place_body')}, ${said('busy_body')}
          FROM buckets WHERE key = 'antibiotics'`;
}
import { pool } from '../src/db/pool';

const MIGRATION = fs.readFileSync(path.join(__dirname, '../src/db/migrations/039_seri_switch_per_bucket.sql'), 'utf8');

type Switch = { key: string; ai_agent_on: boolean };
const switches = async (q: { query: PoolClient['query'] } = pool): Promise<Switch[]> =>
  (await q.query(`SELECT key, ai_agent_on FROM buckets ORDER BY id`)).rows;

/**
 * 039 run with `settings.ai_agent` as given - null: no row - after `first`, and
 * rolled back: what it would leave, or how it stopped.
 */
async function wouldLeave(value: string | null, first?: (client: PoolClient) => Promise<unknown>): Promise<Switch[] | string> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DELETE FROM settings WHERE key = 'ai_agent'`);
    if (value !== null) await client.query(`INSERT INTO settings (key, value) VALUES ('ai_agent', $1)`, [value]);
    if (first) await first(client);
    try {
      await client.query(MIGRATION);
    } catch (err) {
      return (err as Error).message;
    }
    return await switches(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

async function main() {
  await refuseUnlessEmpty();

  console.log('to 038');
  check('migrated to 038, and stopped there', migrateTo('038'), 'applied 38 migration(s) up to 038');
  check('the switch, as 022 seeds it and the code has written it since', (await pool.query(`SELECT value FROM settings WHERE key = 'ai_agent'`)).rows[0].value, 'off');
  // A second bucket, as a migration adding one would make it before 039.
  await pool.query(bucketAsOf038('weightloss', 'Weight loss'));

  console.log('\nthe switch, as it may be stored');
  const antibioticsOn = (on: boolean): Switch[] => [
    { key: 'antibiotics', ai_agent_on: on },
    { key: 'weightloss', ai_agent_on: false },
  ];
  check('on: antibiotics on, weight loss off', await wouldLeave('on'), antibioticsOn(true));
  check('off: both off', await wouldLeave('off'), antibioticsOn(false));
  check('a value the code never read as on - ON, a space, yes: off - a typo is never a yes', [
    await wouldLeave('ON'),
    await wouldLeave(' on'),
    await wouldLeave('yes'),
  ], [antibioticsOn(false), antibioticsOn(false), antibioticsOn(false)]);
  check('no row - a database the code never switched: off', await wouldLeave(null), antibioticsOn(false));

  console.log('\nwhen it stops');
  check('no antibiotics bucket: stops, nothing copied',
    /no antibiotics bucket/.test(String(await wouldLeave('on', (c) => c.query(`UPDATE buckets SET key = 'antibiotics_moved' WHERE key = 'antibiotics'`)))), true);
  // Something that keeps the copy from landing - here a trigger putting every bucket back to off.
  const keepOff = (c: PoolClient) =>
    c.query(`CREATE FUNCTION keep_seri_off() RETURNS trigger AS $$ BEGIN NEW.ai_agent_on := false; RETURN NEW; END; $$ LANGUAGE plpgsql;
             CREATE TRIGGER keep_seri_off BEFORE UPDATE ON buckets FOR EACH ROW EXECUTE FUNCTION keep_seri_off();`);
  check('the copy not the row\'s: stops', /antibiotics' ai_agent_on is not settings.ai_agent/.test(String(await wouldLeave('on', keepOff))), true);
  check('and none of it is left: no column', await hasColumn('buckets', 'ai_agent_on'), false);

  await pool.query(`UPDATE settings SET value = 'on' WHERE key = 'ai_agent'`);
  const before = {
    buckets: await rowsOf('buckets'),
    settings: (await pool.query(`SELECT key, value FROM settings ORDER BY key`)).rows,
  };

  console.log('\n039');
  check('applied', migrateTo('039'), 'applied 1 migration(s) up to 039');
  check('antibiotics on, as production has her; weight loss off', await switches(), antibioticsOn(true));
  check('every setting as it was - ai_agent kept, for the code still running while it deploys', (await pool.query(`SELECT key, value FROM settings ORDER BY key`)).rows, before.settings);
  check('each bucket as it was, apart from its switch', asBefore(before.buckets, await rowsOf('buckets')), before.buckets);
  await pool.query(bucketAsOf038('skincare', 'Skin care'));
  check('a bucket made after it starts off - its Seri switched on only once tested', (await switches()).at(-1), { key: 'skincare', ai_agent_on: false });

  console.log('\nthe rest, over the same rows');
  migrateTo();
  // 044 (B58) joined her switch into the bucket's calls switch: on, with its calls on, keeps them on.
  check('her switch joined into antibiotics\' calls by 044: kept on, her column gone', [
    (await pool.query(`SELECT calls_on FROM buckets WHERE key = 'antibiotics'`)).rows[0].calls_on,
    await hasColumn('buckets', 'ai_agent_on'),
    (await pool.query(`SELECT detail->>'seriOn' AS seri FROM activity_log WHERE action = 'bucket.switches_joined' AND (detail->>'bucketId')::int = (SELECT id FROM buckets WHERE key = 'antibiotics')`)).rows,
  ], [true, false, [{ seri: 'true' }]]);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
