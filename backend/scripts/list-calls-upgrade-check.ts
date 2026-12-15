/**
 * Proves migration 048 (C02) over a database in 047's shape, as production will
 * hold it: calls of every direction - an agent's, one we received and missed,
 * one we received and answered, Seri's robot call and one Twilio never placed -
 * and 048 applied over them changes no row, adds its columns empty, and leaves
 * the code before it working: an automated call with a lead and a conversation
 * still goes in, one with a lead and no conversation is still refused. The
 * pattern: docs/TESTING.md, "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh list-calls-upgrade-check
 */
import { check, failureCount, refusedBy, verdict } from './check';
import { asBefore, hasColumn, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const one = async (sql: string, values: unknown[] = []): Promise<number> => (await pool.query(sql, values)).rows[0].id;

async function main() {
  await refuseUnlessEmpty();

  console.log('to 047');
  check('migrated to 047, and stopped there', migrateTo('047'), 'applied 47 migration(s) up to 047');
  check('048 has not run: a call names no list customer', await hasColumn('calls', 'list_customer_id'), false);

  const agent = await one(`INSERT INTO users (email, password_hash, name, role) VALUES ('agent@example.com', 'x', 'Agent', 'agent') RETURNING id`);
  const flow = await one(`SELECT f.id FROM flows f JOIN buckets b ON b.id = f.bucket_id WHERE b.key = 'antibiotics' AND f.is_active`);
  const lead = (phone: string) => one(`INSERT INTO leads (phone, first_name) VALUES ($1, 'Test') RETURNING id`, [phone]);
  const conversation = (leadId: number) =>
    one(`INSERT INTO conversations (lead_id, flow_id, status, step) VALUES ($1, $2, 'open', 10) RETURNING id`, [leadId, flow]);

  const called = await lead('+15555550311');
  await conversation(called);
  const robot = await lead('+15555550312');
  const robotConversation = await conversation(robot);
  const unplaced = await lead('+15555550313');
  const unplacedConversation = await conversation(unplaced);
  const later = await lead('+15555550314');
  const laterConversation = await conversation(later);
  const bare = await lead('+15555550315');

  // An agent's call; a call we received and missed, and one answered; Seri's
  // robot call, transferred and taken; one Twilio never placed.
  await pool.query(
    `INSERT INTO calls (lead_id, agent_id, direction, twilio_call_sid, outcome, duration_sec, started_at, ended_at)
     VALUES ($1, $2, 'outbound', 'CA-OUT', 'answered', 42, now() - interval '3 hours', now() - interval '179 minutes')`,
    [called, agent]
  );
  await pool.query(
    `INSERT INTO calls (lead_id, agent_id, direction, twilio_call_sid, outcome, duration_sec, started_at, ended_at)
     VALUES ($1, $2, 'inbound', 'CA-IN-MISSED', 'missed', 0, now() - interval '2 hours', now() - interval '2 hours')`,
    [called, agent]
  );
  await pool.query(
    `INSERT INTO calls (lead_id, agent_id, direction, twilio_call_sid, outcome, duration_sec, started_at, ended_at)
     VALUES ($1, $2, 'inbound', 'CA-IN', 'answered', 90, now() - interval '1 hour', now() - interval '58 minutes')`,
    [called, agent]
  );
  await pool.query(
    `INSERT INTO calls (lead_id, agent_id, direction, twilio_call_sid, conversation_id, answered_by, script_result, outcome,
                        ai_started_at, ai_knowledge_version, ai_knowledge_key, ai_ended_with, started_at, ended_at, held_at)
     VALUES ($1, $2, 'automated', 'CA-SERI', $3, 'human', 'transferred', 'answered', now() - interval '50 minutes', 'v1',
             'antibiotics', 'transfer_to_agent', now() - interval '50 minutes', now() - interval '45 minutes', now() - interval '48 minutes')`,
    [robot, agent, robotConversation]
  );
  await pool.query(
    `INSERT INTO calls (lead_id, direction, conversation_id, script_result, outcome, duration_sec, started_at, ended_at)
     VALUES ($1, 'automated', $2, 'not_placed', 'failed', 0, now() - interval '30 minutes', now() - interval '30 minutes')`,
    [unplaced, unplacedConversation]
  );
  const before = await rowsOf('calls');
  const offersBefore = await rowsOf('call_offers');

  console.log('\n048');
  check('applied', migrateTo('048'), 'applied 1 migration(s) up to 048');
  check('every call as it was', asBefore(before, await rowsOf('calls')), before);
  check(
    'its new columns empty on every one',
    (await pool.query(`SELECT count(*)::int AS n FROM calls WHERE list_customer_id IS NOT NULL OR key_pressed IS NOT NULL OR pressed_at IS NOT NULL OR try_settled_at IS NOT NULL`)).rows[0].n,
    0
  );
  check('the hold line\'s offers as they were', await rowsOf('call_offers'), offersBefore);

  console.log('\nthe code before it, still running');
  check(
    'an automated call with a lead and its conversation still goes in',
    await refusedBy(() =>
      pool.query(`INSERT INTO calls (lead_id, direction, conversation_id, started_at) VALUES ($1, 'automated', $2, now())`, [later, laterConversation])
    ),
    'allowed'
  );
  check(
    'one with a lead and no conversation is still refused',
    await refusedBy(() => pool.query(`INSERT INTO calls (lead_id, direction, started_at) VALUES ($1, 'automated', now())`, [bare])),
    'calls_automated_has_source'
  );
  check(
    'an agent\'s call still goes in',
    await refusedBy(() => pool.query(`INSERT INTO calls (lead_id, agent_id, twilio_call_sid, started_at) VALUES ($1, $2, 'CA-OUT-2', now())`, [bare, agent])),
    'allowed'
  );
  check(
    'and one we received',
    await refusedBy(() => pool.query(`INSERT INTO calls (lead_id, direction, twilio_call_sid, started_at) VALUES ($1, 'inbound', 'CA-IN-2', now())`, [bare])),
    'allowed'
  );

  // Every later migration over these rows too, so one that cannot run over them fails here.
  migrateTo();

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
