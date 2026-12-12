/**
 * Proves migration 030 (B15) over calls in 029's shape: every automated call gets
 * the conversation it was placed for - its lead's newest started at or before
 * it - agent and incoming calls none, and nothing else changes; the migration
 * stops, changing nothing, on an automated call older than every conversation of
 * its lead; and the code from before 030, still running while it deploys, writes
 * calls that keep every rule. Then 031 (B17) over the same rows: one robot call
 * per lead gone, one per conversation kept. The pattern: docs/TESTING.md,
 * "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh calls-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const id = async (sql: string, values: unknown[] = []): Promise<number> =>
  (await pool.query<{ id: number }>(sql, values)).rows[0].id;

/** The error a statement fails with, or '' when it does not. */
async function refusal(sql: string, values: unknown[] = []): Promise<string> {
  try {
    await pool.query(sql, values);
    return '';
  } catch (err) {
    return (err as Error).message;
  }
}

async function main() {
  await refuseUnlessEmpty();

  console.log('to 029');
  check('migrated to 029, and stopped there', migrateTo('029'), 'applied 29 migration(s) up to 029');

  // 029's shape, by hand: a call is its lead and nothing more.
  const nora = await id(`INSERT INTO users (email, password_hash, name, role) VALUES ('nora@example.com', 'x', 'Nora', 'agent') RETURNING id`);
  const lead = (first: string, phone: string) =>
    id(`INSERT INTO leads (phone, first_name, source) VALUES ($1, $2, 'API') RETURNING id`, [phone, first]);
  const conversation = (leadId: number, status: string, daysAgo: number) =>
    id(
      `INSERT INTO conversations (lead_id, status, step, score, tier, flow_id, created_at)
       VALUES ($1, $2, NULL, 0, NULL, (SELECT id FROM flows WHERE key = 'antibiotics'), now() - ($3 || ' days')::interval) RETURNING id`,
      [leadId, status, String(daysAgo)]
    );
  /** The code before 030 placing a robot call, `daysAgo`, ended as `result`. */
  const robotCall = (leadId: number, daysAgo: number, result: string) =>
    id(
      `INSERT INTO calls (lead_id, direction, script_result, outcome, started_at, ended_at, created_at)
       VALUES ($1, 'automated', $2, CASE WHEN $2 = 'not_placed' THEN 'failed' ELSE 'answered' END,
               now() - ($3 || ' days')::interval, now() - ($3 || ' days')::interval + interval '1 minute', now() - ($3 || ' days')::interval)
       RETURNING id`,
      [leadId, result, String(daysAgo)]
    );

  // One conversation: its robot call, an agent's call and the lead ringing us.
  const maya = await lead('Maya', '+15555550201');
  const mayaConversation = await conversation(maya, 'completed', 10);
  const mayaRobot = await robotCall(maya, 9, 'transferred');
  const agentCall = await id(
    `INSERT INTO calls (lead_id, agent_id, direction, outcome, started_at, ended_at) VALUES ($1, $2, 'outbound', 'answered', now() - interval '8 days', now() - interval '8 days') RETURNING id`,
    [maya, nora]
  );
  const incoming = await id(
    `INSERT INTO calls (lead_id, direction, outcome, started_at, ended_at) VALUES ($1, 'inbound', 'missed', now() - interval '7 days', now() - interval '7 days') RETURNING id`,
    [maya]
  );

  // Two conversations: a call Twilio never placed in the first, the robot's call
  // in the second - each gets the one it was placed in.
  const dana = await lead('Dana', '+15555550202');
  const danaFirst = await conversation(dana, 'completed', 30);
  const danaNotPlaced = await robotCall(dana, 20, 'not_placed');
  const danaSecond = await conversation(dana, 'open', 5);
  const danaRobot = await robotCall(dana, 4, 'unanswered');

  // Two begun at the same moment: the higher id is the newer, as newestConversation says.
  const leo = await lead('Leo', '+15555550203');
  const tiedLow = await conversation(leo, 'expired', 3);
  const tiedHigh = await id(
    `INSERT INTO conversations (lead_id, status, step, score, tier, flow_id, created_at)
     SELECT lead_id, 'completed', NULL, 0, NULL, flow_id, created_at FROM conversations WHERE id = $1 RETURNING id`,
    [tiedLow]
  );
  const leoRobot = await robotCall(leo, 1, 'not_interested');

  console.log('\nan automated call older than every conversation of its lead');
  const odd = await lead('Odd', '+15555550204');
  const oddCall = await robotCall(odd, 10, 'unanswered');
  await conversation(odd, 'open', 2);
  let stopped = '';
  try {
    migrateTo('030');
  } catch (err) {
    stopped = (err as Error).message;
  }
  check('030 stops', /1 automated call\(s\) found no conversation of their lead started at or before them/.test(stopped), true);
  check('and changes nothing: 030 is not recorded, the column is not there',
    (await pool.query(
      `SELECT (SELECT count(*)::int FROM schema_migrations WHERE name LIKE '030_%') AS recorded,
              (SELECT count(*)::int FROM information_schema.columns WHERE table_name = 'calls' AND column_name = 'conversation_id') AS columns`
    )).rows[0],
    { recorded: 0, columns: 0 });
  // The seed's own odd row goes; the rest is what a real database holds.
  await pool.query(`DELETE FROM calls WHERE id = $1`, [oddCall]);

  const before = await rowsOf('calls');

  console.log('\n030, over the rest');
  check('030 applied', migrateTo('030'), 'applied 1 migration(s) up to 030');
  const after = await rowsOf('calls');
  check('every call as it was', asBefore(before, after), before);
  const conversationOf = Object.fromEntries(after.map((r) => [r.id as number, r.conversation_id]));
  check('one conversation: the robot\'s call has it', conversationOf[mayaRobot], mayaConversation);
  check('an agent\'s call and an incoming call: none - a call to or from a person is about the person',
    [conversationOf[agentCall], conversationOf[incoming]], [null, null]);
  check('two conversations: each call the one it was placed in, a call never placed too',
    [conversationOf[danaNotPlaced], conversationOf[danaRobot]], [danaFirst, danaSecond]);
  check('two begun at the same moment: the higher id', conversationOf[leoRobot], Math.max(tiedLow, tiedHigh));

  console.log('\nthe code before 030, still running while it deploys');
  // Its insert names no conversation: the bridge gives it the lead's newest, and
  // every rule holds.
  const sam = await lead('Sam', '+15555550205');
  await conversation(sam, 'completed', 40);
  const samOpen = await conversation(sam, 'open', 1);
  const oldCodeCall = await id(`INSERT INTO calls (lead_id, direction, started_at) VALUES ($1, 'automated', now()) RETURNING id`, [sam]);
  check('its robot call goes ahead, for the lead\'s newest conversation',
    (await pool.query(`SELECT conversation_id FROM calls WHERE id = $1`, [oldCodeCall])).rows[0].conversation_id, samOpen);
  check('a second for the same lead is still refused',
    /calls_one_automated_per_(lead|conversation)/.test(await refusal(`INSERT INTO calls (lead_id, direction, started_at) VALUES ($1, 'automated', now())`, [sam])), true);
  const bare = await lead('Bare', '+15555550206');
  check('a lead with no conversation: refused, named',
    /calls_automated_has_conversation/.test(await refusal(`INSERT INTO calls (lead_id, direction, started_at) VALUES ($1, 'automated', now())`, [bare])), true);
  check('its agent\'s calls need none, as before',
    (await refusal(`INSERT INTO calls (lead_id, agent_id, direction, started_at) VALUES ($1, $2, 'outbound', now())`, [bare, nora])), '');

  console.log('\nthe rest, over the same rows');
  // To 044: these rows hold a lead with a source and no conversation, which production never had and 045 (B13)
  // rightly refuses to drop - 045 proves itself in remove-moved-upgrade-check.
  migrateTo('044');
  check('every call still names its conversation', (await rowsOf('calls')).filter((r) => before.some((b) => b.id === r.id)).map((r) => r.conversation_id),
    after.map((r) => r.conversation_id));

  // 031 (B17): Sam's earlier conversation was never called; the old code's call
  // above was for the newest.
  check('031: one robot call per lead is gone, one per conversation stays',
    (await pool.query(`SELECT indexname FROM pg_indexes WHERE indexname LIKE 'calls_one_automated%' ORDER BY 1`)).rows.map((r) => r.indexname),
    ['calls_one_automated_per_conversation']);
  const samFirst = await id(`SELECT id FROM conversations WHERE lead_id = $1 AND status = 'completed'`, [sam]);
  check('a call for a lead\'s other conversation: accepted - the person\'s second',
    await refusal(`INSERT INTO calls (lead_id, conversation_id, direction, started_at) VALUES ($1, $2, 'automated', now())`, [sam, samFirst]), '');
  check('a second for the newest: still refused',
    /calls_one_automated_per_conversation/.test(await refusal(`INSERT INTO calls (lead_id, conversation_id, direction, started_at) VALUES ($1, $2, 'automated', now())`, [sam, samOpen])), true);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
