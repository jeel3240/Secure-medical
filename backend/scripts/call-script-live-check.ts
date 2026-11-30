/**
 * Proves migrations 015, 018 and 019 and db/call-script.ts against a real
 * Postgres - T6, docs/AUTO-CALLS.md - and what 026 (B07) added: the script in
 * the antibiotics bucket, at most one active per bucket; and since B18, one per
 * bucket only (032) - a call reads its own bucket's (`loadScriptForCall`).
 *
 * What a mock cannot show: that the script in the database is the one agreed,
 * word for word, as 015 seeds it and 018 changes it; that the guards on the tables hold - one active script per bucket, a choice that
 * either leads on or ends, never into another script, never on 9; and that
 * what a lead said can be added and never changed. Getting those wrong is a
 * call that says the wrong thing, loops, or loses the record of an answer.
 *
 * It writes rows, so it refuses to run against a database that holds leads.
 * Run it with the others: scripts/live-checks.sh call-script
 */
import { check, failureCount, rolledBack, verdict } from './check';
import { newestConversationOf } from './robot-call';
import { bucketInsertSql, seedLead } from './seed';
import type { CallScript } from '../src/core/call-script';
import { ANTIBIOTICS_CALL, ANTIBIOTICS_LINES } from '../src/core/call-script-fixtures';
import { loadBucketLines, loadBucketScript } from '../src/db/call-script';
import { pool } from '../src/db/pool';


/** A script with its database ids replaced by step keys, so two copies compare by content. */
function shape(script: CallScript) {
  const keyOf = new Map(script.steps.map((st) => [st.id, st.key]));
  const { id: _id, ...rest } = script;
  return {
    ...rest,
    steps: script.steps.map(({ id: _stepId, choices, ...step }) => ({
      ...step,
      choices: choices.map((c) => ({ ...c, nextStepId: c.nextStepId === null ? null : keyOf.get(c.nextStepId) })),
    })),
  };
}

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

  console.log('\nthe script, as agreed');
  const antibiotics: number = (await pool.query(`SELECT id FROM buckets WHERE key = 'antibiotics'`)).rows[0].id;
  const script = await loadBucketScript(pool, antibiotics);
  // Its stop, voicemail and link: the bucket's since 035 (B50).
  const lines = (await loadBucketLines(pool, antibiotics))!;
  {
    check('there is one, and it is active', script?.key, 'antibiotics');
    check('spoken in its voice - Kore, chosen by ear (018)', script?.voice, 'Google.en-US-Chirp3-HD-Kore');
    check('two steps, in order', script?.steps.map((s) => [s.key, s.position, s.heading]), [
      ['q1', 10, 'Offer'],
      ['q2', 20, 'Link'],
    ]);
    const [q1, q2] = script!.steps;
    check(
      'it opens as decided: who is calling, the offer, then the question - no "automated call" line (018)',
      q1.body,
      "Hi, this is Seri calling from eDrugstore. Today we're offering 25% off antibiotics. Are you interested in ordering?"
    );
    check(
      'asking again asks for keys, and offers 9 to stop - "did not" written out (018)',
      q1.repeatBody,
      'Sorry, I did not catch that. Press 1 for yes, 2 for no, or 9 to stop these calls.'
    );
    check('stop is said plainly - "will not", never a "won\'t" heard as "will" (018)', lines.optOutBody, 'Okay, we will not call you again. Goodbye.');
    check('q1: yes transfers, no leads to q2', q1.choices.map((c) => [c.key, c.label, c.ending, c.nextStepId]), [
      ['1', 'Yes', 'transfer', null],
      ['2', 'No', null, q2.id],
    ]);
    check('q1 yes says', q1.choices[0].reply, 'Great, connecting you with a live agent now. Please hold.');
    check('q2: yes texts the link, no ends', q2.choices.map((c) => [c.key, c.label, c.ending, c.nextStepId]), [
      ['1', 'Yes', 'send_link', null],
      ['2', 'No', 'declined', null],
    ]);
    check('"not interested" is a No, so the longer phrase can win over "interested"', q1.choices[1].words.includes('not interested'), true);
    check('"don\'t text" is a No on the link', q2.choices[1].words.includes("don't text"), true);
    check('stop words, on every step', lines.optOutWords.includes('stop calling'), true);
    check('no email anywhere - the voicemail ends at calling back', lines.voicemailBody.endsWith('Please call us back at {callback_number}. Thanks, and have a great day!'), true);
    check('the link is the one the SMS script sends', lines.linkText.includes('https://www.edrugstore.com/anti-ez'), true);
    check('on hold, the place in its own words (019)', [script!.holdBody, script!.holdNextBody, script!.holdPlaceBody], [
      'All our agents are on other calls. Please stay on the line.',
      'You are next.',
      'You are number {place} in line.',
    ]);
    // The unit tests (core/answers.spoken.test.ts, and T8's) use a copy of the
    // script; it must be the script the database holds, word for word.
    check('the tests\' copy of the script is this one, word for word', shape(script!), shape(ANTIBIOTICS_CALL));
    check('and of its bucket\'s lines (B50)', lines, ANTIBIOTICS_LINES);
    // The bucket's are the ones read: the script's own four, kept for the code
    // from before 035 while it deploys (B13 drops them), are not.
    await pool.query(`UPDATE call_scripts SET opt_out_body = 'old', voicemail_body = 'old', link_text = 'old', opt_out_words = '{old}' WHERE key = 'antibiotics'`);
    check('the script\'s own four changed: the lines read are still the bucket\'s', await loadBucketLines(pool, antibiotics), ANTIBIOTICS_LINES);
    check('a bucket that does not exist: no lines', await loadBucketLines(pool, 999999), null);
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
    check(
      'the one script is in the antibiotics bucket',
      (await pool.query(`SELECT s.key, b.key AS bucket FROM call_scripts s JOIN buckets b ON b.id = s.bucket_id ORDER BY s.id`)).rows,
      [{ key: 'antibiotics', bucket: 'antibiotics' }]
    );

    // A script as a migration adding one would write it, in the bucket named.
    const script = (key: string, bucket: string, active: boolean) =>
      `INSERT INTO call_scripts (key, name, voice, opt_out_words, opt_out_body, no_response_body, voicemail_body, busy_body, hold_body, hold_next_body, hold_place_body, link_text, is_active, bucket_id)
       VALUES ('${key}', '${key}', 'v', '{}', 'x', 'x', 'x', 'x', 'x', 'x', '{place}', 'x', ${active}, (SELECT id FROM buckets WHERE key = '${bucket}'))`;

    check(
      'one active script in all is gone (032, B18) - one per bucket is the rule',
      (await pool.query(`SELECT indexname FROM pg_indexes WHERE indexname LIKE 'call_scripts_one_active%' ORDER BY 1`)).rows.map((r) => r.indexname),
      ['call_scripts_one_active_per_bucket']
    );
    check(
      'a second active script in the same bucket is refused, by the bucket\'s index',
      await rolledBack(pool, (tried) => tried(script('again', 'antibiotics', true))),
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
            `INSERT INTO call_scripts (key, name, voice, opt_out_words, opt_out_body, no_response_body, voicemail_body, busy_body, hold_body, hold_next_body, hold_place_body, link_text)
             VALUES ('loose', 'Loose', 'v', '{}', 'x', 'x', 'x', 'x', 'x', 'x', '{place}', 'x')`
          )
        )
      ),
      true
    );
    check(
      'a script in a bucket that does not exist is refused',
      await rolledBack(pool, (tried) =>
        tried(
          `INSERT INTO call_scripts (key, name, voice, opt_out_words, opt_out_body, no_response_body, voicemail_body, busy_body, hold_body, hold_next_body, hold_place_body, link_text, bucket_id)
           VALUES ('ghost', 'Ghost', 'v', '{}', 'x', 'x', 'x', 'x', 'x', 'x', '{place}', 'x', 999999)`
        )
      ),
      'call_scripts_bucket_fk'
    );
  }

  console.log('\nthe guards on the script');
  {
    const [q1, q2] = script!.steps;
    const choice = (stepId: number, key: string, next: number | null, ending: string | null) =>
      refusedBy(
        `INSERT INTO call_choices (script_id, step_id, key, label, reply_body, next_step_id, ending)
         VALUES ($1, $2, $3, 'X', 'x', $4, $5)`,
        [script!.id, stepId, key, next, ending]
      );

    check(
      'a second active script in the bucket is refused',
      await refusedBy(
        `INSERT INTO call_scripts (key, name, voice, opt_out_words, opt_out_body, no_response_body, voicemail_body, busy_body, hold_body, hold_next_body, hold_place_body, link_text, is_active, bucket_id)
         VALUES ('other', 'Other', 'v', '{}', 'x', 'x', 'x', 'x', 'x', 'x', '{place}', 'x', true, (SELECT id FROM buckets WHERE key = 'antibiotics'))`
      ),
      'call_scripts_one_active_per_bucket'
    );
    check(
      'a place line that does not say the place is refused (019)',
      await refusedBy(`UPDATE call_scripts SET hold_place_body = 'You are in line.' WHERE key = 'antibiotics'`),
      'call_scripts_hold_place_says_place'
    );
    check('a choice that both leads on and ends is refused', await choice(q1.id, '3', q2.id, 'declined'), 'call_choices_next_or_end');
    check('a choice that does neither is refused', await choice(q1.id, '3', null, null), 'call_choices_next_or_end');
    check('9 is never a choice - it is stop', await choice(q1.id, '9', null, 'declined'), 'call_choices_key_check');
    check('an ending the call does not have is refused', await choice(q1.id, '3', null, 'offers'), 'call_choices_ending_check');
    check('the same key twice on a step is refused', await choice(q1.id, '1', null, 'declined'), 'call_choices_step_id_key_key');

    const { rows: other } = await pool.query(
      `WITH s AS (
         INSERT INTO call_scripts (key, name, voice, opt_out_words, opt_out_body, no_response_body, voicemail_body, busy_body, hold_body, hold_next_body, hold_place_body, link_text, bucket_id)
         VALUES ('other', 'Other', 'v', '{}', 'x', 'x', 'x', 'x', 'x', 'x', '{place}', 'x', (SELECT id FROM buckets WHERE key = 'antibiotics')) RETURNING id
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
    const q1 = script!.steps[0];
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

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
