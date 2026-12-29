/**
 * Proves db/timeline.ts against a real Postgres.
 *
 * The jest tests mock the database, so they show status codes and nothing
 * about the timeline itself. Everything that matters here - the merge across
 * five tables, the ordering including ties, which outbound rows count as agent
 * messages, and the system events that have no table - can only be seen
 * against real rows.
 *
 * It writes rows, so it refuses to run against a database that holds any:
 *
 *   docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE timeline_check'
 *   DATABASE_URL=postgres://app:app@localhost:5433/timeline_check node scripts/migrate.js
 *   DATABASE_URL=postgres://app:app@localhost:5433/timeline_check JWT_SECRET=x \
 *     EZT_USERNAME=x EZT_PASSWORD=x npx ts-node --transpile-only scripts/timeline-live-check.ts
 */
import { check, failureCount, verdict } from './check';
import { callsOnFor, startRobotCall } from './robot-call';
import { seedArrival, seedBucket, seedConversation, seedLead, seedListCallBeside } from './seed';
import { pool } from '../src/db/pool';
import { createCallback, updateCallback } from '../src/db/callbacks';
import { claimLead, releaseLead } from '../src/db/claims';
import { addNote } from '../src/db/notes';
import { getTimeline } from '../src/db/timeline';
import { failAutomatedCall, linkAutomatedCall, startAutomatedCall, takeTransfer } from '../src/db/auto-calls';
import { endAiCall, saveHeard, saveTurn, startAiCall, startComeback } from '../src/ai/relay-store';
import { replyAs } from './live-flow';


async function refuseIfNotEmpty(): Promise<void> {
  const { rows } = await pool.query(`SELECT count(*)::int AS leads FROM leads`);
  if (rows[0].leads > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }
}

async function makeUser(name: string): Promise<number> {
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role)
     VALUES ($1, 'x', $2, 'agent') RETURNING id`,
    [`${name.toLowerCase()}@example.com`, name]
  );
  return rows[0].id;
}

async function makeLead(phone: string, receivedAgo: string): Promise<number> {
  return (await seedLead(pool, { phone, firstName: 'Jordan', source: 'CORE-G-27', received: { ago: receivedAgo }, conversation: null })).leadId;
}

/** A lead the robot calls: waiting on its first question, the conversation the call is for (B15). */
async function calledLead(phone: string, receivedAgo: string): Promise<number> {
  return (await seedLead(pool, { phone, firstName: 'Jordan', source: 'CORE-G-27', received: { ago: receivedAgo }, conversation: { start: 'open' } })).leadId;
}

const kinds = (entries: { kind: string }[]) => entries.map((e) => e.kind);
const events = (entries: { kind: string; detail: any }[]) =>
  entries.filter((e) => e.kind === 'system').map((e) => e.detail.event);

async function main(): Promise<void> {
  await refuseIfNotEmpty();
  // Every robot call is Seri's since B54: her switch on for antibiotics, which a fresh database has off (039).
  await callsOnFor(pool);
  const maya = await makeUser('Maya');
  // C02: a list customer's call beside the leads', with no lead - every read below gives the leads the same answer.
  await seedListCallBeside(pool, maya);

  console.log('\na full conversation');
  {
    const lead = await makeLead('+15550000301', '2 hours');
    await seedConversation(pool, lead, { status: 'completed', step: 3, q1: '3', q2: '1', q3: '1', score: 100, tier: 'HOT' });
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, ezt_message_id, created_at)
       VALUES ($1, 'outbound', 'Question 1', 'm1', now() - interval '110 minutes')`,
      [lead]
    );
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, from_number, received_at, created_at)
       VALUES ($1, 'inbound', '3', '15550000301', now() - interval '100 minutes', now() - interval '100 minutes')`,
      [lead]
    );

    const t = (await getTimeline(lead))!;
    check('merges system and message rows', kinds(t), ['system', 'sms', 'inbound', 'system']);
    check('derives its arrival and its score', events(t), ['arrived', 'scored']);

    // Nothing records when a score was reached, so it is placed at the reply
    // that earned it. Those share a timestamp, and the reply must read first.
    const reply = t.findIndex((e) => e.kind === 'inbound');
    const scored = t.findIndex((e) => e.kind === 'system' && (e.detail as any).event === 'scored');
    check('the reply comes before the score it earned', reply < scored, true);
    check('the score carries its tier', (t[scored].detail as any).tier, 'HOT');
  }

  console.log('\na text after the questions were finished');
  {
    // Until 2026-09-29 "Scored" sat at the newest reply, so a later "Hi" moved
    // it down under itself. It now sits at completed_at.
    const lead = await makeLead('+15550000309', '2 hours');
    await seedConversation(pool, lead, {
      status: 'completed', step: 3, q1: '2', q2: '2', q3: '3', score: 60, tier: 'WARM', completedAt: { ago: '60 minutes' },
    });
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, from_number, received_at, created_at)
       VALUES ($1, 'inbound', 'Hi', '15550000309', now() - interval '5 minutes', now() - interval '5 minutes')`,
      [lead]
    );
    const t = (await getTimeline(lead))!;
    const scored = t.find((e) => e.kind === 'system' && (e.detail as any).event === 'scored');
    const hi = t.find((e) => e.kind === 'inbound');
    check('scored is placed when the flow finished', scored && Date.parse(hi!.at) - Date.parse(scored.at) > 50 * 60_000, true);
  }

  console.log('\nwho held the lead, and a callback that moved - from the activity log');
  {
    // These leave no row in any other table, so the log is where the timeline
    // gets them - AUDIT.md.
    const lead = await makeLead('+15550000310', '1 hour');
    await claimLead(lead, maya);
    const made = await createCallback(lead, maya, new Date(Date.now() + 3600_000));
    await updateCallback(made.ok ? made.callback.id : 0, maya, false, { scheduledAt: new Date(Date.now() + 7200_000) });
    await addNote(lead, maya, 'Asked to be called later.');
    await releaseLead(lead, maya, false);

    const t = (await getTimeline(lead))!;
    const acts = t.filter((e) => e.kind === 'activity').map((e) => (e.detail as any).action);
    check('pick-up, the moved callback and the release are on the timeline', acts, [
      'lead.picked_up',
      'callback.rescheduled',
      'lead.released',
    ]);
    check('each says who did it', t.filter((e) => e.kind === 'activity').every((e) => e.author === 'Maya'), true);
    check('the note is there once, from its own table, not again from the log', t.filter((e) => e.kind === 'note').length, 1);
    const moved = t.find((e) => (e.detail as any).action === 'callback.rescheduled')!.detail as any;
    check('the move carries both times', typeof moved.from === 'string' && typeof moved.to === 'string' && moved.from !== moved.to, true);
  }

  console.log('\nordering across every table');
  {
    const lead = await makeLead('+15550000302', '3 hours');
    await seedConversation(pool, lead, { status: 'open', step: 2, q1: '3', score: 25, tier: 'LOW' });
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, from_number, received_at, created_at)
       VALUES ($1, 'inbound', '3', '15550000302', now() - interval '150 minutes', now() - interval '150 minutes')`,
      [lead]
    );
    await pool.query(
      `INSERT INTO calls (lead_id, agent_id, outcome, duration_sec, started_at)
       VALUES ($1, $2, 'no_answer', 34, now() - interval '120 minutes')`,
      [lead, maya]
    );
    await pool.query(
      `INSERT INTO notes (lead_id, agent_id, body, created_at)
       VALUES ($1, $2, 'Left a voicemail', now() - interval '110 minutes')`,
      [lead, maya]
    );
    await pool.query(
      `INSERT INTO callbacks (lead_id, agent_id, scheduled_at, created_at)
       VALUES ($1, $2, now() + interval '1 day', now() - interval '100 minutes')`,
      [lead, maya]
    );
    await pool.query(
      `INSERT INTO dispositions (lead_id, agent_id, value, created_at)
       VALUES ($1, $2, 'callback_set', now() - interval '90 minutes')`,
      [lead, maya]
    );

    const t = (await getTimeline(lead))!;
    check('every table appears, oldest first', kinds(t), [
      'system',
      'inbound',
      'system',
      'call',
      'note',
      'callback',
      'disposition',
    ]);

    const times = t.map((e) => Date.parse(e.at));
    check('timestamps never go backwards', times.every((v, i) => i === 0 || times[i - 1] <= v), true);
    check('agent entries name their author', t.find((e) => e.kind === 'note')?.author, 'Maya');
    check('inbound has no author', t.find((e) => e.kind === 'inbound')?.author, null);
    check(
      'a call carries its outcome and length',
      t.find((e) => e.kind === 'call')?.detail,
      // With who was on it, by id - the caller's card counts "you" by it (review M32).
      { outcome: 'no_answer', durationSec: 34, direction: 'outbound', agentId: maya }
    );
  }

  console.log('\nagent SMS versus automated');
  {
    const lead = await makeLead('+15550000303', '1 hour');
    await seedConversation(pool, lead, { status: 'open', step: 1, score: 10, agentTookOverAt: { ago: '30 minutes' } });
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, ezt_message_id, created_at)
       VALUES ($1, 'outbound', 'Question 1', 'm2', now() - interval '50 minutes')`,
      [lead]
    );
    // sent_by set: an agent wrote this one.
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, ezt_message_id, sent_by, created_at)
       VALUES ($1, 'outbound', 'Hi, it is Maya', 'm3', $2, now() - interval '20 minutes')`,
      [lead, maya]
    );

    const t = (await getTimeline(lead))!;
    check('splits one table into two kinds', kinds(t).filter((k) => k.includes('sms')), ['sms', 'agent_sms']);
    check('the agent message names its author', t.find((e) => e.kind === 'agent_sms')?.author, 'Maya');
    check('the automated one does not', t.find((e) => e.kind === 'sms')?.author, null);
    check('the take-over is a system event', events(t).includes('agent_took_over'), true);
  }

  console.log('\nan expired conversation');
  {
    const lead = await makeLead('+15550000304', '10 days');
    await seedConversation(pool, lead, { status: 'expired', step: 1, score: 10, tier: 'LOW', expiresAt: { ago: '3 days' } });
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, from_number, received_at, created_at)
       VALUES ($1, 'inbound', 'what?', '15550000304', now() - interval '9 days', now() - interval '9 days')`,
      [lead]
    );

    check('shows the expiry', events((await getTimeline(lead))!).includes('conversation_expired'), true);
  }

  console.log('\na live conversation');
  {
    const lead = await makeLead('+15550000305', '1 hour');
    await seedConversation(pool, lead, { status: 'open', step: 1, score: 0, expiresAt: { in: '7 days' } });

    // expires_at is set on every send, so an open conversation always has a
    // future one. It has not expired, and the timeline must not say it has.
    check('does not claim it expired', events((await getTimeline(lead))!), ['arrived']);
  }

  console.log('\neach reply, with the answer it was recorded as');
  {
    // The case that used to go wrong: a worded answer, then digits. The thread
    // walked the answers in order and matched digits, so "yes" was skipped and
    // the later "1" took question 1's label.
    const lead = await makeLead('+15550001900', '10 minutes');
    await seedConversation(pool, lead, { start: 'open' });
    for (const text of ['yes', 'hmm', '2', '1']) await replyAs(lead, text, { stored: true });
    const replies = ((await getTimeline(lead)) ?? []).filter((e) => e.kind === 'inbound');
    check(
      'every text carries its own answer, whether typed as a word or a number',
      replies.map((e) => [e.detail.body, e.detail.answer ?? null]),
      [['yes', 'Yes'], ['hmm', null], ['2', 'No'], ['1', 'I know which antibiotic']]
    );

    // A second walk on the same lead: the first walk's replies keep their own answers.
    await pool.query(`UPDATE conversations SET status = 'expired' WHERE lead_id = $1 AND status = 'open'`, [lead]);
    await seedConversation(pool, lead, { start: 'open' });
    await replyAs(lead, 'no', { stored: true });
    const after = ((await getTimeline(lead)) ?? []).filter((e) => e.kind === 'inbound');
    check(
      'a later conversation does not relabel an earlier one',
      after.map((e) => e.detail.answer ?? null),
      ['Yes', null, 'No', 'I know which antibiotic', 'No']
    );

    const scored = ((await getTimeline(lead)) ?? []).filter((e) => e.kind === 'system' && e.detail.event === 'scored');
    check('the newest scored line says how the questions ended, or that they have not', scored.at(-1)?.detail.endOutcome, null);
    check('and the first conversation keeps its own (B12)', scored.length, 2);
  }

  // A robot call on the script, as placed before B54: nothing places one now, but
  // its answers are the record of what the lead said, and the timeline shows them.
  console.log('\nthe robot\'s call: how its script ended, and what the lead said (T21)');
  {
    const lead = await calledLead('+15550000307', '30 minutes');
    const started = await startRobotCall(lead);
    const callId = started.ok ? started.callId : 0;
    await linkAutomatedCall(callId, 'CA-T21-1');
    const going = (await getTimeline(lead))!.find((e) => e.kind === 'call')!;
    check('going: no result yet, nothing said', [going.detail.scriptResult, going.detail.answers], [null, []]);

    const { rows: steps } = await pool.query(`SELECT id, key FROM call_steps ORDER BY position`);
    const q1 = { id: steps[0].id, key: steps[0].key };
    /** One answer, as the robot's script kept it until B54 - written directly, as nothing writes one now. */
    const answer = (attempt: 1 | 2, spoken: { heard?: string; digits?: string }, record: { result: 'choice' | 'unclear'; choiceKey: string | null; choiceLabel: string | null }) =>
      pool.query(
        `INSERT INTO call_answers (call_id, lead_id, step_id, step_key, attempt, heard, confidence, digits, result, choice_key, choice_label)
         SELECT id, lead_id, $2, $3, $4, $5, 0.9, $6, $7, $8, $9 FROM calls WHERE id = $1`,
        [callId, q1.id, q1.key, attempt, spoken.heard ?? null, spoken.digits ?? null, record.result, record.choiceKey, record.choiceLabel]
      );
    await answer(1, { heard: 'what is this' }, { result: 'unclear', choiceKey: null, choiceLabel: null });
    await answer(2, { digits: '1' }, { result: 'choice', choiceKey: '1', choiceLabel: 'Yes' });
    await takeTransfer(callId, maya);
    await pool.query(`UPDATE calls SET outcome = 'answered', duration_sec = 134, ended_at = now() WHERE id = $1`, [callId]);

    const call = (await getTimeline(lead))!.find((e) => e.kind === 'call')!;
    check('who took it, and how it ended', [call.author, call.detail.direction, call.detail.scriptResult, call.detail.durationSec], [
      'Maya',
      'automated',
      'transferred',
      134,
    ]);
    check('each answer, in order: its question named as every screen names it, what was heard or pressed, what it meant', call.detail.answers, [
      { question: 'Q1', attempt: 1, heard: 'what is this', keys: null, result: 'unclear', choice: null },
      { question: 'Q1', attempt: 2, heard: null, keys: '1', result: 'choice', choice: 'Yes' },
    ]);

    // The agent's call from "ordering across every table", above.
    const withAgentsCall = (await pool.query(`SELECT lead_id FROM calls WHERE direction = 'outbound' LIMIT 1`)).rows[0].lead_id;
    const agentsCalls = (await getTimeline(withAgentsCall))!.filter((e) => e.kind === 'call');
    check(
      'an agent\'s call carries neither',
      [agentsCalls.length > 0, agentsCalls.every((e) => !('scriptResult' in e.detail) && !('answers' in e.detail))],
      [true, true]
    );
  }

  console.log('\na call Seri took: what was said, and how her part ended (A19)');
  {
    const seriCall = async (phone: string, sid: string) => {
      const lead = await calledLead(phone, '20 minutes');
      const started = await startRobotCall(lead);
      const callId = started.ok ? started.callId : 0;
      await linkAutomatedCall(callId, sid);
      await startAiCall(pool, { callId, callSid: sid, knowledgeKey: 'antibiotics', knowledgeVersion: 'v' });
      return { lead, callId };
    };
    // A call's detail is typed loosely (`Record<string, unknown>`): her part as the timeline builds it.
    const seriOf = async (lead: number) =>
      (await getTimeline(lead))!.find((e) => e.kind === 'call')!.detail.seri as { ended: unknown } & Record<string, unknown>;

    const booked = await seriCall('+15550000331', 'CA-A19-1');
    const callback = { action: 'book_callback', at: '2026-11-16T20:00:00.000Z', timeZone: 'America/New_York', reason: 'Wants to order' };
    for (const turn of [
      { who: 'seri' as const, text: 'Hi, is this John?' },
      { who: 'lead' as const, text: 'Yes, who is this?' },
      { who: 'seri' as const, text: "It's Seri from eDrugstore. We have 25% off antibiotics today." },
      { who: 'system' as const, text: 'Cut off. Heard: "It\'s Seri"' },
      { who: 'lead' as const, text: "I'm driving, call me Monday at 3." },
      { who: 'seri' as const, text: 'Sure, someone will call you Monday at 3 PM your time.' },
      { who: 'action' as const, text: JSON.stringify(callback) },
    ]) {
      await saveTurn(pool, { callId: booked.callId, ...turn });
    }
    await endAiCall(pool, booked.callId, callback as never);
    check('her conversation in order - the lead and her, no notes - and the call back she ended with', await seriOf(booked.lead), {
      turns: [
        { who: 'seri', text: 'Hi, is this John?' },
        { who: 'lead', text: 'Yes, who is this?' },
        { who: 'seri', text: "It's Seri from eDrugstore. We have 25% off antibiotics today." },
        { who: 'lead', text: "I'm driving, call me Monday at 3." },
        { who: 'seri', text: 'Sure, someone will call you Monday at 3 PM your time.' },
      ],
      ended: callback,
    });

    const failed = await seriCall('+15550000332', 'CA-A19-2');
    await saveTurn(pool, { callId: failed.callId, who: 'seri', text: 'Hi there!' });
    await saveTurn(pool, { callId: failed.callId, who: 'action', text: JSON.stringify({ action: 'fallback', why: 'model_slow' }) });
    await endAiCall(pool, failed.callId, { action: 'fallback', why: 'model_slow' });
    check('a fallback: her part ended, why', (await seriOf(failed.lead)).ended, { action: 'fallback', why: 'model_slow' });

    const twilioFailed = await seriCall('+15550000333', 'CA-A19-3');
    await endAiCall(pool, twilioFailed.callId, { action: 'fallback', why: 'twilio_failed' });
    check('Twilio\'s side failed - no action of hers: a fallback all the same', (await seriOf(twilioFailed.lead)).ended, { action: 'fallback', why: 'twilio_failed' });

    const voicemail = await seriCall('+15550000334', 'CA-A19-4');
    await saveTurn(pool, { callId: voicemail.callId, who: 'lead', text: "John isn't available." });
    await saveTurn(pool, { callId: voicemail.callId, who: 'action', text: JSON.stringify({ action: 'end_call', reason: 'wrong_person' }) });
    check('her choice never carried out - the voicemail message took the call: not shown as how it ended', (await seriOf(voicemail.lead)).ended, null);

    const script = (await getTimeline((await pool.query(`SELECT lead_id FROM calls WHERE twilio_call_sid = 'CA-T21-1'`)).rows[0].lead_id))!.find((e) => e.kind === 'call')!;
    check('a robot call she never took: none', 'seri' in script.detail, false);
  }

  console.log('\na call to us Seri was on: her part, her comeback, what she heard (F17)');
  {
    // Written directly, as nothing hands her a call to us before F19.
    const ana = (await seedLead(pool, { phone: '+15550000341', firstName: 'Ana', conversation: null })).leadId;
    const callId = Number(
      (await pool.query(`INSERT INTO calls (lead_id, direction, twilio_call_sid, seri_ready_at) VALUES ($1, 'inbound', 'CA-F17-1', now()) RETURNING id`, [ana])).rows[0].id
    );
    await startAiCall(pool, { callId, callSid: 'CA-F17-1', knowledgeKey: 'antibiotics', knowledgeVersion: 'v' });
    const say = async (turns: { who: 'lead' | 'seri' | 'action' | 'system'; text: string }[]) => {
      for (const turn of turns) await saveTurn(pool, { callId, ...turn });
    };
    await say([
      { who: 'seri', text: 'Thanks for calling. Who am I speaking with?' },
      { who: 'lead', text: 'Ana Cole.' },
      { who: 'seri', text: 'Thanks, Ana. Let me put you through.' },
      { who: 'action', text: JSON.stringify({ action: 'transfer_to_agent' }) },
    ]);
    await saveHeard(pool, callId, { field: 'first_name', value: 'Ana', confirmed: false });
    await saveHeard(pool, callId, { field: 'last_name', value: 'Cole', confirmed: false });
    await endAiCall(pool, callId, { action: 'transfer_to_agent' });
    // Nobody took it: she comes back on the same call (F10).
    await startComeback(pool, { callId, callSid: 'CA-F17-1' });
    const callback = { action: 'book_callback', at: '2026-12-29T17:00:00.000Z', timeZone: 'America/Phoenix', reason: 'Wants to order' };
    await say([
      { who: 'seri', text: 'Sorry, nobody is free just now. What is your email?' },
      { who: 'lead', text: 'ana at example dot com' },
      { who: 'system', text: 'Filler said.' },
      { who: 'seri', text: 'That is a-n-a at example dot com?' },
      { who: 'lead', text: 'Yes. Tuesday at 10 is best.' },
      { who: 'action', text: JSON.stringify(callback) },
    ]);
    await saveHeard(pool, callId, { field: 'email', value: 'ana@exmple.com', confirmed: false });
    await saveHeard(pool, callId, { field: 'email', value: 'ana@example.com', confirmed: true });
    await endAiCall(pool, callId, callback as never);

    const seriOn = async () => (await getTimeline(ana))!.find((e) => e.kind === 'call')!.detail.seri;
    check('her first part, how it ended, her comeback after the transfer, and what she heard - the newest of each', await seriOn(), {
      turns: [
        { who: 'seri', text: 'Thanks for calling. Who am I speaking with?' },
        { who: 'lead', text: 'Ana Cole.' },
        { who: 'seri', text: 'Thanks, Ana. Let me put you through.' },
      ],
      ended: { action: 'transfer_to_agent' },
      back: {
        turns: [
          { who: 'seri', text: 'Sorry, nobody is free just now. What is your email?' },
          { who: 'lead', text: 'ana at example dot com' },
          { who: 'seri', text: 'That is a-n-a at example dot com?' },
          { who: 'lead', text: 'Yes. Tuesday at 10 is best.' },
        ],
        ended: callback,
      },
      heard: [
        // The name we hold: kept as heard, nothing to fill.
        { field: 'first_name', value: 'Ana', confirmed: false, saved: false },
        { field: 'last_name', value: 'Cole', confirmed: false, saved: true },
        { field: 'email', value: 'ana@example.com', confirmed: true, saved: true },
      ],
    });

    await saveHeard(pool, callId, { field: 'email', value: 'ana.cole@example.com', confirmed: true });
    check(
      'an email said again after one filled the field: the newest shown, not saved - the record keeps the first',
      [
        ((await seriOn()) as { heard: unknown[] }).heard[2],
        (await pool.query(`SELECT email FROM leads WHERE id = $1`, [ana])).rows[0].email,
      ],
      [{ field: 'email', value: 'ana.cole@example.com', confirmed: true, saved: false }, 'ana@example.com']
    );

    const caller = await seedLead(pool, { phone: '+15550000342', conversation: null });
    await pool.query(`INSERT INTO calls (lead_id, direction, outcome, twilio_call_sid) VALUES ($1, 'inbound', 'missed', 'CA-F17-2')`, [caller.leadId]);
    check('a call to us she was not on: none', 'seri' in (await getTimeline(caller.leadId))!.find((e) => e.kind === 'call')!.detail, false);
  }

  console.log('\na lead with no history');
  {
    const lead = await makeLead('+15550000306', '5 minutes');
    const t = (await getTimeline(lead))!;
    check('still shows it arrived', events(t), ['lead_received']);
    check('and nothing else', t.length, 1);
    // No arrival: "received" when its row was made (RECEIVED_SQL's fallback, B11).
    const { rows } = await pool.query(`SELECT created_at FROM leads WHERE id = $1`, [lead]);
    check('placed when its row was made', t[0].at, rows[0].created_at.toISOString());
  }

  console.log('\na lead that does not exist');
  check('is null, not an empty list', await getTimeline(999999), null);

  console.log('\na robot call Twilio never placed - not on the timeline');
  {
    const lead = await calledLead('+15550000398', '30 minutes');
    const started = await startRobotCall(lead);
    await failAutomatedCall(started.ok ? started.callId : 0, { status: 401, code: 20003, forTheNumber: false });
    check('it never reached the lead: no call on its timeline', (await getTimeline(lead))!.filter((e) => e.kind === 'call').length, 0);
  }

  // Last, as it adds a second bucket. Each arrival is an event, and every
  // conversation keeps its markers - the first bucket's score and expiry stay on
  // the timeline once the second begins (B12).
  console.log('\narrivals, and every conversation\'s markers (B12)');
  {
    const lead = await makeLead('+15550000501', '3 days');
    const { conversationId: antibiotics } = await seedConversation(pool, lead, { status: 'expired', step: 1, score: 30, tier: 'LOW', startedAt: { ago: '3 days' }, expiresAt: { ago: '1 day' } });
    const reply = (ago: string, body: string) =>
      pool.query(
        `INSERT INTO messages (lead_id, direction, body, from_number, received_at, created_at)
         VALUES ($1, 'inbound', $2, '15550000501', now() - $3::interval, now() - $3::interval)`,
        [lead, body, ago]
      );
    await reply('2 days', '1');
    const { bucketId: second } = await seedBucket(pool, { key: 'weightloss', name: 'Weight loss' });
    await seedArrival(pool, lead, {
      bucket: second, result: 'started', at: { ago: '2 hours' }, source: 'WebInterface',
      conversation: { status: 'completed', step: 1, score: 80, tier: 'HOT', startedAt: { ago: '2 hours' }, completedAt: { ago: '1 hour' } },
    });
    await reply('90 minutes', '2');

    const ago = async (iso: string) => Math.round(((await pool.query(`SELECT now() AS t`)).rows[0].t.getTime() - Date.parse(iso)) / 60_000);
    const story = async () => {
      const lines = [];
      for (const e of (await getTimeline(lead))!.filter((e) => e.kind === 'system')) {
        lines.push([e.detail.event, e.detail.bucket ?? null, await ago(e.at)]);
      }
      return lines;
    };
    check('both arrivals, both scores, the first one\'s expiry - in time order, each named', await story(), [
      ['arrived', 'Antibiotics', 3 * 1440],
      ['scored', 'Antibiotics', 2 * 1440],
      ['conversation_expired', 'Antibiotics', 1440],
      ['arrived', 'Weight loss', 120],
      ['scored', 'Weight loss', 60],
    ]);
    const arrivals = (await getTimeline(lead))!.filter((e) => e.detail.event === 'arrived').map((e) => [e.detail.result, e.detail.source]);
    check('each arrival with what came of it and its source then', arrivals, [['started', 'CORE-G-27'], ['started', 'WebInterface']]);
    check('the first score stays at its own reply - the second bucket\'s reply does not move it', (await story())[1][2], 2 * 1440);

    await seedArrival(pool, lead, { result: 'held', at: 'now', source: 'API' });
    const held = (await getTimeline(lead))!.filter((e) => e.detail.event === 'arrived').at(-1)!;
    check('a held arrival names where the person was active', [held.detail.bucket, held.detail.result, held.detail.activeIn], ['Antibiotics', 'held', 'Weight loss']);
    check('and comes last', (await story()).at(-1)![0], 'arrived');

    const oneBucket = (await getTimeline(await makeLead('+15550000502', '1 day')))!;
    check('a lead with no arrival still reads "received", with no bucket', events(oneBucket), ['lead_received']);
    const single = await makeLead('+15550000503', '2 days');
    await seedConversation(pool, single, { status: 'expired', step: 1, score: 10, tier: 'LOW', expiresAt: { ago: '1 day' } });
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, from_number, received_at, created_at) VALUES ($1, 'inbound', '1', '15550000503', now() - interval '36 hours', now() - interval '36 hours')`,
      [single]
    );
    const markers = (await getTimeline(single))!.filter((e) => e.kind === 'system' && e.detail.event !== 'arrived');
    check('in one bucket, no marker names it - the line would only repeat it', markers.map((e) => [e.detail.event, e.detail.bucket]), [
      ['scored', null],
      ['conversation_expired', null],
    ]);
    // The opener goes out as the lead arrives: at the same instant, the arrival first.
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, ezt_message_id, created_at)
       SELECT $1, 'outbound', 'Question 1', 'm-b12', arrived_at FROM bucket_arrivals WHERE lead_id = $1`,
      [single]
    );
    const first = (await getTimeline(single))!.slice(0, 2).map((e) => e.detail.event ?? e.kind);
    check('an arrival and the opener at one instant: the arrival first', first, ['arrived', 'sms']);

    // A robot call names its bucket - its own conversation's, not the newest's -
    // once the person has been in two, as the markers do (B16).
    const robotCallOf = async (leadId: number) => (await getTimeline(leadId))!.find((e) => e.kind === 'call' && e.detail.direction === 'automated');
    const firstBucketsCall = await startAutomatedCall({ leadId: lead, conversationId: antibiotics!, mayRing: () => true, seriOn: true });
    if (!firstBucketsCall.ok) throw new Error(`the robot's call was refused: ${firstBucketsCall.reason}`);
    check('a robot call placed for the first bucket names it, though a second has begun since', (await robotCallOf(lead))?.detail.bucket, 'Antibiotics');
    const singleCall = await startRobotCall(single);
    if (!singleCall.ok) throw new Error(`the robot's call was refused: ${singleCall.reason}`);
    check('in one bucket, it names none', (await robotCallOf(single))?.detail.bucket, null);
    await pool.query(`INSERT INTO calls (lead_id, agent_id, direction, outcome, started_at) VALUES ($1, $2, 'outbound', 'answered', now())`, [lead, maya]);
    const agentsCall = (await getTimeline(lead))!.filter((e) => e.kind === 'call' && e.detail.direction === 'outbound');
    check('nor does an agent\'s call name one - a call to a person is about the person', [agentsCall.length, agentsCall.some((e) => 'bucket' in e.detail)], [1, false]);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
