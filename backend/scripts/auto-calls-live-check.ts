/**
 * Proves db/auto-calls.ts against a real Postgres - T12 and T13,
 * docs/AUTO-CALLS.md.
 *
 * What a mock cannot show: that an automated call's row is written with no
 * agent and its `call.started` record, before anything rings; that every
 * refusal - unknown lead, blocked number, a second call, its bucket's calls
 * switched off (B34) - read under the lead's lock, so a switch made after the
 * dialler looked still holds - nobody to answer it (Seri off for its bucket,
 * whatever robot script it once had - B54), a number that is not one of ours -
 * writes no row and leaves its record; that a
 * webhook can only ever be linked to the row it names and to one Twilio call;
 * that a call Twilio refused is ended once, as failed; that the end is saved
 * as every call's is; that two placements racing for one lead place one
 * call; that how a call ended is kept once however often Twilio sends it, a
 * result is never overwritten, and a stop blocks the number once; and that a
 * call's end gives a call with no result its result; and that a transfer goes to whoever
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
import { newestConversationId, newestConversationOf, callsOnFor, startRobotCall } from './robot-call';
import { seedArrival, seedBucket, seedCallList, seedLead, seedListCall, seedListCustomer, type ConversationSpec } from './seed';
import { keyTurn } from '../src/ai/relay-messages';
import { endAiCall, pgRelayStore, saveTurn, startAiCall, startComeback } from '../src/ai/relay-store';
import { listQueue } from '../src/db/queue';
import { blockNumber, DNC_REASONS } from '../src/db/dnc';
import { bucketByKey, switchCalls } from '../src/db/buckets';
import { loadCallLines } from '../src/db/call-script';
import {
  actOnVerdict,
  callsOnHold,
  failAutomatedCall,
  holdCall,
  holdState,
  keepCallResult,
  linkAutomatedCall,
  listCallResult,
  missTransfer,
  seriComesBack,
  settleAutomatedCall,
  startCallBack,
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
  // Every automated call is Seri's since B54: her switch on for antibiotics, which a fresh database has off (039).
  await callsOnFor(pool);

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

    // With no arrival - which no lead holds since 045 - a lead has no permission to be called (F04).
    const ungranted = (await seedLead(pool, { phone: '+15550000598', firstName: 'Pat', conversation: { start: 'open' }, arrival: false })).leadId;
    check('no permission to be called', await startRobotCall(ungranted), { ok: false, reason: 'no_permission' });
    check('recorded, why', (await lastRecord(ungranted)).detail, { reason: 'no_permission', direction: 'automated' });
    check('no row for it', await automatedCalls(ungranted), 0);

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

    const unanswered = await makeLead('+15550000505');
    await pool.query(`UPDATE buckets SET calls_on = false WHERE key = 'antibiotics'`);
    check('its bucket\'s calls switched off - the one switch, Seri\'s too (B58): refused', await startRobotCall(unanswered), {
      ok: false,
      reason: 'bucket_off',
    });
    // Its calls on, but no pack: Seri cannot take it, and nobody else may.
    await pool.query(`UPDATE buckets SET calls_on = true, knowledge_key = NULL WHERE key = 'antibiotics'`);
    check('its calls on, but no knowledge pack - nobody to answer it', await startRobotCall(unanswered), {
      ok: false,
      reason: 'no_caller',
    });
    // As it was before 040 switched it off: a script answers no call since B54.
    await pool.query(`UPDATE call_scripts SET is_active = true WHERE key = 'antibiotics'`);
    check('its old robot script switched on again: still refused (B54)', await startRobotCall(unanswered), {
      ok: false,
      reason: 'no_caller',
    });
    await pool.query(`UPDATE call_scripts SET is_active = false`);
    await pool.query(`UPDATE buckets SET knowledge_key = 'antibiotics' WHERE key = 'antibiotics'`);
    await callsOnFor(pool);
    check(
      'its calls on, with its pack, but her not reachable - no key, or OpenAI down: refused',
      await startAutomatedCall({ leadId: unanswered, conversationId: (await newestConversationId(pool, unanswered))!, mayRing: ANY }),
      { ok: false, reason: 'no_caller' }
    );
    check('no row for it', await automatedCalls(unanswered), 0);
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
    check('recorded, and never a missed call', ended, { recorded: true, missedLeadId: null, outcome: 'answered' });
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

  console.log('\nkeeping how it ended - once, never overwritten (T13, A14)');
  {
    const { callId, leadId } = await placedCall('+15550000508', 'CA-ANS-1');
    const missed = { callId, result: 'transfer_missed' as const, blockNumber: false };
    check('saved, naming the call\'s lead', await keepCallResult(missed), { saved: true, leadId, takenByVerdict: false, callbackId: null });
    check('the call\'s result saved', await scriptResult(callId), 'transfer_missed');

    check('the same request again saves nothing new', await keepCallResult(missed), { saved: false, leadId, takenByVerdict: false, callbackId: null });

    await keepCallResult({ ...missed, result: 'no_response' });
    check('a result is never overwritten', await scriptResult(callId), 'transfer_missed');

    const { callId: quiet, leadId: quietLead } = await placedCall('+15550000509', 'CA-ANS-2');
    check('a hang-up with nothing decided: nothing kept', await keepCallResult({ callId: quiet, result: null, blockNumber: false }), {
      saved: false,
      leadId: quietLead,
      takenByVerdict: false,
      callbackId: null,
    });
    check('no result', await scriptResult(quiet), null);

    check('a row that is not an automated call\'s: nothing kept', await keepCallResult({ ...missed, callId: 999999 }), {
      saved: false,
      leadId: null,
      takenByVerdict: false,
      callbackId: null,
    });
  }

  console.log('\nstop - the number blocked, once (T13), and the text questions ended');
  {
    // Still waiting on the first text's question, as most leads the robot calls are.
    const { leadId, callId } = await placedCall('+15550000511', 'CA-STOP-1');
    const stop = { callId, result: 'opted_out' as const, blockNumber: true };
    await keepCallResult(stop);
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

    await keepCallResult(stop);
    const blocks = async (phone: string) =>
      (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'dnc.blocked' AND detail->>'phone' = $1`, [phone]))
        .rows[0].n;
    check('the same request again does not block it again', await blocks('+15550000511'), 1);

    const { leadId: finishedLead, callId: finishedCall } = await placedCall('+15550000520', 'CA-STOP-3', {
      status: 'completed', step: 30, score: 60, tier: 'WARM', completedAt: 'now',
    });
    await keepCallResult({ ...stop, callId: finishedCall });
    check('a conversation already finished keeps its status', await conversations(finishedLead), ['completed']);

    const { callId: already } = await placedCall('+15550000512', 'CA-STOP-2');
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ('+15550000512', 'sms_stop')`);
    await keepCallResult({ ...stop, callId: already });
    const kept = (await pool.query(`SELECT reason FROM dnc_list WHERE phone = '+15550000512'`)).rows[0];
    check('a number already blocked keeps its block and its reason', [kept.reason, await blocks('+15550000512')], ['sms_stop', 0]);
  }

  console.log('\nthe end of a call gives a call with no result its result (T13)');
  {
    const { callId: answered } = await placedCall('+15550000513', 'CA-END-1');
    await finishCall({ callSid: 'CA-END-1', outcome: 'answered', durationSec: 9 });
    await settleAutomatedCall(answered);
    check('answered, nothing decided: hung_up', await scriptResult(answered), 'hung_up');

    const { callId: rang } = await placedCall('+15550000514', 'CA-END-2');
    await finishCall({ callSid: 'CA-END-2', outcome: 'no_answer', durationSec: 0 });
    await settleAutomatedCall(rang);
    check('never answered: unanswered', await scriptResult(rang), 'unanswered');

    const { callId: finished } = await placedCall('+15550000515', 'CA-END-3');
    await keepCallResult({ callId: finished, result: 'not_interested', blockNumber: false });
    await finishCall({ callSid: 'CA-END-3', outcome: 'answered', durationSec: 20 });
    await settleAutomatedCall(finished);
    check('a call that reached its own end keeps its result', await scriptResult(finished), 'not_interested');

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
    check('what a ring says: the lead, and who holds them - rung first if free (T15b) - no step since B54', await transferContext(callId), {
      kind: 'lead',
      lead: { id: leadId, name: 'Priya Sharma', phone: '+15550000521' },
      heldBy: sam,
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
    /** Seri taking the call - every automated call is hers since B54 - and the lead's words or key to her, as her relay keeps them. */
    const seriOn = (callId: number) =>
      pool.query(`UPDATE calls SET ai_started_at = now(), ai_knowledge_version = 'v', ai_knowledge_key = 'antibiotics' WHERE id = $1`, [callId]);
    const leadSays = (callId: number, text: string) => saveTurn(pool, { callId, who: 'lead', text });
    /** How her part ended, as /auto/ai-after keeps it: here a "no" she ended on. */
    const ended = (callId: number) => keepCallResult({ callId, result: 'not_interested', blockNumber: false });

    const { callId: quiet } = await placedCall('+15550000901', 'CA-VM-1');
    await seriOn(quiet);
    check('a machine, nothing said to her: the message', await actOnVerdict(quiet, 'machine', twilioTakes(true)), {
      action: 'voicemail',
      tookOver: true,
    });
    check('asked of Twilio for this call', asked.pop(), ['voicemail', 'CA-VM-1']);
    check('voicemail_left, and the call is the message\'s now', [await scriptResult(quiet), await takenByVerdict(quiet)], [
      'voicemail_left',
      true,
    ]);
    check('how her part ended, sent after it, is not kept', await ended(quiet), {
      saved: false,
      leadId: (await pool.query(`SELECT lead_id FROM calls WHERE id = $1`, [quiet])).rows[0].lead_id,
      takenByVerdict: true,
      callbackId: null,
    });
    check('still the message\'s result', await scriptResult(quiet), 'voicemail_left');
    check('a second verdict: the call has its result - nothing more', await actOnVerdict(quiet, 'beep', twilioTakes(true)), {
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
    await seriOn(said);
    await leadSays(said, 'No');
    check('a machine with no beep, after the lead said something to her (call 24): carries on, Twilio not asked', await actOnVerdict(said, 'machine', twilioTakes(true)), {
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
    await seriOn(keyed);
    await leadSays(keyed, keyTurn('5'));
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

    // The call is locked while the verdict decides: how her part ended, arriving
    // while Twilio is being asked, waits, then finds the message has the call.
    const { callId: race } = await placedCall('+15550000907', 'CA-VM-7');
    await seriOn(race);
    let release: () => void = () => undefined;
    const slowTwilio = async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return true;
    };
    const verdict = actOnVerdict(race, 'beep', slowTwilio);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const late = ended(race);
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    check('a result kept at the same moment waits for the verdict', (await verdict)?.action, 'voicemail');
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
    const named = await startAutomatedCall({ leadId: back, conversationId: first!, mayRing: ANY, seriOn: true });
    check('named for an earlier conversation, it keeps that one', named.ok ? await conversationOfCall(named.callId) : named.reason, first);
    // The new conversation has its own call (B17): one for the first does not use it.
    const newest = await startRobotCall(back);
    check('the newest has its own call - the person\'s second', newest.ok ? await conversationOfCall(newest.callId) : newest.reason, (await conversationsOf(back))[1]);
    check('and only one: a third, for it, refused as already called', await startRobotCall(back), { ok: false, reason: 'already_called' });
    check('as is one more for the first', await startAutomatedCall({ leadId: back, conversationId: first!, mayRing: ANY, seriOn: true }), { ok: false, reason: 'already_called' });

    const other = await makeLead('+15550000632');
    const stranger = await makeLead('+15550000633');
    let foreign = '';
    try {
      await startAutomatedCall({ leadId: stranger, conversationId: (await conversationsOf(other))[0], mayRing: ANY, seriOn: true });
    } catch (err) {
      foreign = (err as Error).message;
    }
    check('another lead\'s conversation: refused (calls_conversation_fk)', /calls_conversation_fk/.test(foreign), true);
    check('and nothing written - no call, no record of one', (await pool.query(
      `SELECT (SELECT count(*)::int FROM calls WHERE lead_id = $1) AS calls,
              (SELECT count(*)::int FROM activity_log WHERE lead_id = $1 AND action = 'call.started') AS started`, [stranger])).rows[0],
      { calls: 0, started: 0 });

    const { leadId: none } = await seedLead(pool, { phone: '+15550000634', firstName: 'Pat', conversation: null });
    check('an automated call with no conversation - nor a list customer: refused (calls_automated_has_source, 048)',
      /calls_automated_has_source/.test(await refusal(pool, `INSERT INTO calls (lead_id, direction, started_at) VALUES ($1, 'automated', now())`, [none])), true);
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

  console.log('\neach call speaks its own bucket\'s lines (B18, B50, B53)');
  {
    // A bucket of Seri's, and one with her off - as every new bucket starts.
    // Their calls on: whether a bucket's calls are on is B34's, below.
    const weightloss = await seedBucket(pool, { key: 'weightloss', name: 'Weight loss', pack: true, calls: true });
    const noSeri = await seedBucket(pool, { key: 'skincare', name: 'Skin care', calls: true });
    const open: ConversationSpec = { status: 'open', step: 10 };
    const antibioticsCall = await placedCall('+15550000650', 'CA-B18-A');
    const weightlossCall = await placedCall('+15550000651', 'CA-B18-W', open, weightloss.bucketId);
    // Its voicemail and stop line, its bucket's since B50.
    const said = async (callId: number) => {
      const lines = await loadCallLines(pool, callId);
      return lines && { voicemail: lines.voicemailBody, stop: lines.optOutBody };
    };
    const antibiotics = await said(antibioticsCall.callId);
    check('a call in antibiotics: antibiotics\' lines', antibiotics?.stop, 'Okay, we will not call you again. Goodbye.');
    check('a call in weight loss: its own - its voicemail and stop line',
      await said(weightlossCall.callId), {
        voicemail: `Weight loss: ${antibiotics?.voicemail}`,
        stop: `Weight loss: ${antibiotics?.stop}`,
      });

    // Back for weight loss after an antibiotics call: each call keeps its own.
    const back = await makeLead('+15550000652');
    const first = await startRobotCall(back);
    await pool.query(`UPDATE conversations SET status = 'expired' WHERE lead_id = $1`, [back]);
    await seedArrival(pool, back, { result: 'started', at: 'now', bucket: weightloss.bucketId, conversation: open });
    const second = await startRobotCall(back);
    check('a person in both: the first call still antibiotics\', the second weight loss\'',
      [first.ok && (await said(first.callId))?.stop, second.ok && (await said(second.callId))?.stop], [antibiotics?.stop, `Weight loss: ${antibiotics?.stop}`]);

    // A bucket with no pack: nobody to answer, so no call (B54).
    const { leadId: none } = await seedLead(pool, { phone: '+15550000653', firstName: 'Pat', bucket: noSeri.bucketId, conversation: open });
    check('a bucket with its calls on and no pack, her reachable: refused, nobody to answer - never another bucket\'s', await startRobotCall(none), { ok: false, reason: 'no_caller' });
    check('recorded as refused', (await lastRecord(none)).detail.reason, 'no_caller');
    // What she says outside her words is the bucket's (B53); she needs its calls on - her switch too (B58) - and a pack.
    const { conversationId: noneConversation } = (await pool.query(`SELECT id AS "conversationId" FROM conversations WHERE lead_id = $1`, [none])).rows[0];
    await pool.query(`UPDATE buckets SET knowledge_key = 'antibiotics', calls_on = false WHERE id = $1`, [noSeri.bucketId]);
    check('Seri reachable, a pack, but its calls off - the one switch: refused (B58)',
      await startAutomatedCall({ leadId: none, conversationId: noneConversation, mayRing: ANY, seriOn: true }), { ok: false, reason: 'bucket_off' });
    await pool.query(`UPDATE buckets SET calls_on = true WHERE id = $1`, [noSeri.bucketId]);
    check('its calls on, a pack, but her not reachable - no key, or OpenAI down: refused',
      await startAutomatedCall({ leadId: none, conversationId: noneConversation, mayRing: ANY, seriOn: false }), { ok: false, reason: 'no_caller' });
    const withSeri = await startAutomatedCall({ leadId: none, conversationId: noneConversation, mayRing: ANY, seriOn: true });
    check('its calls on, her reachable, with a pack: placed (B53)', withSeri.ok, true);
    if (withSeri.ok) {
      check('and its lines are its bucket\'s', (await loadCallLines(pool, withSeri.callId))?.busyBody, `Skin care: ${(await loadCallLines(pool, antibioticsCall.callId))?.busyBody}`);
    }

    console.log('\neach call\'s lines are its bucket\'s (B50)');
    const lines = async (callId: number) => {
      const l = await loadCallLines(pool, callId);
      return l && [l.optOutBody, l.voicemailBody, l.linkText, l.optOutWords.length];
    };
    const ab = (await loadCallLines(pool, antibioticsCall.callId))!;
    check('Seri\'s settings for each call: her stop line and words its bucket\'s',
      [(await pgRelayStore(pool).callSettings(antibioticsCall.callId)).lines?.optOutBody, (await pgRelayStore(pool).callSettings(weightlossCall.callId)).lines?.optOutBody],
      [ab.optOutBody, `Weight loss: ${ab.optOutBody}`]);
    // A robot call in skin care - written by hand, a call placed there before her switch went off.
    const { leadId: bare, conversationId: bareConversation } = await seedLead(pool, { phone: '+15550000654', firstName: 'Pat', bucket: noSeri.bucketId, conversation: open });
    const bareCall = (await pool.query(`INSERT INTO calls (lead_id, conversation_id, direction, started_at) VALUES ($1, $2, 'automated', now()) RETURNING id`, [bare, bareConversation])).rows[0].id;
    check('a call in another bucket: its lines',
      await lines(bareCall),
      [`Skin care: ${ab.optOutBody}`, `Skin care: ${ab.voicemailBody}`, `Skin care: ${ab.linkText}`, ab.optOutWords.length]);
    // Antibiotics' call: its bucket's lines - the only copy since B13 dropped the old script's.
    check('antibiotics\' call: its bucket\'s lines', (await lines(antibioticsCall.callId))?.[0], ab.optOutBody);
    // A call to us from the lead: its bucket's lines, for Seri answering it (F09).
    const theirs = (await pool.query(`INSERT INTO calls (lead_id, twilio_call_sid, direction, started_at) VALUES ($1, 'CA-B50-IN', 'inbound', now()) RETURNING id`, [bare])).rows[0].id;
    check('a call to us: its bucket\'s lines - the lead\'s newest conversation\'s (F09)', (await loadCallLines(pool, theirs))?.optOutBody, `Skin care: ${ab.optOutBody}`);
    const agent = (await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('lines-agent@example.com', 'x', 'Lines', 'agent') RETURNING id`)).rows[0].id;
    const own = (await pool.query(`INSERT INTO calls (lead_id, agent_id, twilio_call_sid, direction, started_at) VALUES ($1, $2, 'CA-B50-OUT', 'outbound', now()) RETURNING id`, [bare, agent])).rows[0].id;
    check('no lines for an agent\'s own call, nor for none', [await loadCallLines(pool, own), await loadCallLines(pool, 999999)], [null, null]);
  }

  console.log('\na bucket\'s calls switched off - refused under the lead\'s lock (B34)');
  {
    const open: ConversationSpec = { status: 'open', step: 10 };
    // A new bucket's calls start off, Seri on for it or not.
    const haircare = await seedBucket(pool, { key: 'haircare', name: 'Hair care', pack: true });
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

    // Off and Seri off: off is said - switching on is the first thing it needs.
    const bare = await seedBucket(pool, { key: 'eyecare', name: 'Eye care' });
    const { leadId: inBare } = await seedLead(pool, { phone: '+15550000662', firstName: 'Pat', bucket: bare.bucketId, conversation: open });
    check('off, and Seri off too: refused as off', await startRobotCall(inBare), { ok: false, reason: 'bucket_off' });
    // Blocked, in a bucket switched off: blocked is said - it outlasts any switch.
    const { leadId: blockedOff } = await seedLead(pool, { phone: '+15550000663', firstName: 'Pat', bucket: bare.bucketId, conversation: open });
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ('+15550000663', 'sms_stop')`);
    check('blocked, and off: refused as blocked', await startRobotCall(blockedOff), { ok: false, reason: 'blocked' });
  }

  // C02: a list customer's call is in the same table, with no lead. Every path a
  // robot call goes through runs over one, throws nothing and writes no lead -
  // the proof the hand-written row types cannot give. What each path *does*
  // for a list call is C13 to C16's.
  console.log('\na list customer\'s call through the robot\'s paths (C02)');
  {
    const listId = await seedCallList(pool, { state: 'calling' });
    const customer = (phone: string) => seedListCustomer(pool, listId, { phone });
    const leadsBefore = (await pool.query(`SELECT count(*)::int AS n, count(assigned_to)::int AS held FROM leads`)).rows[0];
    const row = async (id: number) =>
      (await pool.query(`SELECT lead_id, agent_id, script_result, held_at IS NOT NULL AS held FROM calls WHERE id = $1`, [id])).rows[0];

    const beep = await seedListCall(pool, await customer('+15555550811'), { callSid: 'LIST-V1', answeredBy: 'machine' });
    check(
      'the verdict: a beep, nothing pressed - the voicemail message',
      await actOnVerdict(beep, 'beep', async () => true),
      { action: 'voicemail', tookOver: true }
    );
    check('its result kept, no lead', await row(beep), { lead_id: null, agent_id: null, script_result: 'voicemail_left', held: false });

    const ended = await seedListCall(pool, await customer('+15555550812'), { callSid: 'LIST-S1', outcome: 'no_answer' });
    await settleAutomatedCall(ended);
    check('settled at its end: unanswered', await row(ended), { lead_id: null, agent_id: null, script_result: 'unanswered', held: false });

    const ringing = await seedListCall(pool, await customer('+15555550813'), { callSid: 'LIST-T1', answeredBy: 'human' });
    check(
      'its transfer context: the list customer, nobody holding them (C13)',
      (await transferContext(ringing))?.kind,
      'list'
    );
    check(
      'no result kept by the lead\'s path: the call is not locked there',
      await keepCallResult({ callId: ringing, result: 'transferred', blockNumber: false }),
      { saved: false, leadId: null, takenByVerdict: false, callbackId: null }
    );
    check('the call as it was', await row(ringing), { lead_id: null, agent_id: null, script_result: null, held: false });

    check('on hold', await holdCall(ringing), true);
    check('its place in line', (await holdState(ringing))?.place, 1);
    check('waiting with the rest', (await callsOnHold()).map((c) => c.callId), [ringing]);
    check(
      'held, recorded naming the list customer and no lead (C04)',
      (await pool.query(`SELECT lead_id, list_customer_id FROM activity_log WHERE action = 'call.held' AND (detail->>'callId')::int = $1`, [ringing])).rows,
      [{ lead_id: null, list_customer_id: (await pool.query(`SELECT list_customer_id FROM calls WHERE id = $1`, [ringing])).rows[0].list_customer_id }]
    );

    const refusedCustomer = await customer('+15555550814');
    const refused = await seedListCall(pool, refusedCustomer);
    await failAutomatedCall(refused, { status: 400, code: 21211, forTheNumber: true });
    check(
      'refused by Twilio: its end recorded naming the list customer and no lead (C04)',
      (await pool.query(`SELECT lead_id, list_customer_id, detail->>'reason' AS reason FROM activity_log WHERE action = 'call.ended' AND (detail->>'callId')::int = $1`, [refused])).rows,
      [{ lead_id: null, list_customer_id: refusedCustomer, reason: 'twilio_refused' }]
    );
    check('no lead made or held by any of it', (await pool.query(`SELECT count(*)::int AS n, count(assigned_to)::int AS held FROM leads`)).rows[0], leadsBefore);
  }

  console.log("\na list customer's transfer, and the call's result and key (C13)");
  {
    const users = async (email: string, active = true) =>
      (await pool.query(`INSERT INTO users (email, name, role, password_hash, is_active) VALUES ($1, $1, 'agent', 'x', $2) RETURNING id`, [email, active]))
        .rows[0].id as number;
    const ana = await users('ana-c13@example.com');
    const ben = await users('ben-c13@example.com');
    const gone = await users('gone-c13@example.com', false);
    const listId = await seedCallList(pool, { state: 'calling', name: 'December' });
    const customerId = await seedListCustomer(pool, listId, { phone: '+15555550821', firstName: 'Cleo' });
    const call = await seedListCall(pool, customerId, { callSid: 'LIST-X1', answeredBy: 'human', keyPressed: '1' });

    check('what the ring says: the customer, their list, nobody holding them', await transferContext(call), {
      kind: 'list',
      customer: { id: customerId, firstName: 'Cleo', phone: '+15555550821', listId, listName: 'December' },
      heldBy: null,
    });
    const leadsBefore = (await pool.query(`SELECT count(*)::int AS n, count(assigned_to)::int AS held FROM leads`)).rows[0];
    const pickUps = async () => (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'lead.picked_up'`)).rows[0].n;
    const pickUpsBefore = await pickUps();

    check('a deactivated account takes nothing', await takeTransfer(call, gone), { ok: false, reason: 'inactive' });
    check('Ana takes it: hers, no lead, no claim', await takeTransfer(call, ana), { ok: true, leadId: null, listCustomerId: customerId, tookOverFrom: null });
    check(
      'the call hers and transferred',
      (await pool.query(`SELECT agent_id, script_result FROM calls WHERE id = $1`, [call])).rows[0],
      { agent_id: ana, script_result: 'transferred' }
    );
    check(
      'call.transferred, naming the list customer and no lead, by Ana',
      (await pool.query(`SELECT actor_id, lead_id, list_customer_id, detail FROM activity_log WHERE action = 'call.transferred' AND (detail->>'callId')::int = $1`, [call])).rows,
      [{ actor_id: ana, lead_id: null, list_customer_id: customerId, detail: { callId: call } }]
    );
    check('no lead picked up, made or held', [await pickUps(), (await pool.query(`SELECT count(*)::int AS n, count(assigned_to)::int AS held FROM leads`)).rows[0]], [
      pickUpsBefore,
      leadsBefore,
    ]);
    check('the same request again: still hers, nothing new recorded', [
      await takeTransfer(call, ana),
      (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'call.transferred' AND (detail->>'callId')::int = $1`, [call])).rows[0].n,
    ], [{ ok: true, leadId: null, listCustomerId: customerId, tookOverFrom: null }, 1]);
    check('Ben cannot take a call Ana has', await takeTransfer(call, ben), { ok: false, reason: 'taken' });
    await pool.query(`UPDATE calls SET outcome = 'answered', ended_at = now() WHERE id = $1`, [call]);
    const over = await seedListCall(pool, await seedListCustomer(pool, listId, { phone: '+15555550822' }), { callSid: 'LIST-X2', outcome: 'no_answer' });
    check('a call already over: nobody to take', await takeTransfer(over, ana), { ok: false, reason: 'not_found' });

    // The result and the key, under the call's lock.
    const keyed = await seedListCall(pool, await seedListCustomer(pool, listId, { phone: '+15555550823' }), { callSid: 'LIST-K1', answeredBy: 'human' });
    check('a 2 pressed: the key kept', await listCallResult(keyed, { key: '2' }), { saved: false, keySaved: true, takenByVerdict: false });
    check('a key again: the first stands', await listCallResult(keyed, { key: '1' }), { saved: false, keySaved: false, takenByVerdict: false });
    check('its result: kept once', await listCallResult(keyed, { result: 'no_response' }), { saved: true, keySaved: false, takenByVerdict: false });
    check('a second result: not kept', await listCallResult(keyed, { result: 'hung_up' }), { saved: false, keySaved: false, takenByVerdict: false });
    check(
      'the call: the key, when, and the result',
      (await pool.query(`SELECT key_pressed, pressed_at IS NOT NULL AS pressed, script_result FROM calls WHERE id = $1`, [keyed])).rows[0],
      { key_pressed: '2', pressed: true, script_result: 'no_response' }
    );
    const machine = await seedListCall(pool, await seedListCustomer(pool, listId, { phone: '+15555550824' }), { callSid: 'LIST-K2', answeredBy: 'machine' });
    await actOnVerdict(machine, 'beep', async () => true);
    check('after the voicemail took the call: nothing kept, and said so', await listCallResult(machine, { key: '1' }), {
      saved: false,
      keySaved: false,
      takenByVerdict: true,
    });
    check('no key on it', (await pool.query(`SELECT key_pressed FROM calls WHERE id = $1`, [machine])).rows[0].key_pressed, null);
    const leadCall = (await pool.query(`SELECT id FROM calls WHERE lead_id IS NOT NULL AND direction = 'automated' AND outcome IS NULL ORDER BY id LIMIT 1`)).rows[0]?.id as number | undefined;
    if (leadCall !== undefined) {
      check("a lead's call: nothing kept through the list's path", await listCallResult(leadCall, { key: '1', result: 'transferred' }), {
        saved: false,
        keySaved: false,
        takenByVerdict: false,
      });
    }
  }

  console.log("\nevery call's record names its call's party (C04)");
  check(
    "a lead's call its lead, a list call its customer - never the other",
    (
      await pool.query(
        `SELECT count(*)::int AS n FROM activity_log a JOIN calls c ON c.id = (a.detail->>'callId')::int
         WHERE a.action IN ('call.ended', 'call.held', 'call.answered_by', 'call.missed')
           AND (a.lead_id IS DISTINCT FROM c.lead_id OR a.list_customer_id IS DISTINCT FROM c.list_customer_id)`
      )
    ).rows[0].n,
    0
  );

  console.log("\nSeri's own yes nobody took: she comes back (F23)");
  {
    const yes = async () => true;
    /** Seri's call, the lead said yes: her part ended with the transfer, Twilio's call linked. */
    const saidYes = async (phone: string, sid: string) => {
      const lead = await makeLead(phone);
      const started = await startRobotCall(lead);
      if (!started.ok) throw new Error(`refused: ${started.reason}`);
      await linkAutomatedCall(started.callId, sid);
      await startAiCall(pool, { callId: started.callId, callSid: sid, knowledgeKey: 'antibiotics', knowledgeVersion: 'v' });
      await endAiCall(pool, started.callId, { action: 'transfer_to_agent' });
      return { lead, callId: started.callId };
    };
    const rowOf = async (callId: number) =>
      (await pool.query(`SELECT script_result, ai_back_ended_with, seri_ready_at IS NOT NULL AS seri FROM calls WHERE id = $1`, [callId])).rows[0];

    const booked = await saidYes('+15550000720', 'CA-F23-1');
    check('nobody took it: she comes back - Twilio asking again, the same answer', [await seriComesBack(booked.callId, yes), await seriComesBack(booked.callId, async () => false)], [true, true]);
    check('marked hers, recorded once', [
      (await rowOf(booked.callId)).seri,
      (await pool.query(`SELECT detail->>'via' AS via FROM activity_log WHERE action = 'call.to_seri' AND lead_id = $1`, [booked.lead])).rows,
    ], [true, [{ via: 'transfer' }]]);
    check('her comeback starts on the call', (await startComeback(pool, { callId: booked.callId, callSid: 'CA-F23-1' })).ok, true);
    const later = new Date(Date.now() + 2 * 24 * 3600_000);
    await endAiCall(pool, booked.callId, { action: 'book_callback', at: later.toISOString(), timeZone: 'America/Phoenix', reason: 'Asked for a call back.' });
    const kept = await keepCallResult({ callId: booked.callId, result: 'callback_booked', blockNumber: false, callback: { at: later, note: 'Asked for a call back.', timeZone: 'America/Phoenix' } });
    await finishCall({ callSid: 'CA-F23-1', outcome: 'answered', durationSec: 150 });
    await settleAutomatedCall(booked.callId);
    check('a time booked: callback_booked, her comeback\'s end kept apart, her callback', [
      await rowOf(booked.callId),
      kept.callbackId !== null,
      (await pool.query(`SELECT reason FROM callbacks WHERE booked_by_call_id = $1`, [booked.callId])).rows,
    ], [{ script_result: 'callback_booked', ai_back_ended_with: 'book_callback', seri: true }, true, [{ reason: 'ai_booked' }]]);

    const gone = await saidYes('+15550000721', 'CA-F23-2');
    await seriComesBack(gone.callId, yes);
    await startComeback(pool, { callId: gone.callId, callSid: 'CA-F23-2' });
    await finishCall({ callSid: 'CA-F23-2', outcome: 'answered', durationSec: 60 });
    await settleAutomatedCall(gone.callId);
    check('hung up on her comeback, nothing booked: transfer_missed - they said yes and reached nobody', (await rowOf(gone.callId)).script_result, 'transfer_missed');
    check('first in the queue for it: a missed yes', (await listQueue({})).leads.find((l) => l.id === gone.lead)?.tag?.kind, 'wants_call');

    const unable = await saidYes('+15550000722', 'CA-F23-3');
    check('she cannot take it: not back, the busy line\'s to say', [await seriComesBack(unable.callId, async () => false), (await rowOf(unable.callId)).seri], [false, false]);
  }

  console.log("\nSeri's next-day call: the lock (F26)");
  {
    const ANYONE = () => true;
    /** A lead who rang us and hung up on her, a week ago. */
    const hungUp = async (phone: string) => {
      const lead = await makeLead(phone);
      const callId = Number(
        (
          await pool.query(
            `INSERT INTO calls (lead_id, direction, outcome, script_result, seri_ready_at, created_at, started_at, ended_at)
             VALUES ($1, 'inbound', 'missed', 'hung_up', now() - interval '8 days', now() - interval '8 days', now() - interval '8 days', now() - interval '8 days') RETURNING id`,
            [lead]
          )
        ).rows[0].id
      );
      return { lead, callId };
    };
    const refusalOf = async (callId: number) =>
      (await pool.query(`SELECT detail->>'reason' AS reason FROM activity_log WHERE action = 'call.refused' AND detail->>'callBackOf' = $1 ORDER BY id DESC LIMIT 1`, [String(callId)])).rows[0]?.reason;

    const ok = await hungUp('+15550000730');
    const started = await startCallBack({ callId: ok.callId, seriOn: true, held: [], mayRing: ANYONE });
    check('placed: the row to them, naming the call it returns, recorded', [
      started.ok,
      (await pool.query(`SELECT lead_id, direction, conversation_id IS NOT NULL AS has_conversation FROM calls WHERE call_back_of = $1`, [ok.callId])).rows,
      (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'call.started' AND detail->>'callBackOf' = $1`, [String(ok.callId)])).rows[0].n,
    ], [true, [{ lead_id: ok.lead, direction: 'automated', has_conversation: true }], 1]);
    check('a second for the same missed call: refused - already', [(await startCallBack({ callId: ok.callId, seriOn: true, held: [], mayRing: ANYONE })).ok, await refusalOf(ok.callId)], [false, 'already']);
    check('beside the robot\'s own call for the conversation: never in its way', (await pool.query(`SELECT count(*)::int AS n FROM calls WHERE lead_id = $1 AND direction = 'automated'`, [ok.lead])).rows[0].n, 1);

    check('no such call: not_found', (await startCallBack({ callId: 999999, seriOn: true, held: [], mayRing: ANYONE })).ok === false && (await refusalOf(999999)), 'not_found');
    const dnc = await hungUp('+15550000731');
    await blockNumber(pool, '+15550000731', DNC_REASONS.smsStop);
    check('on the DNC list: blocked', [(await startCallBack({ callId: dnc.callId, seriOn: true, held: [], mayRing: ANYONE })).ok, await refusalOf(dnc.callId)], [false, 'blocked']);
    const noGrant = (await seedLead(pool, { phone: '+15550000732', firstName: 'Pat', conversation: { start: 'open' }, arrival: false })).leadId;
    const noGrantCall = Number(
      (await pool.query(`INSERT INTO calls (lead_id, direction, outcome, script_result, seri_ready_at, started_at, ended_at) VALUES ($1, 'inbound', 'missed', 'hung_up', now(), now(), now()) RETURNING id`, [noGrant])).rows[0].id
    );
    check('no call permission: no_permission', [(await startCallBack({ callId: noGrantCall, seriOn: true, held: [], mayRing: ANYONE })).ok, await refusalOf(noGrantCall)], [false, 'no_permission']);
    const back = await hungUp('+15550000733');
    const agent = Number((await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('f26@example.com', 'x', 'F', 'agent') RETURNING id`)).rows[0].id);
    await pool.query(`INSERT INTO calls (lead_id, agent_id, direction, outcome, started_at, ended_at) VALUES ($1, $2, 'outbound', 'answered', now(), now())`, [back.lead, agent]);
    check('someone got back to them since: got_back', [(await startCallBack({ callId: back.callId, seriOn: true, held: [], mayRing: ANYONE })).ok, await refusalOf(back.callId)], [false, 'got_back']);
    const off = await hungUp('+15550000734');
    check('Seri off, or its bucket held back: bucket_off', [
      (await startCallBack({ callId: off.callId, seriOn: false, held: [], mayRing: ANYONE })).ok,
      await refusalOf(off.callId),
    ], [false, 'bucket_off']);
    // Its bucket's calls switch is never asked (F48): they called us, so it is no call to its leads.
    const wasOn = (await pool.query(`SELECT calls_on FROM buckets WHERE key = 'antibiotics'`)).rows[0].calls_on as boolean;
    await pool.query(`UPDATE buckets SET calls_on = false WHERE key = 'antibiotics'`);
    const switchedOff = await hungUp('+15550000736');
    check('its bucket\'s calls off: placed all the same (F48)', (await startCallBack({ callId: switchedOff.callId, seriOn: true, held: [], mayRing: ANYONE })).ok, true);
    await pool.query(`UPDATE buckets SET knowledge_key = NULL WHERE key = 'antibiotics'`);
    const unpacked = await hungUp('+15550000737');
    check('its bucket with no pack: bucket_off', [
      (await startCallBack({ callId: unpacked.callId, seriOn: true, held: [], mayRing: ANYONE })).ok,
      await refusalOf(unpacked.callId),
    ], [false, 'bucket_off']);
    await pool.query(`UPDATE buckets SET knowledge_key = 'antibiotics', calls_on = $1 WHERE key = 'antibiotics'`, [wasOn]);
    const notTest = await hungUp('+15550000735');
    check('outside production, not a test number: not_test_number', [
      (await startCallBack({ callId: notTest.callId, seriOn: true, held: [], mayRing: () => false })).ok,
      await refusalOf(notTest.callId),
    ], [false, 'not_test_number']);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
