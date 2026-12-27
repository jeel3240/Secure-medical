/**
 * Proves the template a new bucket's migration is copied from -
 * `docs/templates/BUCKET-MIGRATION.sql`, docs/ADD-A-BUCKET.md
 * (B44) - against a real Postgres: run as it is, as `migrate.js` runs a file,
 * it adds the made-up "Example" bucket with everything off, and a lead taken
 * into it gets its first question and scores by its own points, its best
 * answers exactly 100. So a change to the database the template no longer fits
 * fails here, not in the next bucket's migration.
 *
 * Also holds the gate the doc states: since the two-group read (B24) a new
 * bucket no longer stops the poller - it is simply not read until its main
 * EZ Texting group is set (B21), by a person on each environment. Admin >
 * Configuration shows the bucket since its picker (B31).
 *
 * It writes rows, so it refuses to run against a database that holds any:
 * `scripts/live-checks.sh bucket-template` gives it a scratch database.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { check, failureCount, verdict } from './check';
import { seedLead } from './seed';
import { replyAs } from './live-flow';
import { callsRefusal } from '../src/core/bucket-args';
import { getAdminConfig } from '../src/db/admin-config';
import { callableBucketSql } from '../src/db/auto-dial';
import { readBucketGroups } from '../src/db/bucket-groups';
import { bucketByKey, listBuckets, switchCalls } from '../src/db/buckets';
import { loadFlow, openingQuestion } from '../src/db/flows';
import { pool } from '../src/db/pool';
import { pollOnce } from '../src/worker/poller';

const TEMPLATE = join(__dirname, '../../docs/templates/BUCKET-MIGRATION.sql');

/** The longest first name a text is checked with - one an EZ Texting contact could have. */
const LONG_NAME = 'Christopher';

const conversationOf = async (leadId: number) =>
  (
    await pool.query(
      `SELECT f.key AS flow, c.status, c.score, c.tier, c.end_outcome
       FROM conversations c JOIN flows f ON f.id = c.flow_id WHERE c.lead_id = $1`,
      [leadId]
    )
  ).rows[0];

async function main(): Promise<void> {
  const { rows: existing } = await pool.query(`SELECT count(*)::int AS n FROM leads`);
  if (existing[0].n > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }

  console.log('\nthe template, run as a migration');
  // As migrate.js runs a file: the whole of it in one transaction.
  const client = await pool.connect();
  let failed = '';
  try {
    await client.query('BEGIN');
    await client.query(readFileSync(TEMPLATE, 'utf8'));
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    failed = (err as Error).message;
  } finally {
    client.release();
  }
  check('it runs, whole, on a database migrated to the newest', failed, '');
  const bucketId = await bucketByKey(pool, 'example');
  if (bucketId === null) {
    console.log(verdict());
    await pool.end();
    process.exit(1);
  }

  console.log('\nthe bucket it adds');
  {
    const bucket = (
      await pool.query(`SELECT name, texts_on, calls_on, calls_since, knowledge_key FROM buckets WHERE id = $1`, [bucketId])
    ).rows[0];
    check('everything off: no texts, no calls - Seri\'s, one switch since B58 - no knowledge pack', bucket, {
      name: 'Example',
      texts_on: false,
      calls_on: false,
      calls_since: null,
      knowledge_key: null,
    });
    const scripts = (await pool.query(`SELECT count(*)::int AS n FROM call_scripts WHERE bucket_id = $1`, [bucketId])).rows[0].n;
    check('no robot script: its calls are Seri\'s', scripts, 0);
    const active = (
      await pool.query(`SELECT b.key AS bucket, f.key AS flow FROM flows f JOIN buckets b ON b.id = f.bucket_id WHERE f.is_active ORDER BY b.id`)
    ).rows;
    check('its flow is the one its leads get, and antibiotics\' still antibiotics\'', active, [
      { bucket: 'antibiotics', flow: 'antibiotics' },
      { bucket: 'example', flow: 'example' },
    ]);
  }

  console.log('\nits flow');
  {
    const flowId: number = (await pool.query(`SELECT id FROM flows WHERE key = 'example'`)).rows[0].id;
    const flow = (await loadFlow(pool, flowId))!;
    // As Admin > Configuration reckons it: the two awards and the best answer to each question.
    const most = flow.respondedPoints + flow.completedPoints + flow.questions.reduce((sum, q) => sum + Math.max(0, ...q.choices.map((c) => c.points)), 0);
    check('its best answers reach exactly 100, the most a lead may score', most, 100);
    const byId = new Map(flow.questions.map((q) => [q.id, q]));
    const named = (body: string) => body.replace('{first_name}', LONG_NAME);
    const texts = [
      ...flow.questions.map((q) => named(q.body)),
      ...flow.questions.flatMap((q) =>
        q.choices.map((c) => [c.reply, c.nextQuestionId === null ? null : byId.get(c.nextQuestionId)?.body].filter(Boolean).join(' '))
      ),
    ];
    check('every text, a reply with its next question, fits one 160-character segment', texts.filter((t) => t.length > 160), []);
  }

  console.log('\na lead taken into it');
  {
    const best = (await seedLead(pool, { phone: '+15550004401', firstName: 'Kit', bucket: 'example', conversation: { start: 'open' } })).leadId;
    check('gets its first question', await openingQuestion(pool, best), (await pool.query(`SELECT body FROM flow_questions WHERE key = 'q1' AND flow_id = (SELECT id FROM flows WHERE key = 'example')`)).rows[0].body);
    const afterYes = await replyAs(best, 'yes');
    check('"yes" is answered from its flow: the reply and the next question, one text', afterYes?.result.send, [
      'Great!',
      'How would you like to go on? Reply 1. Talk to an agent, 2. Order online.',
    ]);
    await replyAs(best, '1');
    check('its best answers score 100, HOT', await conversationOf(best), {
      flow: 'example',
      status: 'completed',
      score: 100,
      tier: 'HOT',
      end_outcome: 'completed',
    });

    const no = (await seedLead(pool, { phone: '+15550004402', firstName: 'Sol', bucket: 'example', conversation: { start: 'open' } })).leadId;
    await replyAs(no, '2');
    check('a no ends it, scored for replying only', await conversationOf(no), {
      flow: 'example',
      status: 'completed',
      score: 10,
      tier: 'LOW',
      end_outcome: 'declined',
    });
  }

  console.log('\nnothing goes out until a person switches it on');
  {
    const callable = async () =>
      (await pool.query(`SELECT ${callableBucketSql('true')} AS callable FROM buckets b WHERE b.id = $1`, [bucketId])).rows[0].callable;
    check('the robot does not call it', await callable(), false);
    await switchCalls(pool, bucketId, true);
    check('nor with its calls switched on: no knowledge pack, so Seri cannot answer', await callable(), false);
    const packed = (await listBuckets(pool)).find((b) => b.id === bucketId)?.packed;
    check('the website refuses its calls on, with a key: it has no knowledge pack yet', callsRefusal(true, true, { packed: packed ?? true }), 'no_pack');
  }

  console.log('\nthe gate - nobody taken in for it until its group is set');
  check('the poller reads it, and every bucket, not at all with no main group set (B21, B24) - EZ Texting never asked', (await pollOnce()).buckets, []);
  check('its group, as the template leaves it: none', (await readBucketGroups(pool)).find((b) => b.key === 'example')?.main, null);
  const shown = await getAdminConfig(undefined, 'example');
  check('Admin > Configuration shows it, picked (B31): its flow, at most 100', [shown.bucket.key, shown.flow?.key, shown.scoring.maxScore], ['example', 'example', 100]);
  check(
    'its next-day voicemail as the template writes it, and every bucket has one - antibiotics\' the line Jeel checked (F28)',
    (await pool.query(`SELECT key, call_back_voicemail_body AS line FROM buckets WHERE key IN ('antibiotics', 'example') ORDER BY key`)).rows,
    [
      { key: 'antibiotics', line: 'Hi {first_name}, this is Seri from eDrugstore. We saw you called us {called_day} and wanted to get back to you. Please call us back at {callback_number}. Thank you, and have a great day!' },
      { key: 'example', line: 'Hi {first_name}, this is Seri from Example Clinic. We saw you called us {called_day} and wanted to get back to you. Please call us back at {callback_number}. Thank you, and have a great day!' },
    ]
  );

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
