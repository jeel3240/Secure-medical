/**
 * Proves migrations 015, 018 and 019 and db/call-script.ts against a real
 * Postgres - T6, docs/AUTO-CALLS.md - what 026 (B07) added, a script in a
 * bucket, at most one active per bucket, and 040 (B54): every call Seri's, the
 * robot's script switched off and kept.
 *
 * What a mock cannot show: that antibiotics' call lines in the database are the
 * ones agreed, word for word, and the tests' copy of them (`ANTIBIOTICS_LINES`);
 * that no script is active after 040, while antibiotics' script, its steps and
 * its choices are still there - past robot calls' answers point at them, and
 * the timeline shows them by those rows; that the guards on those tables hold -
 * one active script per bucket, a choice that either leads on or ends, never
 * into another script, never on 9; and that what a lead said can be added and
 * never changed. Getting those wrong is a call that says the wrong thing, or
 * loses the record of a past call or of an answer.
 *
 * It writes rows, so it refuses to run against a database that holds leads.
 * Run it with the others: scripts/live-checks.sh call-script
 */
import { check, failureCount, rolledBack, verdict } from './check';
import { newestConversationOf } from './robot-call';
import { bucketInsertSql, seedBucket, seedCallList, seedLead, seedListCall, seedListCustomer } from './seed';
import { ANTIBIOTICS_LINES } from '../src/core/call-script-fixtures';
import { loadBucketLines, loadCallLines } from '../src/db/call-script';
import { pool } from '../src/db/pool';

/** The constraint or trigger a statement broke, or 'accepted'. */
async function refusedBy(sql: string, params: unknown[] = []): Promise<string> {
  try {
    await pool.query(sql, params);
    return 'accepted';
  } catch (err) {
    const e = err as { constraint?: string; message: string };
    return e.constraint ?? e.message;
  }
}

async function main(): Promise<void> {
  const { rows: existing } = await pool.query(`SELECT count(*)::int AS n FROM leads`);
  if (existing[0].n > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }

  console.log('\nthe bucket\'s call lines, as agreed (B50, B53)');
  const antibiotics: number = (await pool.query(`SELECT id FROM buckets WHERE key = 'antibiotics'`)).rows[0].id;
  // Its stop, voicemail and link: the bucket's since 035 (B50); its voice, hold and busy lines since 036 (B53).
  const lines = (await loadBucketLines(pool, antibiotics))!;
  {
    check('spoken in its voice - Leda, chosen by ear in C28\'s walk (050)', lines.voice, 'Google.en-US-Chirp3-HD-Leda');
    check('stop is said plainly - "will not", never a "won\'t" heard as "will" (018)', lines.optOutBody, 'Okay, we will not call you again. Goodbye.');
    check('stop words, heard anywhere on the call', lines.optOutWords.includes('stop calling'), true);
    check('no email anywhere - the voicemail ends at calling back', lines.voicemailBody.endsWith('Please call us back at {callback_number}. Thanks, and have a great day!'), true);
    check('the link is the one the SMS script sends', lines.linkText.includes('https://www.edrugstore.com/anti-ez'), true);
    check('on hold, the place in its own words (019)', [lines.holdBody, lines.holdNextBody, lines.holdPlaceBody], [
      'All our agents are on other calls. Please stay on the line.',
      'You are next.',
      'You are number {place} in line.',
    ]);
    // The unit tests use a copy of the lines; it must be the one the database holds, word for word.
    check('the tests\' copy of its bucket\'s lines is this one, word for word (B50)', lines, ANTIBIOTICS_LINES);
    // The script's copy, kept for the code from before 035 and 036 while they
    // deployed, is gone (045, B13): the bucket's are the only ones.
    check('the script holds no copy of them (B13)',
      (await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'call_scripts' AND column_name = ANY($1) ORDER BY 1`,
        [['opt_out_words', 'opt_out_body', 'voicemail_body', 'link_text', 'voice', 'hold_body', 'hold_next_body', 'hold_place_body', 'busy_body']])).rows, []);
    check('a bucket that does not exist: no lines', await loadBucketLines(pool, 999999), null);
  }

  console.log('\nthe robot\'s script, switched off and kept (040, B54)');
  const script = (await pool.query(`SELECT id FROM call_scripts WHERE key = 'antibiotics'`)).rows[0] as { id: number } | undefined;
  const steps = (
    await pool.query(`SELECT id, key, position, heading FROM call_steps WHERE script_id = $1 ORDER BY position`, [script?.id ?? 0])
  ).rows as { id: number; key: string; position: number; heading: string }[];
  {
    check('no script active in any bucket - every call is Seri\'s', (await pool.query(`SELECT count(*)::int AS n FROM call_scripts WHERE is_active`)).rows[0].n, 0);
    check(
      'antibiotics\' script still there, in its bucket, switched off - past calls point at it',
      (await pool.query(`SELECT s.key, b.key AS bucket, s.is_active FROM call_scripts s JOIN buckets b ON b.id = s.bucket_id ORDER BY s.id`)).rows,
      [{ key: 'antibiotics', bucket: 'antibiotics', is_active: false }]
    );
    check('its two steps, in order', steps.map((st) => [st.key, st.position, st.heading]), [
      ['q1', 10, 'Offer'],
      ['q2', 20, 'Link'],
    ]);
    const choices = (
      await pool.query(
        `SELECT st.key AS step, c.key, c.label, c.ending, nx.key AS next
         FROM call_choices c JOIN call_steps st ON st.id = c.step_id LEFT JOIN call_steps nx ON nx.id = c.next_step_id
         WHERE c.script_id = $1 ORDER BY st.position, c.key`,
        [script?.id ?? 0]
      )
    ).rows;
    check('its four choices, each where it led', choices.map((c) => [c.step, c.key, c.label, c.ending, c.next]), [
      ['q1', '1', 'Yes', 'transfer', null],
      ['q1', '2', 'No', null, 'q2'],
      ['q2', '1', 'Yes', 'send_link', null],
      ['q2', '2', 'No', 'declined', null],
    ]);
  }

  console.log('\nwhen it calls - the settings');
  {
    const { rows } = await pool.query(`SELECT key, value FROM settings WHERE key LIKE 'auto\\_call\\_%' ORDER BY key`);
    check('every one, with its value', Object.fromEntries(rows.map((r) => [r.key, r.value])), {
      // 021 (T29): calls going at once for each person free.
      auto_call_calls_per_person: '5',
      auto_call_days: 'mon,tue,wed,thu,fri',
      auto_call_hold_max_minutes: '10',
      auto_call_hours_end: '17:00',
      auto_call_hours_start: '11:00',
      // Read by the robot's script alone, to trust a spoken answer: nothing reads it since B54. Kept, unchanged.
      auto_call_min_confidence: '0.4',
      // 020 (T17): how long a lead on hold rings the person who came free.
      auto_call_offer_ring_seconds: '20',
      auto_call_ring_seconds: '25',
      auto_call_time_zone: 'America/Phoenix',
      auto_call_wait_minutes: '60',
    });
  }

  console.log('\nevery script in a bucket, one active per bucket (026)');
  {
    // A script as a migration adding one would write it, in the bucket named.
    const script = (key: string, bucket: string, active: boolean) =>
      `INSERT INTO call_scripts (key, name, no_response_body, is_active, bucket_id)
       VALUES ('${key}', '${key}', 'x', ${active}, (SELECT id FROM buckets WHERE key = '${bucket}'))`;

    check(
      'one active script in all is gone (032, B18) - one per bucket is the rule',
      (await pool.query(`SELECT indexname FROM pg_indexes WHERE indexname LIKE 'call_scripts_one_active%' ORDER BY 1`)).rows.map((r) => r.indexname),
      ['call_scripts_one_active_per_bucket']
    );
    check(
      'a second active script in the same bucket is refused, by the bucket\'s index',
      await rolledBack(pool, async (tried) => {
        await tried(script('again', 'antibiotics', true));
        return tried(script('twice', 'antibiotics', true));
      }),
      'call_scripts_one_active_per_bucket'
    );
    check(
      'an active script in each of two buckets: allowed',
      await rolledBack(pool, async (tried) => {
        await tried(bucketInsertSql('second', 'Second'));
        return tried(script('other', 'second', true));
      }),
      'allowed'
    );
    check(
      'a script in no bucket is refused',
      /null value in column "bucket_id"/.test(
        await rolledBack(pool, (tried) =>
          tried(
            `INSERT INTO call_scripts (key, name, no_response_body)
             VALUES ('loose', 'Loose', 'x')`
          )
        )
      ),
      true
    );
    check(
      'a script in a bucket that does not exist is refused',
      await rolledBack(pool, (tried) =>
        tried(
          `INSERT INTO call_scripts (key, name, no_response_body, bucket_id)
           VALUES ('ghost', 'Ghost', 'x', 999999)`
        )
      ),
      'call_scripts_bucket_fk'
    );
  }

  console.log('\nthe guards on the script\'s rows - kept, so still guarded');
  {
    const [q1, q2] = steps;
    const choice = (stepId: number, key: string, next: number | null, ending: string | null) =>
      refusedBy(
        `INSERT INTO call_choices (script_id, step_id, key, label, reply_body, next_step_id, ending)
         VALUES ($1, $2, $3, 'X', 'x', $4, $5)`,
        [script!.id, stepId, key, next, ending]
      );

    check(
      'a place line that does not say the place is refused - the bucket\'s, the only one since B13 (036)',
      await refusedBy(`UPDATE buckets SET hold_place_body = 'You are in line.' WHERE key = 'antibiotics'`),
      'buckets_hold_place_says_place'
    );
    check('a choice that both leads on and ends is refused', await choice(q1.id, '3', q2.id, 'declined'), 'call_choices_next_or_end');
    check('a choice that does neither is refused', await choice(q1.id, '3', null, null), 'call_choices_next_or_end');
    check('9 is never a choice - it is stop', await choice(q1.id, '9', null, 'declined'), 'call_choices_key_check');
    check('an ending the call does not have is refused', await choice(q1.id, '3', null, 'offers'), 'call_choices_ending_check');
    check('the same key twice on a step is refused', await choice(q1.id, '1', null, 'declined'), 'call_choices_step_id_key_key');

    const { rows: other } = await pool.query(
      `WITH s AS (
         INSERT INTO call_scripts (key, name, no_response_body, bucket_id)
         VALUES ('other', 'Other', 'x', (SELECT id FROM buckets WHERE key = 'antibiotics')) RETURNING id
       )
       INSERT INTO call_steps (script_id, key, position, heading, body, repeat_body)
       SELECT id, 'q1', 10, 'H', 'b', 'r' FROM s RETURNING id`
    );
    check("a choice can never lead into another script's step", await choice(q1.id, '3', other[0].id, null), 'call_choices_next_in_script');
  }

  console.log('\nwhat a lead said - added, never changed');
  {
    const lead = [{ id: (await seedLead(pool, { phone: '+15550000801', firstName: 'Ana', conversation: { start: 'open' } })).leadId }];
    const { rows: call } = await pool.query(
      `INSERT INTO calls (lead_id, conversation_id, twilio_call_sid, direction, started_at) VALUES ($1, ${newestConversationOf('$1::int')}, 'AUTO-801', 'automated', now()) RETURNING id`,
      [lead[0].id]
    );
    // A past robot call's answer, written as the robot wrote it before B54.
    const q1 = steps[0];
    const answer = (attempt: number, result: string, key: string | null, label: string | null, confidence: number | null = 0.91) =>
      refusedBy(
        `INSERT INTO call_answers (call_id, lead_id, step_id, step_key, attempt, heard, confidence, digits, result, choice_key, choice_label)
         VALUES ($1, $2, $3, 'q1', $4, 'yeah sure', $5, NULL, $6, $7, $8)`,
        [call[0].id, lead[0].id, q1.id, attempt, confidence, result, key, label]
      );

    check('an answer is kept, with what was heard and how sure', await answer(1, 'choice', '1', 'Yes'), 'accepted');
    check('the same asking cannot be saved twice - a repeated webhook', await answer(1, 'choice', '1', 'Yes'), 'call_answers_call_id_step_id_attempt_key');
    check('changing it is refused', await refusedBy(`UPDATE call_answers SET choice_label = 'No'`), 'call_answers is add-only: rows cannot be changed or deleted');
    check('deleting it is refused', await refusedBy(`DELETE FROM call_answers`), 'call_answers is add-only: rows cannot be changed or deleted');
    check('a choice must say which', await answer(2, 'choice', null, null), 'call_answers_check');
    check('anything else must not', await answer(2, 'unclear', '1', 'Yes'), 'call_answers_check');
    check('a confidence outside 0 to 1 is refused', await answer(2, 'unclear', null, null, 1.5), 'call_answers_confidence_check');
    check('an unclear second asking is kept', await answer(2, 'unclear', null, null), 'accepted');
  }

  console.log("\na list customer's call: its list's bucket's lines (C13)");
  {
    const skin = await seedBucket(pool, { key: 'skincare', name: 'Skin care' });
    const inSkin = await seedCallList(pool, { state: 'calling', bucket: skin.bucketId });
    const inAntibiotics = await seedCallList(pool, { state: 'calling' });
    const skinCall = await seedListCall(pool, await seedListCustomer(pool, inSkin, { phone: '+15555550841' }), { callSid: 'LIST-L1' });
    const antibioticsCall = await seedListCall(pool, await seedListCustomer(pool, inAntibiotics, { phone: '+15555550842' }), { callSid: 'LIST-L2' });
    const skinLines = await loadCallLines(pool, skinCall);
    check("a list in skin care: skin care's hold and busy lines", [skinLines?.holdBody.startsWith('Skin care: '), skinLines?.busyBody.startsWith('Skin care: ')], [true, true]);
    check("its bucket's lines, whole", skinLines, await loadBucketLines(pool, skin.bucketId));
    check("a list in antibiotics: antibiotics'", (await loadCallLines(pool, antibioticsCall))?.holdBody, ANTIBIOTICS_LINES.holdBody);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
