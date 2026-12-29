/**
 * Proves db/agent-sms.ts and rule 2b against a real Postgres.
 *
 * The state machine's own tests prove the rule as a pure function. What they
 * cannot show is that the timestamp written by a send is the one the reply path
 * reads back - the column has to be in the UPDATE, in the SELECT, and mapped
 * onto the field the rule checks, and a break in any of those three silently
 * restores the automated questions.
 *
 * EZ Texting is stubbed: nothing is texted. It writes rows, so it refuses to
 * run against a database that holds any:
 *
 *   docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE sms_check'
 *   DATABASE_URL=postgres://app:app@localhost:5433/sms_check node scripts/migrate.js
 *   DATABASE_URL=postgres://app:app@localhost:5433/sms_check JWT_SECRET=x \
 *     EZT_USERNAME=x EZT_PASSWORD=x EZT_SEND_GROUP=x \n *     npx ts-node --transpile-only scripts/agent-sms-live-check.ts
 *
 * EZT_SEND_GROUP must be set because the real sendMessage runs - only its HTTP
 * call is stubbed.
 */
import { check, failureCount, verdict } from './check';
import { callsOnFor, startRobotCall } from './robot-call';
import { seedLead } from './seed';
import { pool } from '../src/db/pool';
import { antibiotics, replyAs, startFlow } from './live-flow';
import axios from 'axios';

// Stubbed at the HTTP boundary, not at sendMessage.
//
// Replacing sendMessage itself would skip the dnc_list check that lives inside
// it - the only thing stopping an agent texting a number that has opted out -
// and the script would then "prove" a compliance guard it had just removed.
// The first run of this file did exactly that. Stubbing axios.post leaves the
// real sendMessage, its EZT_SEND_GROUP guard and its dnc_list check in the
// path, and only the network call is faked. Nothing leaves the machine.
let sent: { to: string[]; body: string }[] = [];
let failNext: Error | null = null;
/**
 * Never reset, unlike `sent`. messages.ezt_message_id has a partial unique
 * index on outbound rows, so reusing an id across sections is a constraint
 * violation rather than a clean second message.
 */
let stubId = 0;
(axios as { post: unknown }).post = async (_url: string, payload: { toNumbers: string[]; message: string }) => {
  if (failNext) {
    const err = failNext;
    failNext = null;
    throw err;
  }
  sent.push({ to: payload.toNumbers, body: payload.message });
  return { data: { id: `stub-${++stubId}` } };
};

import { sendAgentSms } from '../src/db/agent-sms';
import { blockNumber, DNC_REASONS } from '../src/db/dnc';
import { getTimeline } from '../src/db/timeline';
import { getLeadDetail } from '../src/db/lead-detail';
import { startIncomingCall } from '../src/db/calls';
import { startConversation } from '../src/db/flows';
import { saveTurn } from '../src/ai/relay-store';


async function refuseIfNotEmpty(): Promise<void> {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM leads`);
  if (rows[0].n > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }
}

async function makeUser(name: string): Promise<number> {
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ($1, 'x', $2, 'agent') RETURNING id`,
    [`${name.toLowerCase()}@example.com`, name]
  );
  return rows[0].id;
}

/** A lead mid-flow: answered question 1, waiting on question 2. */
async function makeLeadMidFlow(phone: string): Promise<{ leadId: number; conversationId: number }> {
  const { leadId } = await seedLead(pool, { phone, firstName: 'Jordan', source: 'API', conversation: null });
  // Yes on question 1: on question 2, with 30 points.
  return { leadId, conversationId: await startFlow(leadId, ['1']) };
}

const tookOverAt = async (conversationId: number) =>
  (await pool.query(`SELECT agent_took_over_at FROM conversations WHERE id = $1`, [conversationId]))
    .rows[0].agent_took_over_at;

async function main(): Promise<void> {
  await refuseIfNotEmpty();
  const maya = await makeUser('Maya');

  console.log('\nsending one');
  {
    const { leadId, conversationId } = await makeLeadMidFlow('+15550000601');
    sent = [];

    const res = await sendAgentSms(leadId, maya, 'Hi Jordan, when suits for a call?');

    check('reports success', res.ok, true);
    check('the text went out', sent[0]?.body, 'Hi Jordan, when suits for a call?');
    // sendMessage strips the + before posting; dnc_list keeps E.164.
    check('to the lead', sent[0]?.to, ['15550000601']);
    check('names the agent', res.ok && res.message.agentName, 'Maya');
    check('and reports the take-over', res.ok && res.message.tookOver, true);
    check('the timestamp is set', (await tookOverAt(conversationId)) !== null, true);

    // sent_by is what makes the timeline call it an agent message rather than
    // one of ours.
    const kinds = (await getTimeline(leadId))?.map((e) => e.kind) ?? [];
    check('the timeline calls it an agent message', kinds.includes('agent_sms'), true);
    // The text and its record are one transaction (review R4, 2026-11-23).
    const recorded = await pool.query(
      `SELECT actor_id, (detail->>'tookOver')::boolean AS took_over FROM activity_log WHERE lead_id = $1 AND action = 'sms.sent'`,
      [leadId]
    );
    check('recorded as sms.sent, by her, once, as the take-over', recorded.rows, [{ actor_id: maya, took_over: true }]);
  }

  console.log('\nrule 2b, through the real reply path');
  {
    const { leadId, conversationId } = await makeLeadMidFlow('+15550000602');

    // Before the handoff: a valid answer advances and question 3 goes out.
    const before = await replyAs(leadId, '1');
    check('a reply before the handoff advances', before?.result.conversation.step, 30);
    check('and is scored', before?.result.conversation.score, 45);

    // A second lead, at the same place, whose agent then texts them.
    const taken = await makeLeadMidFlow('+15550000612');
    await sendAgentSms(taken.leadId, maya, 'Hi Jordan, when suits for a call?');

    // After: the same reply does nothing. This is the check the whole task is
    // for - the column written above has to reach the rule.
    const after = await replyAs(taken.leadId, '1');
    check('a reply after the handoff sends nothing', after?.result.send, []);
    check('is not scored', after?.result.conversation.score, 30);
    check('and does not advance', after?.result.conversation.step, 20);

    const row = await pool.query(
      `SELECT c.step, c.score, (SELECT count(*)::int FROM conversation_answers a WHERE a.conversation_id = c.id) AS answers
       FROM conversations c WHERE c.id = $1`,
      [taken.conversationId]
    );
    check('the database agrees: one answer, the one given before', row.rows[0], { step: 20, score: 30, answers: 1 });
    void conversationId;

    // The conversation stays open, so the lead is still reachable and expiry
    // still applies - the agent's callback and disposition track it from here.
    check('the conversation stays open', after?.result.conversation.status, 'open');

    // has_unread_inbound is deliberately not checked here: it is set by the
    // webhook handler, which stores the message and flags the lead before
    // applyReply is ever called. Rule 2b changes nothing about that, and this
    // script drives applyReply directly, so the flag would always read false.
  }

  console.log('\nthe timestamp is set once');
  {
    const { leadId, conversationId } = await makeLeadMidFlow('+15550000603');

    const first = await sendAgentSms(leadId, maya, 'First');
    const at = await tookOverAt(conversationId);

    await new Promise((r) => setTimeout(r, 20));
    const second = await sendAgentSms(leadId, maya, 'Second');

    check('the first send takes over', first.ok && first.message.tookOver, true);
    // The handoff happened on the first message; the tenth should not rewrite it.
    check('the second does not', second.ok && second.message.tookOver, false);
    check('and the timestamp is unchanged', await tookOverAt(conversationId), at);

    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM messages WHERE lead_id = $1 AND sent_by = $2`,
      [leadId, maya]
    );
    check('both messages are stored', rows[0].n, 2);
  }

  console.log('\na blocked number');
  {
    const { leadId, conversationId } = await makeLeadMidFlow('+15550000604');
    await blockNumber(pool, '+15550000604', DNC_REASONS.smsStop);
    sent = [];

    const res = await sendAgentSms(leadId, maya, 'Hello');

    check('is refused', res.ok === false && res.reason, 'blocked');
    check('nothing is sent', sent.length, 0);
    const tried = await pool.query(`SELECT actor_id FROM activity_log WHERE lead_id = $1 AND action = 'sms.blocked'`, [leadId]);
    check('the try is recorded as sms.blocked, by her (review R4)', tried.rows.map((r) => r.actor_id), [maya]);
    check('nothing is stored', (await getTimeline(leadId))?.some((e) => e.kind === 'agent_sms'), false);
    // The questions must not stop on the strength of a message never sent.
    check('and no take-over is recorded', await tookOverAt(conversationId), null);
  }

  console.log('\na lead who may not be texted - one who called us (F02)');
  {
    const { leadId } = await seedLead(pool, { phone: '+15550000608', firstName: 'Cara', source: 'called_in', conversation: { start: 'open' } });
    sent = [];

    const res = await sendAgentSms(leadId, maya, 'Hello');

    check('is refused', res.ok === false && res.reason, 'no_text_permission');
    check('nothing is sent', sent.length, 0);
    const tried = await pool.query(`SELECT actor_id, detail FROM activity_log WHERE lead_id = $1 AND action = 'sms.blocked'`, [leadId]);
    check('the try is recorded as sms.blocked, by her, saying why', tried.rows.map((r) => [r.actor_id, r.detail]), [[maya, { because: 'no_text_permission' }]]);
    check('nothing is stored', (await getTimeline(leadId))?.some((e) => e.kind === 'agent_sms'), false);
  }

  console.log('\na failed send');
  {
    const { leadId, conversationId } = await makeLeadMidFlow('+15550000605');
    failNext = new Error('upstream 500');

    const res = await sendAgentSms(leadId, maya, 'Hello');

    check('is reported', res.ok === false && res.reason, 'send_failed');
    // Kept, marked failed, so the thread shows it with a red "!" - Jeel,
    // 2026-09-28. Before that nothing was stored at all.
    const kept = (await getTimeline(leadId))?.filter((e) => e.kind === 'agent_sms') ?? [];
    check('is kept in the thread', kept.map((e) => e.detail.body), ['Hello']);
    check('marked failed', kept.map((e) => e.detail.deliveryStatus), ['failed']);
    check('with no EZ Texting id - nothing was accepted', (
      await pool.query(`SELECT ezt_message_id FROM messages WHERE lead_id = $1`, [leadId])
    ).rows.map((r) => r.ezt_message_id), [null]);
    check('and no take-over is recorded', await tookOverAt(conversationId), null);
    // The failed message and its record were written together, once (review M12).
    const recorded = await pool.query(`SELECT actor_id FROM activity_log WHERE lead_id = $1 AND action = 'sms.failed'`, [leadId]);
    check('recorded as sms.failed, by her, once', recorded.rows.map((r) => r.actor_id), [maya]);
  }

  console.log('\nan unknown lead');
  {
    sent = [];
    const res = await sendAgentSms(999999, maya, 'Hello');
    check('is rejected', res.ok === false && res.reason, 'lead_not_found');
    check('and nothing is sent', sent.length, 0);
  }

  console.log('\ntexting a lead back returns their missed call');
  {
    const { leadId } = await makeLeadMidFlow('+15550000606');
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [leadId, maya]);
    await pool.query(
      `INSERT INTO callbacks (lead_id, agent_id, scheduled_at, reason) VALUES ($1, $2, now(), 'missed_call'), ($1, $2, now() + interval '1 day', 'booked')`,
      [leadId, maya]
    );
    await sendAgentSms(leadId, maya, 'Sorry we missed you - calling shortly.');
    const rows = (await pool.query(`SELECT reason, done_at IS NOT NULL AS done FROM callbacks WHERE lead_id = $1 ORDER BY id`, [leadId])).rows;
    check('the missed call\'s callback is finished; one the agent booked is not', rows, [
      { reason: 'missed_call', done: true },
      { reason: 'booked', done: false },
    ]);
    const log = (await pool.query(`SELECT actor_id, detail->>'because' AS because FROM activity_log WHERE lead_id = $1 AND action = 'callback.done'`, [leadId])).rows;
    check('recorded, with who texted', log, [{ actor_id: maya, because: 'texted_back' }]);
  }

  // Rule 2d - 2026-10-27: a phone call stops the questions too. The lead
  // answered the robot's call, or rang us; their next text is for a person.
  console.log('\na phone call stops the questions (rule 2d)');
  {
    // Every robot call is Seri's since B54: her switch on for antibiotics, which a fresh database has off (039).
    await callsOnFor(pool);
    // Antibiotics' script, switched off by 040: a robot call placed before B54 kept its answers on its steps.
    const q1Step = (await pool.query(`SELECT s.id, s.key FROM call_steps s JOIN call_scripts cs ON cs.id = s.script_id WHERE cs.key = 'antibiotics' AND s.key = 'q1'`)).rows[0];
    /** A lead whose first question went out and who has not answered it - the leads the robot calls. */
    const waitingOnQ1 = async (phone: string) => {
      const { leadId } = await seedLead(pool, { phone, firstName: 'Avery', source: 'API', conversation: null });
      await startFlow(leadId, []);
      await pool.query(`UPDATE conversations SET question_sent_at = now() WHERE lead_id = $1`, [leadId]);
      return leadId as number;
    };
    /**
     * One answer kept on a robot call, as the robot's script kept it until B54 -
     * written directly: nothing writes one now, but a call made before still
     * reads (`phoneTookOverAtSql`).
     */
    const keepPastAnswer = (callId: number, record: { result: 'choice' | 'unclear' | 'silence'; choiceKey: string | null; choiceLabel: string | null }) =>
      pool.query(
        `INSERT INTO call_answers (call_id, lead_id, step_id, step_key, attempt, heard, confidence, result, choice_key, choice_label)
         SELECT id, lead_id, $2, $3, 1, $4, 0.9, $5, $6, $7 FROM calls WHERE id = $1`,
        [callId, q1Step.id, q1Step.key, record.choiceLabel ?? 'hmm', record.result, record.choiceKey, record.choiceLabel]
      );
    /** A robot call to the lead from before B54, and one answer kept on it. */
    const robotHeard = async (leadId: number, record: { result: 'choice' | 'unclear' | 'silence'; choiceKey: string | null; choiceLabel: string | null }) => {
      const started = await startRobotCall(leadId);
      if (!started.ok) throw new Error(`the robot's call was refused: ${started.reason}`);
      await keepPastAnswer(started.callId, record);
    };
    const conversationOf = async (leadId: number) =>
      (await pool.query(`SELECT status, step, score FROM conversations WHERE lead_id = $1 ORDER BY id DESC LIMIT 1`, [leadId])).rows[0];
    const NO = { result: 'choice' as const, choiceKey: '2', choiceLabel: 'No' };

    const answered = await waitingOnQ1('+15550000690');
    await robotHeard(answered, NO);
    const thanks = await replyAs(answered, 'thanks', { stored: true });
    check('answered the robot\'s call, then "thanks": for a person, nothing sent, no "Sorry, please reply 1"', [thanks?.result.needsPerson, thanks?.result.send], [true, []]);
    check('the conversation as it was: on Q1, nothing scored', await conversationOf(answered), { status: 'open', step: 10, score: 0 });
    const one = await replyAs(answered, '1', { stored: true });
    check('nor is a "1" taken for an answer then', [one?.result.needsPerson, one?.result.answer, (await conversationOf(answered)).step], [true, null, 10]);
    const card = await getLeadDetail(answered);
    check('the card says when the call stopped them; no agent did', [card?.conversation?.phoneTookOverAt !== null, card?.conversation?.agentTookOverAt], [true, null]);
    check('the timeline says so', ((await getTimeline(answered)) ?? []).filter((e) => e.detail.event === 'phone_took_over').length, 1);

    const unclear = await waitingOnQ1('+15550000691');
    await robotHeard(unclear, { result: 'unclear', choiceKey: null, choiceLabel: null });
    const unclearOne = await replyAs(unclear, '1', { stored: true });
    check('a call where nothing was understood stops nothing: "1" answers Q1', [unclearOne?.result.needsPerson, (await conversationOf(unclear)).step], [false, 20]);
    check('and the card says no call stopped them', (await getLeadDetail(unclear))?.conversation?.phoneTookOverAt, null);

    const rang = await waitingOnQ1('+15550000692');
    await startIncomingCall({ callSid: 'CA-2C-RANG', fromPhone: '+15550000692' });
    const callMe = await replyAs(rang, 'ok call me at 3', { stored: true });
    check('rang us, then texted "ok call me at 3": for a person, nothing sent', [callMe?.result.needsPerson, callMe?.result.send], [true, []]);

    // A call from before this conversation began does not stop it.
    const before = await waitingOnQ1('+15550000693');
    await startIncomingCall({ callSid: 'CA-2C-BEFORE', fromPhone: '+15550000693' });
    await pool.query(`UPDATE conversations SET status = 'expired' WHERE lead_id = $1`, [before]);
    await startConversation(pool, before, 'open', await antibiotics());
    await pool.query(`UPDATE conversations SET question_sent_at = now() WHERE lead_id = $1 AND status = 'open'`, [before]);
    const fresh = await replyAs(before, '1', { stored: true });
    check('a call to an earlier conversation stops nothing in a new one', [fresh?.result.needsPerson, (await conversationOf(before)).step], [false, 20]);

    // Finished first, then rang: the questions were over before the call.
    const finished = (await seedLead(pool, { phone: '+15550000694', firstName: 'Avery', source: 'API', conversation: null })).leadId;
    await startFlow(finished, ['1', '1', '2']);
    await startIncomingCall({ callSid: 'CA-2C-AFTER', fromPhone: '+15550000694' });
    check('a lead who finished, then rang: no "stopped by a call" on the card or the timeline', [
      (await getLeadDetail(finished))?.conversation?.phoneTookOverAt,
      ((await getTimeline(finished)) ?? []).some((e) => e.detail.event === 'phone_took_over'),
    ], [null, false]);

    // A call Seri took (Phase 7): the lead talking to her is answering the call.
    /** The robot's call, taken by Seri, with what the lead said to her - kept as the relay keeps it. */
    const seriHeard = async (leadId: number, leadSaid: string[], scriptResult: string | null = null) => {
      const started = await startRobotCall(leadId);
      if (!started.ok) throw new Error(`the robot's call was refused: ${started.reason}`);
      await pool.query(`UPDATE calls SET ai_started_at = now(), ai_knowledge_version = 'v', ai_knowledge_key = 'antibiotics', script_result = $2 WHERE id = $1`, [started.callId, scriptResult]);
      await saveTurn(pool, { callId: started.callId, who: 'seri', text: 'Hi, is this Avery?' });
      for (const text of leadSaid) await saveTurn(pool, { callId: started.callId, who: 'lead', text });
    };

    const talked = await waitingOnQ1('+15550000695');
    await seriHeard(talked, ['Yes, who is this?']);
    const seriThanks = await replyAs(talked, 'thanks', { stored: true });
    check('talked to Seri, then "thanks": for a person, nothing sent - as after a robot call answered', [seriThanks?.result.needsPerson, seriThanks?.result.send], [true, []]);
    check('the card says the call stopped them', (await getLeadDetail(talked))?.conversation?.phoneTookOverAt !== null, true);

    const pressedOnly = await waitingOnQ1('+15550000696');
    await seriHeard(pressedOnly, ['(pressed 1)']);
    check('a key pressed to her counts too', (await replyAs(pressedOnly, 'ok', { stored: true }))?.result.needsPerson, true);

    const silentToHer = await waitingOnQ1('+15550000697');
    await seriHeard(silentToHer, []);
    const silentOne = await replyAs(silentToHer, '1', { stored: true });
    check('she spoke and the lead said nothing: the questions go on, "1" answers Q1', [silentOne?.result.needsPerson, (await conversationOf(silentToHer)).step], [false, 20]);

    const machine = await waitingOnQ1('+15550000698');
    await seriHeard(machine, ["Avery isn't available. Leave a message after the tone."], 'voicemail_left');
    const machineOne = await replyAs(machine, '1', { stored: true });
    check('the voicemail message took her call: the greeting was not the lead - "1" answers Q1', [machineOne?.result.needsPerson, (await conversationOf(machine)).step], [false, 20]);

    // B16: the robot's call was placed for the first conversation; the lead's
    // answer on it, and their words to Seri, come once a second has begun.
    // They belong to the first: the second's questions go on. A call from the
    // lead is the person on the phone, and still stops them.
    const late = await waitingOnQ1('+15550000699');
    const firstCall = await startRobotCall(late);
    if (!firstCall.ok) throw new Error(`the robot's call was refused: ${firstCall.reason}`);
    await pool.query(`UPDATE conversations SET status = 'expired' WHERE lead_id = $1`, [late]);
    await startConversation(pool, late, 'open', await antibiotics());
    await pool.query(`UPDATE conversations SET question_sent_at = now() WHERE lead_id = $1 AND status = 'open'`, [late]);
    await keepPastAnswer(firstCall.callId, NO);
    await pool.query(`UPDATE calls SET ai_started_at = now(), ai_knowledge_version = 'v', ai_knowledge_key = 'antibiotics' WHERE id = $1`, [firstCall.callId]);
    await saveTurn(pool, { callId: firstCall.callId, who: 'lead', text: 'Yes, who is this?' });
    check('the first conversation\'s call answered after the second began: the card says no call stopped the second',
      (await getLeadDetail(late))?.conversation?.phoneTookOverAt, null);
    const lateOne = await replyAs(late, '1', { stored: true });
    check('and "1" answers the second\'s Q1', [lateOne?.result.needsPerson, (await conversationOf(late)).step], [false, 20]);
    check('no "stopped by a call" on the timeline for it either',
      ((await getTimeline(late)) ?? []).some((e) => e.detail.event === 'phone_took_over'), false);
    await startIncomingCall({ callSid: 'CA-2C-LATE', fromPhone: '+15550000699' });
    const lateRang = await replyAs(late, 'call me later', { stored: true });
    check('the lead ringing us still stops the second: their next text is for a person', [lateRang?.result.needsPerson, lateRang?.result.send], [true, []]);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
