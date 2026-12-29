/**
 * Proves migration 022 against a real Postgres - Phase 7, A08,
 * docs/AI-AGENT.md sections 4 and 9 - the relay's SQL on it (A10, A11), and
 * whether an answered call goes to her (A13), carrying out how her part ended
 * (A14), the call backs she books (A15), her fallbacks pausing the robot
 * (A17), and the voicemail verdict while she talks (A18).
 *
 * Seri's columns on a call, the turns of her conversation, and the call backs
 * she books are kept by the database's own checks and triggers, which the
 * jest tests cannot see. This tries every one of them for real: what must be
 * allowed, and what must be refused.
 *
 * It writes rows, so it refuses to run against a database that holds any.
 * Run through scripts/live-checks.sh:
 *
 *   scripts/live-checks.sh ai-agent
 */
import { check, eventually, failureCount, refusedBy, rolledBack, verdict } from './check';
import { newestConversationOf } from './robot-call';
import { seedBucket, seedCallList, seedLead, seedListCall, seedListCallBeside, seedListCustomer } from './seed';
import { welcomeGreeting } from '../src/ai/instructions';
import { loadCallLines } from '../src/db/call-script';
import { DROPPED_CALLBACK_NOTE } from '../src/ai/after';
import { seriGreeting } from '../src/ai/answer';
import { fallbackStreak, seriReadiness } from '../src/ai/health';
import { endAiCall, pgRelayStore, recordedHandoff, resumeAiCall, saveHeard, saveTurn, startAiCall, startComeback, verdictState, whoIsThere } from '../src/ai/relay-store';
import { seriBucketIds } from '../src/ai/settings';
import { actOnVerdict, keepCallResult, transferContext } from '../src/db/auto-calls';
import { callCallsOnSql, callPackKeySql, switchCalls } from '../src/db/buckets';
import { recordAnsweredBy } from '../src/db/calls';
import { getLeadDetail } from '../src/db/lead-detail';
import { workedSinceSql } from '../src/db/lead-state';
import { listQueue } from '../src/db/queue';
import { getTimeline } from '../src/db/timeline';
import { pool } from '../src/db/pool';


/** 'allowed', or the name of the check, trigger or rule that refused it. */
const attempt = (sql: string, values: unknown[] = []): Promise<string> => refusedBy(() => pool.query(sql, values));

async function refuseIfNotEmpty(): Promise<void> {
  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM leads)::int AS leads, (SELECT count(*) FROM users)::int AS users`
  );
  if (rows[0].leads > 0 || rows[0].users > 0) {
    console.error('Refusing to run: this database already holds rows. Use a scratch database.');
    process.exit(1);
  }
}

let phones = 0;
/**
 * A lead with an open conversation - in antibiotics, started at its first
 * question; or, in the bucket given, written as a row: a check's bucket has no
 * questions to start at (`seedBucket`).
 */
async function makeLead(bucket?: number): Promise<number> {
  phones++;
  const phone = `+1555000${String(phones).padStart(4, '0')}`;
  const conversation = bucket === undefined ? ({ start: 'open' } as const) : ({ status: 'open', step: 10 } as const);
  return (await seedLead(pool, { phone, bucket, conversation })).leadId;
}

async function makeCall(leadId: number, direction: 'automated' | 'outbound' | 'inbound', agentId: number | null = null): Promise<number> {
  const { rows } = await pool.query(
    `INSERT INTO calls (lead_id, agent_id, direction, twilio_call_sid, conversation_id)
     VALUES ($1, $2, $3, $4, CASE WHEN $3 = 'automated' THEN ${newestConversationOf('$1::int')} END) RETURNING id`,
    [leadId, agentId, direction, `CA-check-${leadId}-${direction}`]
  );
  return rows[0].id;
}

async function main(): Promise<void> {
  await refuseIfNotEmpty();
  const { rows: users } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ('maya@example.com', 'x', 'Maya', 'agent') RETURNING id`
  );
  const maya = users[0].id;

  // Antibiotics' calls switch - hers too since B58 - the only bucket until a check makes another.
  const antibiotics: number = (await pool.query(`SELECT id FROM buckets WHERE key = 'antibiotics'`)).rows[0].id;

  console.log('\nthe switch');
  {
    const { rows } = await pool.query(`SELECT calls_on FROM buckets WHERE id = $1`, [antibiotics]);
    check('starts off: 044 joined it with her switch, off there - none of its leads is called (B54, B58)', rows[0].calls_on, false);
  }

  console.log('\nSeri\'s part of a call');
  {
    const lead = await makeLead();
    const call = await makeCall(lead, 'automated');
    const agentLead = await makeLead();
    const agentCall = await makeCall(agentLead, 'outbound', maya);
    const set = (id: number, sql: string, values: unknown[] = []) =>
      attempt(`UPDATE calls SET ${sql} WHERE id = $1`, [id, ...values]);

    check('a robot call never taken by Seri reads as before', (await pool.query(
      `SELECT ai_started_at, ai_knowledge_version, ai_ended_with FROM calls WHERE id = $1`, [call]
    )).rows[0], { ai_started_at: null, ai_knowledge_version: null, ai_ended_with: null });
    check('started without the knowledge version: refused', await set(call, `ai_started_at = now(), ai_knowledge_key = 'antibiotics'`), 'calls_ai_started_with_version');
    check('ended before she started: refused', await set(call, `ai_ended_with = 'end_call'`), 'calls_ai_ended_after_start');
    check('started, with the version and the pack', await set(call, `ai_started_at = now(), ai_knowledge_version = $2, ai_knowledge_key = 'antibiotics'`, ['approved-2026-11-11']), 'allowed');
    for (const action of ['transfer_to_agent', 'book_callback', 'send_link', 'opt_out', 'end_call', 'fallback']) {
      check(`ended with ${action}`, await set(call, `ai_ended_with = $2`, [action]), 'allowed');
    }
    check('ended with anything else: refused', await set(call, `ai_ended_with = 'maybe'`), 'calls_ai_ended_with_check');
    check('on an agent\'s own call: refused', await set(agentCall, `ai_started_at = now(), ai_knowledge_version = 'v'`), 'calls_ai_on_automated_or_inbound');
    // Her pack's key (B36): only on a call she took, and required on every one since B13 (045).
    const neverHers = await makeCall(await makeLead(), 'automated');
    check('a pack key on a call she never took: refused', await set(neverHers, `ai_knowledge_key = 'antibiotics'`), 'calls_ai_started_with_key');
    check('taken with no key: refused (B13)', await set(neverHers, `ai_started_at = now(), ai_knowledge_version = 'v'`), 'calls_ai_started_with_key');
    check('started with the key and the version', await set(neverHers, `ai_started_at = now(), ai_knowledge_version = 'v', ai_knowledge_key = 'antibiotics'`), 'allowed');
    check('her new result, callback_booked, on a robot call', await set(call, `script_result = 'callback_booked'`), 'allowed');
    check('every earlier result still allowed', await set(call, `script_result = 'not_placed'`), 'allowed');
    check('a result that is not one: refused', await set(call, `script_result = 'maybe'`), 'calls_script_result_check');
    check('a result on an agent\'s call: still refused', await set(agentCall, `script_result = 'callback_booked'`), 'calls_script_result_automated_or_seri');
  }

  console.log('\nthe turns of her conversation');
  {
    const lead = await makeLead();
    const call = await makeCall(lead, 'automated');
    const turn = (who: string, text: string, latency: number | null = null) =>
      attempt(`INSERT INTO call_ai_turns (call_id, who, text, latency_ms) VALUES ($1, $2, $3, $4)`, [call, who, text, latency]);

    check('the lead', await turn('lead', 'Who is this?'), 'allowed');
    check('Seri, with how long she took to start', await turn('seri', 'This is Seri from eDrugstore.', 640), 'allowed');
    check('her action, and the relay\'s own note', [await turn('action', 'end_call'), await turn('system', 'fallback')], ['allowed', 'allowed']);
    check('anyone else: refused', await turn('agent', 'Hello'), 'call_ai_turns_who_check');
    check('a time to start on the lead\'s turn: refused', await turn('lead', 'Yes', 300), 'call_ai_turns_check');
    check('a negative time: refused', await turn('seri', 'Sure.', -1), 'call_ai_turns_latency_ms_check');
    check('kept in order', (await pool.query(`SELECT who FROM call_ai_turns WHERE call_id = $1 ORDER BY id`, [call])).rows.map((r) => r.who), [
      'lead',
      'seri',
      'action',
      'system',
    ]);
    check('a turn cannot be changed', await attempt(`UPDATE call_ai_turns SET text = 'x'`), 'call_ai_turns is add-only: rows cannot be changed or deleted');
    check('or deleted', await attempt(`DELETE FROM call_ai_turns`), 'call_ai_turns is add-only: rows cannot be changed or deleted');

    // Migration 024 (A31): the new brain's record, only on the relay's own notes.
    const withData = (who: string) =>
      attempt(`INSERT INTO call_ai_turns (call_id, who, text, data) VALUES ($1, $2, 'Record', $3)`, [call, who, JSON.stringify({ version: 1, acts: ['agrees'] })]);
    check('a record on the relay\'s own note (024)', await withData('system'), 'allowed');
    check('a record on the lead\'s or her turn: refused', [await withData('lead'), await withData('seri')], ['call_ai_turns_data_on_system', 'call_ai_turns_data_on_system']);
    check(
      'the record read back as kept',
      (await pool.query(`SELECT data FROM call_ai_turns WHERE call_id = $1 AND data IS NOT NULL`, [call])).rows.map((r) => r.data),
      // jsonb keeps its own key order.
      [{ acts: ['agrees'], version: 1 }]
    );
  }

  console.log('\nthe call backs she books');
  {
    const lead = await makeLead();
    const call = await makeCall(lead, 'automated');
    const book = (agentId: number | null, reason: string, callId: number | null) =>
      attempt(
        `INSERT INTO callbacks (lead_id, agent_id, scheduled_at, reason, booked_by_call_id) VALUES ($1, $2, now() + interval '1 day', $3, $4)`,
        [lead, agentId, reason, callId]
      );

    check('hers, open to everyone: no agent, the call it was booked on', await book(null, 'ai_booked', call), 'allowed');
    // Another call: one call back per call she booked it on (023, A15).
    check('hers, owned by the lead\'s agent', await book(maya, 'ai_booked', await makeCall(await makeLead(), 'automated')), 'allowed');
    check('an agent\'s own with no agent: still refused', await book(null, 'booked', null), 'callbacks_agent_unless_ai');
    check('a missed call\'s with no agent: still refused', await book(null, 'missed_call', null), 'callbacks_agent_unless_ai');
    check('hers without the call it was booked on: refused', await book(null, 'ai_booked', null), 'callbacks_ai_names_its_call');
    check('an agent\'s own naming a call: refused', await book(maya, 'booked', call), 'callbacks_ai_names_its_call');
    check('an agent\'s own, as before', await book(maya, 'booked', null), 'allowed');
    check('any other reason: refused', await book(maya, 'robot', null), 'callbacks_reason_check');
  }

  console.log('\nthe relay taking a call (A10)');
  {
    const lead = await makeLead();
    await pool.query(`UPDATE leads SET first_name = 'John' WHERE id = $1`, [lead]);
    const call = await makeCall(lead, 'automated');
    const sid = `CA-check-${lead}-automated`;
    const start = (callId: number, callSid = sid) => startAiCall(pool, { callId, callSid, knowledgeKey: 'antibiotics', knowledgeVersion: 'approved-test' });
    const started = (callId: number) =>
      pool
        .query(`SELECT ai_started_at IS NOT NULL AS started, ai_knowledge_key AS key, ai_knowledge_version AS version FROM calls WHERE id = $1`, [callId])
        .then((r) => r.rows[0]);
    const records = (callId: number) =>
      pool
        .query(`SELECT actor_id, lead_id, detail FROM activity_log WHERE action = 'ai_agent.started' AND (detail->>'callId')::int = $1`, [callId])
        .then((r) => r.rows);

    const { rows: phoneRows } = await pool.query(`SELECT phone FROM leads WHERE id = $1`, [lead]);
    check('started: the call, and the lead she is talking to', await start(call), {
      ok: true,
      call: { callId: call, leadId: lead, listCustomerId: null, direction: 'automated', firstName: 'John', lastName: null, email: null, phone: phoneRows[0].phone, calledAt: null },
    });
    check('the row marked, with the pack and its version (B36)', await started(call), { started: true, key: 'antibiotics', version: 'approved-test' });
    check('recorded, by the system, with the call, the pack and its version', await records(call), [
      { actor_id: null, lead_id: lead, detail: { callId: call, knowledgeKey: 'antibiotics', knowledgeVersion: 'approved-test' } },
    ]);
    check('a second connection for the call: refused', await start(call), { ok: false, reason: 'already_started' });
    check('and recorded once', (await records(call)).length, 1);

    const other = await makeCall(await makeLead(), 'automated');
    check('another Twilio call naming this row: refused', await start(other, 'CA-someone-else'), { ok: false, reason: 'other_call' });
    check('and the row left alone', await started(other), { started: false, key: null, version: null });
    check('nothing recorded for a refusal', (await records(other)).length, 0);

    const agentLead = await makeLead();
    const agentCall = await makeCall(agentLead, 'outbound', maya);
    check('an agent\'s own call: refused', await start(agentCall, `CA-check-${agentLead}-outbound`), { ok: false, reason: 'not_automated' });
    check('no such call: refused', await start(999999), { ok: false, reason: 'no_such_call' });

    const endedLead = await makeLead();
    const ended = await makeCall(endedLead, 'automated');
    await pool.query(`UPDATE calls SET ended_at = now(), outcome = 'completed' WHERE id = $1`, [ended]);
    check('a call already over: refused', await start(ended, `CA-check-${endedLead}-automated`), { ok: false, reason: 'over' });
    const resultLead = await makeLead();
    const withResult = await makeCall(resultLead, 'automated');
    await pool.query(`UPDATE calls SET script_result = 'voicemail_left' WHERE id = $1`, [withResult]);
    check('a call with a result already: refused', await start(withResult, `CA-check-${resultLead}-automated`), {
      ok: false,
      reason: 'over',
    });

    const raceLead = await makeLead();
    const race = await makeCall(raceLead, 'automated');
    const both = await Promise.all([start(race, `CA-check-${raceLead}-automated`), start(race, `CA-check-${raceLead}-automated`)]);
    check('two connections at once: one starts her', both.filter((r) => r.ok).length, 1);
    check('the other refused as already hers', both.filter((r) => !r.ok).map((r) => (r as { reason: string }).reason), ['already_started']);
    check('recorded once', (await records(race)).length, 1);

    await saveTurn(pool, { callId: call, who: 'seri', text: 'Hi, is this John?' });
    await saveTurn(pool, { callId: call, who: 'lead', text: 'Who is this?' });
    await saveTurn(pool, { callId: call, who: 'seri', text: 'Thanks.', latencyMs: 12 });
    await saveTurn(pool, { callId: call, who: 'system', text: 'Cut off. Heard: "Thanks"' });
    check(
      'turns kept in the order said, the time only on hers',
      (await pool.query(`SELECT who, text, latency_ms FROM call_ai_turns WHERE call_id = $1 ORDER BY id`, [call])).rows,
      [
        { who: 'seri', text: 'Hi, is this John?', latency_ms: null },
        { who: 'lead', text: 'Who is this?', latency_ms: null },
        { who: 'seri', text: 'Thanks.', latency_ms: 12 },
        { who: 'system', text: 'Cut off. Heard: "Thanks"', latency_ms: null },
      ]
    );
    check(
      'a time on the lead\'s turn: refused by the database',
      await saveTurn(pool, { callId: call, who: 'lead', text: 'Yes', latencyMs: 5 }).then(
        () => 'allowed',
        (err: { constraint?: string }) => err.constraint ?? 'refused'
      ),
      'call_ai_turns_check'
    );
  }

  console.log('\nSeri on any call: a call to us, a list customer\'s (F09)');
  {
    const start = (callId: number, callSid: string) => startAiCall(pool, { callId, callSid, knowledgeKey: 'antibiotics', knowledgeVersion: 'approved-test' });
    const bucketOf = async (callId: number) =>
      (await pool.query(`SELECT ${callPackKeySql('$1::int')} AS pack, ${callCallsOnSql('$1::int')} AS calls_on`, [callId])).rows[0];

    // A lead calling us: theirs only once handed to her.
    const caller = await makeLead();
    await pool.query(`UPDATE leads SET first_name = 'Ivy', last_name = 'Reed', email = 'ivy@example.com' WHERE id = $1`, [caller]);
    const toUs = await makeCall(caller, 'inbound');
    check('a call to us not handed to her: refused', await start(toUs, `CA-check-${caller}-inbound`), { ok: false, reason: 'not_automated' });
    await pool.query(`UPDATE calls SET seri_ready_at = now() WHERE id = $1`, [toUs]);
    const phone = (await pool.query(`SELECT phone FROM leads WHERE id = $1`, [caller])).rows[0].phone;
    check('handed to her: started, the lead and all we hold of them', await start(toUs, `CA-check-${caller}-inbound`), {
      ok: true,
      call: { callId: toUs, leadId: caller, listCustomerId: null, direction: 'inbound', firstName: 'Ivy', lastName: 'Reed', email: 'ivy@example.com', phone, calledAt: null },
    });
    const callsOn = (await pool.query(`SELECT calls_on FROM buckets WHERE id = $1`, [antibiotics])).rows[0].calls_on;
    check('its bucket - the lead\'s newest conversation\'s: the pack, the switch', await bucketOf(toUs), { pack: 'antibiotics', calls_on: callsOn });
    check('its lines found', (await loadCallLines(pool, toUs)) !== null, true);
    check('picked back up as a call to us', (await resumeAiCall(pool, { callId: toUs, callSid: `CA-check-${caller}-inbound`, attempt: 1 })).ok, true);

    // A list customer's call: the list's bucket; their newest email, the file's under it.
    const listRep = (await pool.query(`SELECT id FROM users WHERE email = 'maya@example.com'`)).rows[0].id;
    const list = await seedCallList(pool, { state: 'calling', createdBy: listRep });
    const customer = await seedListCustomer(pool, list, { phone: '+15550007701', firstName: 'Cal', email: 'old@example.com' });
    await pool.query(`INSERT INTO list_customer_details (list_customer_id, source, user_id, phone, email) VALUES ($1, 'rep', $2, '+15550007701', 'new@example.com')`, [customer, listRep]);
    const listCall = await seedListCall(pool, customer, { callSid: 'CA-F09-LIST' });
    check('a list customer\'s call: started, the customer and their newest email', await start(listCall, 'CA-F09-LIST'), {
      ok: true,
      call: { callId: listCall, leadId: null, listCustomerId: customer, direction: 'automated', firstName: 'Cal', lastName: null, email: 'new@example.com', phone: '+15550007701', calledAt: null },
    });
    check(
      'recorded naming the customer',
      (await pool.query(`SELECT lead_id, list_customer_id FROM activity_log WHERE action = 'ai_agent.started' AND (detail->>'callId')::int = $1`, [listCall])).rows,
      [{ lead_id: null, list_customer_id: customer }]
    );
    check('its bucket - the list\'s', await bucketOf(listCall), { pack: 'antibiotics', calls_on: callsOn });
    check(
      'its greeting by the customer\'s name, the bucket\'s calls on',
      await rolledBack(pool, async (_tried, client) => {
        await client.query(`UPDATE buckets SET calls_on = true WHERE id = $1`, [antibiotics]);
        return seriGreeting(client, listCall, 'sk-test');
      }),
      welcomeGreeting('Cal')
    );

    // Three fallbacks on calls to us hold her back for the bucket - rolled back, so the streaks below start clean.
    await rolledBack(pool, async (_tried, client) => {
      for (let i = 0; i < 3; i++) {
        const l = await makeLead();
        await client.query(
          `INSERT INTO calls (lead_id, direction, twilio_call_sid, seri_ready_at, ai_started_at, ai_knowledge_key, ai_knowledge_version, ai_ended_with)
           VALUES ($1, 'inbound', $2, now(), now() + make_interval(secs => $3), 'antibiotics', 'v', 'fallback')`,
          [l, `CA-F09-FB-${i}`, 3600 + i]
        );
      }
      check('three fallbacks on calls to us: she is held back for the bucket', await fallbackStreak(client, 15, antibiotics), true);
    });
  }

  console.log('\nher comeback after a transfer nobody took (F10)');
  {
    const lead = await makeLead();
    const call = await makeCall(lead, 'automated');
    const sid = `CA-check-${lead}-automated`;
    const back = () => startComeback(pool, { callId: call, callSid: sid });
    check('before her first part: refused', await back(), { ok: false, reason: 'not_started' });
    await startAiCall(pool, { callId: call, callSid: sid, knowledgeKey: 'antibiotics', knowledgeVersion: 'approved-test' });
    check('her first part still going: refused', await back(), { ok: false, reason: 'not_started' });
    await saveTurn(pool, { callId: call, who: 'seri', text: 'Let me connect you.' });
    await saveTurn(pool, { callId: call, who: 'action', text: JSON.stringify({ action: 'transfer_to_agent' }) });
    await endAiCall(pool, call, { action: 'transfer_to_agent' });
    check('her first part ended with the transfer: back on the call', (await back()).ok, true);
    check('a second comeback: refused', await back(), { ok: false, reason: 'already_started' });
    check('another Twilio call naming the row: refused', await startComeback(pool, { callId: call, callSid: 'CA-other' }), { ok: false, reason: 'other_call' });
    check(
      'recorded as her comeback, with the pack she started with',
      (await pool.query(`SELECT detail FROM activity_log WHERE action = 'ai_agent.started' AND (detail->>'callId')::int = $1 ORDER BY id`, [call])).rows.map((r) => r.detail.back ?? false),
      [false, true]
    );
    check('in the comeback, her first part\'s transfer is not hers to carry out again', await recordedHandoff(pool, call), null);
    await saveTurn(pool, { callId: call, who: 'seri', text: 'Nobody could pick up. When is good?' });
    const resumed = await resumeAiCall(pool, { callId: call, callSid: sid, attempt: 1 });
    check(
      'picked back up: only the comeback\'s turns, nothing ended',
      resumed.ok && [resumed.turns.map((t) => t.text), resumed.ended],
      [['Nobody could pick up. When is good?'], null]
    );
    await saveTurn(pool, { callId: call, who: 'action', text: JSON.stringify({ action: 'end_call', reason: 'other' }) });
    check('her comeback\'s own action: recorded', await recordedHandoff(pool, call), { action: 'end_call', reason: 'other' });
    check('ended: in its own column', await endAiCall(pool, call, { action: 'end_call', reason: 'other' }), true);
    check(
      'her first part\'s ending kept as it was',
      (await pool.query(`SELECT ai_ended_with, ai_back_ended_with FROM calls WHERE id = $1`, [call])).rows[0],
      { ai_ended_with: 'transfer_to_agent', ai_back_ended_with: 'end_call' }
    );
    check(
      'ai_agent.ended for each part, the comeback\'s said so',
      (await pool.query(`SELECT detail FROM activity_log WHERE action = 'ai_agent.ended' AND (detail->>'callId')::int = $1 ORDER BY id`, [call])).rows.map((r) => [r.detail.action, r.detail.back ?? false]),
      [['transfer_to_agent', false], ['end_call', true]]
    );
    check('the comeback ended once', await endAiCall(pool, call, { action: 'end_call', reason: 'other' }), false);
  }

  console.log('\na detail she heard, kept mid-call (F13)');
  {
    const lead = await makeLead();
    const call = await makeCall(lead, 'automated');
    await saveHeard(pool, call, { field: 'first_name', value: 'Ben', confirmed: false });
    await saveHeard(pool, call, { field: 'email', value: 'ben@example.com', confirmed: false });
    await saveHeard(pool, call, { field: 'email', value: 'ben@example.com', confirmed: true });
    check(
      'each detail kept as heard, in order - a read-back confirmed as a new row',
      (await pool.query(`SELECT field, value, confirmed FROM call_details_heard WHERE call_id = $1 ORDER BY id`, [call])).rows,
      [
        { field: 'first_name', value: 'Ben', confirmed: false },
        { field: 'email', value: 'ben@example.com', confirmed: false },
        { field: 'email', value: 'ben@example.com', confirmed: true },
      ]
    );
    check('a field not hers to take: refused', await refusedBy(() => saveHeard(pool, call, { field: 'card_number' as 'email', value: '4111', confirmed: false })), 'call_details_heard_field_known');
    check('a change: refused', await refusedBy(() => pool.query(`UPDATE call_details_heard SET value = 'x' WHERE call_id = $1`, [call])), 'call_details_heard is add-only: rows cannot be changed or deleted');
    check('a delete: refused', await refusedBy(() => pool.query(`DELETE FROM call_details_heard WHERE call_id = $1`, [call])), 'call_details_heard is add-only: rows cannot be changed or deleted');
    check('her recorded ending ignores it: none', await recordedHandoff(pool, call), null);
  }

  console.log('\nhow her part ended (A11)');
  {
    const lead = await makeLead();
    const call = await makeCall(lead, 'automated');
    await startAiCall(pool, { callId: call, callSid: `CA-check-${lead}-automated`, knowledgeKey: 'antibiotics', knowledgeVersion: 'approved-test' });
    const records = () =>
      pool
        .query(`SELECT actor_id, lead_id, detail FROM activity_log WHERE action = 'ai_agent.ended' AND (detail->>'callId')::int = $1`, [call])
        .then((r) => r.rows);

    check('recorded', await endAiCall(pool, call, { action: 'end_call', reason: 'wrong_person' }), true);
    check('on the call', (await pool.query(`SELECT ai_ended_with FROM calls WHERE id = $1`, [call])).rows[0].ai_ended_with, 'end_call');
    check('in the activity log, by the system, with the reason', await records(), [
      { actor_id: null, lead_id: lead, detail: { action: 'end_call', callId: call, reason: 'wrong_person' } },
    ]);
    check('once: a second end changes nothing', await endAiCall(pool, call, { action: 'opt_out' }), false);
    check('the first stands', (await pool.query(`SELECT ai_ended_with FROM calls WHERE id = $1`, [call])).rows[0].ai_ended_with, 'end_call');
    check('and is recorded once', (await records()).length, 1);

    const neverLead = await makeLead();
    const never = await makeCall(neverLead, 'automated');
    check('a call she never took: nothing recorded', await endAiCall(pool, never, { action: 'transfer_to_agent' }), false);

    const otherLead = await makeLead();
    const other = await makeCall(otherLead, 'automated');
    await startAiCall(pool, { callId: other, callSid: `CA-check-${otherLead}-automated`, knowledgeKey: 'antibiotics', knowledgeVersion: 'approved-test' });
    await endAiCall(pool, other, { action: 'transfer_to_agent' });
    check(
      'any other action: no reason in the record',
      (await pool.query(`SELECT detail FROM activity_log WHERE action = 'ai_agent.ended' AND (detail->>'callId')::int = $1`, [other])).rows[0].detail,
      { action: 'transfer_to_agent', callId: other }
    );

    console.log('\nher part failing: the fallback (A12)');
    const failLead = await makeLead();
    const failed = await makeCall(failLead, 'automated');
    await startAiCall(pool, { callId: failed, callSid: `CA-check-${failLead}-automated`, knowledgeKey: 'antibiotics', knowledgeVersion: 'approved-test' });
    check('recorded', await endAiCall(pool, failed, { action: 'fallback', why: 'model_slow' }), true);
    check('on the call as fallback - what the robot counts (A17)', (await pool.query(`SELECT ai_ended_with FROM calls WHERE id = $1`, [failed])).rows[0].ai_ended_with, 'fallback');
    check(
      'in the activity log, with why',
      (await pool.query(`SELECT detail FROM activity_log WHERE action = 'ai_agent.ended' AND (detail->>'callId')::int = $1`, [failed])).rows[0].detail,
      { why: 'model_slow', action: 'fallback', callId: failed }
    );

    const silentLead = await makeLead();
    const silent = await makeCall(silentLead, 'automated');
    await startAiCall(pool, { callId: silent, callSid: `CA-check-${silentLead}-automated`, knowledgeKey: 'antibiotics', knowledgeVersion: 'approved-test' });
    await endAiCall(pool, silent, { action: 'end_call', reason: 'no_response' });
    check(
      'the relay\'s own ending - silence - is end_call, with its reason',
      (await pool.query(`SELECT c.ai_ended_with, a.detail FROM calls c JOIN activity_log a ON a.action = 'ai_agent.ended' AND (a.detail->>'callId')::int = c.id WHERE c.id = $1`, [silent])).rows[0],
      { ai_ended_with: 'end_call', detail: { action: 'end_call', callId: silent, reason: 'no_response' } }
    );
  }

  console.log('\npicked back up after the line dropped - a reconnect');
  {
    const lead = await makeLead();
    await pool.query(`UPDATE leads SET first_name = 'Ivy' WHERE id = $1`, [lead]);
    const call = await makeCall(lead, 'automated');
    const sid = `CA-check-${lead}-automated`;
    const resume = (callId: number, callSid = sid, attempt: number | null = 1) => resumeAiCall(pool, { callId, callSid, attempt });
    const records = (callId: number) =>
      pool
        .query(`SELECT actor_id, lead_id, detail FROM activity_log WHERE action = 'ai_agent.reconnected' AND (detail->>'callId')::int = $1 ORDER BY id`, [callId])
        .then((r) => r.rows);
    const { rows: phoneRows } = await pool.query(`SELECT phone FROM leads WHERE id = $1`, [lead]);

    check('a call she never took: not picked up - the relay takes it from her greeting', await resume(call), { ok: false, reason: 'not_started' });
    check('nothing recorded for it', (await records(call)).length, 0);

    await startAiCall(pool, { callId: call, callSid: sid, knowledgeKey: 'antibiotics', knowledgeVersion: 'approved-test' });
    const { rows: startedRows } = await pool.query(`SELECT ai_started_at FROM calls WHERE id = $1`, [call]);
    await saveTurn(pool, { callId: call, who: 'seri', text: 'Hi, is this Ivy?' });
    await saveTurn(pool, { callId: call, who: 'lead', text: 'Yes.' });
    await saveTurn(pool, { callId: call, who: 'seri', text: 'This is Seri from eDrugstore.', latencyMs: 700 });
    await saveTurn(pool, { callId: call, who: 'lead', text: 'Who?' });
    check('picked up: the call, when she took it, every turn in order, and no action yet', await resume(call), {
      ok: true,
      call: { callId: call, leadId: lead, listCustomerId: null, direction: 'automated', firstName: 'Ivy', lastName: null, email: null, phone: phoneRows[0].phone, calledAt: null },
      startedAt: startedRows[0].ai_started_at,
      turns: [
        { who: 'seri', text: 'Hi, is this Ivy?' },
        { who: 'lead', text: 'Yes.' },
        { who: 'seri', text: 'This is Seri from eDrugstore.' },
        { who: 'lead', text: 'Who?' },
      ],
      ended: null,
      knowledgeKey: 'antibiotics',
    });
    check('recorded, by the system, with the attempt', await records(call), [
      { actor_id: null, lead_id: lead, detail: { ended: false, callId: call, attempt: 1 } },
    ]);
    check('again - Twilio reconnects a call up to five times: picked up each time', (await resume(call, sid, 2)).ok, true);
    check('and each recorded', (await records(call)).map((r) => r.detail.attempt), [1, 2]);
    await resume(call, sid, null);
    check('no attempt given: recorded as null', (await records(call)).at(-1)?.detail.attempt, null);
    check('her start left as it was', (await pool.query(`SELECT ai_started_at FROM calls WHERE id = $1`, [call])).rows[0].ai_started_at, startedRows[0].ai_started_at);

    await saveTurn(pool, { callId: call, who: 'action', text: '{"action":"send_link"}' });
    const decided = await resume(call);
    check('her action already chosen: given back, to be carried out', decided.ok ? decided.ended : decided, { action: 'send_link' });
    check('recorded as ended', (await records(call)).at(-1)?.detail.ended, true);

    const endedLead = await makeLead();
    const endedCall = await makeCall(endedLead, 'automated');
    await startAiCall(pool, { callId: endedCall, callSid: `CA-check-${endedLead}-automated`, knowledgeKey: 'antibiotics', knowledgeVersion: 'approved-test' });
    await endAiCall(pool, endedCall, { action: 'transfer_to_agent' });
    const noTurn = await resume(endedCall, `CA-check-${endedLead}-automated`);
    check('her part recorded as over with no action kept: given back as a fallback', noTurn.ok ? noTurn.ended : noTurn, {
      action: 'fallback',
      why: 'ended_before_drop',
    });

    check('another Twilio call naming this row: refused', await resume(call, 'CA-someone-else'), { ok: false, reason: 'other_call' });
    const agentLead = await makeLead();
    const agentCall = await makeCall(agentLead, 'outbound', maya);
    check('an agent\'s own call: refused', await resume(agentCall, `CA-check-${agentLead}-outbound`), { ok: false, reason: 'not_automated' });
    check('no such call: refused', await resume(999999), { ok: false, reason: 'no_such_call' });
    const overLead = await makeLead();
    const over = await makeCall(overLead, 'automated');
    await startAiCall(pool, { callId: over, callSid: `CA-check-${overLead}-automated`, knowledgeKey: 'antibiotics', knowledgeVersion: 'approved-test' });
    await pool.query(`UPDATE calls SET ended_at = now(), outcome = 'completed' WHERE id = $1`, [over]);
    check('a call already over: refused', await resume(over, `CA-check-${overLead}-automated`), { ok: false, reason: 'over' });
    const resultLead = await makeLead();
    const withResult = await makeCall(resultLead, 'automated');
    await startAiCall(pool, { callId: withResult, callSid: `CA-check-${resultLead}-automated`, knowledgeKey: 'antibiotics', knowledgeVersion: 'approved-test' });
    await pool.query(`UPDATE calls SET script_result = 'link_sent' WHERE id = $1`, [withResult]);
    check('a call with a result already: refused', await resume(withResult, `CA-check-${resultLead}-automated`), { ok: false, reason: 'over' });
    check('nothing recorded for a refusal', (await records(over)).length + (await records(withResult)).length + (await records(agentCall)).length, 0);
  }

  console.log('\nwho is there, before each reply (A11)');
  {
    const lead = await makeLead();
    const call = await makeCall(lead, 'automated');
    await pool.query(`UPDATE users SET taking_calls = false, ringable_until = NULL`);
    check('nobody taking calls: nobody', await whoIsThere(pool, call), 'nobody');

    const { rows: added } = await pool.query(
      `INSERT INTO users (email, password_hash, name, role, taking_calls, ringable_until)
       VALUES ('ana@example.com', 'x', 'Ana', 'agent', true, now() + interval '2 minutes') RETURNING id`
    );
    const ana = added[0].id;
    check('someone taking calls, app open, not on a call: someone free', await whoIsThere(pool, call), 'free');

    const busyLead = await makeLead();
    await pool.query(
      `INSERT INTO calls (lead_id, agent_id, direction, twilio_call_sid, started_at) VALUES ($1, $2, 'outbound', 'CA-check-ana-busy', now())`,
      [busyLead, ana]
    );
    check('the same person on a call: someone coming - the hold line', await whoIsThere(pool, call), 'coming');

    await pool.query(`UPDATE users SET taking_calls = false WHERE id = $1`, [ana]);
    check('on a call with the switch off: nobody - never rung for a transfer', await whoIsThere(pool, call), 'nobody');
  }

  console.log('\neach call its bucket\'s pack (B40)');
  {
    const store = pgRelayStore(pool);
    // A bucket with no pack yet - as a new bucket is until its Seri is written (B49).
    const weight = await seedBucket(pool, { key: 'weightloss', name: 'Weight loss', calls: true });
    const antibioticsLead = await makeLead();
    const antibioticsCall = await makeCall(antibioticsLead, 'automated');
    const weightLead = await makeLead(weight.bucketId);
    await pool.query(`UPDATE leads SET first_name = 'Wren' WHERE id = $1`, [weightLead]);
    const weightCall = await makeCall(weightLead, 'automated');
    const agentCall = await makeCall(await makeLead(), 'outbound', maya);
    const packOf = async (callId: number) => (await store.callSettings(callId)).knowledgeKey;

    check('a call in antibiotics: its bucket\'s pack', await packOf(antibioticsCall), 'antibiotics');
    check('a call in a bucket with no pack: none', await packOf(weightCall), null);
    check('an agent\'s call: none - no robot call of a bucket\'s', await packOf(agentCall), null);
    await switchCalls(pool, antibiotics, true);
    await switchCalls(pool, weight.bucketId, true);
    check('calls on in both: the antibiotics call is hers', await seriGreeting(pool, antibioticsCall, 'sk-test'), 'Hi there!');
    check('calls on in both: the call in the bucket with no pack is not hers - a goodbye and a call back (B51, B54)', await seriGreeting(pool, weightCall, 'sk-test'), null);

    await pool.query(`UPDATE buckets SET knowledge_key = 'acme' WHERE id = $1`, [weight.bucketId]);
    check('its bucket names a pack: that one', await packOf(weightCall), 'acme');
    check('a pack this build lacks: still not hers - never another pack', await seriGreeting(pool, weightCall, 'sk-test'), null);
    await pool.query(`UPDATE buckets SET knowledge_key = 'antibiotics' WHERE id = $1`, [weight.bucketId]);
    check('a pack the build has: hers', await seriGreeting(pool, weightCall, 'sk-test'), 'Hi, is this Wren?');
    // A call to us (F14): the pack's brand, and the intake's first question - the name we hold checked; a comeback says nobody could pick up.
    const weightCallsUs = await makeCall(weightLead, 'inbound');
    check(
      'a call to us: her own greeting, the brand in it',
      await seriGreeting(pool, weightCallsUs, 'sk-test', { mode: 'intake' }),
      "Thanks for calling eDrugstore, this is Seri. Everyone's busy right now, so I'll take a few details for a call back. Am I speaking with Wren?"
    );
    // A call we placed whose yes nobody took (F31) - a list customer's 1: they did not call us.
    check(
      'a call we placed, in intake: never "Thanks for calling" - nobody could pick up, Wren still checked',
      await seriGreeting(pool, weightCall, 'sk-test', { mode: 'intake' }),
      "Sorry, nobody could pick up just now - I'll take a few details so someone can call you back. Am I speaking with Wren?"
    );
    check(
      'her comeback on it - Wren not checked again, the time asked (F23)',
      await seriGreeting(pool, weightCall, 'sk-test', { mode: 'intake', back: true }),
      "Sorry, nobody could pick up just now - I'll take a few details so someone can call you back. When would be a good time for someone to call you back?"
    );

    // A hidden number (F24): a call to us naming nobody - the first bucket's, the number asked first; hers to start.
    const nobodys = Number(
      (await pool.query(`INSERT INTO calls (direction, twilio_call_sid, started_at, seri_ready_at) VALUES ('inbound', 'CA-F24-AI', now(), now()) RETURNING id`)).rows[0].id
    );
    check(
      'a call to us naming nobody: the first bucket\'s greeting, the number asked first',
      await seriGreeting(pool, nobodys, 'sk-test', { mode: 'intake' }),
      "Thanks for calling eDrugstore, this is Seri. Everyone's busy right now, so I'll take a few details for a call back. What's the best number to reach you?"
    );
    const nobodyStarted = await store.startAiCall({ callId: nobodys, callSid: 'CA-F24-AI', knowledgeKey: 'antibiotics', knowledgeVersion: 'v' });
    check('she takes it: whom she talks to is nobody yet, no phone', nobodyStarted.ok && {
      leadId: nobodyStarted.call.leadId,
      listCustomerId: nobodyStarted.call.listCustomerId,
      phone: nobodyStarted.call.phone,
    }, { leadId: null, listCustomerId: null, phone: '' });

    // Whom the number a hidden caller gives is (F34): a lead first, else the newest list's customer - read-only.
    // Numbers a caller could have: a 555 with a real exchange (`readPhone`, as `nameHiddenCaller` reads them).
    await seedLead(pool, { phone: '+15557009100', firstName: 'Wren', email: 'wren@example.com', conversation: { start: 'open' } });
    const olderList = await seedCallList(pool, { name: 'Older', createdBy: maya });
    const newerList = await seedCallList(pool, { name: 'Newer', createdBy: maya });
    await seedListCustomer(pool, olderList, { phone: '+15557009101', firstName: 'Old', email: 'old@example.com' });
    await seedListCustomer(pool, newerList, { phone: '+15557009101', firstName: 'Lena' });
    await seedListCustomer(pool, newerList, { phone: '+15557009100', firstName: 'NotWren' });
    check('whoHas: a lead with it - their name, an email held; ahead of a list customer with the same number', await store.whoHas!('5557009100'), {
      firstName: 'Wren',
      email: true,
    });
    check('whoHas: a list customer - the newest list\'s, its email none', await store.whoHas!('+15557009101'), { firstName: 'Lena', email: false });
    check('whoHas: nobody we hold, or a number no one could be - none', [await store.whoHas!('5557009199'), await store.whoHas!('+442071234567')], [null, null]);
    check('whoHas: names nothing - the call still names nobody', (await pool.query(`SELECT lead_id, list_customer_id FROM calls WHERE id = $1`, [nobodys])).rows[0], {
      lead_id: null,
      list_customer_id: null,
    });

    // Her next-day call (F27): the call it returns a day ago - "yesterday", in their zone; her first line word for word.
    const rang = Number(
      (
        await pool.query(
          `INSERT INTO calls (lead_id, direction, outcome, script_result, seri_ready_at, created_at, started_at, ended_at)
           VALUES ($1, 'inbound', 'missed', 'hung_up', now() - interval '1 day', now() - interval '1 day', now() - interval '1 day', now() - interval '1 day') RETURNING id`,
          [weightLead]
        )
      ).rows[0].id
    );
    const nextDayCall = Number(
      (
        await pool.query(
          `INSERT INTO calls (lead_id, conversation_id, direction, call_back_of, started_at)
           SELECT $1, (SELECT id FROM conversations WHERE lead_id = $1 ORDER BY id DESC LIMIT 1), 'automated', $2, now() RETURNING id`,
          [weightLead, rang]
        )
      ).rows[0].id
    );
    check(
      'her next-day call: her first line by the code - their name, the brand, the day, never a time',
      await seriGreeting(pool, nextDayCall, 'sk-test', { mode: 'call_back' }),
      'Hi Wren, this is Seri from eDrugstore. We see you called us yesterday. Can I connect you to an agent?'
    );

    // Two buckets, calls on in one: each call follows its own bucket's switch, hers too (B58).
    await switchCalls(pool, weight.bucketId, false);
    check('calls off in weight loss, on in antibiotics: the weight-loss call is not hers, pack or not', await seriGreeting(pool, weightCall, 'sk-test'), null);
    check('and the antibiotics call still hers', await seriGreeting(pool, antibioticsCall, 'sk-test'), 'Hi there!');
    await switchCalls(pool, antibiotics, false);
    await switchCalls(pool, weight.bucketId, true);
    check('the other way round: the weight-loss call hers', await seriGreeting(pool, weightCall, 'sk-test'), 'Hi, is this Wren?');
    check('and the antibiotics call not hers', await seriGreeting(pool, antibioticsCall, 'sk-test'), null);
    await switchCalls(pool, weight.bucketId, false);

    // Its Calls switch stops her calls to its leads only (F47, F48): with weight loss's off, a call that came to her
    // with nobody to take it is still hers - a call to us, a call we placed whose yes nobody took, her comeback - and
    // so is her next-day call to whoever hung up on her; her own call is not.
    check(
      'calls off: a call to us still hers (F47)',
      await seriGreeting(pool, weightCallsUs, 'sk-test', { mode: 'intake' }),
      "Thanks for calling eDrugstore, this is Seri. Everyone's busy right now, so I'll take a few details for a call back. Am I speaking with Wren?"
    );
    check(
      'calls off: a call we placed whose yes nobody took still hers (F47)',
      await seriGreeting(pool, weightCall, 'sk-test', { mode: 'intake' }),
      "Sorry, nobody could pick up just now - I'll take a few details so someone can call you back. Am I speaking with Wren?"
    );
    check(
      'calls off: her comeback still hers (F47)',
      (await seriGreeting(pool, weightCall, 'sk-test', { mode: 'intake', back: true })) !== null,
      true
    );
    check('calls off: her own call not hers', await seriGreeting(pool, weightCall, 'sk-test'), null);
    check(
      'calls off: her next-day call still hers - they called us (F48)',
      await seriGreeting(pool, nextDayCall, 'sk-test', { mode: 'call_back' }),
      'Hi Wren, this is Seri from eDrugstore. We see you called us yesterday. Can I connect you to an agent?'
    );
    check('calls off, no key: her next-day call not hers', await seriGreeting(pool, nextDayCall, '', { mode: 'call_back' }), null);
    check('calls off, no key: a call to us not hers either', await seriGreeting(pool, weightCallsUs, '', { mode: 'intake' }), null);

    // Each call saves the pack and version it was taken with - what the relay passes from the pack it chose.
    await startAiCall(pool, { callId: antibioticsCall, callSid: `CA-check-${antibioticsLead}-automated`, knowledgeKey: 'antibiotics', knowledgeVersion: 'approved-a' });
    await startAiCall(pool, { callId: weightCall, callSid: `CA-check-${weightLead}-automated`, knowledgeKey: 'acme', knowledgeVersion: 'approved-b' });
    check(
      'the key and version saved per call',
      (await pool.query(`SELECT id, ai_knowledge_key AS key, ai_knowledge_version AS version FROM calls WHERE id IN ($1, $2) ORDER BY id`, [antibioticsCall, weightCall])).rows,
      [
        { id: antibioticsCall, key: 'antibiotics', version: 'approved-a' },
        { id: weightCall, key: 'acme', version: 'approved-b' },
      ]
    );
    const resumedKey = async (callId: number, callSid: string) => {
      const r = await resumeAiCall(pool, { callId, callSid, attempt: 1 });
      return r.ok ? r.knowledgeKey : r.reason;
    };
    check('picked back up: the pack it was taken with, whatever its bucket names now', await resumedKey(weightCall, `CA-check-${weightLead}-automated`), 'acme');
  }

  console.log('\nthe call goes to her (A13)');
  {
    const named = await makeLead();
    await pool.query(`UPDATE leads SET first_name = 'Dana' WHERE id = $1`, [named]);
    const call = await makeCall(named, 'automated');
    const nameless = await makeCall(await makeLead(), 'automated');

    await switchCalls(pool, antibiotics, false);
    check('its bucket\'s calls off: not hers - a goodbye and a call back (B54)', await seriGreeting(pool, call, 'sk-test'), null);
    await switchCalls(pool, antibiotics, true);
    check('its calls on, with a key: her, greeting the lead by name', await seriGreeting(pool, call, 'sk-test'), 'Hi, is this Dana?');
    check('a lead with no first name: "Hi there!"', await seriGreeting(pool, nameless, 'sk-test'), 'Hi there!');
    check('its calls on, no key: not hers', await seriGreeting(pool, call, ''), null);
    await switchCalls(pool, antibiotics, false);
    check('its calls off again: not hers, at once', await seriGreeting(pool, call, 'sk-test'), null);
  }

  console.log('\nafter her part (A14)');
  {
    const lead = await makeLead();
    const call = await makeCall(lead, 'automated');
    const result = async () => (await pool.query(`SELECT script_result FROM calls WHERE id = $1`, [call])).rows[0].script_result;

    check('nothing she ended with yet: none recorded', await recordedHandoff(pool, call), null);
    await saveTurn(pool, { callId: call, who: 'action', text: JSON.stringify({ action: 'send_link' }) });
    await saveTurn(pool, { callId: call, who: 'action', text: JSON.stringify({ action: 'opt_out' }) });
    check('what she ended with: the last action kept', await recordedHandoff(pool, call), { action: 'opt_out' });
    const odd = await makeCall(await makeLead(), 'automated');
    await saveTurn(pool, { callId: odd, who: 'action', text: 'not json' });
    check('kept unreadable: a fallback, never a guess', await recordedHandoff(pool, odd), { action: 'fallback', why: 'unreadable_handoff' });

    check('her result saved, the call\'s lead', await keepCallResult({ callId: call, result: 'link_sent', blockNumber: false }), {
      saved: true,
      leadId: lead,
      takenByVerdict: false,
      callbackId: null,
    });
    check('on the call', await result(), 'link_sent');
    check('Twilio asking again: not saved again - the link texted once', await keepCallResult({ callId: call, result: 'link_sent', blockNumber: false }), {
      saved: false,
      leadId: lead,
      takenByVerdict: false,
      callbackId: null,
    });
    check('a later result never overwrites it', (await keepCallResult({ callId: call, result: 'not_interested', blockNumber: false }), await result()), 'link_sent');

    const stopLead = await makeLead();
    const stopCall = await makeCall(stopLead, 'automated');
    const { rows: phone } = await pool.query(`SELECT phone FROM leads WHERE id = $1`, [stopLead]);
    await keepCallResult({ callId: stopCall, result: 'opted_out', blockNumber: true });
    check(
      'a stop: opted_out, and the number blocked - call_opt_out',
      (await pool.query(`SELECT reason FROM dnc_list WHERE phone = $1 AND released_at IS NULL`, [phone[0].phone])).rows.map((r) => r.reason),
      ['call_opt_out']
    );
    check(
      'blocked once, said twice',
      (await keepCallResult({ callId: stopCall, result: 'opted_out', blockNumber: true }),
      (await pool.query(`SELECT count(*)::int AS n FROM dnc_list WHERE phone = $1`, [phone[0].phone])).rows[0].n),
      1
    );
    check('no result, for a lead who hung up: nothing saved', await keepCallResult({ callId: odd, result: null, blockNumber: false }), {
      saved: false,
      leadId: (await pool.query(`SELECT lead_id FROM calls WHERE id = $1`, [odd])).rows[0].lead_id,
      takenByVerdict: false,
      callbackId: null,
    });
    const maya = (await pool.query(`SELECT id FROM users WHERE email = 'maya@example.com'`)).rows[0].id;
    const agentCall = await makeCall(await makeLead(), 'outbound', maya);
    check('an agent\'s own call: not one of hers - nothing saved', await keepCallResult({ callId: agentCall, result: 'link_sent', blockNumber: false }), {
      saved: false,
      leadId: null,
      takenByVerdict: false,
      callbackId: null,
    });
    const vmLead = await makeLead();
    const vm = await makeCall(vmLead, 'automated');
    await pool.query(`UPDATE calls SET script_result = 'voicemail_left' WHERE id = $1`, [vm]);
    check('the voicemail message has the call: nothing kept', await keepCallResult({ callId: vm, result: 'opted_out', blockNumber: true }), {
      saved: false,
      leadId: vmLead,
      takenByVerdict: true,
      callbackId: null,
    });

    // Her transfer rings as a yes from the lead - no robot script's step to name since B54.
    const seriLead = await makeLead();
    const seriCall = await makeCall(seriLead, 'automated');
    await pool.query(`UPDATE calls SET ai_started_at = now(), ai_knowledge_version = 'v', ai_knowledge_key = 'antibiotics' WHERE id = $1`, [seriCall]);
    const { rows: seriPhone } = await pool.query(`SELECT phone FROM leads WHERE id = $1`, [seriLead]);
    check('her transfer rings with the lead, nobody holding them - no script step (B54)', await transferContext(seriCall), {
      kind: 'lead',
      lead: { id: seriLead, name: '', phone: seriPhone[0].phone },
      heldBy: null,
    });
  }

  console.log('\nthe call backs she books (A15)');
  {
    const maya = (await pool.query(`SELECT id FROM users WHERE email = 'maya@example.com'`)).rows[0].id;
    const at = new Date(Date.now() + 2 * 86_400_000);
    const book = (callId: number) =>
      keepCallResult({
        callId,
        result: 'callback_booked',
        blockNumber: false,
        callback: { at, note: 'Wants to order antibiotics', timeZone: 'America/New_York' },
      });
    const booking = async (leadId: number) =>
      (await pool.query(`SELECT agent_id, reason, note, scheduled_at, booked_by_call_id FROM callbacks WHERE lead_id = $1`, [leadId])).rows;
    const worked = async (leadId: number) =>
      (await pool.query(`SELECT ${workedSinceSql(null)} AS worked FROM leads l WHERE l.id = $1`, [leadId])).rows[0].worked;

    const open = await makeLead();
    const openCall = await makeCall(open, 'automated');
    const first = await book(openCall);
    check('booked with her result', [first.saved, first.callbackId !== null], [true, true]);
    check('nobody holds the lead: open to everyone - no agent', await booking(open), [
      { agent_id: null, reason: 'ai_booked', note: 'Wants to order antibiotics', scheduled_at: at, booked_by_call_id: openCall },
    ]);
    check(
      'recorded, the system\'s doing, with the call and the lead\'s zone - her words stay on the callback',
      (await pool.query(`SELECT actor_id, subject_user_id, detail FROM activity_log WHERE action = 'callback.booked' AND lead_id = $1`, [open])).rows.map(
        // jsonb writes the time its own way - an offset, no trailing zeros: compared as a time.
        (r) => ({ ...r, detail: { ...r.detail, scheduledAt: new Date(r.detail.scheduledAt).toISOString() } })
      ),
      [{ actor_id: null, subject_user_id: null, detail: { via: 'seri', callId: openCall, timeZone: 'America/New_York', callbackId: first.callbackId, scheduledAt: at.toISOString() } }]
    );
    check('Twilio asking again: booked once', [(await book(openCall)).callbackId, (await booking(open)).length], [null, 1]);
    check('her booking is no person\'s work: the lead is not worked', await worked(open), false);

    const held = await makeLead();
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [held, maya]);
    await book(await makeCall(held, 'automated'));
    check('the lead held: their own agent\'s', (await booking(held)).map((b) => b.agent_id), [maya]);

    const inactive = (await pool.query(
      `INSERT INTO users (email, password_hash, name, role, is_active) VALUES ('gone@example.com', 'x', 'Gone', 'agent', false) RETURNING id`
    )).rows[0].id;
    const stale = await makeLead();
    await pool.query(`UPDATE leads SET assigned_to = $2 WHERE id = $1`, [stale, inactive]);
    await book(await makeCall(stale, 'automated'));
    check('held by a deactivated account: open to everyone', (await booking(stale)).map((b) => b.agent_id), [null]);

    const detail = await getLeadDetail(open);
    check('on the lead\'s page: when, her line, nobody\'s yet', detail?.aiCallback, {
      at: at.toISOString(),
      note: 'Wants to order antibiotics',
      agentName: null,
    });
    check('and the held lead\'s, with its agent', (await getLeadDetail(held))?.aiCallback?.agentName, 'Maya');
    await pool.query(`UPDATE callbacks SET done_at = now() WHERE lead_id = $1`, [open]);
    check('done: no longer on the page', (await getLeadDetail(open))?.aiCallback, null);
    const entry = (await getTimeline(open))?.find((e) => e.kind === 'callback');
    check('on the timeline, with her line, no author', [entry?.author, entry?.detail.reason, entry?.detail.note], [null, 'ai_booked', 'Wants to order antibiotics']);

    check(
      'a note only on hers',
      await attempt(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at, note) VALUES ($1, $2, now(), 'x')`, [held, maya]),
      'callbacks_note_is_ai'
    );
    check(
      'and one line at most',
      await attempt(
        `INSERT INTO callbacks (lead_id, scheduled_at, reason, booked_by_call_id, note) VALUES ($1, now(), 'ai_booked', $2, repeat('x', 201))`,
        [held, await makeCall(await makeLead(), 'automated')]
      ),
      'callbacks_note_length'
    );
    check(
      'one per call she booked it on',
      await attempt(`INSERT INTO callbacks (lead_id, scheduled_at, reason, booked_by_call_id) VALUES ($1, now(), 'ai_booked', $2)`, [open, openCall]),
      'callbacks_one_per_ai_call'
    );
  }

  console.log('\nher fallbacks pause the robot - per bucket (A17, B41)');
  {
    // Every earlier section's calls are hers no longer: only these count.
    await pool.query(
      `UPDATE calls SET ai_started_at = NULL, ai_knowledge_version = NULL, ai_knowledge_key = NULL, ai_ended_with = NULL,
                        ai_back_at = NULL, ai_back_ended_with = NULL
       WHERE ai_started_at IS NOT NULL`
    );
    const skin = (await seedBucket(pool, { key: 'skincare', name: 'Skin care' })).bucketId;
    /** One call of hers that ended `endedWith`, started `minutesAgo` - in antibiotics, or the bucket given. */
    const seriCall = async (endedWith: string | null, minutesAgo: number, bucket?: number) => {
      const id = await makeCall(await makeLead(bucket), 'automated');
      await pool.query(
        `UPDATE calls SET ai_started_at = now() - make_interval(mins => $2), ai_knowledge_version = 'v', ai_knowledge_key = 'antibiotics', ai_ended_with = $3 WHERE id = $1`,
        [id, minutesAgo, endedWith]
      );
      return id;
    };
    const paused = (bucketId = antibiotics) => fallbackStreak(pool, 15, bucketId);
    check('no calls of hers: not paused', await paused(), false);
    await seriCall('fallback', 40);
    await seriCall('fallback', 30);
    check('two fallbacks: not paused', await paused(), false);
    await seriCall('fallback', 20, skin);
    check('and a third in another bucket: still not paused - a streak is a bucket\'s own (B41)', [await paused(), await paused(skin)], [false, false]);
    const third = await seriCall('fallback', 5);
    check('three in a row in antibiotics, the latest 5 minutes ago: paused', await paused(), true);
    check('skin care not - one fallback of its own', await paused(skin), false);
    await seriCall(null, 2);
    check('a lead who hung up on her before she ended: neither breaks nor adds to it', await paused(), true);
    await pool.query(`UPDATE calls SET ai_started_at = now() - interval '20 minutes' WHERE id = $1`, [third]);
    check('the latest 20 minutes ago: the pause is over - OpenAI asked again, the next call tells', await paused(), false);
    await seriCall('fallback', 1);
    check('one more fallback: paused again', await paused(), true);

    // Which buckets are hers, and the robot's readiness for them, with the real streak.
    await switchCalls(pool, antibiotics, true);
    await switchCalls(pool, skin, true);
    // Weight loss, from the checks above: its pack kept, its calls off - hers all the same for her next-day calls (F48).
    const weightLoss = (await pool.query(`SELECT id, calls_on FROM buckets WHERE key = 'weightloss'`)).rows[0] as { id: number; calls_on: boolean };
    check('weight loss here: its calls off', weightLoss.calls_on, false);
    check('the buckets the robot may place her calls for: antibiotics and weight loss, each with a pack - skin care has none', await seriBucketIds(pool, 'sk-test'), [antibiotics, weightLoss.id]);
    await pool.query(`UPDATE buckets SET knowledge_key = 'antibiotics' WHERE id = $1`, [skin]);
    check('skin care given a pack: all three', await seriBucketIds(pool, 'sk-test'), [antibiotics, weightLoss.id, skin]);
    await switchCalls(pool, skin, false);
    check('its calls off: all three still - her next-day calls go whatever the switch (F48)', await seriBucketIds(pool, 'sk-test'), [antibiotics, weightLoss.id, skin]);
    await switchCalls(pool, skin, true);
    check('without her key: none', await seriBucketIds(pool, ''), []);
    const readiness = seriReadiness({
      buckets: () => seriBucketIds(pool, 'sk-test'),
      paused: (bucketId) => fallbackStreak(pool, 15, bucketId),
      probe: async () => ({ ok: true }),
    });
    check('three fallbacks in antibiotics pause antibiotics, not skin care', await readiness(), { held: [{ bucketId: antibiotics, why: 'ai_fallbacks' }], err: null });
    await seriCall('fallback', 3, skin);
    await seriCall('fallback', 2, skin);
    check('and three in skin care pause it too', (await readiness()).held.map((h) => h.bucketId), [antibiotics, skin]);
    await seriCall('send_link', 1, skin);
    check('a skin care call she ended herself breaks its streak, not antibiotics\'', [await paused(skin), await paused()], [false, true]);
    await seriCall('send_link', 0);
    check('a call she ended herself: the streak is broken', await paused(), false);

    // C05: a list call is never hers - the database refuses one she took - so it is
    // in no bucket's streak, neither adding to it nor breaking it.
    const listRep: number = (
      await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('list-rep-a@example.com', 'x', 'List rep', 'agent') RETURNING id`)
    ).rows[0].id;
    await seriCall('fallback', 0);
    await seriCall('fallback', 0);
    const listCall = await seedListCallBeside(pool, listRep, { outcome: 'answered', scriptResult: 'hung_up', startedAt: 'now' });
    // Allowed since F07 (Seri answers a list customer's 1 nobody took, F22); her
    // streak still reads her lead calls alone until F09.
    check(
      'a list call she took: allowed',
      await refusedBy(() =>
        pool.query(
          `UPDATE calls SET ai_started_at = now(), ai_knowledge_version = 'v', ai_knowledge_key = 'antibiotics', ai_ended_with = 'fallback' WHERE id = $1`,
          [listCall]
        )
      ),
      'allowed'
    );
    await seriCall('fallback', 0);
    check('two fallbacks, a list call, a third: paused - the list call is not in the streak', await paused(), true);
    await seriCall('send_link', 0);
    await switchCalls(pool, antibiotics, false);
    await switchCalls(pool, skin, false);
  }

  console.log('\nthe voicemail verdict while she talks (A18)');
  {
    /** A call she is on, with what the lead has said or pressed so far. */
    const onCall = async (leadSaid: string[]) => {
      const lead = await makeLead();
      const call = await makeCall(lead, 'automated');
      await pool.query(`UPDATE calls SET ai_started_at = now(), ai_knowledge_version = 'v', ai_knowledge_key = 'antibiotics' WHERE id = $1`, [call]);
      await saveTurn(pool, { callId: call, who: 'seri', text: 'Hi, is this John?' });
      for (const text of leadSaid) await saveTurn(pool, { callId: call, who: 'lead', text });
      return call;
    };
    const takesOver = async () => true;
    const result = async (call: number) =>
      (await pool.query(`SELECT script_result FROM calls WHERE id = $1`, [call])).rows[0].script_result;

    const silent = await onCall([]);
    check('a machine, nothing said to her: the voicemail message', (await actOnVerdict(silent, 'machine', takesOver))?.action, 'voicemail');
    const greeted = await onCall(["John isn't available right now."]);
    check('a machine, no beep, after words she heard - the greeting, or a person: carry on', (await actOnVerdict(greeted, 'machine', takesOver))?.action, 'carry_on');
    const beeped = await onCall(["John isn't available. Leave a message after the tone."]);
    check('the beep, after the greeting she heard: the voicemail message - the beep decides', (await actOnVerdict(beeped, 'beep', takesOver))?.action, 'voicemail');
    check('kept: voicemail_left', await result(beeped), 'voicemail_left');
    const pressed = await onCall(['(pressed 1)']);
    check('a key pressed while she talked: a person, whatever Twilio says', (await actOnVerdict(pressed, 'beep', takesOver))?.action, 'carry_on');

    check('her verdict reader: nothing yet', await verdictState(pool, greeted), 'pending');
    const sid = (await pool.query(`SELECT twilio_call_sid FROM calls WHERE id = $1`, [greeted])).rows[0].twilio_call_sid;
    await recordAnsweredBy({ callSid: sid, answeredBy: 'human' });
    check('a verdict come', await verdictState(pool, greeted), 'in');
    check('the message took the call', await verdictState(pool, beeped), 'taken');
    check('no such call: not held', await verdictState(pool, 999999), 'in');
  }

  // Seri failing (B51) - in any bucket, none has a robot script to take the call
  // since B54: what /auto/ai-after keeps - her fallback recorded, then the result
  // and a call back, in one transaction.
  console.log('\nshe failed: a call back, due now, open to everyone (B51)');
  {
    const bare = (await seedBucket(pool, { key: 'haircare', name: 'Hair care' })).bucketId;
    const lead = await makeLead(bare);
    const callId = await makeCall(lead, 'automated');
    await pool.query(`UPDATE calls SET ai_started_at = now(), ai_knowledge_version = 'v', ai_knowledge_key = 'antibiotics' WHERE id = $1`, [callId]);
    await endAiCall(pool, callId, { action: 'fallback', why: 'model_failed' });
    const kept = await keepCallResult({
      callId,
      result: 'callback_booked',
      blockNumber: false,
      callback: { at: new Date(), note: DROPPED_CALLBACK_NOTE, timeZone: 'America/Phoenix' },
    });
    check('a call back booked', kept.callbackId !== null, true);
    // Due now by the api's clock; the database's may be a moment behind - about 14 ms in
    // Docker on a laptop - so it is due there that moment later (CALLBACKS.md).
    const booked = await eventually(
      async () =>
        (
          await pool.query(
            `SELECT agent_id, reason, scheduled_at <= now() AS due, note, booked_by_call_id, done_at FROM callbacks WHERE id = $1`,
            [kept.callbackId]
          )
        ).rows[0],
      (row) => row.due === true
    );
    check('open to everyone, Seri\'s, due now, its note saying why, not done', booked, {
      agent_id: null, reason: 'ai_booked', due: true, note: "Seri's call dropped - call them back.", booked_by_call_id: callId, done_at: null,
    });
    check('the call: callback_booked, her part a fallback with why',
      (await pool.query(`SELECT script_result, ai_ended_with FROM calls WHERE id = $1`, [callId])).rows[0], { script_result: 'callback_booked', ai_ended_with: 'fallback' });
    check('recorded: callback.booked, the system\'s, via Seri',
      (await pool.query(`SELECT actor_id, detail->>'via' AS via FROM activity_log WHERE action = 'callback.booked' AND (detail->>'callbackId')::int = $1`, [kept.callbackId])).rows,
      [{ actor_id: null, via: 'seri' }]);
    const row = (await listQueue({ limit: 500 })).leads.find((l) => l.id === lead);
    check('in the queue as a call back due - bold, first (A16)', [row?.tag?.kind, row?.tag?.kind === 'callback' && row.tag.due], ['callback', true]);
    const again = await keepCallResult({ callId, result: 'callback_booked', blockNumber: false, callback: { at: new Date(), note: DROPPED_CALLBACK_NOTE, timeZone: 'America/Phoenix' } });
    check('Twilio asking again: nothing booked twice', [again.saved, again.callbackId, (await pool.query(`SELECT count(*)::int AS n FROM callbacks WHERE lead_id = $1`, [lead])).rows[0].n], [false, null, 1]);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
