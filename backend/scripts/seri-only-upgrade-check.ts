/**
 * Proves migration 040 (B54) over a database in 039's shape: every robot script
 * switched off - antibiotics', and a second bucket's - and nothing else
 * changed: each script, its steps and its choices as they were, apart from its
 * switch; a past robot call's answers, which point at those steps, as they
 * were; the buckets - their calls and Seri's switches - as they were. Past robot
 * calls are data: nothing may be lost (docs/AUDIT.md). Run again, it has
 * nothing to change. The pattern: docs/TESTING.md, "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh seri-only-upgrade-check
 */
import fs from 'fs';
import path from 'path';
import { check, failureCount, verdict } from './check';
import { migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const MIGRATION = fs.readFileSync(path.join(__dirname, '../src/db/migrations/040_seri_only.sql'), 'utf8');

async function id(sql: string, values: unknown[] = []): Promise<number> {
  return (await pool.query(sql, values)).rows[0].id;
}

/**
 * A bucket as 039 has them, written out - `bucketInsertSql` writes the database as
 * it is now: antibiotics' call lines, each starting with the bucket's name.
 */
const bucketAt039 = (key: string, name: string) =>
  `INSERT INTO buckets (key, name, missed_call_text, missed_call_speech, opt_out_words, opt_out_body, voicemail_body, link_text,
                        voice, hold_body, hold_next_body, hold_place_body, busy_body)
   SELECT '${key}', '${name}', '${name}: ' || missed_call_text, '${name}: ' || missed_call_speech, opt_out_words,
          '${name}: ' || opt_out_body, '${name}: ' || voicemail_body, '${name}: ' || link_text, voice,
          '${name}: ' || hold_body, '${name}: ' || hold_next_body, '${name}: ' || hold_place_body, '${name}: ' || busy_body
   FROM buckets WHERE key = 'antibiotics' RETURNING id`;

/** A script for the bucket, antibiotics' copied - active or not - with its two steps, as 039 holds them. */
async function scriptFor(bucketId: number, key: string, active: boolean): Promise<number> {
  const scriptId = await id(
    `INSERT INTO call_scripts (key, name, voice, opt_out_words, opt_out_body, no_response_body, voicemail_body, busy_body,
                               hold_body, hold_next_body, hold_place_body, link_text, is_active, bucket_id)
     SELECT $1, $1, voice, opt_out_words, opt_out_body, no_response_body, voicemail_body, busy_body,
            hold_body, hold_next_body, hold_place_body, link_text, $2, $3
     FROM call_scripts WHERE key = 'antibiotics' RETURNING id`,
    [key, active, bucketId]
  );
  await pool.query(
    `INSERT INTO call_steps (script_id, key, position, heading, body, repeat_body)
     SELECT $1, key, position, heading, body, repeat_body FROM call_steps
     WHERE script_id = (SELECT id FROM call_scripts WHERE key = 'antibiotics')`,
    [scriptId]
  );
  return scriptId;
}

async function main() {
  await refuseUnlessEmpty();

  console.log('to 039');
  check('migrated to 039, and stopped there', migrateTo('039'), 'applied 39 migration(s) up to 039');

  // Antibiotics' script, active since 015; a second bucket with its own, active;
  // an old one in antibiotics, not active - as a bucket could hold them before B54.
  const antibiotics = await id(`SELECT id FROM buckets WHERE key = 'antibiotics'`);
  const weightloss = await id(bucketAt039('weightloss', 'Weight loss'));
  await pool.query(`UPDATE buckets SET calls_on = true, ai_agent_on = true WHERE id = $1`, [weightloss]);
  await scriptFor(weightloss, 'weightloss', true);
  await scriptFor(antibiotics, 'antibiotics_old', false);

  // A robot call on antibiotics' script, its lead's "yes" kept on Q1 and put through.
  const lead = await id(`INSERT INTO leads (phone, first_name, source) VALUES ('+15550004001', 'Pat', 'API') RETURNING id`);
  const conversation = await id(
    `INSERT INTO conversations (lead_id, flow_id, status, step, score, created_at)
     VALUES ($1, (SELECT id FROM flows WHERE key = 'antibiotics'), 'open', 10, 0, now() - interval '2 hours') RETURNING id`,
    [lead]
  );
  const call = await id(
    `INSERT INTO calls (lead_id, conversation_id, twilio_call_sid, direction, script_result, outcome, started_at, ended_at, duration_sec)
     VALUES ($1, $2, 'CA-B54-PAST', 'automated', 'transfer_missed', 'answered', now() - interval '1 hour', now() - interval '1 hour', 40) RETURNING id`,
    [lead, conversation]
  );
  await pool.query(
    `INSERT INTO call_answers (call_id, lead_id, step_id, step_key, attempt, heard, confidence, result, choice_key, choice_label)
     SELECT $1, $2, s.id, s.key, 1, 'yes please', 0.93, 'choice', '1', 'Yes'
     FROM call_steps s JOIN call_scripts c ON c.id = s.script_id WHERE c.key = 'antibiotics' AND s.key = 'q1'`,
    [call, lead]
  );

  const before = {
    scripts: await rowsOf('call_scripts'),
    steps: await rowsOf('call_steps'),
    choices: await rowsOf('call_choices'),
    answers: await rowsOf('call_answers'),
    calls: await rowsOf('calls'),
    buckets: await rowsOf('buckets'),
  };
  check(
    'before: antibiotics\' and weight loss\'s scripts active, the old one not',
    before.scripts.map((s) => [s.key, s.is_active]),
    [['antibiotics', true], ['weightloss', true], ['antibiotics_old', false]]
  );

  console.log('\n040');
  check('applied', migrateTo('040'), 'applied 1 migration(s) up to 040');
  check('no script active in any bucket', (await pool.query(`SELECT count(*)::int AS n FROM call_scripts WHERE is_active`)).rows[0].n, 0);
  check(
    'every script as it was, apart from its switch - kept, not deleted',
    await rowsOf('call_scripts'),
    before.scripts.map((s) => ({ ...s, is_active: false }))
  );
  check('every step as it was', await rowsOf('call_steps'), before.steps);
  check('every choice as it was', await rowsOf('call_choices'), before.choices);
  check('the past call\'s answer as it was - still on its step', await rowsOf('call_answers'), before.answers);
  check('the calls as they were', await rowsOf('calls'), before.calls);
  check('each bucket as it was - its calls and Seri\'s switches untouched', await rowsOf('buckets'), before.buckets);

  console.log('\nrun again');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const again = await client.query(MIGRATION);
    check('nothing left to switch off', again.rowCount, 0);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }

  console.log('\nthe rest, over the same rows');
  // To 044: these rows hold a script with lines that are not its bucket's, which production never had and 045 (B13)
  // rightly refuses to drop - 045 proves itself in remove-moved-upgrade-check.
  migrateTo('044');
  check('still none active', (await pool.query(`SELECT count(*)::int AS n FROM call_scripts WHERE is_active`)).rows[0].n, 0);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
