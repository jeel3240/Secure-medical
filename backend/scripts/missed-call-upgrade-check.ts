/**
 * Proves migration 033 (B33) over a database in 032's shape: antibiotics gets the
 * missed-call text `settings.message_missed_call` holds and the line the code
 * spoke, word for word, both then required; the settings row stays, for the old
 * code still running while it deploys; nothing else changes. And it stops,
 * changing nothing, when another bucket exists - it would have no words of its own
 * - or when there is no settings row to copy. The pattern: docs/TESTING.md,
 * "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh missed-call-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { asBefore, hasColumn, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

/** The words the code spoke before 033 - `MISSED_CALL_SPEECH` in `core/calls.ts`, written out. */
const OLD_LINE = 'Thank you for calling eDrugstore. Our team member is not available right now, and will call you back shortly. Goodbye.';

/** Whether a column may be null, as the database says - 'YES' or 'NO'. */
const nullable = async (table: string, column: string): Promise<string> =>
  (
    await pool.query<{ is_nullable: string }>(
      `SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
      [table, column]
    )
  ).rows[0]?.is_nullable ?? 'no such column';

/** Whether 033 ran: recorded, and its columns there. */
const ran = async () => ({
  recorded: (await pool.query(`SELECT count(*)::int AS n FROM schema_migrations WHERE name LIKE '033_%'`)).rows[0].n,
  columns: (await hasColumn('buckets', 'missed_call_text')) || (await hasColumn('buckets', 'missed_call_speech')),
});

/** Runs 033, returning how it failed, or '' when it ran. */
function tryMigrating(): string {
  try {
    migrateTo('033');
    return '';
  } catch (err) {
    return (err as Error).message;
  }
}

async function main() {
  await refuseUnlessEmpty();

  console.log('to 032');
  check('migrated to 032, and stopped there', migrateTo('032'), 'applied 32 migration(s) up to 032');
  const setting = (await pool.query(`SELECT value FROM settings WHERE key = 'message_missed_call'`)).rows[0].value as string;

  console.log('\na bucket besides antibiotics');
  const other = (await pool.query(`INSERT INTO buckets (key, name) VALUES ('weightloss', 'Weight loss') RETURNING id`)).rows[0].id;
  check('033 stops, and says how many', /1 bucket\(s\) besides antibiotics/.test(tryMigrating()), true);
  check('and changes nothing', await ran(), { recorded: 0, columns: false });
  await pool.query(`DELETE FROM buckets WHERE id = $1`, [other]);

  console.log('\nno settings row to copy');
  await pool.query(`UPDATE settings SET key = 'message_missed_call_moved' WHERE key = 'message_missed_call'`);
  check('033 stops: nothing copied', /missed-call text is not settings.message_missed_call/.test(tryMigrating()), true);
  check('and changes nothing', await ran(), { recorded: 0, columns: false });
  await pool.query(`UPDATE settings SET key = 'message_missed_call' WHERE key = 'message_missed_call_moved'`);

  const before = { buckets: await rowsOf('buckets'), settings: (await pool.query(`SELECT key, value FROM settings ORDER BY key`)).rows };

  console.log('\n033');
  check('applied', migrateTo('033'), 'applied 1 migration(s) up to 033');
  check(
    'antibiotics: the settings row\'s text, and the line the code spoke, word for word',
    (await pool.query(`SELECT missed_call_text, missed_call_speech FROM buckets WHERE key = 'antibiotics'`)).rows[0],
    { missed_call_text: setting, missed_call_speech: OLD_LINE }
  );
  check('both required from here', [await nullable('buckets', 'missed_call_text'), await nullable('buckets', 'missed_call_speech')], ['NO', 'NO']);
  check(
    'every setting as it was - message_missed_call kept, for the code still running while it deploys',
    (await pool.query(`SELECT key, value FROM settings ORDER BY key`)).rows,
    before.settings
  );
  check('the bucket as it was, apart from its words', asBefore(before.buckets, await rowsOf('buckets')), before.buckets);

  console.log('\nthe rest, over the same rows');
  migrateTo();
  check(
    'the words still antibiotics\'',
    (await pool.query(`SELECT missed_call_text FROM buckets WHERE key = 'antibiotics'`)).rows[0].missed_call_text,
    setting
  );

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
