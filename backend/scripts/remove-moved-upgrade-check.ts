/**
 * Proves migration 045 (B13) over a database in 044's shape: what moved in Phase 8
 * is removed - the lead and flow columns, the old index, the robot-call bridge,
 * the two old settings rows, the script's copy of the call lines - with nothing
 * lost: a lead with no arrival gets one by 028's rule first, and Seri's calls all
 * name their pack. And it stops, changing nothing, wherever an old copy differs
 * from its new home. The pattern: docs/TESTING.md, "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh remove-moved-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { asBefore, hasColumn, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const LEAD_COLUMNS = ['source', 'group_id', 'group_name', 'ezt_added_at', 'previous_lead_id'];
const SCRIPT_COLUMNS = ['opt_out_words', 'opt_out_body', 'voicemail_body', 'link_text', 'voice', 'hold_body', 'hold_next_body', 'hold_place_body', 'busy_body'];

const T1 = '2026-11-20T10:00:00.000Z';
const T2 = '2026-11-28T15:30:00.000Z';

/** Whether 045 ran: recorded, and the columns it drops gone. */
const ran = async () => ({
  recorded: (await pool.query(`SELECT count(*)::int AS n FROM schema_migrations WHERE name LIKE '045_%'`)).rows[0].n,
  leadColumns: (await Promise.all(LEAD_COLUMNS.map((c) => hasColumn('leads', c)))).every(Boolean),
  arrivals: (await pool.query(`SELECT count(*)::int AS n FROM bucket_arrivals`)).rows[0].n,
});

/** Runs 045, returning how it failed, or '' when it ran. */
function tryMigrating(): string {
  try {
    migrateTo('045');
    return '';
  } catch (err) {
    return (err as Error).message;
  }
}

/** A row without the columns 045 drops: what must be left exactly as it was. */
const without = (rows: Record<string, unknown>[], columns: string[]) =>
  rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !columns.includes(k))));

async function main() {
  await refuseUnlessEmpty();

  console.log('to 044');
  check('migrated to 044, and stopped there', migrateTo('044'), 'applied 44 migration(s) up to 044');

  // Antibiotics' main group, as B21 fills it from EZT_GROUP.
  await pool.query(`UPDATE buckets SET ezt_group_id = 'g-abx', ezt_group_name = 'Antibiotics' WHERE key = 'antibiotics'`);
  const bucket = (await pool.query(`SELECT id FROM buckets WHERE key = 'antibiotics'`)).rows[0].id as number;
  const flow = (await pool.query(`SELECT id FROM flows WHERE bucket_id = $1 AND is_active`, [bucket])).rows[0].id as number;

  const lead = async (phone: string, source: string | null, addedAt: string | null, group: boolean) =>
    (
      await pool.query(
        `INSERT INTO leads (phone, first_name, source, ezt_added_at, group_id, group_name, created_at)
         VALUES ($1, 'Test', $2, $3::timestamptz, $4, $5, COALESCE($3::timestamptz, now())) RETURNING id`,
        [phone, source, addedAt, group ? 'g-abx' : null, group ? 'Antibiotics' : null]
      )
    ).rows[0].id as number;
  const conversation = async (leadId: number, at: string) =>
    (
      await pool.query(
        `INSERT INTO conversations (lead_id, flow_id, status, step, created_at) VALUES ($1, $2, 'open', 10, $3::timestamptz) RETURNING id`,
        [leadId, flow, at]
      )
    ).rows[0].id as number;

  // Taken in by the poller since 028: the lead and its arrival agree.
  const kept = await lead('+15555550401', 'API', T1, true);
  const keptConversation = await conversation(kept, T1);
  await pool.query(
    `INSERT INTO bucket_arrivals (lead_id, bucket_id, arrived_at, ezt_added_at, source, result, conversation_id)
     VALUES ($1, $2, $3::timestamptz, $3::timestamptz, 'API', 'started', $4)`,
    [kept, bucket, T1, keptConversation]
  );
  // Taken in by the old poller while 028 deployed: a conversation, no arrival.
  const gap = await lead('+15555550402', 'WebInterface', T2, true);
  const gapConversation = await conversation(gap, T2);
  // Made by a script, never intake: nothing to keep.
  const bare = await lead('+15555550403', null, null, false);
  // A call Seri took while 037 deployed, by the code before it: a version, no key.
  const seriCall = (
    await pool.query(
      `INSERT INTO calls (lead_id, direction, twilio_call_sid, conversation_id, ai_started_at, ai_knowledge_version, script_result, outcome)
       VALUES ($1, 'automated', 'CA-b13-1', $2, now(), 'approved-2026-11-23', 'link_sent', 'answered') RETURNING id`,
      [kept, keptConversation]
    )
  ).rows[0].id as number;
  // Seri's old switch said on: deleted all the same.
  await pool.query(`UPDATE settings SET value = 'on' WHERE key = 'ai_agent'`);

  const attempt = async (label: string, wrong: string, values: unknown[], undo: string, said: RegExp) => {
    console.log(`\n${label}`);
    await pool.query(wrong, values);
    check('045 stops, saying what it found', said.test(tryMigrating()), true);
    check('and changes nothing - not even the arrival it would add', await ran(), { recorded: 0, leadColumns: true, arrivals: 1 });
    await pool.query(undo, values);
  };

  await attempt('a lead whose source is not its arrival\'s',
    `UPDATE leads SET source = 'Elsewhere' WHERE id = $1`, [kept], `UPDATE leads SET source = 'API' WHERE id = $1`,
    /1 lead\(s\) whose source or createdAt is not their first arrival's - they would be lost: \d+/);
  await attempt('a lead whose createdAt is not its arrival\'s',
    `UPDATE leads SET ezt_added_at = ezt_added_at - interval '1 hour' WHERE id = $1`, [kept], `UPDATE leads SET ezt_added_at = ezt_added_at + interval '1 hour' WHERE id = $1`,
    /whose source or createdAt is not their first arrival's/);
  await attempt('a lead naming a previous lead',
    `UPDATE leads SET previous_lead_id = $1 WHERE id = $1`, [bare], `UPDATE leads SET previous_lead_id = NULL WHERE id = $1`,
    /1 lead\(s\) name a previous lead/);
  await attempt('a lead whose group is not its bucket\'s main group',
    `UPDATE leads SET group_id = 'g-other', group_name = 'Other' WHERE id = $1`, [kept], `UPDATE leads SET group_id = 'g-abx', group_name = 'Antibiotics' WHERE id = $1`,
    /1 lead\(s\) whose group is not their bucket's main group/);
  await attempt('a lead with no id for its group, and another name',
    `UPDATE leads SET group_id = NULL, group_name = 'Antibiotics - old' WHERE id = $1`, [kept], `UPDATE leads SET group_id = 'g-abx', group_name = 'Antibiotics' WHERE id = $1`,
    /whose group is not their bucket's main group/);
  await attempt('a lead with no arrival holding a source',
    `UPDATE leads SET source = 'API' WHERE id = $1`, [bare], `UPDATE leads SET source = NULL WHERE id = $1`,
    /1 lead\(s\) with no arrival hold a source, createdAt or group/);
  await attempt('a flow naming a group',
    `UPDATE flows SET ezt_group = 'Antibiotics' WHERE id = $1`, [flow], `UPDATE flows SET ezt_group = NULL WHERE id = $1`,
    /1 flow\(s\) name a group/);
  await attempt('a missed-call settings row that is not antibiotics\' words',
    `UPDATE settings SET value = value || ' (edited)' WHERE key = 'message_missed_call' AND $1::int IS NOT NULL`, [1],
    `UPDATE settings SET value = replace(value, ' (edited)', '') WHERE key = 'message_missed_call' AND $1::int IS NOT NULL`,
    /message_missed_call is not antibiotics' missed-call text/);
  await attempt('a script line that is not its bucket\'s',
    `UPDATE call_scripts SET busy_body = busy_body || ' (edited)' WHERE key = 'antibiotics' AND $1::int IS NOT NULL`, [1],
    `UPDATE call_scripts SET busy_body = replace(busy_body, ' (edited)', '') WHERE key = 'antibiotics' AND $1::int IS NOT NULL`,
    /1 script\(s\) whose lines are not their bucket's - they would be lost: antibiotics/);

  const before = {
    leads: await rowsOf('leads'),
    conversations: await rowsOf('conversations'),
    calls: await rowsOf('calls'),
    buckets: await rowsOf('buckets'),
    scripts: await rowsOf('call_scripts'),
    flows: await rowsOf('flows'),
    arrivals: await rowsOf('bucket_arrivals'),
    settings: (await pool.query(`SELECT key, value FROM settings WHERE key NOT IN ('message_missed_call', 'ai_agent') ORDER BY key`)).rows,
  };

  console.log('\n045');
  check('applied', migrateTo('045'), 'applied 1 migration(s) up to 045');

  check('the lead columns gone', (await Promise.all(LEAD_COLUMNS.map((c) => hasColumn('leads', c)))).some(Boolean), false);
  check('flows.ezt_group gone', await hasColumn('flows', 'ezt_group'), false);
  check('the script\'s copy of the nine lines gone', (await Promise.all(SCRIPT_COLUMNS.map((c) => hasColumn('call_scripts', c)))).some(Boolean), false);
  check('the old index gone', (await pool.query(`SELECT to_regclass('public.idx_leads_received') AS i`)).rows[0].i, null);
  check('the bridge gone, trigger and function',
    (await pool.query(`SELECT (SELECT count(*) FROM pg_trigger WHERE tgname = 'calls_conversation_bridge')::int AS t, (SELECT count(*) FROM pg_proc WHERE proname = 'calls_conversation_bridge')::int AS f`)).rows[0],
    { t: 0, f: 0 });
  check('the two old settings rows gone - ai_agent though it said on', (await pool.query(`SELECT key FROM settings WHERE key IN ('message_missed_call', 'ai_agent')`)).rows, []);
  check('every other setting as it was', (await pool.query(`SELECT key, value FROM settings ORDER BY key`)).rows, before.settings);

  const arrivalOf = async (leadId: number) =>
    (
      await pool.query(
        `SELECT bucket_id, arrived_at, ezt_added_at, source, result, conversation_id FROM bucket_arrivals WHERE lead_id = $1 ORDER BY id`,
        [leadId]
      )
    ).rows.map((a) => ({ ...a, arrived_at: a.arrived_at.toISOString(), ezt_added_at: a.ezt_added_at?.toISOString() ?? null }));
  check('the lead with no arrival got one by 028\'s rule: its bucket, received when EZ Texting made it, its source, started, its conversation',
    await arrivalOf(gap), [{ bucket_id: bucket, arrived_at: T2, ezt_added_at: T2, source: 'WebInterface', result: 'started', conversation_id: gapConversation }]);
  check('every arrival from before as it was', asBefore(before.arrivals, await rowsOf('bucket_arrivals')), before.arrivals);
  check('the bare lead: still no arrival', await arrivalOf(bare), []);

  check('Seri\'s call names antibiotics\' pack', (await pool.query(`SELECT ai_knowledge_key FROM calls WHERE id = $1`, [seriCall])).rows[0].ai_knowledge_key, 'antibiotics');
  const refused = await pool
    .query(`UPDATE calls SET ai_knowledge_key = NULL WHERE id = $1`, [seriCall])
    .then(() => 'allowed', (e: Error) => e.message);
  check('and one she took must name one from here', /calls_ai_started_with_key/.test(refused), true);

  check('every lead as it was, apart from the columns that went', asBefore(without(before.leads, LEAD_COLUMNS), await rowsOf('leads')), without(before.leads, LEAD_COLUMNS));
  check('every flow as it was, apart from its group', asBefore(without(before.flows, ['ezt_group']), await rowsOf('flows')), without(before.flows, ['ezt_group']));
  check('every script as it was, apart from its copy of the lines', asBefore(without(before.scripts, SCRIPT_COLUMNS), await rowsOf('call_scripts')), without(before.scripts, SCRIPT_COLUMNS));
  check('every conversation as it was', asBefore(before.conversations, await rowsOf('conversations')), before.conversations);
  check('every bucket as it was', asBefore(before.buckets, await rowsOf('buckets')), before.buckets);
  check('every call as it was, apart from the key it was given',
    asBefore(without(before.calls, ['ai_knowledge_key']), await rowsOf('calls')), without(before.calls, ['ai_knowledge_key']));

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
