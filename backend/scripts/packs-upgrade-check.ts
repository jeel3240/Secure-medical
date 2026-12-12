/**
 * Proves migration 037 (B36) over a database in 036's shape: antibiotics names its
 * pack, `antibiotics`, and another bucket none; every call Seri took records the
 * pack she used - antibiotics', the one there was - and no other call does;
 * nothing else changes. And the code from before it, still running while it
 * deploys, starts her calls as it always has - a version and no key. The
 * pattern: docs/TESTING.md, "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh packs-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

/** A lead with an open conversation in antibiotics, written out as 036 has them. */
async function leadAt036(phone: string): Promise<{ leadId: number; conversationId: number }> {
  const leadId = (await pool.query(`INSERT INTO leads (phone, first_name) VALUES ($1, 'Pat') RETURNING id`, [phone])).rows[0].id;
  const conversationId = (
    await pool.query(
      `INSERT INTO conversations (lead_id, flow_id, status, step)
       VALUES ($1, (SELECT f.id FROM flows f JOIN buckets b ON b.id = f.bucket_id WHERE b.key = 'antibiotics' AND f.is_active), 'open', 10)
       RETURNING id`,
      [leadId]
    )
  ).rows[0].id;
  return { leadId, conversationId };
}

/** A robot call, and whether Seri took it - as the code before 037 writes one: a version, no key. */
async function robotCall(phone: string, seri: boolean): Promise<number> {
  const { leadId, conversationId } = await leadAt036(phone);
  return (
    await pool.query(
      `INSERT INTO calls (lead_id, conversation_id, direction, started_at, twilio_call_sid, ai_started_at, ai_knowledge_version)
       VALUES ($1, $2, 'automated', now(), $3, CASE WHEN $4 THEN now() END, CASE WHEN $4 THEN 'approved-2026-11-11' END)
       RETURNING id`,
      [leadId, conversationId, `CA-${phone}`, seri]
    )
  ).rows[0].id;
}

const keys = async () => (await pool.query(`SELECT key, knowledge_key FROM buckets ORDER BY id`)).rows;
const callKey = async (id: number) => (await pool.query(`SELECT ai_knowledge_key FROM calls WHERE id = $1`, [id])).rows[0].ai_knowledge_key;

async function main() {
  await refuseUnlessEmpty();

  console.log('to 036');
  check('migrated to 036, and stopped there', migrateTo('036'), 'applied 36 migration(s) up to 036');
  // A second bucket, with its own script, as 036 needs every bucket to have one.
  await pool.query(
    `INSERT INTO buckets (key, name, missed_call_text, missed_call_speech, opt_out_words, opt_out_body, voicemail_body, link_text,
                          voice, hold_body, hold_next_body, hold_place_body, busy_body)
     SELECT 'weightloss', 'Weight loss', missed_call_text, missed_call_speech, opt_out_words, opt_out_body, voicemail_body, link_text,
            voice, hold_body, hold_next_body, hold_place_body, busy_body
     FROM buckets WHERE key = 'antibiotics'`
  );
  const hers = await robotCall('+15550000801', true);
  const scripts = await robotCall('+15550000802', false);
  const before = { calls: await rowsOf('calls'), buckets: await rowsOf('buckets') };

  console.log('\n037');
  check('applied', migrateTo('037'), 'applied 1 migration(s) up to 037');
  check('antibiotics names its pack; weight loss none - no Seri for it yet', await keys(), [
    { key: 'antibiotics', knowledge_key: 'antibiotics' },
    { key: 'weightloss', knowledge_key: null },
  ]);
  check('a call she took: antibiotics\' pack, the one there was', await callKey(hers), 'antibiotics');
  check('a call of the script\'s: none', await callKey(scripts), null);
  check('every call as it was, apart from its key', asBefore(before.calls, await rowsOf('calls')), before.calls);
  check('every bucket as it was, apart from its pack', asBefore(before.buckets, await rowsOf('buckets')), before.buckets);

  console.log('\nthe code before 037, while it deploys');
  const old = await robotCall('+15550000803', false);
  const started = await pool
    .query(`UPDATE calls SET ai_started_at = now(), ai_knowledge_version = 'approved-2026-11-11' WHERE id = $1 RETURNING ai_knowledge_key`, [old])
    .then((r) => r.rows[0]);
  check('starts her call as it always has - a version, no key: allowed', started, { ai_knowledge_key: null });

  console.log('\nthe rest, over the same rows');
  // To 045: these rows were seeded before 042, which leaves antibiotics' switch-over
  // to run - and 046 (B55) rightly waits for it; 046 proves itself in
  // retire-checkpoint-upgrade-check.
  migrateTo('045');
  check('antibiotics still names its pack', (await keys())[0], { key: 'antibiotics', knowledge_key: 'antibiotics' });

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
