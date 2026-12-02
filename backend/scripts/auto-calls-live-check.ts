/**
 * Proves db/auto-calls.ts against a real Postgres - T12 and T13,
 * docs/AUTO-CALLS.md.
 *
 * What a mock cannot show: that an automated call's row is written with no
 * agent and its `call.started` record, before anything rings; that every
 * refusal - unknown lead, blocked number, a second call, its bucket's calls
 * switched off (B34) - read under the lead's lock, so a switch made after the
 * dialler looked still holds - no script, a number that is not one of ours -
 * writes no row and leaves its record; that a
 * webhook can only ever be linked to the row it names and to one Twilio call;
 * that a call Twilio refused is ended once, as failed; that the end is saved
 * as every call's is; that two placements racing for one lead place one
 * call; that an answer is kept once however often Twilio sends it, a result
 * is never overwritten, and a stop blocks the number once; and that a call's
 * end gives an unfinished script its result; and that a transfer goes to whoever
 * took it - the lead taken over from any holder, recorded - once, and never to
 * a second person or a deactivated one (T15a); and that a lead on hold keeps
 * its place in line, first on hold first, is seen waiting until it leaves, and
 * hanging up on hold is a missed transfer an agent calls back (T16). Getting
 * those wrong rings a lead
 * twice, rings a number we may not, calls someone who said stop, gives a lead to
 * the wrong person, or loses the record of a call or of what the lead said.
 *
 * It writes rows, so it refuses to run against a database that holds leads.
 * Run it with the others: scripts/live-checks.sh auto-calls
 */
import { check, failureCount, verdict } from './check';
import { newestConversationOf, startRobotCall } from './robot-call';
import { seedArrival, seedBucket, seedLead, type ConversationSpec } from './seed';
import { pgRelayStore } from '../src/ai/relay-store';
import { bucketByKey, switchCalls } from '../src/db/buckets';
import { loadCallLines, loadScriptForCall } from '../src/db/call-script';
import {
  actOnVerdict,
  callsOnHold,
  failAutomatedCall,
  holdCall,
  holdState,
  keepAnswer,
  linkAutomatedCall,
  missTransfer,
  settleAutomatedCall,
  startAutomatedCall,
  takeTransfer,
  transferTakenBy,
  takenByVerdict,
  transferContext,
} from '../src/db/auto-calls';
import { dialRoom } from '../src/db/auto-dial';
import { finishCall, recordAnsweredBy } from '../src/db/calls';
import { pool } from '../src/db/pool';


async function refuseIfNotEmpty(): Promise<void> {
  const { rows } = await pool.query(`SELECT count(*)::int AS leads FROM leads`);
  if (rows[0].leads > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }
}

/**
 * A lead the robot calls: one whose conversation it is placed for - waiting on
 * its first question unless `conversation` says otherwise (B15).
 */
async function makeLead(phone: string, conversation: ConversationSpec = { start: 'open' }, bucket?: number): Promise<number> {
  return (await seedLead(pool, { phone, firstName: 'Pat', conversation, bucket })).leadId;
}

/** An object with its keys in order - Postgres keeps a JSON object's keys in its own order. */
function sortedKeys(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
}

/** Every number may ring - the test numbers are tested on their own below. */
const ANY = () => true;

async function callRow(callId: number) {
  const { rows } = await pool.query(
    `SELECT direction, agent_id, twilio_call_sid AS sid, outcome, duration_sec AS duration,
            started_at IS NOT NULL AS started, ended_at IS NOT NULL AS ended
     FROM calls WHERE id = $1`,
    [callId]
  );
  return rows[0];
}

async function scriptResult(callId: number): Promise<string | null> {
  const { rows } = await pool.query(`SELECT script_result FROM calls WHERE id = $1`, [callId]);
  return rows[0].script_result;
}

/** A placed call, linked to its Twilio call - as after `/auto/answer`. */
async function placedCall(phone: string, callSid: string, conversation?: ConversationSpec, bucket?: number): Promise<{ leadId: number; callId: number }> {
  const leadId = await makeLead(phone, conversation, bucket);
  const started = await startRobotCall(leadId);
  const callId = started.ok ? started.callId : 0;
  await linkAutomatedCall(callId, callSid);
  return { leadId, callId };
}

async function automatedCalls(leadId: number): Promise<number> {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM calls WHERE lead_id = $1`, [leadId]);
  return rows[0].n;
}

/** The newest activity row for a lead, or for none. */
async function lastRecord(leadId: number | null) {
  const { rows } = await pool.query(
    `SELECT action, actor_id, detail FROM activity_log
     WHERE lead_id IS NOT DISTINCT FROM $1 ORDER BY id DESC LIMIT 1`,
    [leadId]
  );
  return rows[0];
}

async function main(): Promise<void> {
  await refuseIfNotEmpty();

  console.log('\nplacing one');
  let callId = 0;
  const pat = await makeLead('+15550000501');
  {
    const started = await startRobotCall(pat);
    check('allowed, with the number to ring', started.ok && started.phone, '+15550000501');
    callId = started.ok ? started.callId : 0;
    check('its row: automated, nobody\'s, not yet at Twilio, not ended', await callRow(callId), {
      direction: 'automated',
      agent_id: null,
      sid: null,
      outcome: null,
      duration: null,
      started: true,
      ended: false,
    });
    const record = await lastRecord(pat);
    check('recorded as started by the system, naming the row', [record.action, record.actor_id, record.detail], [
      'call.started',
      null,
      { callId, direction: 'automated' },
    ]);
  }

  console.log('\nrefused - no row, and the refusal recorded');
  {
    const again = await startRobotCall(pat);
    check('a second call to the same lead', again, { ok: false, reason: 'already_called' });
    check('still one call', await automatedCalls(pat), 1);
    check('recorded, why', (await lastRecord(pat)).detail, { reason: 'already_called', direction: 'automated' });

    const blocked = await makeLead('+15550000502');
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ('+15550000502', 'sms_stop')`);
    check('a blocked number', await startRobotCall(blocked), {
      ok: false,
      reason: 'blocked',
    });
    check('no row for it', await automatedCalls(blocked), 0);

    const released = await makeLead('+15550000503');
    await pool.query(
      `INSERT INTO dnc_list (phone, reason, released_at, released_reason) VALUES ('+15550000503', 'sms_stop', now(), 'sms_start')`
    );
    check('a block since released does not stop it', (await startRobotCall(released)).ok, true);

    const stranger = await makeLead('+15550000504');
    const asked: string[] = [];
    const notOurs = await startRobotCall(stranger, (phone) => {
      asked.push(phone);
      return false;
    });
    check('a number that is not one of ours, outside production', notOurs, { ok: false, reason: 'not_test_number' });
    check('the lead\'s own number is the one asked about', asked, ['+15550000504']);
    check('no row for it', await automatedCalls(stranger), 0);

    // No lead, so no conversation to name: refused before anything is written.
    check('an unknown lead', await startAutomatedCall({ leadId: 999999, conversationId: 0, mayRing: ANY }), {
      ok: false,
      reason: 'not_found',
    });
    check(
      'recorded without a lead, its id kept',
      sortedKeys((await lastRecord(null)).detail),
      sortedKeys({ reason: 'not_found', direction: 'automated', leadId: 999999 })
    );

    const scriptless = await makeLead('+15550000505');
    await pool.query(`UPDATE call_scripts SET is_active = false`);
    check('no active script, and Seri not taking it - nothing to say', await startRobotCall(scriptless), {
      ok: false,
      reason: 'no_caller',
    });
    await pool.query(`UPDATE call_scripts SET is_active = true WHERE key = 'antibiotics'`);
    check('no row for it', await automatedCalls(scriptless), 0);
  }

  console.log('\nlinking Twilio\'s call to the row');
  {
    check('the first webhook links it', await linkAutomatedCall(callId, 'CA-AUTO-1'), true);
    check('saved on the row', (await callRow(callId)).sid, 'CA-AUTO-1');
    check('the same call again: still this row', await linkAutomatedCall(callId, 'CA-AUTO-1'), true);
    check('another Twilio call naming this row: refused', await linkAutomatedCall(callId, 'CA-OTHER'), false);
    check('and the row keeps its own', (await callRow(callId)).sid, 'CA-AUTO-1');
    check('a row that does not exist', await linkAutomatedCall(999999, 'CA-AUTO-9'), false);

    const agent = (
      await pool.query(
        `INSERT INTO users (email, name, role, password_hash) VALUES ('ava@example.com', 'Ava', 'agent', 'x') RETURNING id`
      )
    ).rows[0].id;
    const agentsCall = (
      await pool.query(
        `INSERT INTO calls (lead_id, agent_id, twilio_call_sid, started_at) VALUES ($1, $2, NULL, now()) RETURNING id`,
        [pat, agent]
      )
    ).rows[0].id;
    check('an agent\'s call is never linked by an automated call\'s webhook', await linkAutomatedCall(agentsCall, 'CA-AUTO-2'), false);
  }

  console.log('\nhow it ended - saved as every call\'s end is');
  {
    const ended = await finishCall({ callSid: 'CA-AUTO-1', outcome: 'answered', durationSec: 31 });
    check('recorded, and never a missed call', ended, { recorded: true, missedLeadId: null });
    const row = await callRow(callId);
    check('answered, 31 seconds, ended', [row.outcome, row.duration, row.ended], ['answered', 31, true]);
    const record = await lastRecord(pat);
    check('its record says automated', [record.action, record.detail.direction, record.detail.outcome], [
      'call.ended',
      'automated',
      'answered',
    ]);
    check('a machine\'s verdict is kept, even after the end', await recordAnsweredBy({ callSid: 'CA-AUTO-1', answeredBy: 'machine' }), true);
    check('but never acted on then: still answered (T18)', (await callRow(callId)).outcome, 'answered');
  }

  console.log('\nTwilio refused the lead\'s number');
  {
    const lee = await makeLead('+15550000506');
    const started = await startRobotCall(lee);
    const refusedId = started.ok ? started.callId : 0;
    await failAutomatedCall(refusedId, { status: 400, code: 21211, forTheNumber: true });
    const row = await callRow(refusedId);
    check('ended as failed, no talk time', [row.outcome, row.duration, row.ended], ['failed', 0, true]);
    check('and never answered', await scriptResult(refusedId), 'unanswered');
    const record = await lastRecord(lee);
    check('recorded with Twilio\'s status and code', [record.action, sortedKeys(record.detail)], [
      'call.ended',
      sortedKeys({
        callId: refusedId,
        direction: 'automated',
        outcome: 'failed',
        reason: 'twilio_refused',
        twilioStatus: 400,
        twilioCode: 21211,
      }),
    ]);
    await failAutomatedCall(refusedId, { status: 400, code: 21211, forTheNumber: true });
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM activity_log WHERE lead_id = $1 AND action = 'call.ended'`,
      [lee]
    );
    check('only once - a second failure changes nothing and records nothing', rows[0].n, 1);
    check('and the lead is never called again', (await startRobotCall(lee)).ok, false);
  }

  console.log('\nTwilio refused it for our account - not the lead\'s call');
  {
    const kim = await makeLead('+15550000599');
    const first = await startRobotCall(kim);
    const firstId = first.ok ? first.callId : 0;
    await failAutomatedCall(firstId, { status: 401, code: 20003, forTheNumber: false });
    const row = await callRow(firstId);
    check('ended as failed, no talk time', [row.outcome, row.duration, row.ended], ['failed', 0, true]);
    check('not placed', await scriptResult(firstId), 'not_placed');
    const record = await lastRecord(kim);
    check('recorded as not placed, with Twilio\'s status and code', [record.action, record.detail.reason, record.detail.twilioCode], [
      'call.ended',
      'not_placed',
      20003,
    ]);
    const again = await startRobotCall(kim);
    check('the lead can be called again - the database allows a second row', again.ok, true);
    const againId = again.ok ? again.callId : 0;
    let second = 'accepted';
    try {
      await pool.query(`INSERT INTO calls (lead_id, conversation_id, direction, started_at) VALUES ($1, ${newestConversationOf('$1::int')}, 'automated', now())`, [kim]);
    } catch (err) {
      second = (err as { constraint?: string }).constraint ?? 'refused';
    }
    check('but while that one is being placed, the database refuses a third', second, 'calls_one_automated_per_conversation');
    await failAutomatedCall(againId, { status: 429, code: 20429, forTheNumber: false });
    const third = await startRobotCall(kim);
    const thirdId = third.ok ? third.callId : 0;
    await failAutomatedCall(thirdId, { status: 403, code: null, forTheNumber: false });
    check('after three not placed: the lead\'s call counts as used', await startRobotCall(kim), {
      ok: false,
      reason: 'already_called',
    });
    check('three rows, all kept', await automatedCalls(kim), 3);
  }

  console.log('\ntwo placements racing for one conversation');
  {
    check('one per conversation is the only index on it - one per lead gone (031, B17)',
      (await pool.query(`SELECT indexname FROM pg_indexes WHERE indexname LIKE 'calls_one_automated%' ORDER BY 1`)).rows.map((r) => r.indexname),
      ['calls_one_automated_per_conversation']);
    const sam = await makeLead('+15550000507');
    const results = await Promise.all([
      startRobotCall(sam),
      startRobotCall(sam),
    ]);
    check(
      'one placed, the other refused as already called',
      results.map((r) => (r.ok ? 'placed' : r.reason)).sort(),
      ['already_called', 'placed']
    );
    check('one row', await automatedCalls(sam), 1);
  }

  const q1 = (await pool.query(`SELECT id, key FROM call_steps WHERE key = 'q1'`)).rows[0] as { id: number; key: string };

  console.log('\nkeeping an answer (T13)');
  {
    const { callId, leadId } = await placedCall('+15550000508', 'CA-ANS-1');
    const yes = {
      callId,
      step: q1,
      attempt: 1 as const,
      spoken: { heard: '  Yes please ', confidence: 0.91234, digits: null },
      record: { result: 'choice' as const, choiceKey: '1', choiceLabel: 'Yes' },
      result: 'transfer_missed' as const,
      blockNumber: false,
    };
    check('kept, naming the call\'s lead', await keepAnswer(yes), { kept: true, leadId, takenByVerdict: false });
    const { rows } = await pool.query(
      `SELECT step_key, attempt, heard, confidence::text, digits, result, choice_key, choice_label
       FROM call_answers WHERE call_id = $1`,
      [callId]
    );
    check('as heard, how sure, and what it meant', rows, [
      { step_key: 'q1', attempt: 1, heard: 'Yes please', confidence: '0.912', digits: null, result: 'choice', choice_key: '1', choice_label: 'Yes' },
    ]);
    check('the call\'s result saved', await scriptResult(callId), 'transfer_missed');

    check('the same request again keeps nothing new', await keepAnswer(yes), { kept: false, leadId, takenByVerdict: false });
    const { rows: count } = await pool.query(`SELECT count(*)::int AS n FROM call_answers WHERE call_id = $1`, [callId]);
    check('still one answer', count[0].n, 1);

    await keepAnswer({ ...yes, attempt: 2, record: { result: 'silence', choiceKey: null, choiceLabel: null }, result: 'no_response' });
    check('a result is never overwritten', await scriptResult(callId), 'transfer_missed');

    const { callId: quiet, leadId: quietLead } = await placedCall('+15550000509', 'CA-ANS-2');
    check('a hang-up with nothing said: nothing kept', await keepAnswer({ ...yes, callId: quiet, record: null, result: null }), {
      kept: false,
      leadId: quietLead,
      takenByVerdict: false,
    });
    const { rows: none } = await pool.query(`SELECT count(*)::int AS n FROM call_answers WHERE call_id = $1`, [quiet]);
    check('no answer row, no result', [none[0].n, await scriptResult(quiet)], [0, null]);

    const { callId: long } = await placedCall('+15550000510', 'CA-ANS-3');
    await keepAnswer({ ...yes, callId: long, spoken: { heard: 'a'.repeat(900) }, record: { result: 'unclear', choiceKey: null, choiceLabel: null }, result: null });
    const heard = (await pool.query(`SELECT length(heard) AS n, confidence FROM call_answers WHERE call_id = $1`, [long])).rows[0];
    check('a very long hearing is kept to 500 characters; no figure is kept as none', [heard.n, heard.confidence], [500, null]);

    check('an agent\'s call is not an automated call\'s to keep answers on', await keepAnswer({ ...yes, callId: 999999 }), {
      kept: false,
      leadId: null,
      takenByVerdict: false,
    });
  }

  console.log('\nstop - the number blocked, once (T13), and the text questions ended');
  {
    // Still waiting on the first text's question, as most leads the robot calls are.
    const { leadId, callId } = await placedCall('+15550000511', 'CA-STOP-1');
    const stop = {
      callId,
      step: q1,
      attempt: 1 as const,
      spoken: { heard: 'stop calling me', confidence: 0.8 },
      record: { result: 'opt_out' as const, choiceKey: null, choiceLabel: null },
      result: 'opted_out' as const,
      blockNumber: true,
    };
    await keepAnswer(stop);
    const block = (await pool.query(`SELECT reason, released_at FROM dnc_list WHERE phone = '+15550000511'`)).rows[0];
    check('blocked, as said on the automated call', [block.reason, block.released_at], ['call_opt_out', null]);
    check('the call\'s result', await scriptResult(callId), 'opted_out');
    const conversations = async (id: number) =>
      (await pool.query(`SELECT status FROM conversations WHERE lead_id = $1 ORDER BY id`, [id])).rows.map((r) => r.status);
    check('the open text conversation ended - the same end state as a STOP text', await conversations(leadId), [
      'suppressed',
    ]);
    const record = await lastRecord(leadId);
    check('recorded as blocked by the system', [record.action, record.actor_id, record.detail.reason], [
      'dnc.blocked',
      null,
      'call_opt_out',
    ]);

    await keepAnswer(stop);
    const blocks = async (phone: string) =>
      (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'dnc.blocked' AND detail->>'phone' = $1`, [phone]))
        .rows[0].n;
    check('the same request again does not block it again', await blocks('+15550000511'), 1);

    const { leadId: finishedLead, callId: finishedCall } = await placedCall('+15550000520', 'CA-STOP-3', {
      status: 'completed', step: 30, score: 60, tier: 'WARM', completedAt: 'now',
    });
    await keepAnswer({ ...stop, callId: finishedCall });
    check('a conversation already finished keeps its status', await conversations(finishedLead), ['completed']);

    const { callId: already } = await placedCall('+15550000512', 'CA-STOP-2');
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ('+15550000512', 'sms_stop')`);
    await keepAnswer({ ...stop, callId: already });
    const kept = (await pool.query(`SELECT reason FROM dnc_list WHERE phone = '+15550000512'`)).rows[0];
    check('a number already blocked keeps its block and its reason', [kept.reason, await blocks('+15550000512')], ['sms_stop', 0]);
  }

  console.log('\nthe end of a call gives an unfinished script its result (T13)');
  {
    const { callId: answered } = await placedCall('+15550000513', 'CA-END-1');
    await finishCall({ callSid: 'CA-END-1', outcome: 'answered', durationSec: 9 });
    await settleAutomatedCall(answered);
    check('answered, script never finished: hung_up', await scriptResult(answered), 'hung_up');

    const { callId: rang } = await placedCall('+15550000514', 'CA-END-2');
    await finishCall({ callSid: 'CA-END-2', outcome: 'no_answer', durationSec: 0 });
    await settleAutomatedCall(rang);
    check('never answered: unanswered', await scriptResult(rang), 'unanswered');

    const { callId: finished } = await placedCall('+15550000515', 'CA-END-3');
    await keepAnswer({
      callId: finished,
      step: q1,
      attempt: 1,
      spoken: { digits: '2' },
      record: { result: 'choice', choiceKey: '2', choiceLabel: 'No' },
      result: 'not_interested',
      blockNumber: false,
    });
    await finishCall({ callSid: 'CA-END-3', outcome: 'answered', durationSec: 20 });
    await settleAutomatedCall(finished);
    check('a script that reached its own end keeps its result', await scriptResult(finished), 'not_interested');

    const { callId: going } = await placedCall('+15550000516', 'CA-END-4');
    await settleAutomatedCall(going);
    check('a call still going is left alone', await scriptResult(going), null);
  }

  console.log('\nthe transfer (T15a)');
  {
    const person = async (email: string, active = true) =>
      (
        await pool.query(
          `INSERT INTO users (email, name, role, password_hash, is_active) VALUES ($1, $2, 'agent', 'x', $3) RETURNING id`,
          [email, email.split('@')[0], active]
        )
      ).rows[0].id as number;
    const maya = await person('maya@example.com');
    const sam = await person('sam@example.com');
    const gone = await person('gone@example.com', false);
    const callOf = async (id: number) =>
      (await pool.query(`SELECT agent_id, script_result FROM calls WHERE id = $1`, [id])).rows[0];
    const holderOf = async (id: number) =>
      (await pool.query(`SELECT assigned_to FROM leads WHERE id = $1`, [id])).rows[0].assigned_to;
    const pickups = async (id: number) =>
      (await pool.query(`SELECT actor_id, detail FROM activity_log WHERE lead_id = $1 AND action = 'lead.picked_up' ORDER BY id`, [id])).rows;
    const transfers = async (id: number) =>
      (await pool.query(`SELECT actor_id, detail FROM activity_log WHERE lead_id = $1 AND action = 'call.transferred' ORDER BY id`, [id]))
        .rows.map((r) => [r.actor_id, sortedKeys(r.detail)]);

    const { leadId, callId } = await placedCall('+15550000521', 'CA-XFER-1');
    await pool.query(`UPDATE leads SET first_name = 'Priya', last_name = 'Sharma', assigned_to = $2, assigned_at = now() WHERE id = $1`, [leadId, sam]);
    check('what a ring says: the lead, and who holds them - rung first if free (T15b)', await transferContext(callId), {
      lead: { id: leadId, name: 'Priya Sharma', phone: '+15550000521' },
      heldBy: sam,
      // No answer kept in this check: no step said yes (T17 shows its heading on a ring from hold).
      yesStep: null,
    });

    check('Maya accepts: hers, taken over from Sam', await takeTransfer(callId, maya), { ok: true, leadId, tookOverFrom: sam });
    check('the call is hers, and transferred', await callOf(callId), { agent_id: maya, script_result: 'transferred' });
    check('the lead is hers', await holderOf(leadId), maya);
    check('recorded as picked up through the transfer, from Sam', (await pickups(leadId)).map((r) => [r.actor_id, sortedKeys(r.detail)]), [
      [maya, sortedKeys({ via: 'transfer', callId, tookOverFrom: sam })],
    ]);

    check('the transfer taken is its own record, by Maya, from Sam', await transfers(leadId), [
      [maya, sortedKeys({ callId, tookOverFrom: sam })],
    ]);

    check('the same request again: still hers, nothing new', await takeTransfer(callId, maya), { ok: true, leadId, tookOverFrom: null });
    check('one pick-up, one transfer', [(await pickups(leadId)).length, (await transfers(leadId)).length], [1, 1]);
    check('Sam cannot take a call Maya has', await takeTransfer(callId, sam), { ok: false, reason: 'taken' });
    check('still hers', [await callOf(callId), await holderOf(leadId)], [{ agent_id: maya, script_result: 'transferred' }, maya]);

    const { leadId: freeLead, callId: freeCall } = await placedCall('+15550000522', 'CA-XFER-2');
    check('a lead nobody held has nobody to ring first', (await transferContext(freeCall))?.heldBy, null);
    check('a lead nobody held: taken, from nobody', await takeTransfer(freeCall, sam), { ok: true, leadId: freeLead, tookOverFrom: null });
    check('recorded without a takeover', (await pickups(freeLead)).map((r) => sortedKeys(r.detail)), [
      sortedKeys({ via: 'transfer', callId: freeCall }),
    ]);

    // Her browser picked the lead up a moment before Twilio's request arrived -
    // the first real transfer, 2026-10-20 - or it was already hers.
    const { leadId: ownLead, callId: ownCall } = await placedCall('+15550000524', 'CA-XFER-4');
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [ownLead, maya]);
    check('already hers when the request came: taken', await takeTransfer(ownCall, maya), {
      ok: true,
      leadId: ownLead,
      tookOverFrom: null,
    });
    check('no second pick-up', (await pickups(ownLead)).length, 0);
    check('but the transfer is still recorded', await transfers(ownLead), [[maya, sortedKeys({ callId: ownCall })]]);

    const { leadId: lateLead, callId: lateCall } = await placedCall('+15550000523', 'CA-XFER-3');
    check('an account deactivated while it rang takes nothing', await takeTransfer(lateCall, gone), { ok: false, reason: 'inactive' });
    check('the call and the lead untouched', [await callOf(lateCall), await holderOf(lateLead)], [
      { agent_id: null, script_result: null },
      null,
    ]);
    check('a call that is not ours to transfer', await takeTransfer(999999, maya), { ok: false, reason: 'not_found' });
    check('who took it - nobody yet', await transferTakenBy(lateCall), null);
    check('who took it - Maya', await transferTakenBy(callId), maya);

    // The voicemail message took the call while the accept waited on its lock, or the call is over (review H8).
    const { leadId: vmLead, callId: vmCall } = await placedCall('+15550000596', 'CA-XFER-VM');
    await pool.query(`UPDATE calls SET script_result = 'voicemail_left' WHERE id = $1`, [vmCall]);
    check('taken over by the voicemail message: nobody to take', await takeTransfer(vmCall, maya), { ok: false, reason: 'not_found' });
    check('the call and the lead untouched', [await callOf(vmCall), await holderOf(vmLead)], [
      { agent_id: null, script_result: 'voicemail_left' },
      null,
    ]);
    const { callId: overCall } = await placedCall('+15550000597', 'CA-XFER-OVER');
    await pool.query(`UPDATE calls SET ended_at = now(), outcome = 'answered' WHERE id = $1`, [overCall]);
    check('over: nobody to take', await takeTransfer(overCall, maya), { ok: false, reason: 'not_found' });

    await missTransfer(lateCall);
    check('nobody took it: transfer_missed', (await callOf(lateCall)).script_result, 'transfer_missed');
    await missTransfer(callId);
    check('a transfer someone took is never made missed', (await callOf(callId)).script_result, 'transferred');
  }

  console.log('\nthe hold line (T16)');
  {
    const first = await placedCall('+15550000531', 'CA-HOLD-1');
    const second = await placedCall('+15550000532', 'CA-HOLD-2');
    const resultOf = async (id: number) =>
      (await pool.query(`SELECT script_result FROM calls WHERE id = $1`, [id])).rows[0].script_result;

    check('nobody on hold to begin with', (await dialRoom()).onHold, false);
    check('on hold, the first time', await holdCall(first.callId), true);
    const record = await lastRecord(first.leadId);
    check('recorded with it, the system\'s doing', [record.action, record.actor_id, record.detail], [
      'call.held',
      null,
      { callId: first.callId },
    ]);
    check('again: nothing new, recorded once', await holdCall(first.callId), false);
    // The first went on hold a minute and a half before the second.
    await pool.query(`UPDATE calls SET held_at = held_at - interval '90 seconds' WHERE id = $1`, [first.callId]);
    await holdCall(second.callId);
    check('someone is on hold - the robot waits (T20)', (await dialRoom()).onHold, true);

    const [a, b] = [await holdState(first.callId), await holdState(second.callId)];
    check('first on hold, first in line', [a?.place, b?.place], [1, 2]);
    check('how long each has waited', [a!.waitedSeconds >= 90, b!.waitedSeconds < 30], [true, true]);
    check('the watcher sees both, first in line first', (await callsOnHold()).map((c) => [c.callId, c.callSid]), [
      [first.callId, 'CA-HOLD-1'],
      [second.callId, 'CA-HOLD-2'],
    ]);

    await missTransfer(first.callId);
    check('the first hears the busy line: no longer waiting', [await holdState(first.callId), await resultOf(first.callId)], [
      null,
      'transfer_missed',
    ]);
    check('and the second is next', (await holdState(second.callId))?.place, 1);

    await finishCall({ callSid: 'CA-HOLD-2', outcome: 'answered', durationSec: 140 });
    await settleAutomatedCall(second.callId);
    check('hung up on hold: a missed transfer, so an agent calls back - never "hung up"', await resultOf(second.callId), 'transfer_missed');
    check('nobody on hold now', [(await dialRoom()).onHold, await callsOnHold()], [false, []]);

    const settled = await placedCall('+15550000533', 'CA-HOLD-3');
    await missTransfer(settled.callId);
    check('a call with its result already cannot go on hold', await holdCall(settled.callId), false);
    const { rows: agentCall } = await pool.query(
      `INSERT INTO calls (lead_id, agent_id, twilio_call_sid, direction, started_at)
       VALUES ($1, (SELECT id FROM users LIMIT 1), 'CA-HOLD-4', 'outbound', now()) RETURNING id`,
      [settled.leadId]
    );
    let refused = 'accepted';
    try {
      await pool.query(`UPDATE calls SET held_at = now() WHERE id = $1`, [agentCall[0].id]);
    } catch (err) {
      refused = (err as { constraint?: string }).constraint ?? 'error';
    }
    check('only an automated call can be on hold', refused, 'calls_held_is_automated');
  }

  console.log('\nvoicemail - what Twilio\'s verdict does to a live call (T18)');
  {
    /** Twilio taking the call over - or refusing - as told; who it was asked for. */
    const asked: [string, string][] = [];
    const twilioTakes = (ok: boolean) => async (action: string, callSid: string) => {
      asked.push([action, callSid]);
      return ok;
    };
    const answer = (callId: number, digits: string | null, choice: boolean) =>
      keepAnswer({
        callId,
        step: q1,
        attempt: 1,
        spoken: { heard: choice ? 'No' : 'hello', confidence: 0.9, digits },
        record: choice
          ? { result: 'choice', choiceKey: '2', choiceLabel: 'No' }
          : { result: 'unclear', choiceKey: null, choiceLabel: null },
        result: null,
        blockNumber: false,
      });

    const { callId: quiet } = await placedCall('+15550000901', 'CA-VM-1');
    check('a machine, nothing answered: the message', await actOnVerdict(quiet, 'machine', twilioTakes(true)), {
      action: 'voicemail',
      tookOver: true,
    });
    check('asked of Twilio for this call', asked.pop(), ['voicemail', 'CA-VM-1']);
    check('voicemail_left, and the call is the message\'s now', [await scriptResult(quiet), await takenByVerdict(quiet)], [
      'voicemail_left',
      true,
    ]);
    check('an answer Twilio sends after it is not kept', await answer(quiet, null, true), {
      kept: false,
      leadId: (await pool.query(`SELECT lead_id FROM calls WHERE id = $1`, [quiet])).rows[0].lead_id,
      takenByVerdict: true,
    });
    const { rows: none } = await pool.query(`SELECT count(*)::int AS n FROM call_answers WHERE call_id = $1`, [quiet]);
    check('no answer row', none[0].n, 0);
    check('a second verdict: the script has its result - nothing more', await actOnVerdict(quiet, 'beep', twilioTakes(true)), {
      action: 'carry_on',
      tookOver: false,
    });
    check('Twilio was not asked again', asked.length, 0);

    const { callId: over } = await placedCall('+15550000902', 'CA-VM-2');
    check('Twilio refusing - the call already over', await actOnVerdict(over, 'beep', twilioTakes(false)), {
      action: 'voicemail',
      tookOver: false,
    });
    asked.length = 0;
    check('saves nothing: the call\'s end gives it its result', [await scriptResult(over), await takenByVerdict(over)], [null, false]);

    const { callId: said } = await placedCall('+15550000903', 'CA-VM-3');
    await answer(said, null, true);
    check('a machine with no beep, after the lead answered (call 24): carries on, Twilio not asked', await actOnVerdict(said, 'machine', twilioTakes(true)), {
      action: 'carry_on',
      tookOver: false,
    });
    check('no result', [await scriptResult(said), asked.length], [null, 0]);
    check('a beep, after an answer - the greeting\'s "no one is available": the message', await actOnVerdict(said, 'beep', twilioTakes(true)), {
      action: 'voicemail',
      tookOver: true,
    });
    asked.length = 0;

    const { callId: keyed } = await placedCall('+15550000904', 'CA-VM-4');
    await answer(keyed, '5', false);
    check('a key pressed - any key: a person, beep or not', await actOnVerdict(keyed, 'beep', twilioTakes(true)), {
      action: 'carry_on',
      tookOver: false,
    });

    const { callId: taken } = await placedCall('+15550000905', 'CA-VM-5');
    const ana = (
      await pool.query(`INSERT INTO users (email, name, role, password_hash) VALUES ('ana-vm@example.com', 'Ana', 'agent', 'x') RETURNING id`)
    ).rows[0].id as number;
    await takeTransfer(taken, ana);
    check('someone took the transfer: carries on, beep or not', await actOnVerdict(taken, 'beep', twilioTakes(true)), {
      action: 'carry_on',
      tookOver: false,
    });

    const { callId: fax } = await placedCall('+15550000906', 'CA-VM-6');
    await recordAnsweredBy({ callSid: 'CA-VM-6', answeredBy: 'fax' });
    check('a fax, nothing answered: hung up on', await actOnVerdict(fax, 'fax', twilioTakes(true)), {
      action: 'hang_up',
      tookOver: true,
    });
    check('unanswered, and taken over', [await scriptResult(fax), await takenByVerdict(fax)], ['unanswered', true]);
    asked.length = 0;
    check('an unanswered call no fax took is not "taken over"', await takenByVerdict(over), false);

    // A ring from hold cut short by the message (T17): over at once.
    const { callId: held } = await placedCall('+15550000909', 'CA-VM-9');
    await holdCall(held);
    const offerOf = async () =>
      (await pool.query(`SELECT outcome, ended_at IS NOT NULL AS ended FROM call_offers WHERE call_id = $1`, [held])).rows[0];
    await pool.query(`INSERT INTO call_offers (call_id, agent_id) VALUES ($1, $2)`, [held, ana]);
    await actOnVerdict(held, 'beep', twilioTakes(false));
    check('Twilio refusing: the ring from hold left as it was', await offerOf(), { outcome: null, ended: false });
    check('a beep while it rang from hold: the message', (await actOnVerdict(held, 'beep', twilioTakes(true)))?.action, 'voicemail');
    check('and that ring over at once - its person free for another lead', await offerOf(), { outcome: 'failed', ended: true });
    asked.length = 0;

    check('a row that is not an automated call of ours', await actOnVerdict(999999, 'beep', twilioTakes(true)), null);
    check('Twilio never asked for it', asked.length, 0);

    // The call is locked while the verdict decides: an answer arriving while
    // Twilio is being asked waits, then finds the message has the call.
    const { callId: race } = await placedCall('+15550000907', 'CA-VM-7');
    let release: () => void = () => undefined;
    const slowTwilio = async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return true;
    };
    const verdict = actOnVerdict(race, 'beep', slowTwilio);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const late = answer(race, null, true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    check('an answer kept at the same moment waits for the verdict', (await verdict)?.action, 'voicemail');
    check('then is not kept: the message has the call', (await late).takenByVerdict, true);

    // Two verdicts at once - Twilio sending it twice: one takeover.
    const { callId: twice } = await placedCall('+15550000908', 'CA-VM-8');
    asked.length = 0;
    const both = await Promise.all([actOnVerdict(twice, 'beep', twilioTakes(true)), actOnVerdict(twice, 'beep', twilioTakes(true))]);
    check('two verdicts at once: one takes the call over, the other carries on', both.map((b) => b?.action).sort(), [
      'carry_on',
      'voicemail',
    ]);
    check('Twilio asked once', asked.length, 1);
  }

  console.log('\neach robot call knows the conversation it is for (B15)');
  {
    const conversationOfCall = async (callId: number) =>
      (await pool.query(`SELECT conversation_id FROM calls WHERE id = $1`, [callId])).rows[0].conversation_id;
    const conversationsOf = async (leadId: number): Promise<number[]> =>
      (await pool.query(`SELECT id FROM conversations WHERE lead_id = $1 ORDER BY created_at, id`, [leadId])).rows.map((r) => r.id);
    const refusal = async (q: { query: typeof pool.query }, sql: string, values: unknown[]) => {
      try {
        await q.query(sql, values);
        return '';
      } catch (err) {
        return (err as Error).message;
      }
    };

    const { leadId: una, callId: unaCall } = await placedCall('+15550000630', 'CA-B15-1');
    const [unaConversation] = await conversationsOf(una);
    check('a placed call carries the conversation it is for', await conversationOfCall(unaCall), unaConversation);

    // Back for a second conversation: a call named for the first keeps it - the
    // code writes the conversation; nothing guesses over it.
    const { leadId: back, conversationId: first } = await seedLead(pool, {
      phone: '+15550000631', firstName: 'Pat', received: { ago: '10 days' },
      conversation: { status: 'completed', step: 30, score: 60, tier: 'WARM', completedAt: { ago: '9 days' } },
    });
    await seedArrival(pool, back, { result: 'started', at: { ago: '1 day' }, conversation: { start: 'open' } });
    const named = await startAutomatedCall({ leadId: back, conversationId: first!, mayRing: ANY });
    check('named for an earlier conversation, it keeps that one', named.ok ? await conversationOfCall(named.callId) : named.reason, first);
    // The new conversation has its own call (B17): one for the first does not use it.
    const newest = await startRobotCall(back);
    check('the newest has its own call - the person\'s second', newest.ok ? await conversationOfCall(newest.callId) : newest.reason, (await conversationsOf(back))[1]);
    check('and only one: a third, for it, refused as already called', await startRobotCall(back), { ok: false, reason: 'already_called' });
    check('as is one more for the first', await startAutomatedCall({ leadId: back, conversationId: first!, mayRing: ANY }), { ok: false, reason: 'already_called' });

    const other = await makeLead('+15550000632');
    const stranger = await makeLead('+15550000633');
    let foreign = '';
    try {
      await startAutomatedCall({ leadId: stranger, conversationId: (await conversationsOf(other))[0], mayRing: ANY });
    } catch (err) {
      foreign = (err as Error).message;
    }
    check('another lead\'s conversation: refused (calls_conversation_fk)', /calls_conversation_fk/.test(foreign), true);
    check('and nothing written - no call, no record of one', (await pool.query(
      `SELECT (SELECT count(*)::int FROM calls WHERE lead_id = $1) AS calls,
              (SELECT count(*)::int FROM activity_log WHERE lead_id = $1 AND action = 'call.started') AS started`, [stranger])).rows[0],
      { calls: 0, started: 0 });

    const { leadId: none } = await seedLead(pool, { phone: '+15550000634', firstName: 'Pat', conversation: null });
    check('an automated call with no conversation: refused (calls_automated_has_conversation)',
      /calls_automated_has_conversation/.test(await refusal(pool, `INSERT INTO calls (lead_id, direction, started_at) VALUES ($1, 'automated', now())`, [none])), true);
    const nora = (await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('nora-b15@example.com', 'x', 'Nora', 'agent') RETURNING id`)).rows[0].id;
    check('an agent\'s call to the same lead needs none',
      await refusal(pool, `INSERT INTO calls (lead_id, agent_id, direction, started_at) VALUES ($1, $2, 'outbound', now())`, [none, nora]), '');

    // One per conversation - the only index on it since B17 - and the same
    // exception, a call Twilio never placed.
    const second = `INSERT INTO calls (lead_id, conversation_id, direction, started_at) VALUES ($1, $2, 'automated', now())`;
    check('a second automated call for one conversation: refused (calls_one_automated_per_conversation)',
      /calls_one_automated_per_conversation/.test(await refusal(pool, second, [una, unaConversation])), true);
    await pool.query(`UPDATE calls SET script_result = 'not_placed', outcome = 'failed', ended_at = now() - interval '1 hour' WHERE id = $1`, [unaCall]);
    check('after one Twilio never placed, the conversation can be called', await refusal(pool, second, [una, unaConversation]), '');
  }

  console.log('\neach call speaks its own bucket\'s script (B18)');
  {
    // Two buckets with a script each, a third with none - as every new bucket.
    // Their calls on: whether a bucket's calls are on is B34's, below.
    const weightloss = await seedBucket(pool, { key: 'weightloss', name: 'Weight loss', script: true, calls: true });
    const noScript = await seedBucket(pool, { key: 'skincare', name: 'Skin care', calls: true });
    const open: ConversationSpec = { status: 'open', step: 10 };
    const antibioticsCall = await placedCall('+15550000650', 'CA-B18-A');
    const weightlossCall = await placedCall('+15550000651', 'CA-B18-W', open, weightloss.bucketId);
    // The script's questions; its voicemail and stop line its bucket's since B50.
    const said = async (callId: number) => {
      const [s, lines] = [await loadScriptForCall(pool, callId), await loadCallLines(pool, callId)];
      return s && { key: s.key, first: s.steps[0].body, voicemail: lines?.voicemailBody, stop: lines?.optOutBody };
    };
    const antibiotics = await said(antibioticsCall.callId);
    check('a call in antibiotics: antibiotics\' script', antibiotics?.key, 'antibiotics');
    check('a call in weight loss: its own - its first question, voicemail and stop line',
      await said(weightlossCall.callId), {
        key: 'weightloss',
        first: `Weight loss: ${antibiotics?.first}`,
        voicemail: `Weight loss: ${antibiotics?.voicemail}`,
        stop: `Weight loss: ${antibiotics?.stop}`,
      });

    // A call Seri took, with no answer on the script: the ring shows its own script's first step (A14).
    await pool.query(`UPDATE calls SET ai_started_at = now(), ai_knowledge_version = 'v' WHERE id = ANY($1)`, [[antibioticsCall.callId, weightlossCall.callId]]);
    const firstStep = async (scriptKey: string) =>
      (await pool.query(`SELECT s.id FROM call_steps s JOIN call_scripts c ON c.id = s.script_id WHERE c.key = $1 ORDER BY s.position LIMIT 1`, [scriptKey])).rows[0].id;
    check('a transfer from Seri: the offer is its own script\'s first step',
      [(await transferContext(antibioticsCall.callId))?.yesStep?.id, (await transferContext(weightlossCall.callId))?.yesStep?.id],
      [await firstStep('antibiotics'), await firstStep('weightloss')]);
    check('and its heading, read with it - the ring needs no script (B53)', (await transferContext(antibioticsCall.callId))?.yesStep?.heading, 'Offer');

    // Back for weight loss after an antibiotics call: each call keeps its own.
    const back = await makeLead('+15550000652');
    const first = await startRobotCall(back);
    await pool.query(`UPDATE conversations SET status = 'expired' WHERE lead_id = $1`, [back]);
    await seedArrival(pool, back, { result: 'started', at: 'now', bucket: weightloss.bucketId, conversation: open });
    const second = await startRobotCall(back);
    check('a person in both: the first call still antibiotics\', the second weight loss\'',
      [first.ok && (await said(first.callId))?.key, second.ok && (await said(second.callId))?.key], ['antibiotics', 'weightloss']);

    // A bucket with no script: nothing to say, so no call.
    const { leadId: none } = await seedLead(pool, { phone: '+15550000653', firstName: 'Pat', bucket: noScript.bucketId, conversation: open });
    check('a bucket with no script, Seri off: refused, nothing to say - never another bucket\'s', await startRobotCall(none), { ok: false, reason: 'no_caller' });
    check('recorded as refused', (await lastRecord(none)).detail.reason, 'no_caller');
    // Seri taking it (B53): no script needed - what she says outside her words is the bucket's.
    const { conversationId: noneConversation } = (await pool.query(`SELECT id AS "conversationId" FROM conversations WHERE lead_id = $1`, [none])).rows[0];
    check('Seri on, but no knowledge pack for the bucket: refused - not hers to call (B36)',
      await startAutomatedCall({ leadId: none, conversationId: noneConversation, mayRing: ANY, seriOn: true }), { ok: false, reason: 'no_caller' });
    await pool.query(`UPDATE buckets SET knowledge_key = 'antibiotics' WHERE id = $1`, [noScript.bucketId]);
    check('Seri reachable, a pack, but her switch off for the bucket: refused (B35)',
      await startAutomatedCall({ leadId: none, conversationId: noneConversation, mayRing: ANY, seriOn: true }), { ok: false, reason: 'no_caller' });
    await pool.query(`UPDATE buckets SET ai_agent_on = true WHERE id = $1`, [noScript.bucketId]);
    check('her switch on for it, but not reachable - no key, or OpenAI down: refused',
      await startAutomatedCall({ leadId: none, conversationId: noneConversation, mayRing: ANY, seriOn: false }), { ok: false, reason: 'no_caller' });
    const withSeri = await startAutomatedCall({ leadId: none, conversationId: noneConversation, mayRing: ANY, seriOn: true });
    check('Seri on for it, reachable, with a pack: placed, with no script (B53)', withSeri.ok, true);
    if (withSeri.ok) {
      await pool.query(`UPDATE calls SET ai_started_at = now(), ai_knowledge_version = 'v' WHERE id = $1`, [withSeri.callId]);
      check('her transfer rings as a yes to no step - there is none', (await transferContext(withSeri.callId))?.yesStep, null);
      check('and its lines are its bucket\'s', (await loadCallLines(pool, withSeri.callId))?.busyBody, `Skin care: ${(await loadCallLines(pool, antibioticsCall.callId))?.busyBody}`);
    }
    check('and no script for a row that is not a robot call', await loadScriptForCall(pool, 999999), null);

    console.log('\neach call\'s lines are its bucket\'s - script or no script (B50)');
    const lines = async (callId: number) => {
      const l = await loadCallLines(pool, callId);
      return l && [l.optOutBody, l.voicemailBody, l.linkText, l.optOutWords.length];
    };
    const ab = (await loadCallLines(pool, antibioticsCall.callId))!;
    check('Seri\'s settings for each call: her stop line and words its bucket\'s',
      [(await pgRelayStore(pool).callSettings(antibioticsCall.callId)).lines?.optOutBody, (await pgRelayStore(pool).callSettings(weightlossCall.callId)).lines?.optOutBody],
      [ab.optOutBody, `Weight loss: ${ab.optOutBody}`]);
    // A robot call in the bucket with no script - written by hand, as the robot places none there yet (B53).
    const { leadId: bare, conversationId: bareConversation } = await seedLead(pool, { phone: '+15550000654', firstName: 'Pat', bucket: noScript.bucketId, conversation: open });
    const bareCall = (await pool.query(`INSERT INTO calls (lead_id, conversation_id, direction, started_at) VALUES ($1, $2, 'automated', now()) RETURNING id`, [bare, bareConversation])).rows[0].id;
    check('a call in a bucket with no script: no script, but its lines',
      [await loadScriptForCall(pool, bareCall), await lines(bareCall)],
      [null, [`Skin care: ${ab.optOutBody}`, `Skin care: ${ab.voicemailBody}`, `Skin care: ${ab.linkText}`, ab.optOutWords.length]]);
    // The script's own four, kept while 035 deploys, are not what is read.
    await pool.query(`UPDATE call_scripts SET opt_out_body = 'old', voicemail_body = 'old', link_text = 'old' WHERE key = 'weightloss'`);
    check('the script\'s own four changed: the call\'s lines still its bucket\'s', (await lines(weightlossCall.callId))?.[0], `Weight loss: ${ab.optOutBody}`);
    const theirs = (await pool.query(`INSERT INTO calls (lead_id, conversation_id, twilio_call_sid, direction, started_at) VALUES ($1, $2, 'CA-B50-IN', 'inbound', now()) RETURNING id`, [bare, bareConversation])).rows[0].id;
    check('no lines for a call that is not the robot\'s, nor for none', [await loadCallLines(pool, theirs), await loadCallLines(pool, 999999)], [null, null]);
  }

  console.log('\na bucket\'s calls switched off - refused under the lead\'s lock (B34)');
  {
    const open: ConversationSpec = { status: 'open', step: 10 };
    // A new bucket's calls start off, script or no script.
    const haircare = await seedBucket(pool, { key: 'haircare', name: 'Hair care', script: true });
    const { leadId: inOff } = await seedLead(pool, { phone: '+15550000660', firstName: 'Pat', bucket: haircare.bucketId, conversation: open });
    check('a bucket whose calls are off: refused', await startRobotCall(inOff), { ok: false, reason: 'bucket_off' });
    check('recorded, why', (await lastRecord(inOff)).detail, { reason: 'bucket_off', direction: 'automated' });
    check('no row for it', await automatedCalls(inOff), 0);
    await switchCalls(pool, haircare.bucketId, true);
    check('switched on: placed', (await startRobotCall(inOff)).ok, true);

    // Switched off after the dialler's look, before the call: the lock reads it again.
    const antibiotics = (await bucketByKey(pool, 'antibiotics'))!;
    const late = await makeLead('+15550000661');
    await switchCalls(pool, antibiotics, false);
    check('antibiotics switched off just before the call: refused', await startRobotCall(late), { ok: false, reason: 'bucket_off' });
    check('no row for it', await automatedCalls(late), 0);
    await switchCalls(pool, antibiotics, true);
    check('on again: placed', (await startRobotCall(late)).ok, true);

    // Off and no script: off is said - switching on is the first thing it needs.
    const bare = await seedBucket(pool, { key: 'eyecare', name: 'Eye care' });
    const { leadId: inBare } = await seedLead(pool, { phone: '+15550000662', firstName: 'Pat', bucket: bare.bucketId, conversation: open });
    check('off, and no script: refused as off', await startRobotCall(inBare), { ok: false, reason: 'bucket_off' });
    // Blocked, in a bucket switched off: blocked is said - it outlasts any switch.
    const { leadId: blockedOff } = await seedLead(pool, { phone: '+15550000663', firstName: 'Pat', bucket: bare.bucketId, conversation: open });
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ('+15550000663', 'sms_stop')`);
    check('blocked, and off: refused as blocked', await startRobotCall(blockedOff), { ok: false, reason: 'blocked' });
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
