/**
 * Proves migration 066 (F28) over a database in 065's shape: every bucket keeps
 * every line it had; each gets a next-day voicemail - antibiotics' the line Jeel
 * checked, any other the default with no brand; one without our number refused.
 * The pattern: docs/TESTING.md, "Upgrade checks".
 *
 *   scripts/live-checks.sh next-day-voicemail-upgrade-check
 */
import { check, failureCount, refusedBy, verdict } from './check';
import { asBefore, hasColumn, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

async function main() {
  await refuseUnlessEmpty();

  console.log('to 065');
  check('migrated to 065, and stopped there', migrateTo('065'), 'applied 65 migration(s) up to 065');
  // A second bucket, as an older template wrote one - every column it had then.
  await pool.query(
    `INSERT INTO buckets (key, name, missed_call_text, missed_call_speech, opt_out_words, opt_out_body, voicemail_body, link_text,
                          voice, hold_body, hold_next_body, hold_place_body, busy_body)
     SELECT 'weightloss', 'Weight loss', missed_call_text, missed_call_speech, opt_out_words, opt_out_body, voicemail_body, link_text,
            voice, hold_body, hold_next_body, hold_place_body, busy_body
     FROM buckets WHERE key = 'antibiotics'`
  );
  check('no next-day voicemail before', await hasColumn('buckets', 'call_back_voicemail_body'), false);
  const before = await rowsOf('buckets');

  console.log('\n066');
  check('applied', migrateTo('066'), 'applied 1 migration(s) up to 066');
  const after = await rowsOf('buckets');
  check('every bucket as it was, every line kept', asBefore(before, after.map(({ call_back_voicemail_body: _line, ...rest }) => rest)), before);
  const lines = (await pool.query(`SELECT key, call_back_voicemail_body AS line FROM buckets ORDER BY key`)).rows;
  check('antibiotics\': the line Jeel checked - its brand, the name, the day, our number, no offer', lines.find((r) => r.key === 'antibiotics')?.line,
    'Hi {first_name}, this is Seri from eDrugstore. We saw you called us {called_day} and wanted to get back to you. Please call us back at {callback_number}. Thank you, and have a great day!');
  check('any other: the default - no brand, until its own is written', lines.find((r) => r.key === 'weightloss')?.line,
    'Hi {first_name}, this is Seri. We saw you called us {called_day} and wanted to get back to you. Please call us back at {callback_number}. Thank you, and have a great day!');
  check(
    'one without our number: refused',
    await refusedBy(() => pool.query(`UPDATE buckets SET call_back_voicemail_body = 'Hi {first_name}.' WHERE key = 'weightloss'`)),
    'buckets_call_back_voicemail_has_number'
  );

  console.log('\nthe rest, over the same rows');
  migrateTo();
  check('both buckets still there', (await rowsOf('buckets')).length, 2);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
