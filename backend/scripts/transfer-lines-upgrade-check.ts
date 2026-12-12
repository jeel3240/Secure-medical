/**
 * Proves migration 036 (B53) over a database in 035's shape: each bucket gets the
 * voice and the transfer's lines - hold, next in line, place in line, busy - of
 * its own active script, word for word, then required, the place line saying
 * where the place goes; the script's columns stay, for the old code still running
 * while it deploys; nothing else changes. And it stops, changing nothing, when a
 * bucket has no active script to copy them from. The pattern: docs/TESTING.md,
 * "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh transfer-lines-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { asBefore, hasColumn, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

/** The five, as `call_scripts` had them and `buckets` has them after 036. */
const LINES = `voice, hold_body, hold_next_body, hold_place_body, busy_body`;

/** Whether 036 ran: recorded, and a column of it there. */
const ran = async () => ({
  recorded: (await pool.query(`SELECT count(*)::int AS n FROM schema_migrations WHERE name LIKE '036_%'`)).rows[0].n,
  columns: await hasColumn('buckets', 'busy_body'),
});

/** Runs 036, returning how it failed, or '' when it ran. */
function tryMigrating(): string {
  try {
    migrateTo('036');
    return '';
  } catch (err) {
    return (err as Error).message;
  }
}

/** A bucket as 035 has them, written out - its 035 lines its own. */
async function bucketAt035(key: string, name: string): Promise<number> {
  return (
    await pool.query(
      `INSERT INTO buckets (key, name, missed_call_text, missed_call_speech, opt_out_words, opt_out_body, voicemail_body, link_text)
       VALUES ($1, $2, $2 || ': text', $2 || ': line', ARRAY['stop'], $2 || ': stop', $2 || ': voicemail', $2 || ': link') RETURNING id`,
      [key, name]
    )
  ).rows[0].id;
}

/** A script for the bucket, antibiotics' copied with the five its own - active or not. */
async function scriptFor(bucketId: number, key: string, active: boolean): Promise<void> {
  await pool.query(
    `INSERT INTO call_scripts (key, name, voice, opt_out_words, opt_out_body, no_response_body, voicemail_body, busy_body,
                               hold_body, hold_next_body, hold_place_body, link_text, is_active, bucket_id)
     SELECT $1, $1, 'Polly.' || $1, opt_out_words, opt_out_body, no_response_body, voicemail_body, $1 || ': busy',
            $1 || ': hold', $1 || ': next', $1 || ': number {place}', link_text, $2, $3
     FROM call_scripts WHERE key = 'antibiotics'`,
    [key, active, bucketId]
  );
}

async function main() {
  await refuseUnlessEmpty();

  console.log('to 035');
  check('migrated to 035, and stopped there', migrateTo('035'), 'applied 35 migration(s) up to 035');
  const antibiotics = (await pool.query(`SELECT ${LINES} FROM call_scripts WHERE key = 'antibiotics'`)).rows[0];

  console.log('\na bucket with no script');
  const bare = await bucketAt035('skincare', 'Skin care');
  check('036 stops, and says how many', /1 bucket\(s\) with no active call script to copy the transfer lines/.test(tryMigrating()), true);
  check('and changes nothing', await ran(), { recorded: 0, columns: false });
  await pool.query(`DELETE FROM buckets WHERE id = $1`, [bare]);

  // A second bucket with its own script; antibiotics with a second script, not active.
  const weightloss = await bucketAt035('weightloss', 'Weight loss');
  await scriptFor(weightloss, 'weightloss', true);
  await scriptFor((await pool.query(`SELECT id FROM buckets WHERE key = 'antibiotics'`)).rows[0].id, 'antibiotics_old', false);

  const before = { buckets: await rowsOf('buckets'), scripts: await rowsOf('call_scripts') };

  console.log('\n036');
  check('applied', migrateTo('036'), 'applied 1 migration(s) up to 036');
  const copied = async (key: string) => (await pool.query(`SELECT ${LINES} FROM buckets WHERE key = $1`, [key])).rows[0];
  check('antibiotics: its active script\'s five, word for word - not the one not active', await copied('antibiotics'), antibiotics);
  check('weight loss: its own script\'s', await copied('weightloss'), {
    voice: 'Polly.weightloss',
    hold_body: 'weightloss: hold',
    hold_next_body: 'weightloss: next',
    hold_place_body: 'weightloss: number {place}',
    busy_body: 'weightloss: busy',
  });
  const required = (
    await pool.query(
      `SELECT column_name, is_nullable FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'buckets' AND column_name = ANY($1) ORDER BY column_name`,
      [['voice', 'hold_body', 'hold_next_body', 'hold_place_body', 'busy_body']]
    )
  ).rows.map((r) => [r.column_name, r.is_nullable]);
  check('all five required from here', required, [
    ['busy_body', 'NO'],
    ['hold_body', 'NO'],
    ['hold_next_body', 'NO'],
    ['hold_place_body', 'NO'],
    ['voice', 'NO'],
  ]);
  let refused = '';
  try {
    await pool.query(`UPDATE buckets SET hold_place_body = 'You are in line.' WHERE key = 'weightloss'`);
  } catch (err) {
    refused = (err as Error).message;
  }
  check('a place line that does not say the place: refused, as on the script', /buckets_hold_place_says_place/.test(refused), true);
  check('every script as it was - its five kept, for the code still running while it deploys', await rowsOf('call_scripts'), before.scripts);
  check('each bucket as it was, apart from its lines', asBefore(before.buckets, await rowsOf('buckets')), before.buckets);

  console.log('\nthe rest, over the same rows');
  // To 044: these rows hold scripts with lines that are not their bucket's, which production never had and 045 (B13)
  // rightly refuses to drop - 045 proves itself in remove-moved-upgrade-check.
  migrateTo('044');
  check('antibiotics\' lines still its script\'s', await copied('antibiotics'), antibiotics);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
