/**
 * Proves migration 035 (B50) over a database in 034's shape: each bucket gets the
 * call lines - stop words and line, voicemail, link text - of its own active
 * script, word for word, then required; the script's columns stay, for the old
 * code still running while it deploys; nothing else changes. And it stops,
 * changing nothing, when a bucket has no active script to copy them from. The
 * pattern: docs/TESTING.md, "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh call-lines-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { asBefore, hasColumn, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

/** The four, as `call_scripts` had them and `buckets` has them after 035. */
const LINES = `opt_out_words, opt_out_body, voicemail_body, link_text`;

/** Whether 035 ran: recorded, and a column of it there. */
const ran = async () => ({
  recorded: (await pool.query(`SELECT count(*)::int AS n FROM schema_migrations WHERE name LIKE '035_%'`)).rows[0].n,
  columns: await hasColumn('buckets', 'link_text'),
});

/** Runs 035, returning how it failed, or '' when it ran. */
function tryMigrating(): string {
  try {
    migrateTo('035');
    return '';
  } catch (err) {
    return (err as Error).message;
  }
}

/** A bucket as 034 has them, written out. */
async function bucketAt034(key: string, name: string): Promise<number> {
  return (
    await pool.query(
      `INSERT INTO buckets (key, name, missed_call_text, missed_call_speech) VALUES ($1, $2, $2 || ': text', $2 || ': line') RETURNING id`,
      [key, name]
    )
  ).rows[0].id;
}

/**
 * A script for the bucket, antibiotics' copied with each of the four its own -
 * active or not. The words name it, so each copy can be told apart.
 */
async function scriptFor(bucketId: number, key: string, active: boolean): Promise<void> {
  await pool.query(
    `INSERT INTO call_scripts (key, name, voice, opt_out_words, opt_out_body, no_response_body, voicemail_body, busy_body,
                               hold_body, hold_next_body, hold_place_body, link_text, is_active, bucket_id)
     SELECT $1, $1, voice, ARRAY[$1 || ' stop'], $1 || ': stop line', no_response_body, $1 || ': voicemail {callback_number}',
            busy_body, hold_body, hold_next_body, hold_place_body, $1 || ': link', $2, $3
     FROM call_scripts WHERE key = 'antibiotics'`,
    [key, active, bucketId]
  );
}

async function main() {
  await refuseUnlessEmpty();

  console.log('to 034');
  check('migrated to 034, and stopped there', migrateTo('034'), 'applied 34 migration(s) up to 034');
  const antibiotics = (await pool.query(`SELECT ${LINES} FROM call_scripts WHERE key = 'antibiotics'`)).rows[0];

  console.log('\na bucket with no script');
  const bare = await bucketAt034('skincare', 'Skin care');
  check('035 stops, and says how many', /1 bucket\(s\) with no active call script/.test(tryMigrating()), true);
  check('and changes nothing', await ran(), { recorded: 0, columns: false });
  await pool.query(`DELETE FROM buckets WHERE id = $1`, [bare]);

  // A second bucket with its own script; antibiotics with a second script, not active.
  const weightloss = await bucketAt034('weightloss', 'Weight loss');
  await scriptFor(weightloss, 'weightloss', true);
  await scriptFor((await pool.query(`SELECT id FROM buckets WHERE key = 'antibiotics'`)).rows[0].id, 'antibiotics_old', false);

  const before = { buckets: await rowsOf('buckets'), scripts: await rowsOf('call_scripts') };

  console.log('\n035');
  check('applied', migrateTo('035'), 'applied 1 migration(s) up to 035');
  const copied = async (key: string) => (await pool.query(`SELECT ${LINES} FROM buckets WHERE key = $1`, [key])).rows[0];
  check('antibiotics: its active script\'s four, word for word - not the one not active', await copied('antibiotics'), antibiotics);
  check('weight loss: its own script\'s', await copied('weightloss'), {
    opt_out_words: ['weightloss stop'],
    opt_out_body: 'weightloss: stop line',
    voicemail_body: 'weightloss: voicemail {callback_number}',
    link_text: 'weightloss: link',
  });
  const required = (
    await pool.query(
      `SELECT column_name, is_nullable FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'buckets' AND column_name = ANY($1) ORDER BY column_name`,
      [['opt_out_words', 'opt_out_body', 'voicemail_body', 'link_text']]
    )
  ).rows.map((r) => [r.column_name, r.is_nullable]);
  check('all four required from here', required, [
    ['link_text', 'NO'],
    ['opt_out_body', 'NO'],
    ['opt_out_words', 'NO'],
    ['voicemail_body', 'NO'],
  ]);
  check('every script as it was - its four kept, for the code still running while it deploys', await rowsOf('call_scripts'), before.scripts);
  check('each bucket as it was, apart from its lines', asBefore(before.buckets, await rowsOf('buckets')), before.buckets);

  console.log('\nthe rest, over the same rows');
  // To 044: these rows hold a second script with lines of its own, which production never had and 045 (B13)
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
