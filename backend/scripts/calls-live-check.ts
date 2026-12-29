/**
 * Proves db/calls.ts against a real Postgres - Phase 4, TWILIO.md.
 *
 * The jest tests mock the database, so they cover the routes and Twilio's
 * signature and nothing else. Whether a call may be placed - the agent holds
 * the lead, the number is not blocked - and whether a retried webhook is safe
 * are decided in SQL, and only a real database shows that they hold.
 *
 * It writes rows, so it refuses to run against a database that holds any. Make
 * a scratch one:
 *
 *   docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE calls_check'
 *   DATABASE_URL=postgres://app:app@localhost:5433/calls_check node scripts/migrate.js
 *   DATABASE_URL=postgres://app:app@localhost:5433/calls_check JWT_SECRET=x \
 *     EZT_USERNAME=x EZT_PASSWORD=x npx ts-node --transpile-only scripts/calls-live-check.ts
 *
 * Re-running needs a fresh database: DROP and re-migrate.
 */
import { check, failureCount, refusedBy as refusal, rolledBack, verdict } from './check';
import { newestConversationOf } from './robot-call';
import { seedCallList, seedLead, seedListCall, seedListCustomer } from './seed';
import { listCustomerPage, setListStatus } from '../src/db/list-customers';
import { missedListCalls, MISSED_LIST_CALLS_SQL } from '../src/db/missed-list-calls';
import { closeFromTwilio } from '../src/api/left-open';
import { keepCallResult, seriCallToUs, settleAutomatedCall, settleCallToUs, transferContext } from '../src/db/auto-calls';
import { dialRoom } from '../src/db/auto-dial';
import { endAiCall, recordedHandoff, saveHeard, saveTurn, startAiCall, startComeback } from '../src/ai/relay-store';
import { seriGreeting } from '../src/ai/answer';
import { seriCanTake } from '../src/ai/health';
import { packKeys } from '../src/ai/knowledge';
import { identityFor } from '../src/core/calls';
import { listCustomersToCall } from '../src/db/list-dial';
import { startCustomerCall, startListCall } from '../src/db/list-calls';
import { settleOpenListTries } from '../src/db/list-dial';
import { pool } from '../src/db/pool';
import { callsLeftOpen, finishCall, handToSeriAfterRing, incomingTakenBy, recordAnsweredBy, startCall, startIncomingCall, takeIncomingCall } from '../src/db/calls';
import { freePeople } from '../src/db/presence';
import { markCompleted, markFailed, saveRecording } from '../src/db/transcripts';
import * as transcriptClient from '../src/integrations/twilio-transcripts';
import { advanceTranscripts } from '../src/worker/transcripts';
import { bookAiCallback, createCallback, listCallbacks } from '../src/db/callbacks';
import { getLeadDetail } from '../src/db/lead-detail';
import { listQueue } from '../src/db/queue';
import { blockNumber, DNC_REASONS } from '../src/db/dnc';
import { listAdminLeads } from '../src/db/leads';
import { getTimeline } from '../src/db/timeline';


async function refuseIfNotEmpty(): Promise<void> {
  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM leads)::int AS leads,
            (SELECT count(*) FROM users)::int AS users`
  );
  if (rows[0].leads > 0 || rows[0].users > 0) {
    console.error('Refusing to run: this database already holds rows. Use a scratch database.');
    process.exit(1);
  }
}

async function makeUser(name: string, active = true): Promise<number> {
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role, is_active)
     VALUES ($1, 'x', $2, 'agent', $3) RETURNING id`,
    [`${name.toLowerCase()}@example.com`, name, active]
  );
  return rows[0].id;
}

/** A lead that finished the questions, held by `holder` if given. */
async function makeLead(phone: string, name: string, holder: number | null): Promise<number> {
  const { leadId } = await seedLead(pool, {
    phone,
    firstName: name,
    assignedTo: holder,
    conversation: { status: 'completed', step: 3, q1: '1', q2: '1', q3: '1', score: 90, tier: 'HOT' },
  });
  return leadId;
}

/** Closes the lead the way an agent's Closed does, without the release. */
async function setClosed(leadId: number, agentId: number): Promise<void> {
  await pool.query(`INSERT INTO dispositions (lead_id, agent_id, value) VALUES ($1, $2, 'closed')`, [leadId, agentId]);
  await pool.query(`UPDATE leads SET assigned_to = NULL, assigned_at = NULL WHERE id = $1`, [leadId]);
}

const callRows = async (leadId: number) =>
  (
    await pool.query(
      `SELECT twilio_call_sid AS sid, agent_id, outcome, duration_sec,
              started_at IS NOT NULL AS started, ended_at IS NOT NULL AS ended
       FROM calls WHERE lead_id = $1 ORDER BY id`,
      [leadId]
    )
  ).rows;

async function main(): Promise<void> {
  await refuseIfNotEmpty();

  const maya = await makeUser('Maya');
  const sam = await makeUser('Sam');
  const gone = await makeUser('Gone', false);

  console.log('\nplacing a call');
  {
    const lead = await makeLead('+15550000601', 'Held', maya);
    const res = await startCall({ callSid: 'CA-1', leadId: lead, agentId: maya });
    check('the agent holding the lead may call it', res, { ok: true, phone: '+15550000601' });
    check('and the call is recorded, started and unfinished', await callRows(lead), [
      { sid: 'CA-1', agent_id: maya, outcome: null, duration_sec: null, started: true, ended: false },
    ]);

    // Twilio retries a webhook that was slow to answer, with the same CallSid.
    const again = await startCall({ callSid: 'CA-1', leadId: lead, agentId: maya });
    check('a retry connects again', again.ok, true);
    check('without a second row', (await callRows(lead)).length, 1);
  }

  console.log('\nwho may not');
  {
    const lead = await makeLead('+15550000602', 'SamsLead', sam);
    check("another agent's lead", await startCall({ callSid: 'CA-2', leadId: lead, agentId: maya }), {
      ok: false,
      reason: 'not_holder',
    });

    const free = await makeLead('+15550000603', 'Free', null);
    check('a lead nobody has picked up', await startCall({ callSid: 'CA-3', leadId: free, agentId: maya }), {
      ok: false,
      reason: 'not_holder',
    });

    const stale = await makeLead('+15550000604', 'Stale', gone);
    check('a deactivated agent, even on a lead they still hold', await startCall({ callSid: 'CA-4', leadId: stale, agentId: gone }), {
      ok: false,
      reason: 'not_holder',
    });

    check('a lead that does not exist', await startCall({ callSid: 'CA-5', leadId: 999_999, agentId: maya }), {
      ok: false,
      reason: 'not_found',
    });

    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM calls WHERE twilio_call_sid <> 'CA-1'`);
    check('and none of those left a row', rows[0].n, 0);
  }

  console.log('\nthe do-not-call list blocks calls as well as texts');
  {
    const lead = await makeLead('+15550000605', 'Blocked', maya);
    await blockNumber(pool, '+15550000605', DNC_REASONS.smsStop);
    check('a blocked number is refused', await startCall({ callSid: 'CA-6', leadId: lead, agentId: maya }), {
      ok: false,
      reason: 'blocked',
    });
    await pool.query(`UPDATE dnc_list SET released_at = now() WHERE phone = '+15550000605'`);
    check('and allowed again once the block is released', (await startCall({ callSid: 'CA-6', leadId: lead, agentId: maya })).ok, true);
  }

  console.log('\nhow it ended');
  {
    const lead = await makeLead('+15550000606', 'Ended', maya);
    await startCall({ callSid: 'CA-7', leadId: lead, agentId: maya });

    check('the result is saved', (await finishCall({ callSid: 'CA-7', outcome: 'answered', durationSec: 134 })).recorded, true);
    check('with its talk time, and an end', await callRows(lead), [
      { sid: 'CA-7', agent_id: maya, outcome: 'answered', duration_sec: 134, started: true, ended: true },
    ]);

    check('a second report changes nothing', (await finishCall({ callSid: 'CA-7', outcome: 'failed', durationSec: 0 })).recorded, false);
    check('the first outcome stands', (await callRows(lead))[0].outcome, 'answered');
    check('a report for a call we never started is ignored', (await finishCall({ callSid: 'CA-nope', outcome: 'busy', durationSec: 0 })).recorded, false);
  }

  console.log('\ncalls left open (review H4)');
  {
    const lead = await makeLead('+15550000690', 'Lost', maya);
    await startCall({ callSid: 'CA-LOST', leadId: lead, agentId: maya });
    await pool.query(`UPDATE calls SET started_at = now() - interval '20 minutes' WHERE twilio_call_sid = 'CA-LOST'`);
    await startCall({ callSid: 'CA-FRESH', leadId: lead, agentId: maya });
    const open = (await callsLeftOpen(15)).map((c) => c.callSid);
    check('open 20 minutes: asked about', open.includes('CA-LOST'), true);
    check('open a moment: not yet', open.includes('CA-FRESH'), false);
    check('ended: never', open.includes('CA-7'), false);
    await finishCall({ callSid: 'CA-LOST', outcome: 'answered', durationSec: 60 });
    check('once ended from Twilio\'s record: no longer open', (await callsLeftOpen(15)).map((c) => c.callSid).includes('CA-LOST'), false);
    check('who took a call - the agent on it', await incomingTakenBy('CA-FRESH'), maya);
    check('who took a call we do not have - nobody', await incomingTakenBy('CA-none'), null);
  }

  console.log('\nwhat a call shows up as');
  {
    const lead = await makeLead('+15550000607', 'Shown', maya);
    await startCall({ callSid: 'CA-8', leadId: lead, agentId: maya });
    await finishCall({ callSid: 'CA-8', outcome: 'no_answer', durationSec: 0 });

    const entry = (await getTimeline(lead))!.find((e) => e.kind === 'call');
    check('on the timeline, with who called and how it went', entry && { author: entry.author, detail: entry.detail }, {
      author: 'Maya',
      detail: { outcome: 'no_answer', durationSec: 0, direction: 'outbound', agentId: maya },
    });

    // A lead that has been called has been worked, even once it is let go.
    await pool.query(`UPDATE leads SET assigned_to = NULL, assigned_at = NULL WHERE id = $1`, [lead]);
    const admin = await listAdminLeads({ pageSize: 200 });
    check('and its lead reads Working on Admin > Leads', admin.leads.find((l) => l.id === lead)?.status, 'working');
  }

  console.log('\nvoicemail: a machine picked up, not the lead');
  {
    const lead = await makeLead('+15550000640', 'Voicemail', maya);
    const row = async (sid: string) =>
      (await pool.query(`SELECT outcome, answered_by, duration_sec FROM calls WHERE twilio_call_sid = $1`, [sid])).rows[0];
    const log = async (sid: string) =>
      (
        await pool.query(
          `SELECT detail->>'answeredBy' AS by, detail->>'outcome' AS outcome, detail->>'outcomeWas' AS was
           FROM activity_log WHERE action = 'call.answered_by' AND detail->>'callSid' = $1`,
          [sid]
        )
      ).rows;

    // The verdict arrives while the call is still up - the usual order.
    await startCall({ callSid: 'CA-50', leadId: lead, agentId: maya });
    check('the verdict is saved', await recordAnsweredBy({ callSid: 'CA-50', answeredBy: 'machine' }), true);
    check('with no outcome yet - the call is not over', await row('CA-50'), { outcome: null, answered_by: 'machine', duration_sec: null });
    await finishCall({ callSid: 'CA-50', outcome: 'answered', durationSec: 22 });
    check('when it ends it is voicemail, not answered, with the length of the message left', await row('CA-50'), {
      outcome: 'voicemail',
      answered_by: 'machine',
      duration_sec: 22,
    });

    // A short call: it is over before detection reports.
    await startCall({ callSid: 'CA-51', leadId: lead, agentId: maya });
    await finishCall({ callSid: 'CA-51', outcome: 'answered', durationSec: 4 });
    check('saved as answered until the verdict comes', (await row('CA-51')).outcome, 'answered');
    await recordAnsweredBy({ callSid: 'CA-51', answeredBy: 'machine' });
    check('then corrected to voicemail', (await row('CA-51')).outcome, 'voicemail');
    check('and the record keeps what it said before', await log('CA-51'), [{ by: 'machine', outcome: 'voicemail', was: 'answered' }]);

    await startCall({ callSid: 'CA-52', leadId: lead, agentId: maya });
    await recordAnsweredBy({ callSid: 'CA-52', answeredBy: 'human' });
    await finishCall({ callSid: 'CA-52', outcome: 'answered', durationSec: 90 });
    check('a person picking up is answered', await row('CA-52'), { outcome: 'answered', answered_by: 'human', duration_sec: 90 });

    await startCall({ callSid: 'CA-53', leadId: lead, agentId: maya });
    await recordAnsweredBy({ callSid: 'CA-53', answeredBy: 'unknown' });
    await finishCall({ callSid: 'CA-53', outcome: 'answered', durationSec: 30 });
    check('Twilio not being sure is left as answered, not guessed', (await row('CA-53')).outcome, 'answered');

    await startCall({ callSid: 'CA-54', leadId: lead, agentId: maya });
    await recordAnsweredBy({ callSid: 'CA-54', answeredBy: 'machine' });
    await finishCall({ callSid: 'CA-54', outcome: 'no_answer', durationSec: 0 });
    check('a call nobody picked up is not voicemail, whatever the verdict', (await row('CA-54')).outcome, 'no_answer');

    check('only the first verdict counts', await recordAnsweredBy({ callSid: 'CA-52', answeredBy: 'machine' }), false);
    check('and the call stays as it was', (await row('CA-52')).outcome, 'answered');
    check('a verdict for a call we never placed is ignored', await recordAnsweredBy({ callSid: 'CA-nope', answeredBy: 'machine' }), false);

    const entry = (await getTimeline(lead))!.filter((e) => e.kind === 'call').map((e) => e.detail.outcome);
    check('the timeline says which was which', entry, ['voicemail', 'voicemail', 'answered', 'answered', 'no_answer']);
  }

  console.log('\nrecordings and transcripts');
  {
    // The worker reads calling's settings from the environment; the Twilio
    // transcription service is answered here instead of asked.
    Object.assign(process.env, {
      TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
      TWILIO_AUTH_TOKEN: 'a'.repeat(32),
      TWILIO_API_KEY: `SK${'a'.repeat(32)}`,
      TWILIO_API_SECRET: 'A'.repeat(32),
      TWILIO_TWIML_APP_SID: `AP${'a'.repeat(32)}`,
      TWILIO_PHONE_NUMBER: '+14804708259',
      PUBLIC_URL: 'https://calls.example.com',
      TWILIO_TRANSCRIPTION_SERVICE_SID: `GA${'a'.repeat(32)}`,
    });
    const twilioTranscripts = transcriptClient as unknown as {
      requestTranscript: (...a: unknown[]) => Promise<string>;
      readTranscript: (...a: unknown[]) => Promise<unknown>;
    };
    let requests = 0;
    twilioTranscripts.requestTranscript = async () => `GT${String(++requests).padStart(32, '0')}`;
    let ready = false;
    twilioTranscripts.readTranscript = async () =>
      ready
        ? {
            state: 'completed',
            sentences: [
              { mediaChannel: 2, transcript: 'Yes, this is Priya.', startTime: '2.1' },
              { mediaChannel: 1, transcript: 'Hi Priya, it is Maya.', startTime: '0.5' },
            ],
          }
        : { state: 'waiting' };

    const lead = await makeLead('+15550000660', 'Recorded', maya);
    await startCall({ callSid: 'CA-60', leadId: lead, agentId: maya });
    await finishCall({ callSid: 'CA-60', outcome: 'answered', durationSec: 40 });
    const recording = { callSid: 'CA-60', recordingSid: `RE${'6'.repeat(32)}`, durationSec: 40, channels: 2 };
    check('a finished recording is kept', await saveRecording(recording), true);
    check('Twilio retrying the callback keeps it once', await saveRecording(recording), false);
    const transcript = async () =>
      (await pool.query(`SELECT status, transcript_sid IS NOT NULL AS sent, sentences FROM call_transcripts WHERE call_id = (SELECT id FROM calls WHERE twilio_call_sid = 'CA-60')`)).rows;
    check('and its transcript is in line', (await transcript()).map((t) => t.status), ['pending']);
    check('a recording for a call we never placed is ignored', await saveRecording({ ...recording, callSid: 'CA-none', recordingSid: `RE${'7'.repeat(32)}` }), false);

    const first = await advanceTranscripts();
    check('the worker asks Twilio for it', [first.requested, (await transcript())[0].status, (await transcript())[0].sent], [1, 'queued', true]);
    check('and waits while Twilio works', (await advanceTranscripts()).waiting, 1);
    ready = true;
    check('then stores it', (await advanceTranscripts()).completed, 1);
    // Read back in a fixed key order: JSONB keeps its own.
    const said = ((await transcript())[0].sentences as { speaker: string; text: string; startSec: number }[]).map(
      ({ speaker, text, startSec }) => ({ speaker, text, startSec })
    );
    check('who said what, in order: we called, so channel 1 is the agent', said, [
      { speaker: 'agent', text: 'Hi Priya, it is Maya.', startSec: 0.5 },
      { speaker: 'lead', text: 'Yes, this is Priya.', startSec: 2.1 },
    ]);
    check('nothing is asked again once it is done', (await advanceTranscripts()).requested + requests, 1);

    const entry = (await getTimeline(lead))!.find((e) => e.kind === 'call');
    check('the timeline carries it under the call', (entry?.detail.transcript as { status: string } | undefined)?.status, 'completed');
    const log = (await pool.query(`SELECT action FROM activity_log WHERE lead_id = $1 AND action LIKE 'call.%' ORDER BY id`, [lead])).rows.map((r) => r.action);
    check('and the activity log has each step', log.filter((a) => a === 'call.recorded' || a === 'call.transcribed'), ['call.recorded', 'call.transcribed']);

    // Twilio refusing to start it: tried again, then given up, and said so.
    const refused = await makeLead('+15550000661', 'Refused', maya);
    await startCall({ callSid: 'CA-61', leadId: refused, agentId: maya });
    await finishCall({ callSid: 'CA-61', outcome: 'answered', durationSec: 10 });
    await saveRecording({ ...recording, callSid: 'CA-61', recordingSid: `RE${'8'.repeat(32)}` });
    twilioTranscripts.requestTranscript = async () => {
      throw new Error('Twilio said no');
    };
    for (let i = 0; i < 4; i++) await advanceTranscripts();
    check('a refusal is tried again', (await pool.query(`SELECT status, attempts FROM call_transcripts WHERE call_id = (SELECT id FROM calls WHERE twilio_call_sid = 'CA-61')`)).rows[0], { status: 'pending', attempts: 4 });
    await advanceTranscripts();
    check('and given up after five', (await pool.query(`SELECT status FROM call_transcripts WHERE call_id = (SELECT id FROM calls WHERE twilio_call_sid = 'CA-61')`)).rows[0].status, 'failed');
    const failedEntry = (await getTimeline(refused))!.find((e) => e.kind === 'call');
    check('which the timeline says', (failedEntry?.detail.transcript as { status: string } | undefined)?.status, 'failed');
    // Given up is recorded once, by nobody - the worker - against the call's agent (review R4, 2026-11-23).
    const gaveUp = await pool.query(`SELECT actor_id, subject_user_id FROM activity_log WHERE lead_id = $1 AND action = 'call.transcript_failed'`, [refused]);
    check('and the activity log records it, once', gaveUp.rows, [{ actor_id: null, subject_user_id: maya }]);
  }

  console.log('\na lead whose own agent is switched off rings everyone free (F06)');
  {
    const owen = await makeUser('Owen');
    const fay = await makeUser('Fia');
    await pool.query(`UPDATE users SET taking_calls = true, ringable_until = now() + interval '2 minutes' WHERE id = $1`, [fay]);
    const owned = await makeLead('+15550000671', 'OwnedByOwen', owen);
    await pool.query(`UPDATE users SET taking_calls = false WHERE id = $1`, [owen]);
    const off = await startIncomingCall({ callSid: 'IN-F06-1', fromPhone: '+15550000671', ringFree: true });
    check('switched off: everyone free rings - not them', off.kind === 'group' && [off.agentIds.includes(fay), off.agentIds.includes(owen)], [true, false]);
    check(
      'recorded, whose switch was off',
      (await pool.query(`SELECT detail->>'ownerOff' AS owner FROM activity_log WHERE action = 'call.incoming' AND detail->>'callSid' = 'IN-F06-1'`)).rows.map((r) => Number(r.owner)),
      [owen]
    );
    check('the call names nobody yet: whoever accepts takes it', (await pool.query(`SELECT agent_id FROM calls WHERE twilio_call_sid = 'IN-F06-1'`)).rows[0].agent_id, null);
    await finishCall({ callSid: 'IN-F06-1', outcome: 'no_answer', durationSec: 0 });
    await pool.query(`UPDATE users SET taking_calls = true WHERE id = $1`, [owen]);
    const on = await startIncomingCall({ callSid: 'IN-F06-2', fromPhone: '+15550000671', ringFree: true });
    check('switched on: rung alone, as before', on.kind === 'ring' && on.agentId, owen);
    await finishCall({ callSid: 'IN-F06-2', outcome: 'no_answer', durationSec: 0 });
    await pool.query(`UPDATE users SET taking_calls = false, ringable_until = NULL WHERE id = ANY($1)`, [[owen, fay]]);
    await pool.query(`UPDATE leads SET assigned_to = NULL, assigned_at = NULL WHERE id = $1`, [owned]);
  }

  console.log('\na lead calling our number: who rings');
  {
    const held = await makeLead('+15550000611', 'HeldBySam', sam);
    check('the agent holding the lead', await startIncomingCall({ callSid: 'IN-1', fromPhone: '+15550000611' }), {
      kind: 'ring',
      agentId: sam,
      lead: { id: held, name: 'HeldBySam', phone: '+15550000611' },
    });

    // Nobody holds it now, but Maya rang them earlier: hers is the call being returned.
    const called = await makeLead('+15550000612', 'CalledByMaya', maya);
    await startCall({ callSid: 'CA-20', leadId: called, agentId: maya });
    await finishCall({ callSid: 'CA-20', outcome: 'no_answer', durationSec: 0 });
    await pool.query(`UPDATE leads SET assigned_to = NULL, assigned_at = NULL WHERE id = $1`, [called]);
    const back = await startIncomingCall({ callSid: 'IN-2', fromPhone: '+15550000612' });
    check('failing that, the agent who last called them', back.kind === 'ring' && back.agentId, maya);

    await pool.query(`UPDATE leads SET assigned_to = $2 WHERE id = $1`, [called, sam]);
    const both = await startIncomingCall({ callSid: 'IN-3', fromPhone: '+15550000612' });
    check('the holder comes before the last caller', both.kind === 'ring' && both.agentId, sam);

    const stale = await makeLead('+15550000613', 'HeldByGone', gone);
    check('a deactivated agent is never rung', (await startIncomingCall({ callSid: 'IN-4', fromPhone: '+15550000613' })).kind, 'missed');

    // Someone we hold no lead for is made one (E04, E08) - but not a caller who hides
    // their number: Twilio's stand-in, nobody could call them back.
    check('a hidden number: no one we can know', await startIncomingCall({ callSid: 'IN-5', fromPhone: '+266696687' }), { kind: 'unknown' });
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM calls WHERE twilio_call_sid = 'IN-5'`);
    check('leaves no call row - only a record of the number', rows[0].n, 0);
    const log = await pool.query(`SELECT detail->>'phone' AS phone FROM activity_log WHERE action = 'call.incoming' AND detail->>'callSid' = 'IN-5'`);
    check('in the activity log', log.rows, [{ phone: '+266696687' }]);
    check('and never made a lead', (await pool.query(`SELECT count(*)::int AS n FROM leads WHERE phone = '+266696687'`)).rows[0].n, 0);
    void stale;

    // Nor a call-list customer calling back: never a lead (CALL-LISTS.md, rule 1).
    const listId = await seedCallList(pool, { state: 'calling' });
    await seedListCustomer(pool, listId, { phone: '+15559990003' });
    check('a call-list customer: not made a lead', (await startIncomingCall({ callSid: 'IN-5Q', fromPhone: '+15559990003' })).kind === 'group' ? 'made' : 'not made', 'not made');
    check('no lead holds their number', (await pool.query(`SELECT count(*)::int AS n FROM leads WHERE phone = '+15559990003'`)).rows[0].n, 0);
  }

  console.log('\na lead calling our number: nobody to ring');
  {
    const lead = await makeLead('+15550000614', 'NeverWorked', null);
    check('is a missed call at once', await startIncomingCall({ callSid: 'IN-6', fromPhone: '+15550000614' }), {
      kind: 'missed',
      leadId: lead,
      firstReport: true,
    });
    check('saved as missed, incoming, with no agent', (await pool.query(
      `SELECT direction, agent_id, outcome, duration_sec, ended_at IS NOT NULL AS ended FROM calls WHERE twilio_call_sid = 'IN-6'`
    )).rows, [{ direction: 'inbound', agent_id: null, outcome: 'missed', duration_sec: 0, ended: true }]);
    const again = await startIncomingCall({ callSid: 'IN-6', fromPhone: '+15550000614' });
    check('a retried webhook is not a second missed call', again.kind === 'missed' && again.firstReport, false);
  }

  console.log('\na lead calling our number: how it ends');
  {
    const lead = await makeLead('+15550000615', 'Rings', maya);
    await startIncomingCall({ callSid: 'IN-7', fromPhone: '+15550000615' });
    check('answered: saved as answered, and nobody is texted', await finishCall({ callSid: 'IN-7', outcome: 'answered', durationSec: 75 }), {
      recorded: true,
      missedLeadId: null,
      outcome: 'answered',
    });

    await startIncomingCall({ callSid: 'IN-8', fromPhone: '+15550000615' });
    check('not answered: saved as missed, whatever Twilio called it - and says so (F35) - and the lead is to be texted', await finishCall({ callSid: 'IN-8', outcome: 'no_answer', durationSec: 0 }), {
      recorded: true,
      missedLeadId: lead,
      outcome: 'missed',
    });
    check('once only', await finishCall({ callSid: 'IN-8', outcome: 'canceled', durationSec: 0 }), { recorded: false, missedLeadId: null, outcome: null });
    check('the row says missed', (await pool.query(`SELECT outcome FROM calls WHERE twilio_call_sid = 'IN-8'`)).rows[0].outcome, 'missed');

    const out = await finishCall({ callSid: 'CA-1', outcome: 'no_answer', durationSec: 0 });
    check('an outgoing call nobody answered is still no_answer, not missed', [out.missedLeadId, (await pool.query(`SELECT outcome FROM calls WHERE twilio_call_sid = 'CA-1'`)).rows[0].outcome], [null, 'no_answer']);
  }

  console.log('\na missed call puts the lead in front of someone');
  {
    const lead = await makeLead('+15550000616', 'MissedMe', maya);
    await setClosed(lead, maya);
    const inQueue = async () => (await listQueue({ limit: 200 })).leads.find((l) => l.id === lead)?.tag ?? 'absent';
    check('a closed lead is not in the queue', await inQueue(), 'absent');

    await pool.query(`UPDATE leads SET assigned_to = $2 WHERE id = $1`, [lead, maya]);
    await startIncomingCall({ callSid: 'IN-9', fromPhone: '+15550000616' });
    await pool.query(`UPDATE leads SET assigned_to = NULL, assigned_at = NULL WHERE id = $1`, [lead]);
    await finishCall({ callSid: 'IN-9', outcome: 'no_answer', durationSec: 0 });
    check('their missed call brings them back, marked', await inQueue(), { kind: 'missed_call' });

    // They ring again and this time it is ringing through: while that call is
    // under way nobody should be told the lead went unanswered.
    await pool.query(`UPDATE leads SET assigned_to = $2 WHERE id = $1`, [lead, maya]);
    await startIncomingCall({ callSid: 'IN-10', fromPhone: '+15550000616' });
    check('a call under way is not a missed call', (await getLeadDetail(lead))?.flags.missedCall, false);
    await pool.query(`UPDATE calls SET started_at = now() - interval '3 hours' WHERE twilio_call_sid = 'IN-10'`);
    check('unless it is a stale row whose end never arrived', (await getLeadDetail(lead))?.flags.missedCall, true);
    await pool.query(`UPDATE calls SET started_at = now() WHERE twilio_call_sid = 'IN-10'`);
    await finishCall({ callSid: 'IN-10', outcome: 'no_answer', durationSec: 0 });
    check('and if it too goes unanswered, the lead is missed again', (await getLeadDetail(lead))?.flags.missedCall, true);
    await pool.query(`UPDATE leads SET assigned_to = NULL, assigned_at = NULL WHERE id = $1`, [lead]);
    const admin = async () => (await listAdminLeads({ pageSize: 200 })).leads.find((l) => l.id === lead)?.status;
    check('and it is no longer Closed on Admin > Leads', await admin(), 'working');

    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [lead, maya]);
    await startCall({ callSid: 'CA-30', leadId: lead, agentId: maya });
    await pool.query(`UPDATE leads SET assigned_to = NULL, assigned_at = NULL WHERE id = $1`, [lead]);
    check('calling them back clears it: closed again, out of the queue', [await inQueue(), await admin()], ['absent', 'closed']);
  }

  console.log('\na missed call becomes a callback for the agent it rang');
  {
    const lead = await makeLead('+15550000617', 'OwedACall', maya);
    const open = async () =>
      (
        await pool.query(
          `SELECT agent_id, reason, done_at IS NOT NULL AS done, scheduled_at <= now() AS due
           FROM callbacks WHERE lead_id = $1 ORDER BY id`,
          [lead]
        )
      ).rows;
    const logged = async (action: string) =>
      (
        await pool.query(
          `SELECT actor_id, subject_user_id, detail->>'because' AS because
           FROM activity_log WHERE lead_id = $1 AND action = $2 ORDER BY id`,
          [lead, action]
        )
      ).rows;

    await startIncomingCall({ callSid: 'IN-20', fromPhone: '+15550000617' });
    check('nothing is booked while it rings', await open(), []);
    await finishCall({ callSid: 'IN-20', outcome: 'no_answer', durationSec: 0 });
    check('missed: one callback, theirs, due now', await open(), [{ agent_id: maya, reason: 'missed_call', done: false, due: true }]);
    check('recorded as booked by the system, for them', await logged('callback.booked'), [
      { actor_id: null, subject_user_id: maya, because: 'missed_call' },
    ]);
    const tab = async (when: 'today' | 'overdue') =>
      (await listCallbacks({ agentId: maya, when })).callbacks.find((c) => c.leadId === lead)?.reason ?? 'absent';
    check('on their My Callbacks under Today, marked as a missed call', await tab('today'), 'missed_call');
    check('and not under Overdue, though its time has passed', await tab('overdue'), 'absent');
    const counts = (await listCallbacks({ agentId: maya, when: 'today' })).counts;
    check('the tab counts agree', [counts.today >= 1, counts.overdue], [true, 0]);
    await pool.query(`UPDATE callbacks SET scheduled_at = now() - interval '2 days' WHERE lead_id = $1`, [lead]);
    check('one from an earlier day is overdue', [await tab('today'), await tab('overdue')], ['absent', 'missed_call']);
    await pool.query(`UPDATE callbacks SET scheduled_at = now() WHERE lead_id = $1`, [lead]);

    await startIncomingCall({ callSid: 'IN-21', fromPhone: '+15550000617' });
    await finishCall({ callSid: 'IN-21', outcome: 'no_answer', durationSec: 0 });
    check('a second missed call is not a second callback', (await open()).length, 1);
    const row = (await listCallbacks({ agentId: maya, when: 'today' })).callbacks.find((c) => c.leadId === lead)!;
    const last = (await pool.query(`SELECT started_at FROM calls WHERE twilio_call_sid = 'IN-21'`)).rows[0].started_at;
    check('but the row says two, and when the latest was', row.missedCalls, { count: 2, lastAt: last.toISOString() });

    await startCall({ callSid: 'CA-40', leadId: lead, agentId: maya });
    check('calling them back finishes it', (await open())[0].done, true);
    check('recorded, with who called', await logged('callback.done'), [
      { actor_id: maya, subject_user_id: maya, because: 'called_back' },
    ]);
    await finishCall({ callSid: 'CA-40', outcome: 'no_answer', durationSec: 0 });

    // Missed again; this time the lead rings once more and gets through.
    await startIncomingCall({ callSid: 'IN-22', fromPhone: '+15550000617' });
    await finishCall({ callSid: 'IN-22', outcome: 'no_answer', durationSec: 0 });
    check('a later missed call books a new one', (await open()).map((c) => c.done), [true, false]);
    await startIncomingCall({ callSid: 'IN-23', fromPhone: '+15550000617' });
    await finishCall({ callSid: 'IN-23', outcome: 'answered', durationSec: 40 });
    check('answering when they ring again finishes it', (await open()).map((c) => c.done), [true, true]);
    check('recorded as answered', (await logged('callback.done'))[1], { actor_id: maya, subject_user_id: maya, because: 'answered' });

    // A callback the agent booked themselves is theirs to finish.
    await createCallback(lead, maya, new Date(Date.now() + 3600_000));
    await startCall({ callSid: 'CA-41', leadId: lead, agentId: maya });
    check('a callback an agent booked is never finished for them', (await open()).map((c) => [c.reason, c.done]), [
      ['missed_call', true],
      ['missed_call', true],
      ['booked', false],
    ]);

    // What else settles a missed call, and what does not.
    const settled = await makeLead('+15550000620', 'Settled', maya);
    const miss = async (sid: string) => {
      await pool.query(`UPDATE leads SET assigned_to = $2 WHERE id = $1`, [settled, maya]);
      await startIncomingCall({ callSid: sid, fromPhone: '+15550000620' });
      await finishCall({ callSid: sid, outcome: 'no_answer', durationSec: 0 });
    };
    const flag = async () => (await getLeadDetail(settled))?.flags.missedCall;
    await miss('IN-30');
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, sent_by, delivery_status, created_at)
       VALUES ($1, 'outbound', 'hi', $2, 'failed', now() + interval '1 second')`,
      [settled, maya]
    );
    check('a text EZ Texting refused has not got back to them', await flag(), true);
    await pool.query(
      `INSERT INTO dispositions (lead_id, agent_id, value, created_at) VALUES ($1, $2, 'closed', now() + interval '2 seconds')`,
      [settled, maya]
    );
    await pool.query(`UPDATE leads SET assigned_to = NULL, assigned_at = NULL WHERE id = $1`, [settled]);
    check('an outcome saved afterwards settles it: closed, and out of the queue', [
      await flag(),
      (await listAdminLeads({ pageSize: 200 })).leads.find((l) => l.id === settled)?.status,
      (await listQueue({ limit: 200 })).leads.some((l) => l.id === settled),
    ], [false, 'closed', false]);

    const blocked = await makeLead('+15550000618', 'BlockedCaller', maya);
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ('+15550000618', 'agent')`);
    await startIncomingCall({ callSid: 'IN-24', fromPhone: '+15550000618' });
    await finishCall({ callSid: 'IN-24', outcome: 'no_answer', durationSec: 0 });
    check('no callback for a number on the do-not-call list', (await pool.query(`SELECT 1 FROM callbacks WHERE lead_id = $1`, [blocked])).rowCount, 0);

    const nobody = await makeLead('+15550000619', 'RangNobody', null);
    await startIncomingCall({ callSid: 'IN-25', fromPhone: '+15550000619' });
    check('nor when the call rang nobody: it waits in the queue', (await pool.query(`SELECT 1 FROM callbacks WHERE lead_id = $1`, [nobody])).rowCount, 0);
  }

  console.log('\nautomated calls (T4): the table holds them, and nothing takes them for an agent\'s work');
  {
    // Placed the way the server will place one: no agent until a person takes it.
    const automated = (leadId: number, sid: string, agentId: number | null = null) =>
      pool.query(
        `INSERT INTO calls (lead_id, conversation_id, agent_id, twilio_call_sid, started_at, direction) VALUES ($1, ${newestConversationOf('$1::int')}, $2, $3, now(), 'automated')`,
        [leadId, agentId, sid]
      );
    /** The constraint a statement broke, or 'accepted'. */
    const refusedBy = async (sql: string, params: unknown[]) => {
      try {
        await pool.query(sql, params);
        return 'accepted';
      } catch (err) {
        return (err as { constraint?: string }).constraint ?? (err as Error).message;
      }
    };
    const status = async (id: number) => (await listAdminLeads({ pageSize: 200 })).leads.find((l) => l.id === id)?.status;
    const missed = async (id: number) => (await getLeadDetail(id))?.flags.missedCall;

    const robotOnly = await makeLead('+15550000701', 'RobotOnly', null);
    await automated(robotOnly, 'AUTO-1');
    check('an automated call with no agent is accepted', (await callRows(robotOnly)).length, 1);
    check(
      "an agent's call with no agent is still refused",
      await refusedBy(`INSERT INTO calls (lead_id, twilio_call_sid, direction) VALUES ($1, 'CA-NOAGENT', 'outbound')`, [robotOnly]),
      'calls_outbound_has_agent'
    );
    check(
      'a second automated call for the same conversation is refused - one per conversation (B17)',
      await refusedBy(`INSERT INTO calls (lead_id, conversation_id, twilio_call_sid, direction) VALUES ($1, ${newestConversationOf('$1::int')}, 'AUTO-1B', 'automated')`, [robotOnly]),
      'calls_one_automated_per_conversation'
    );
    check(
      'a script result only on an automated call',
      await refusedBy(`UPDATE calls SET script_result = 'link_sent' WHERE twilio_call_sid = 'CA-1'`, []),
      'calls_script_result_automated_or_seri'
    );
    check(
      'and only one of the results the script can end in',
      await refusedBy(`UPDATE calls SET script_result = 'maybe' WHERE twilio_call_sid = 'AUTO-1'`, []),
      'calls_script_result_check'
    );

    const finished = await finishCall({ callSid: 'AUTO-1', outcome: 'answered', durationSec: 40 });
    check('its end is recorded like any call', [finished.recorded, (await callRows(robotOnly))[0].outcome], [true, 'answered']);
    check('answered by the lead, but no person on it: the lead is not Working', await status(robotOnly), 'ready');
    const entry = (await getTimeline(robotOnly))!.find((e) => e.kind === 'call');
    check('it is on the timeline, as automated, with no agent', [entry?.detail.direction, entry?.author], ['automated', null]);

    const taken = await makeLead('+15550000702', 'TakenBySam', null);
    await automated(taken, 'AUTO-2', sam);
    await finishCall({ callSid: 'AUTO-2', outcome: 'answered', durationSec: 95 });
    check('once a person took it, it is their work: Working', await status(taken), 'working');
    const back = await startIncomingCall({ callSid: 'IN-AUTO-2', fromPhone: '+15550000702' });
    check('and when the lead calls back, the agent who took it rings', back.kind === 'ring' && back.agentId, sam);

    const nobodyTook = await makeLead('+15550000703', 'NobodyTook', null);
    await automated(nobodyTook, 'AUTO-3');
    await finishCall({ callSid: 'AUTO-3', outcome: 'answered', durationSec: 30 });
    const notRung = await startIncomingCall({ callSid: 'IN-AUTO-3', fromPhone: '+15550000703' });
    check('a robot call nobody took is not "the last agent who called": nobody to ring', notRung.kind, 'missed');

    // A lead who rang us and was missed, then got the robot's call.
    const owed = await makeLead('+15550000704', 'OwedACallRobot', null);
    await startIncomingCall({ callSid: 'IN-AUTO-4', fromPhone: '+15550000704' });
    check('their missed call is open', await missed(owed), true);
    await automated(owed, 'AUTO-4');
    check('a robot call under way does not hide it', await missed(owed), true);
    await finishCall({ callSid: 'AUTO-4', outcome: 'answered', durationSec: 20 });
    check('nor does one the lead answered with nobody taking it: still owed', await missed(owed), true);

    const returned = await makeLead('+15550000705', 'ReturnedByRobot', null);
    await startIncomingCall({ callSid: 'IN-AUTO-5', fromPhone: '+15550000705' });
    await automated(returned, 'AUTO-5', maya);
    check('a transfer a person is on, under way, counts as getting back to them', await missed(returned), false);
    await finishCall({ callSid: 'AUTO-5', outcome: 'answered', durationSec: 60 });
    check('and settles it once it ends', await missed(returned), false);

    const machine = await makeLead('+15550000706', 'Voicemail', null);
    await automated(machine, 'AUTO-6');
    await finishCall({ callSid: 'AUTO-6', outcome: 'answered', durationSec: 25 });
    check("the voicemail verdict is kept for an automated call", await recordAnsweredBy({ callSid: 'AUTO-6', answeredBy: 'machine' }), true);
    const { rows: vm } = await pool.query(`SELECT outcome, answered_by FROM calls WHERE twilio_call_sid = 'AUTO-6'`);
    check('but a verdict after it ended was never acted on: still answered (T18)', vm, [{ outcome: 'answered', answered_by: 'machine' }]);

    // T18: an automated call is voicemail only when the verdict took it over.
    const left = await makeLead('+15550000707', 'MessageLeft', null);
    await automated(left, 'AUTO-7');
    await recordAnsweredBy({ callSid: 'AUTO-7', answeredBy: 'machine' });
    await pool.query(`UPDATE calls SET script_result = 'voicemail_left' WHERE twilio_call_sid = 'AUTO-7'`);
    await finishCall({ callSid: 'AUTO-7', outcome: 'answered', durationSec: 25 });
    const ignored = await makeLead('+15550000708', 'WronglyAMachine', null);
    await automated(ignored, 'AUTO-8');
    await recordAnsweredBy({ callSid: 'AUTO-8', answeredBy: 'machine' });
    await finishCall({ callSid: 'AUTO-8', outcome: 'answered', durationSec: 40 });
    const faxed = await makeLead('+15550000709', 'Fax', null);
    await automated(faxed, 'AUTO-9');
    await recordAnsweredBy({ callSid: 'AUTO-9', answeredBy: 'fax' });
    await pool.query(`UPDATE calls SET script_result = 'unanswered' WHERE twilio_call_sid = 'AUTO-9'`);
    await finishCall({ callSid: 'AUTO-9', outcome: 'answered', durationSec: 3 });
    const { rows: ends } = await pool.query(
      `SELECT twilio_call_sid AS sid, outcome FROM calls WHERE twilio_call_sid IN ('AUTO-7', 'AUTO-8', 'AUTO-9') ORDER BY twilio_call_sid`
    );
    check('the message left: voicemail; a machine verdict the call ignored - a person: answered; a fax hung up on: voicemail', ends, [
      { sid: 'AUTO-7', outcome: 'voicemail' },
      { sid: 'AUTO-8', outcome: 'answered' },
      { sid: 'AUTO-9', outcome: 'voicemail' },
    ]);
  }

  console.log('\na lead calling back that nobody holds or has called: everyone free rings (T19)');
  {
    const ann = await makeUser('Ann');
    const ben = await makeUser('Ben');
    const cal = await makeUser('Cal');
    const dee = await makeUser('Dee');
    const open = `ringable_until = now() + interval '2 minutes'`;
    await pool.query(`UPDATE users SET taking_calls = true, ${open} WHERE id = ANY($1)`, [[ann, ben, cal]]);
    await pool.query(`UPDATE users SET ${open} WHERE id = $1`, [dee]);
    const other = await makeLead('+15550000901', 'SomeoneElse', null);
    await pool.query(
      `INSERT INTO calls (lead_id, agent_id, twilio_call_sid, direction, started_at) VALUES ($1, $2, 'CA-T19-BUSY', 'outbound', now())`,
      [other, cal]
    );

    const lead = await makeLead('+15550000902', 'Returning', null);
    check(
      'automated calls off: missed at once, as before',
      (await startIncomingCall({ callSid: 'IN-T19-0', fromPhone: '+15550000902' })).kind,
      'missed'
    );
    const rung = await startIncomingCall({ callSid: 'IN-T19-1', fromPhone: '+15550000902', ringFree: true });
    check('on: everyone free rings - not the switch off, not someone on a call', rung, {
      kind: 'group',
      agentIds: [ann, ben],
      lead: { id: lead, name: 'Returning', phone: '+15550000902' },
    });
    const callOf = async (sid: string) =>
      (
        await pool.query(
          `SELECT agent_id, outcome, ended_at IS NOT NULL AS ended FROM calls WHERE twilio_call_sid = $1 AND direction = 'inbound'`,
          [sid]
        )
      ).rows;
    check('the call is nobody\'s while it rings', await callOf('IN-T19-1'), [{ agent_id: null, outcome: null, ended: false }]);
    const incoming = await pool.query(
      `SELECT detail->>'ring' AS ring, (detail->>'rung')::int AS rung FROM activity_log WHERE action = 'call.incoming' AND detail->>'callSid' = 'IN-T19-1'`
    );
    check('recorded as a ring to everyone free', incoming.rows, [{ ring: 'group', rung: 2 }]);
    const again = await startIncomingCall({ callSid: 'IN-T19-1', fromPhone: '+15550000902', ringFree: true });
    check('a retried webhook rings them again, one call', [again.kind, (await callOf('IN-T19-1')).length], ['group', 1]);

    // Two accepts at once: Ann's browser picked the lead up first, Ben's leg
    // reached /incoming/claim first - the lead follows the call.
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [lead, ann]);
    check('Ben accepts first: his, the lead taken over from Ann', await takeIncomingCall('IN-T19-1', ben), {
      ok: true,
      leadId: lead,
      tookOverFrom: ann,
    });
    check('the call is his - he is on a call now', (await callOf('IN-T19-1'))[0].agent_id, ben);
    check('and so is the lead', (await pool.query(`SELECT assigned_to FROM leads WHERE id = $1`, [lead])).rows[0].assigned_to, ben);
    const picked = await pool.query(
      `SELECT actor_id, detail->>'via' AS via, (detail->>'tookOverFrom')::int AS from_id FROM activity_log WHERE action = 'lead.picked_up' AND lead_id = $1`,
      [lead]
    );
    check('picked up through the call back, from Ann', picked.rows, [{ actor_id: ben, via: 'call_back', from_id: ann }]);
    const asked = await startIncomingCall({ callSid: 'IN-T19-1', fromPhone: '+15550000902', ringFree: true });
    check('Twilio asking again once he has it: him, alone', [asked.kind, asked.kind === 'ring' && asked.agentId], ['ring', ben]);
    const taken = await pool.query(
      `SELECT actor_id, (detail->>'callSid') AS sid FROM activity_log WHERE action = 'call.taken' AND lead_id = $1`,
      [lead]
    );
    check('recorded as taken, his doing', taken.rows, [{ actor_id: ben, sid: 'IN-T19-1' }]);
    check('the same again changes nothing', await takeIncomingCall('IN-T19-1', ben), { ok: true, leadId: lead, tookOverFrom: null });
    check('one record still', (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'call.taken' AND lead_id = $1`, [lead])).rows[0].n, 1);
    check('Ann, after him: refused', await takeIncomingCall('IN-T19-1', ann), { ok: false, reason: 'taken' });
    check('they talked: answered, his', await finishCall({ callSid: 'IN-T19-1', outcome: 'answered', durationSec: 42 }), {
      recorded: true,
      missedLeadId: null,
      outcome: 'answered',
    });
    check('the call ended, his', await callOf('IN-T19-1'), [{ agent_id: ben, outcome: 'answered', ended: true }]);
    check('a call already over cannot be taken', await takeIncomingCall('IN-T19-1', ann), { ok: false, reason: 'not_found' });
    check('Twilio asking again about a call that is over: nobody rung, not texted again', await startIncomingCall({ callSid: 'IN-T19-1', fromPhone: '+15550000902', ringFree: true }), {
      kind: 'missed',
      leadId: lead,
      firstReport: false,
    });
    await pool.query(`UPDATE leads SET assigned_to = NULL, assigned_at = NULL WHERE id = $1`, [lead]);
    check('nor one that is not a lead\'s call to us', await takeIncomingCall('CA-T19-BUSY', ann), { ok: false, reason: 'not_found' });

    await startIncomingCall({ callSid: 'IN-T19-2', fromPhone: '+15550000902', ringFree: true });
    check('a deactivated account cannot take it', await takeIncomingCall('IN-T19-2', gone), { ok: false, reason: 'inactive' });
    check('nobody took it: missed, and the lead is to be texted', await finishCall({ callSid: 'IN-T19-2', outcome: 'no_answer', durationSec: 0 }), {
      recorded: true,
      missedLeadId: lead,
      outcome: 'missed',
    });
    check('missed, nobody\'s', await callOf('IN-T19-2'), [{ agent_id: null, outcome: 'missed', ended: true }]);
    check(
      'no callback booked - nobody was its agent; the queue shows the missed call',
      (await pool.query(`SELECT count(*)::int AS n FROM callbacks WHERE lead_id = $1`, [lead])).rows[0].n,
      0
    );

    const deesLead = await makeLead('+15550000903', 'HeldByDee', dee);
    const own = await startIncomingCall({ callSid: 'IN-T19-3', fromPhone: '+15550000903', ringFree: true });
    // Dee's switch is off: not rung alone, since F06 - everyone free instead.
    check('a lead someone holds whose switch is off rings everyone free, not them (F06)', [own.kind, own.kind === 'group' && own.agentIds.includes(dee)], ['group', false]);
    await finishCall({ callSid: 'IN-T19-3', outcome: 'no_answer', durationSec: 0 });
    void deesLead;

    // Rang everyone, then Twilio asks again with nobody free any more: the
    // call must not stay open with nothing ringing - missed now, and texted.
    await startIncomingCall({ callSid: 'IN-T19-5', fromPhone: '+15550000902', ringFree: true });
    await pool.query(`UPDATE users SET ringable_until = NULL WHERE id = ANY($1)`, [[ann, ben]]);
    check('rang everyone, asked again with nobody free: missed now, and texted', await startIncomingCall({ callSid: 'IN-T19-5', fromPhone: '+15550000902', ringFree: true }), {
      kind: 'missed',
      leadId: lead,
      firstReport: true,
    });
    check('the call ended missed, nobody\'s', await callOf('IN-T19-5'), [{ agent_id: null, outcome: 'missed', ended: true }]);
    check(
      'recorded as missed, with nobody to ring',
      (await pool.query(`SELECT detail->>'because' AS because FROM activity_log WHERE action = 'call.missed' AND detail->>'callSid' = 'IN-T19-5'`)).rows,
      [{ because: 'no_agent' }]
    );

    const nobodyFree = await makeLead('+15550000904', 'NobodyFree', null);
    const missed = await startIncomingCall({ callSid: 'IN-T19-4', fromPhone: '+15550000904', ringFree: true });
    check('nobody free: missed at once, as before', missed, { kind: 'missed', leadId: nobodyFree, firstReport: true });
  }

  console.log('\na call for a list customer (C02): a lead\'s or a list customer\'s, never both');
  {
    const listId = await seedCallList(pool, { state: 'calling' });
    const customer = await seedListCustomer(pool, listId, { phone: '+15555550801' });
    const other = await seedListCustomer(pool, listId, { phone: '+15555550802' });
    const lead = await makeLead('+15550000801', 'ListBeside', null);
    const leadConversation = `${newestConversationOf('$1::int')}`;

    const first = await seedListCall(pool, customer, { callSid: 'LIST-1' });
    check(
      'a list call goes in: automated, no lead, no conversation',
      (await pool.query(`SELECT lead_id, list_customer_id, direction, conversation_id FROM calls WHERE id = $1`, [first])).rows[0],
      { lead_id: null, list_customer_id: customer, direction: 'automated', conversation_id: null }
    );
    check(
      'both a lead and a list customer',
      await refusal(() =>
        pool.query(`INSERT INTO calls (lead_id, list_customer_id, direction) VALUES ($1, $2, 'automated')`, [lead, other])
      ),
      'calls_one_party'
    );
    check(
      'neither',
      await refusal(() => pool.query(`INSERT INTO calls (direction, twilio_call_sid) VALUES ('inbound', 'IN-NOBODY')`)),
      'calls_one_party'
    );
    // A rep's call to a list customer since E11 (054) - but, as every outbound call, with its agent.
    check(
      'a list call an agent placed, naming no agent',
      await refusal(() => pool.query(`INSERT INTO calls (list_customer_id, direction) VALUES ($1, 'outbound')`, [other])),
      'calls_outbound_has_agent'
    );
    {
      const tx = await pool.connect();
      await tx.query('BEGIN');
      const placed = await tx.query(`INSERT INTO calls (list_customer_id, agent_id, direction) VALUES ($1, $2, 'outbound') RETURNING direction`, [other, sam]);
      await tx.query('ROLLBACK');
      tx.release();
      check('with its agent it goes in (rolled back)', placed.rows, [{ direction: 'outbound' }]);
    }
    // A list customer's call back is theirs since E09 (053) - but never settles a try: tries are the robot's.
    check(
      'a list call we received, its try settled',
      await refusal(() => pool.query(`INSERT INTO calls (list_customer_id, direction, try_settled_at) VALUES ($1, 'inbound', now())`, [other])),
      'calls_try_settled_only_list'
    );
    check(
      'a list call with a conversation',
      await refusal(() =>
        pool.query(`INSERT INTO calls (list_customer_id, conversation_id, direction) VALUES ($2, ${leadConversation}, 'automated')`, [lead, other])
      ),
      'calls_list_call_no_conversation'
    );
    check(
      "a lead's automated call with no conversation is still refused",
      await refusal(() => pool.query(`INSERT INTO calls (lead_id, direction) VALUES ($1, 'automated')`, [lead])),
      'calls_automated_has_source'
    );
    check(
      "a lead's automated call with its conversation still goes in",
      await refusal(() => pool.query(`INSERT INTO calls (lead_id, conversation_id, direction) VALUES ($1, ${leadConversation}, 'automated')`, [lead])),
      'allowed'
    );
    // Allowed since F07 - Seri answers a list customer's 1 nobody took (F22) - and
    // rolled back, so the customer has no call under way after it.
    check(
      'a list call Seri took: allowed',
      await rolledBack(pool, (tried) =>
        tried(
          `INSERT INTO calls (list_customer_id, direction, ai_started_at, ai_knowledge_version, ai_knowledge_key) VALUES ($1, 'automated', now(), 'v1', 'antibiotics')`,
          [other]
        )
      ),
      'allowed'
    );
    check(
      "a key on a lead's call",
      await refusal(() => pool.query(`UPDATE calls SET key_pressed = '1', pressed_at = now() WHERE lead_id = $1 AND direction = 'automated'`, [lead])),
      'calls_key_only_list'
    );
    check('a key with no time', await refusal(() => pool.query(`UPDATE calls SET key_pressed = '1' WHERE id = $1`, [first])), 'calls_key_only_list');
    check('a time with no key', await refusal(() => pool.query(`UPDATE calls SET pressed_at = now() WHERE id = $1`, [first])), 'calls_key_only_list');
    check(
      'a key not 1 or 2',
      await refusal(() => pool.query(`UPDATE calls SET key_pressed = '9', pressed_at = now() WHERE id = $1`, [first])),
      'calls_key_pressed_known'
    );
    check(
      "a try settled on a lead's call",
      await refusal(() => pool.query(`UPDATE calls SET try_settled_at = now() WHERE lead_id = $1 AND direction = 'automated'`, [lead])),
      'calls_try_settled_only_list'
    );
    check(
      'a second list call under way for the same customer',
      await refusal(() => pool.query(`INSERT INTO calls (list_customer_id, direction) VALUES ($1, 'automated')`, [customer])),
      'calls_one_list_call_under_way'
    );
    check(
      'a list customer who is not one',
      await refusal(() => pool.query(`INSERT INTO calls (list_customer_id, direction) VALUES (9999, 'automated')`)),
      'calls_list_customer_fk'
    );
    check(
      'a key 1 or 2, with its time, on a list call',
      await refusal(() => pool.query(`UPDATE calls SET key_pressed = '2', pressed_at = now(), try_settled_at = now() WHERE id = $1`, [first])),
      'allowed'
    );

    const callbacksBefore = (await pool.query(`SELECT count(*)::int AS n FROM callbacks`)).rows[0].n;
    check('the verdict is kept on a list call', await recordAnsweredBy({ callSid: 'LIST-1', answeredBy: 'human' }), true);
    const ended = await finishCall({ callSid: 'LIST-1', outcome: 'answered', durationSec: 30 });
    check('finishCall ends it, with no lead to text', ended, { recorded: true, missedLeadId: null, outcome: 'answered' });
    check(
      'its row ended, no lead written',
      (await pool.query(`SELECT outcome, lead_id, ended_at IS NOT NULL AS ended FROM calls WHERE id = $1`, [first])).rows[0],
      { outcome: 'answered', lead_id: null, ended: true }
    );
    check(
      'its records name the list customer, and no lead (C04)',
      (await pool.query(`SELECT action, lead_id, list_customer_id FROM activity_log WHERE (detail->>'callId')::int = $1 ORDER BY id`, [first])).rows,
      [
        { action: 'call.answered_by', lead_id: null, list_customer_id: customer },
        { action: 'call.ended', lead_id: null, list_customer_id: customer },
      ]
    );
    check('and no callback is booked', (await pool.query(`SELECT count(*)::int AS n FROM callbacks`)).rows[0].n, callbacksBefore);
    check(
      'once it has ended, the customer can be called again',
      await refusal(() => pool.query(`INSERT INTO calls (list_customer_id, direction) VALUES ($1, 'automated')`, [customer])),
      'allowed'
    );

    // C04: a list call's recording and its transcripts record the list customer.
    const recorded = { callSid: 'LIST-1', durationSec: 30, channels: 2 };
    check('its recording is kept', await saveRecording({ ...recorded, recordingSid: `RE${'5'.repeat(32)}` }), true);
    await saveRecording({ ...recorded, recordingSid: `RE${'4'.repeat(32)}` });
    const transcripts = (
      await pool.query(`SELECT t.id FROM call_transcripts t WHERE t.call_id = $1 ORDER BY t.id`, [first])
    ).rows.map((r) => r.id as number);
    await markCompleted(transcripts[0], [{ speaker: 'lead', text: 'Hello', startSec: 0 }]);
    await markFailed(transcripts[1], 'a check');
    check(
      'recorded, transcribed, and a transcript failed - each naming the list customer, and no lead',
      (
        await pool.query(
          `SELECT action, lead_id, list_customer_id FROM activity_log
           WHERE (detail->>'callId')::int = $1 AND action IN ('call.recorded', 'call.transcribed', 'call.transcript_failed') ORDER BY id`,
          [first]
        )
      ).rows,
      [
        { action: 'call.recorded', lead_id: null, list_customer_id: customer },
        { action: 'call.recorded', lead_id: null, list_customer_id: customer },
        { action: 'call.transcribed', lead_id: null, list_customer_id: customer },
        { action: 'call.transcript_failed', lead_id: null, list_customer_id: customer },
      ]
    );
  }

  console.log('\nno record about a lead names a list customer (C04)');
  check(
    'every row with a lead has none',
    (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE lead_id IS NOT NULL AND list_customer_id IS NOT NULL`)).rows[0].n,
    0
  );
  check(
    "and every call's record took its call's party: a lead's call its lead",
    (
      await pool.query(
        `SELECT count(*)::int AS n FROM activity_log a JOIN calls c ON c.id = (a.detail->>'callId')::int
         WHERE a.action LIKE 'call.%' AND (a.lead_id IS DISTINCT FROM c.lead_id OR a.list_customer_id IS DISTINCT FROM c.list_customer_id)`
      )
    ).rows[0].n,
    0
  );

  console.log('\nsomeone we do not know, on our one number - made a lead and rung (E04, E08)');
  {
    const antibioticsId = (await pool.query(`SELECT id FROM buckets WHERE key = 'antibiotics'`)).rows[0].id as number;
    /** Everything a call made of the phone: the lead, its conversations, arrivals and calls. */
    const madeOf = async (phone: string) => {
      const lead = (await pool.query(`SELECT id, first_name, last_name FROM leads WHERE phone = $1`, [phone])).rows;
      if (lead.length !== 1) return { leads: lead.length };
      const id = lead[0].id;
      const conversations = (
        await pool.query(
          `SELECT c.status, b.key AS bucket, c.current_question_id, c.question_sent_at
           FROM conversations c JOIN flows f ON f.id = c.flow_id JOIN buckets b ON b.id = f.bucket_id WHERE c.lead_id = $1`,
          [id]
        )
      ).rows;
      const arrivals = (
        await pool.query(
          `SELECT a.source, a.result, a.moved_at IS NOT NULL AS moved, a.conversation_id = c.id AS names_it
           FROM bucket_arrivals a LEFT JOIN conversations c ON c.lead_id = a.lead_id WHERE a.lead_id = $1`,
          [id]
        )
      ).rows;
      const calls = (await pool.query(`SELECT direction, outcome, agent_id FROM calls WHERE lead_id = $1 ORDER BY id`, [id])).rows;
      return { leads: 1, name: [lead[0].first_name, lead[0].last_name], conversations, arrivals, calls };
    };

    const eve = await makeUser('Eve');
    const fay = await makeUser('Fay');
    await pool.query(`UPDATE users SET taking_calls = true, ringable_until = now() + interval '2 minutes' WHERE id = ANY($1)`, [[eve, fay]]);

    const rung = await startIncomingCall({ callSid: 'IN-E04-1', fromPhone: '+15559990010', ringFree: true });
    check('everyone free rings for them', rung.kind === 'group' && [eve, fay].every((a) => rung.agentIds.includes(a)), true);
    check('the ring names the new lead - no name, the number', rung.kind === 'group' && { name: rung.lead.name, phone: rung.lead.phone }, { name: '', phone: '+15559990010' });
    check('one transaction made the lead - in the first bucket - its called_in conversation, its arrival - moved at once - and the call', await madeOf('+15559990010'), {
      leads: 1,
      name: [null, null],
      conversations: [{ status: 'called_in', bucket: 'antibiotics', current_question_id: null, question_sent_at: null }],
      arrivals: [{ source: 'called_in', result: 'started', moved: true, names_it: true }],
      calls: [{ direction: 'inbound', outcome: null, agent_id: null }],
    });
    const record = await pool.query(
      `SELECT detail->>'newLead' AS new_lead, detail->>'ring' AS ring FROM activity_log WHERE detail->>'callSid' = 'IN-E04-1'`
    );
    check('its record: a new lead, everyone rung', record.rows, [{ new_lead: 'true', ring: 'group' }]);
    const again = await startIncomingCall({ callSid: 'IN-E04-1', fromPhone: '+15559990010', ringFree: true });
    check('Twilio asking again: the same ring, nothing made twice', [again.kind, (await madeOf('+15559990010')).arrivals?.length, (await madeOf('+15559990010')).calls?.length], ['group', 1, 1]);
    const newLeadId = rung.kind === 'group' ? rung.lead.id : 0;
    const taken = await takeIncomingCall('IN-E04-1', eve);
    check('the first to accept takes the call and the lead', [taken.ok, (await pool.query(`SELECT assigned_to FROM leads WHERE id = $1`, [newLeadId])).rows[0].assigned_to], [true, eve]);
    check('the second is refused', (await takeIncomingCall('IN-E04-1', fay)).ok, false);

    // Nobody free: missed at once - the bucket's line and text are the webhook's (calls.test.ts), found by this conversation.
    await pool.query(`UPDATE users SET ringable_until = NULL WHERE id = ANY($1)`, [[eve, fay]]);
    const missed = await startIncomingCall({ callSid: 'IN-E04-2', fromPhone: '+15559990011', ringFree: true });
    check('nobody free: missed at once, to be texted once', missed.kind === 'missed' && missed.firstReport, true);
    const missedId = missed.kind === 'missed' ? missed.leadId : 0;
    const bucketOf = await pool.query(
      `SELECT b.key, b.missed_call_text IS NOT NULL AS has_text FROM buckets b WHERE b.id = (SELECT f.bucket_id FROM conversations c JOIN flows f ON f.id = c.flow_id WHERE c.lead_id = $1)`,
      [missedId]
    );
    check('its bucket - for the line and the text - is the first, antibiotics', bucketOf.rows, [{ key: 'antibiotics', has_text: true }]);
    const queue = (await listQueue({ limit: 500 })).leads;
    // Every lead's missed call is first since F16, the longest waiting on top: only other promised calls ahead of
    // it - missed calls, some held by the agent working them, so reading Working.
    const ahead = queue.slice(0, queue.findIndex((l) => l.id === missedId));
    const promised = (kind: string | undefined, due: boolean) => kind === 'missed_call' || kind === 'wants_call' || kind === 'working' || due;
    check(
      'first in the queue - only promised calls ahead of it - tagged Missed call',
      [ahead.every((l) => promised(l.tag?.kind, l.tag?.due === true)), queue.find((l) => l.id === missedId)?.tag?.kind],
      [true, 'missed_call']
    );
    const retried = await startIncomingCall({ callSid: 'IN-E04-2', fromPhone: '+15559990011', ringFree: true });
    check('asked again: not texted a second time, nothing made twice', [retried.kind === 'missed' && retried.firstReport, (await madeOf('+15559990011')).arrivals?.length], [false, 1]);

    // Two calls from one new number at once: one lead, waited for.
    const both = await Promise.all([
      startIncomingCall({ callSid: 'IN-E04-3', fromPhone: '+15559990012' }),
      startIncomingCall({ callSid: 'IN-E04-4', fromPhone: '+15559990012' }),
    ]);
    const twice = await madeOf('+15559990012');
    check('two calls at once from one new number: one lead, one conversation, one arrival, two calls', [
      both.map((b) => b.kind),
      twice.leads,
      twice.conversations?.length,
      twice.arrivals?.length,
      twice.calls?.length,
    ], [['missed', 'missed'], 1, 1, 1, 2]);
    const newLeads = await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE detail->>'callSid' IN ('IN-E04-3', 'IN-E04-4') AND detail ? 'newLead'`);
    check('and only one of them says it made the lead', newLeads.rows[0].n, 1);

    // A blocked number that dials it: they called us - made a lead and rung - but never in the queue (the DNC list).
    await blockNumber(pool, '+15559990013', DNC_REASONS.agentDisposition);
    const blocked = await startIncomingCall({ callSid: 'IN-E04-5', fromPhone: '+15559990013' });
    check('a blocked number: made a lead, missed', [(await madeOf('+15559990013')).leads, blocked.kind], [1, 'missed']);
    const blockedId = blocked.kind === 'missed' ? blocked.leadId : 0;
    check('never in the queue', (await listQueue({ limit: 500 })).leads.some((l) => l.id === blockedId), false);

    // The bucket with no flow to start in: the whole call taken back - nothing half made.
    const active = (await pool.query(`SELECT id FROM flows WHERE bucket_id = $1 AND is_active`, [antibioticsId])).rows.map((r) => r.id);
    await pool.query(`UPDATE flows SET is_active = false WHERE id = ANY($1)`, [active]);
    const failed = await startIncomingCall({ callSid: 'IN-E04-6', fromPhone: '+15559990014' })
      .then(() => 'went on')
      .catch(() => 'failed');
    await pool.query(`UPDATE flows SET is_active = true WHERE id = ANY($1)`, [active]);
    check('a failure part-way leaves nothing: no lead, no arrival, no call', [failed, (await madeOf('+15559990014')).leads, (await pool.query(`SELECT count(*)::int AS n FROM calls WHERE twilio_call_sid = 'IN-E04-6'`)).rows[0].n], ['failed', 0, 0]);
  }

  console.log('\na call-list customer calling back - rung as theirs, never a lead (E09)');
  {
    const ivy = await makeUser('Ivy');
    const jon = await makeUser('Jon');
    await pool.query(`UPDATE users SET taking_calls = true, ringable_until = now() + interval '2 minutes' WHERE id = ANY($1)`, [[ivy, jon]]);
    const older = await seedCallList(pool, { name: 'November customers', state: 'calling' });
    const newer = await seedCallList(pool, { name: 'December customers', state: 'calling' });
    await seedListCustomer(pool, older, { phone: '+15559990020', firstName: 'Cleo' });
    const cleo = await seedListCustomer(pool, newer, { phone: '+15559990020', firstName: 'Cleo' });
    const callOf = async (sid: string) =>
      (await pool.query(`SELECT list_customer_id, lead_id, direction, agent_id, outcome, try_settled_at FROM calls WHERE twilio_call_sid = $1`, [sid])).rows;
    const triesOf = async (id: number) => (await pool.query(`SELECT tries, result FROM list_customers WHERE id = $1`, [id])).rows[0];
    const triesBefore = await triesOf(cleo);

    const rung = await startIncomingCall({ callSid: 'IN-E09-1', fromPhone: '+15559990020', ringFree: true });
    check('everyone free rings for her, as hers - the newest list\'s customer', rung.kind === 'list' && [
      [ivy, jon].every((a) => rung.agentIds.includes(a)),
      rung.customer,
    ], [true, { id: cleo, firstName: 'Cleo', listName: 'December customers' }]);
    check('the call is hers - inbound, nobody\'s yet, no lead', await callOf('IN-E09-1'), [
      { list_customer_id: cleo, lead_id: null, direction: 'inbound', agent_id: null, outcome: null, try_settled_at: null },
    ]);
    check('never made a lead', (await pool.query(`SELECT count(*)::int AS n FROM leads WHERE phone = '+15559990020'`)).rows[0].n, 0);
    const record = await pool.query(`SELECT action, list_customer_id, lead_id, detail->>'ring' AS ring FROM activity_log WHERE detail->>'callSid' = 'IN-E09-1'`);
    check('recorded naming her', record.rows, [{ action: 'call.incoming', list_customer_id: cleo, lead_id: null, ring: 'group' }]);
    const again = await startIncomingCall({ callSid: 'IN-E09-1', fromPhone: '+15559990020', ringFree: true });
    check('Twilio asking again: the same ring, one call', [again.kind, (await callOf('IN-E09-1')).length], ['list', 1]);

    check('the first to accept takes it - hers, no lead', await takeIncomingCall('IN-E09-1', ivy), { ok: true, listCustomerId: cleo, tookOverFrom: null });
    check('the second is refused', await takeIncomingCall('IN-E09-1', jon), { ok: false, reason: 'taken' });
    check('the same again changes nothing', (await takeIncomingCall('IN-E09-1', ivy)).ok, true);
    const taken = await pool.query(`SELECT actor_id, list_customer_id FROM activity_log WHERE action = 'call.taken' AND detail->>'callSid' = 'IN-E09-1'`);
    check('taken once, recorded naming her', taken.rows, [{ actor_id: ivy, list_customer_id: cleo }]);
    await finishCall({ callSid: 'IN-E09-1', outcome: 'answered', durationSec: 60 });
    await settleOpenListTries();
    check('over: answered, Ivy\'s - and no try counted, the robot\'s tries as they were', [
      (await callOf('IN-E09-1'))[0],
      await triesOf(cleo),
    ], [{ list_customer_id: cleo, lead_id: null, direction: 'inbound', agent_id: ivy, outcome: 'answered', try_settled_at: null }, triesBefore]);

    // Nobody free: missed at once - no text (she is no lead), no try.
    await pool.query(`UPDATE users SET ringable_until = NULL WHERE id = ANY($1)`, [[ivy, jon]]);
    const missed = await startIncomingCall({ callSid: 'IN-E09-2', fromPhone: '+15559990020', ringFree: true });
    check('nobody free: missed at once, as hers', [missed, (await callOf('IN-E09-2'))[0]?.outcome], [{ kind: 'list_missed', listCustomerId: cleo }, 'missed']);
    await settleOpenListTries();
    check('still no try counted, and no text', [await triesOf(cleo), (await pool.query(`SELECT count(*)::int AS n FROM list_texts WHERE list_customer_id = $1`, [cleo])).rows[0].n], [triesBefore, 0]);

    // The robot calling her right now: one list call at a time - the goodbye.
    await seedListCall(pool, cleo, { callSid: 'LIST-E09-UNDERWAY' });
    check('the robot\'s call to her under way: the goodbye', (await startIncomingCall({ callSid: 'IN-E09-3', fromPhone: '+15559990020', ringFree: true })).kind, 'unknown');
    check('and no call of hers made', (await callOf('IN-E09-3')).length, 0);
  }

  console.log('\na rep calls a list customer from their page (E11)');
  {
    const kim = await makeUser('Kim');
    const lee = await makeUser('Lee');
    const gone = await makeUser('Left', false);
    const list = await seedCallList(pool, { name: 'Rep calls', state: 'calling' });
    const dana = await seedListCustomer(pool, list, { phone: '+15559990030', firstName: 'Dana' });
    const noPhone = await seedListCustomer(pool, list, { phone: null, phoneGiven: 'none', firstName: 'Nil' });
    const barred = await seedListCustomer(pool, list, { phone: '+15559990031', firstName: 'Bo' });
    const nowLead = await seedListCustomer(pool, list, { phone: '+15559990032', firstName: 'Lu' });
    await seedLead(pool, { phone: '+15559990032', conversation: { status: 'completed', step: 3, q1: '1', q2: '1', q3: '1', score: 90, tier: 'HOT' } });
    await blockNumber(pool, '+15559990031', DNC_REASONS.smsStop);
    const callOf = async (sid: string) =>
      (await pool.query(`SELECT list_customer_id, lead_id, direction, agent_id, outcome, try_settled_at FROM calls WHERE twilio_call_sid = $1`, [sid])).rows;
    const recordsOf = async (sid: string) =>
      (await pool.query(`SELECT action, actor_id, list_customer_id, lead_id, detail->>'direction' AS direction, detail->>'reason' AS reason
                         FROM activity_log WHERE detail->>'callSid' = $1 ORDER BY id`, [sid])).rows;
    const triesBefore = (await pool.query(`SELECT tries, result FROM list_customers WHERE id = $1`, [dana])).rows[0];

    check('placed: her number to dial', await startCustomerCall({ callSid: 'OUT-E11-1', listCustomerId: dana, agentId: kim }), { ok: true, phone: '+15559990030' });
    check('the call is hers and Kim\'s - outbound, no lead', await callOf('OUT-E11-1'), [
      { list_customer_id: dana, lead_id: null, direction: 'outbound', agent_id: kim, outcome: null, try_settled_at: null },
    ]);
    check('call.started, by Kim, naming her', await recordsOf('OUT-E11-1'), [
      { action: 'call.started', actor_id: kim, list_customer_id: dana, lead_id: null, direction: 'outbound', reason: null },
    ]);
    check('Twilio asking again: connected again, one call, one record', [
      await startCustomerCall({ callSid: 'OUT-E11-1', listCustomerId: dana, agentId: kim }),
      (await callOf('OUT-E11-1')).length,
      (await recordsOf('OUT-E11-1')).length,
    ], [{ ok: true, phone: '+15559990030' }, 1, 1]);

    check('a second rep while it is under way: refused', await startCustomerCall({ callSid: 'OUT-E11-2', listCustomerId: dana, agentId: lee }), { ok: false, reason: 'under_way' });
    check('refused: no call, and call.refused naming her', [await callOf('OUT-E11-2'), await recordsOf('OUT-E11-2')], [
      [],
      [{ action: 'call.refused', actor_id: lee, list_customer_id: dana, lead_id: null, direction: 'outbound', reason: 'under_way' }],
    ]);
    check('the robot never calls her meanwhile: not due, and its start refused', [
      (await listCustomersToCall(50, ['+15559990030'])).due.map((d) => d.listCustomerId),
      (await startListCall(dana, () => true)).ok,
    ], [[], false]);
    check('her page: the call, by Kim', (await listCustomerPage(dana))!.calls.map((c) => [c.direction, c.agent, c.outcome]), [['outbound', 'Kim', null]]);

    await finishCall({ callSid: 'OUT-E11-1', outcome: 'answered', durationSec: 75 });
    await settleOpenListTries();
    check('over: answered - no try counted, no text', [
      (await callOf('OUT-E11-1'))[0],
      (await pool.query(`SELECT tries, result FROM list_customers WHERE id = $1`, [dana])).rows[0],
      (await pool.query(`SELECT count(*)::int AS n FROM list_texts WHERE list_customer_id = $1`, [dana])).rows[0].n,
    ], [{ list_customer_id: dana, lead_id: null, direction: 'outbound', agent_id: kim, outcome: 'answered', try_settled_at: null }, triesBefore, 0]);
    check('over, a second rep may call her', (await startCustomerCall({ callSid: 'OUT-E11-3', listCustomerId: dana, agentId: lee })).ok, true);
    await finishCall({ callSid: 'OUT-E11-3', outcome: 'no_answer', durationSec: 0 });
    check('not answered: no missed call - only a call back is missed', (await callOf('OUT-E11-3'))[0].outcome, 'no_answer');

    check('refused: no such customer', await startCustomerCall({ callSid: 'OUT-E11-4', listCustomerId: 999999, agentId: kim }), { ok: false, reason: 'not_found' });
    check('recorded with the id asked for', (await pool.query(`SELECT list_customer_id, detail->>'listCustomerId' AS asked FROM activity_log WHERE detail->>'callSid' = 'OUT-E11-4'`)).rows, [
      { list_customer_id: null, asked: '999999' },
    ]);
    check('refused: no phone', await startCustomerCall({ callSid: 'OUT-E11-5', listCustomerId: noPhone, agentId: kim }), { ok: false, reason: 'no_phone' });
    check('refused: on the DNC list', await startCustomerCall({ callSid: 'OUT-E11-6', listCustomerId: barred, agentId: kim }), { ok: false, reason: 'blocked' });
    check('refused: an inactive account', await startCustomerCall({ callSid: 'OUT-E11-7', listCustomerId: dana, agentId: gone }), { ok: false, reason: 'not_active' });
    check('refused: the number a lead\'s now - the lead\'s to call (rule 3)', await startCustomerCall({ callSid: 'OUT-E11-8', listCustomerId: nowLead, agentId: kim }), { ok: false, reason: 'lead' });
    check('none of them a call', (await pool.query(`SELECT count(*)::int AS n FROM calls WHERE twilio_call_sid = ANY($1)`, [['OUT-E11-4', 'OUT-E11-5', 'OUT-E11-6', 'OUT-E11-7', 'OUT-E11-8']])).rows[0].n, 0);
    check('the page says who is blocked: the button is off for Bo, on for Dana', [(await listCustomerPage(barred))!.customer.blocked, (await listCustomerPage(dana))!.customer.blocked], [true, false]);
  }

  console.log('\na call back nobody took, on the queue\'s Missed calls card until someone gets back to them (E10)');
  {
    const rep = await makeUser('Rae');
    const list = await seedCallList(pool, { name: 'Card customers', state: 'calling' });
    // One at a time: each takes the next row of the list's file.
    const seeded: number[] = [];
    for (const [i, firstName] of ['Eve', 'Fay', 'Gus', 'Hal', 'Ida'].entries()) {
      seeded.push(await seedListCustomer(pool, list, { phone: `+155599900${40 + i}`, firstName }));
    }
    const [eve, fay, gus, hal, ida] = seeded;
    const ours = [eve, fay, gus, hal, ida];
    const card = async () => (await missedListCalls()).filter((m) => ours.includes(m.listCustomerId));
    const onCard = async () => (await card()).map((m) => [m.listCustomerId, m.calls]);
    const nobodyFree = () => pool.query(`UPDATE users SET ringable_until = NULL`);
    let sid = 0;
    const missedCallBack = async (customer: number) => {
      await nobodyFree();
      const phone = (await pool.query(`SELECT phone FROM list_customers WHERE id = $1`, [customer])).rows[0].phone;
      return (await startIncomingCall({ callSid: `IN-E10-${++sid}`, fromPhone: phone, ringFree: true })).kind;
    };

    check('none yet', await card(), []);
    check('E09\'s Cleo, missed with nobody free and not got back to, is on it', (await missedListCalls()).some((m) => m.firstName === 'Cleo'), true);

    check('Eve rings, nobody free: missed', await missedCallBack(eve), 'list_missed');
    const [first] = await card();
    check('on the card: her, her number, her list, one call', first && { ...first, calledAt: typeof first.calledAt }, {
      listCustomerId: eve, firstName: 'Eve', phone: '+15559990040', listId: list, listName: 'Card customers', calledAt: 'string', calls: 1,
      callbackAt: null, due: false,
    });
    await missedCallBack(eve);
    check('she rings again, missed again: one row, two calls', await onCard(), [[eve, 2]]);
    await missedCallBack(fay);
    check('Fay rings after: newest first', await onCard(), [[fay, 1], [eve, 2]]);

    // A rep's call from her page (E11), answered or not, is getting back to her.
    check('Rae calls Eve from her page', (await startCustomerCall({ callSid: 'OUT-E10-1', listCustomerId: eve, agentId: rep })).ok, true);
    check('Eve off the card the moment the call starts', await onCard(), [[fay, 1]]);
    await finishCall({ callSid: 'OUT-E10-1', outcome: 'no_answer', durationSec: 0 });
    check('and stays off though she did not answer', await onCard(), [[fay, 1]]);

    // Fay rings again and someone takes it.
    await pool.query(`UPDATE users SET taking_calls = true, ringable_until = now() + interval '2 minutes' WHERE id = $1`, [rep]);
    const back = await startIncomingCall({ callSid: 'IN-E10-TAKEN', fromPhone: '+15559990041', ringFree: true });
    check('Fay rings again, Rae free: rung', back.kind, 'list');
    check('still on the card while it rings', await onCard(), [[fay, 1]]);
    await takeIncomingCall('IN-E10-TAKEN', rep);
    check('taken: off the card', await onCard(), []);
    await finishCall({ callSid: 'IN-E10-TAKEN', outcome: 'answered', durationSec: 30 });
    check('over, answered: still off', await onCard(), []);

    // Gus: the robot reaching him is no one getting back - only a rep taking his 1.
    await missedCallBack(gus);
    await seedListCall(pool, gus, { callSid: 'LIST-E10-ROBOT', outcome: 'answered', scriptResult: 'no_response', answeredBy: 'human' });
    check('the robot reaches Gus, nobody takes him: still on', await onCard(), [[gus, 1]]);
    await seedListCall(pool, gus, { callSid: 'LIST-E10-ONE', outcome: 'answered', scriptResult: 'transferred', agentId: rep, answeredBy: 'human', keyPressed: '1' });
    check('he presses 1 on its next call and Rae takes it: off', await onCard(), []);

    await missedCallBack(hal);
    check('Hal on', await onCard(), [[hal, 1]]);
    await setListStatus(hal, 'sms', rep);
    check('his status set: off', await onCard(), []);
    await missedCallBack(hal);
    check('he rings again after it, missed: on again, one call - the one since', await onCard(), [[hal, 1]]);
    await setListStatus(hal, 'email', rep);

    await missedCallBack(ida);
    check('Ida on', await onCard(), [[ida, 1]]);
    await blockNumber(pool, '+15559990044', DNC_REASONS.smsStop);
    check('her number on the DNC list: off - nobody may call it', await onCard(), []);

    check('the limit holds', (await missedListCalls(1)).length, 1);

    const client = await pool.connect();
    try {
      // A few rows read faster from the table, so the planner is told not to: what is checked is that 055's index
      // fits the card's read.
      await client.query(`SET enable_seqscan = off`);
      const plan = (await client.query(`EXPLAIN (COSTS OFF) ${MISSED_LIST_CALLS_SQL}`, [50])).rows.map((r) => r['QUERY PLAN']).join('\n');
      check('the card reads the missed call backs on calls_list_call_backs_missed (055)', /calls_list_call_backs_missed/.test(plan), true);
    } finally {
      client.release();
    }
  }

  console.log("\nSeri's call back on the Missed calls card (F16)");
  {
    const uma = await makeUser('Uma');
    const list = await seedCallList(pool, { name: 'F16 customers', state: 'calling' });
    const kim = await seedListCustomer(pool, list, { phone: '+15559990060', firstName: 'Kim' });
    const lou = await seedListCustomer(pool, list, { phone: '+15559990061', firstName: 'Lou' });
    const max = await seedListCustomer(pool, list, { phone: '+15559990062', firstName: 'Max' });
    const ours = [kim, lou, max];
    const card = async () =>
      (await missedListCalls())
        .filter((m) => ours.includes(m.listCustomerId))
        .map((m) => ({ id: m.listCustomerId, calls: m.calls, callbackAt: m.callbackAt, due: m.due }));
    const callToUs = async (customer: number, sid: string, minutesAgo: number, seri: boolean) =>
      (
        await pool.query(
          `INSERT INTO calls (list_customer_id, twilio_call_sid, direction, outcome, duration_sec, started_at, ended_at, created_at, seri_ready_at)
           VALUES ($1, $2, 'inbound', 'missed', 0, now() - $3::interval, now() - $3::interval, now() - $3::interval,
                   CASE WHEN $4 THEN now() - $3::interval END)
           RETURNING id`,
          [customer, sid, `${minutesAgo} minutes`, seri]
        )
      ).rows[0].id as number;
    const book = (customer: number, callId: number, at: Date) =>
      bookAiCallback(pool, { leadId: null, listCustomerId: customer, callId, at, note: 'Called us; nobody was free - wants a call back.', timeZone: 'America/Phoenix' });

    await callToUs(kim, 'IN-F16-KIM', 10, false);
    const louAt = new Date(Date.now() + 2 * 3_600_000);
    await book(lou, await callToUs(lou, 'IN-F16-LOU', 5, true), louAt);
    check("Lou with the time she gave Seri, not yet due; Kim, whom Seri could not take, with none - the newest call first", await card(), [
      { id: lou, calls: 1, callbackAt: louAt.toISOString(), due: false },
      { id: kim, calls: 1, callbackAt: null, due: false },
    ]);

    // A call back alone - booked on the robot's call, a 1 nobody took (F22): no call back of theirs missed.
    const maxAt = new Date(Date.now() - 60_000);
    await book(max, await seedListCall(pool, max, { callSid: 'LC-F16-MAX', outcome: 'answered', answeredBy: 'human', keyPressed: '1', startedAt: { ago: '30 minutes' } }), maxAt);
    check('a time come: first, due - on the card with only a call back', (await card())[0], { id: max, calls: 0, callbackAt: maxAt.toISOString(), due: true });

    await setListStatus(lou, 'sms', uma);
    check('Lou got back to - her status set: her call back done, off the card', (await card()).map((r) => r.id), [max, kim]);
    await blockNumber(pool, '+15559990062', DNC_REASONS.smsStop);
    check("Max's number on the DNC list: off - nobody may call it", (await card()).map((r) => r.id), [kim]);
  }

  console.log('\na call to us whose end never came - the caller hung up before anyone took it - ended as missed (E12)');
  {
    const tam = await makeUser('Tam');
    const free = () => pool.query(`UPDATE users SET taking_calls = true, ringable_until = now() + interval '2 minutes' WHERE id = $1`, [tam]);
    const nobodyElseFree = () => pool.query(`UPDATE users SET ringable_until = NULL WHERE id <> $1`, [tam]);
    const list = await seedCallList(pool, { name: 'Hung-up customers', state: 'calling' });
    const jo = await seedListCustomer(pool, list, { phone: '+15559990050', firstName: 'Jo' });
    const callOf = async (sid: string) =>
      (await pool.query(`SELECT id, direction, agent_id, outcome, duration_sec, ended_at IS NOT NULL AS ended FROM calls WHERE twilio_call_sid = $1`, [sid])).rows[0];
    const backdate = (sid: string, minutes: number) =>
      pool.query(`UPDATE calls SET started_at = now() - make_interval(mins => $2) WHERE twilio_call_sid = $1`, [sid, minutes]);
    const texted: number[] = [];
    // Twilio stood in: the caller's side completed - our server picked up - and the rings as given.
    const sweep = (rings: { to: string; status: string; durationSec: number }[]) =>
      closeFromTwilio({
        callEnd: async () => ({ status: 'completed', durationSec: 4 }),
        incomingRings: async () => rings,
        identityOf: (id) => identityFor(id, ''),
        finishCall,
        settleAutomatedCall,
        sendMissedCallText: async (leadId) => texted.push(leadId),
        settleCallToUs: async (callId) => settleCallToUs(callId, await recordedHandoff(pool, callId)),
      });

    // Jo rings back with Tam free; Twilio never reports an end - Jo hung up during the notice, nothing rang.
    await nobodyElseFree();
    await free();
    check('Jo rings, Tam free: a ring to everyone free', (await startIncomingCall({ callSid: 'IN-E12-1', fromPhone: '+15559990050', ringFree: true })).kind, 'list');
    await startCall({ callSid: 'OUT-E12-FRESH', leadId: await makeLead('+15559990051', 'Pat', tam), agentId: tam });
    await backdate('OUT-E12-FRESH', 3);
    check('open a moment: not asked about yet', (await callsLeftOpen(15, 2)).some((c) => c.callSid === 'IN-E12-1'), false);
    await backdate('IN-E12-1', 3);
    const open = await callsLeftOpen(15, 2);
    check('a call to us open 3 minutes: asked about, with who took it - nobody', open.find((c) => c.callSid === 'IN-E12-1') && {
      direction: open.find((c) => c.callSid === 'IN-E12-1')!.direction, agentId: open.find((c) => c.callSid === 'IN-E12-1')!.agentId,
    }, { direction: 'inbound', agentId: null });
    check('an agent\'s own call open 3 minutes: not yet - 15 for any other', open.some((c) => c.callSid === 'OUT-E12-FRESH'), false);
    await finishCall({ callSid: 'OUT-E12-FRESH', outcome: 'answered', durationSec: 60 });

    const joCall = await callOf('IN-E12-1');
    check('ended from Twilio\'s record', await sweep([])('IN-E12-1', joCall.id, { agentId: null }), true);
    check('missed, no talk time - not answered, though Twilio said completed', await callOf('IN-E12-1'), { ...joCall, outcome: 'missed', duration_sec: 0, ended: true });
    check('on the queue\'s Missed calls card', (await missedListCalls()).some((m) => m.listCustomerId === jo), true);
    check('no text: she is no lead', texted, []);

    // Someone we do not know, the same way: the new lead missed, texted, first in the queue.
    await free();
    await startIncomingCall({ callSid: 'IN-E12-2', fromPhone: '+15559990052', ringFree: true });
    await backdate('IN-E12-2', 3);
    const newLead = (await pool.query(`SELECT id FROM leads WHERE phone = '+15559990052'`)).rows[0].id;
    await sweep([{ to: `client:${identityFor(tam, '')}`, status: 'canceled', durationSec: 0 }])('IN-E12-2', (await callOf('IN-E12-2')).id, { agentId: null });
    // Handed to the missed-call text, which sends one who called us nothing (F02) -
    // proved where the text is sent (`lead-texts-live-check`); stood in for here.
    check('a new caller who hung up while it rang: missed, and handed to the missed-call text', [(await callOf('IN-E12-2')).outcome, texted], ['missed', [newLead]]);
    check('in the queue, tagged Missed call', (await listQueue({})).leads.find((l) => l.id === newLead)?.tag?.kind, 'missed_call');

    // A lead whose call rang their own agent - the agent named from the start.
    const own = await makeLead('+15559990053', 'Own', tam);
    await free();
    check('a lead rings, their own agent rung', (await startIncomingCall({ callSid: 'IN-E12-3', fromPhone: '+15559990053', ringFree: true })).kind, 'ring');
    await backdate('IN-E12-3', 3);
    await sweep([])('IN-E12-3', (await callOf('IN-E12-3')).id, { agentId: tam });
    check('hung up during the notice: missed though it names Tam, a callback booked for her, texted', [
      (await callOf('IN-E12-3')).outcome,
      (await pool.query(`SELECT count(*)::int AS n FROM callbacks WHERE lead_id = $1 AND agent_id = $2 AND reason = 'missed_call' AND done_at IS NULL`, [own, tam])).rows[0].n,
      texted.includes(own),
    ], ['missed', 1, true]);

    // Taken: answered, the taken ring's talk time.
    await free();
    await startIncomingCall({ callSid: 'IN-E12-4', fromPhone: '+15559990050', ringFree: true });
    await takeIncomingCall('IN-E12-4', tam);
    await backdate('IN-E12-4', 3);
    await sweep([{ to: `client:${identityFor(tam, '')}`, status: 'completed', durationSec: 50 }])('IN-E12-4', (await callOf('IN-E12-4')).id, { agentId: tam });
    check('taken by Tam, its end lost: answered, 50 seconds', [(await callOf('IN-E12-4')).outcome, (await callOf('IN-E12-4')).duration_sec], ['answered', 50]);
    check('and Jo off the card - Tam took her call', (await missedListCalls()).some((m) => m.listCustomerId === jo), false);
  }

  console.log('\na call to us Seri could take: how it ends (F18)');
  {
    const lou = await makeUser('Lou');
    const loneFree = () =>
      pool.query(`UPDATE users SET taking_calls = (id = $1), ringable_until = CASE WHEN id = $1 THEN now() + interval '2 minutes' END`, [lou]);
    const callOf = async (sid: string) =>
      (
        await pool.query(
          `SELECT id, outcome, script_result, ended_at IS NOT NULL AS ended FROM calls WHERE twilio_call_sid = $1`,
          [sid]
        )
      ).rows[0];
    const openCallbacks = async (party: { leadId?: number; listCustomerId?: number }) =>
      (
        await pool.query(
          `SELECT reason, agent_id, booked_by_call_id FROM callbacks
           WHERE done_at IS NULL AND (lead_id = $1 OR list_customer_id = $2) ORDER BY id`,
          [party.leadId ?? null, party.listCustomerId ?? null]
        )
      ).rows;
    /** A call to us nobody has taken, Seri able to: written directly - nothing hands her one before F19. */
    const callToUs = async (party: { leadId?: number; listCustomerId?: number }, sid: string, seriOn = true) => {
      const id = Number(
        (
          await pool.query(
            `INSERT INTO calls (lead_id, list_customer_id, direction, twilio_call_sid, seri_ready_at, started_at)
             VALUES ($1, $2, 'inbound', $3, now(), now()) RETURNING id`,
            [party.leadId ?? null, party.listCustomerId ?? null, sid]
          )
        ).rows[0].id
      );
      if (seriOn) await startAiCall(pool, { callId: id, callSid: sid, knowledgeKey: 'antibiotics', knowledgeVersion: 'v' });
      return id;
    };
    const at = new Date(Date.now() + 2 * 24 * 3600_000);
    const callback = { at, note: 'Called us; nobody was free - wants a call back.', timeZone: 'America/Phoenix' };

    // A ring to their own agent that Seri could take (F19 marks it), run out: no text, no missed-call callback.
    const kit = await makeLead('+15559990180', 'Kit', lou);
    await loneFree();
    check('Kit rings, Lou rung', (await startIncomingCall({ callSid: 'IN-F18-1', fromPhone: '+15559990180', ringFree: true })).kind, 'ring');
    await pool.query(`UPDATE calls SET seri_ready_at = now() WHERE twilio_call_sid = 'IN-F18-1'`);
    const kitEnd = await finishCall({ callSid: 'IN-F18-1', outcome: 'no_answer', durationSec: 0 });
    check('ended missed - and nobody to text: she could take it', [kitEnd, (await callOf('IN-F18-1')).outcome], [{ recorded: true, missedLeadId: null, outcome: 'missed' }, 'missed']);
    check('no missed-call callback for Lou beside it', await openCallbacks({ leadId: kit }), []);
    check(
      'still recorded as a missed call',
      (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'call.missed' AND lead_id = $1`, [kit])).rows[0].n,
      1
    );

    // Her result for a lead: the callback hers, to their holder, with the result.
    const kitCall = await callToUs({ leadId: kit }, 'IN-F18-2');
    const kept = await keepCallResult({ callId: kitCall, result: 'callback_booked', blockNumber: false, callback });
    check('her result kept on a call to us, the callback booked', [kept.saved, kept.leadId, kept.callbackId !== null], [true, kit, true]);
    check('Seri\'s callback, to the lead\'s holder, naming the call', await openCallbacks({ leadId: kit }), [{ reason: 'ai_booked', agent_id: lou, booked_by_call_id: kitCall }]);
    await finishCall({ callSid: 'IN-F18-2', outcome: 'no_answer', durationSec: 0 });
    check('the call: missed, with her result', await callOf('IN-F18-2'), { id: kitCall, outcome: 'missed', script_result: 'callback_booked', ended: true });
    check('kept once - Twilio asking again', (await keepCallResult({ callId: kitCall, result: 'hung_up', blockNumber: false, callback })).saved, false);

    // A list customer's: their callback, nobody's; their stop carried out.
    const list = await seedCallList(pool, { name: 'Seri customers', state: 'calling' });
    const ivy = await seedListCustomer(pool, list, { phone: '+15559990181', firstName: 'Ivy' });
    const ivyCall = await callToUs({ listCustomerId: ivy }, 'IN-F18-3');
    check('a list customer\'s result kept', (await keepCallResult({ callId: ivyCall, result: 'callback_booked', blockNumber: false, callback })).saved, true);
    check('their callback, nobody\'s, naming the call', await openCallbacks({ listCustomerId: ivy }), [{ reason: 'ai_booked', agent_id: null, booked_by_call_id: ivyCall }]);
    check('on the Missed calls card with her time', (await missedListCalls()).find((m) => m.listCustomerId === ivy)?.callbackAt, at.toISOString());

    const ned = await seedListCustomer(pool, list, { phone: '+15559990182', firstName: 'Ned' });
    const nedCall = await callToUs({ listCustomerId: ned }, 'IN-F18-4');
    await keepCallResult({ callId: nedCall, result: 'opted_out', blockNumber: true });
    check(
      'a list customer\'s stop: the number blocked, their list\'s calls stopped, recorded',
      [
        (await pool.query(`SELECT reason FROM dnc_list WHERE phone = '+15559990182' AND released_at IS NULL`)).rows,
        (await pool.query(`SELECT result FROM list_customers WHERE id = $1`, [ned])).rows[0].result,
        (await pool.query(`SELECT detail->>'why' AS why FROM activity_log WHERE action = 'list_customer.stopped' AND list_customer_id = $1`, [ned])).rows,
        (await callOf('IN-F18-4')).script_result,
      ],
      [[{ reason: 'call_opt_out' }], 'stopped_dnc', [{ why: 'dnc' }], 'opted_out']
    );

    // What keeps nothing here: a list customer's own call, and a call to us a person took.
    const own = await seedListCustomer(pool, list, { phone: '+15559990186', firstName: 'Oz' });
    const ownCall = await seedListCall(pool, own, { callSid: 'CA-F18-OWN' });
    check('a list customer\'s own automated call: its results are listCallResult\'s', (await keepCallResult({ callId: ownCall, result: 'hung_up', blockNumber: false })).saved, false);
    const taken = await callToUs({ leadId: kit }, 'IN-F18-5', false);
    await pool.query(`UPDATE calls SET agent_id = $2, outcome = 'answered', ended_at = now() WHERE id = $1`, [taken, lou]);
    check('a call to us a person took: nothing kept', [(await keepCallResult({ callId: taken, result: 'hung_up', blockNumber: false })).saved, (await callOf('IN-F18-5')).script_result], [false, null]);

    // Its end lost: the sweep ends it missed, no text, and keeps her result from the relay's record.
    const texted: number[] = [];
    const sweep = closeFromTwilio({
      callEnd: async () => ({ status: 'completed', durationSec: 70 }),
      incomingRings: async () => [],
      identityOf: (id) => identityFor(id, ''),
      finishCall,
      settleAutomatedCall,
      sendMissedCallText: async (leadId) => texted.push(leadId),
      settleCallToUs: async (callId) => settleCallToUs(callId, await recordedHandoff(pool, callId)),
    });
    const ada = await makeLead('+15559990183', 'Ada', null);
    const adaCall = await callToUs({ leadId: ada }, 'IN-F18-6');
    const adaBooked = { action: 'book_callback', at: at.toISOString(), timeZone: 'America/Phoenix', reason: 'Called us; nobody was free - wants a call back.' };
    await saveTurn(pool, { callId: adaCall, who: 'action', text: JSON.stringify(adaBooked) });
    check('closed from Twilio\'s record', await sweep('IN-F18-6', adaCall, { agentId: null }), true);
    check('missed, her callback kept from the record - at her time - and no text', [
      await callOf('IN-F18-6'),
      (await pool.query(`SELECT scheduled_at, reason FROM callbacks WHERE booked_by_call_id = $1`, [adaCall])).rows,
      texted,
    ], [
      { id: adaCall, outcome: 'missed', script_result: 'callback_booked', ended: true },
      [{ scheduled_at: at, reason: 'ai_booked' }],
      [],
    ]);
    const bo = await makeLead('+15559990184', 'Bo', null);
    const boCall = await callToUs({ leadId: bo }, 'IN-F18-7');
    await sweep('IN-F18-7', boCall, { agentId: null });
    check('nothing in the record: hung_up', (await callOf('IN-F18-7')).script_result, 'hung_up');
    check('a call to us Seri could not take, closed the same way: nothing kept', await settleCallToUs(
      (await callOf('IN-E12-1')).id,
      null
    ), { saved: false, callbackId: null });

    // While she talks, her call takes a place in the dialler's room.
    const before = (await dialRoom({ seriOn: true })).underway;
    const cyd = await makeLead('+15559990185', 'Cyd', null);
    const cydCall = await callToUs({ leadId: cyd }, 'IN-F18-8');
    check('her call to us counted under way', (await dialRoom({ seriOn: true })).underway, before + 1);
    await pool.query(`UPDATE calls SET agent_id = $2 WHERE id = $1`, [cydCall, lou]);
    check('not once a person has it', (await dialRoom({ seriOn: true })).underway, before);
    const waiting = await callToUs({ leadId: cyd }, 'IN-F18-9', false);
    check('nor a call to us she has not answered', [(await dialRoom({ seriOn: true })).underway, waiting > 0], [before, true]);
  }

  console.log('\nnobody free: a call to us to Seri, when she can take it (F19)');
  {
    await pool.query(`UPDATE users SET ringable_until = NULL`);
    const antibiotics = Number((await pool.query(`SELECT id FROM buckets ORDER BY id LIMIT 1`)).rows[0].id);
    const asked: number[] = [];
    const able = (yes: boolean) => async (_q: unknown, bucketId: number) => {
      asked.push(bucketId);
      return yes;
    };
    const rowOf = async (sid: string) =>
      (
        await pool.query(
          `SELECT lead_id, list_customer_id, agent_id, outcome, ended_at IS NOT NULL AS ended, seri_ready_at IS NOT NULL AS seri
           FROM calls WHERE twilio_call_sid = $1`,
          [sid]
        )
      ).rows[0];

    const fay = await makeLead('+15559990190', 'Fay', null);
    asked.length = 0;
    const fayIn = await startIncomingCall({ callSid: 'IN-F19-1', fromPhone: '+15559990190', ringFree: true, seriCanTake: able(true) });
    check('a lead, nobody free, Seri able: hers', fayIn.kind === 'seri' && { leadId: fayIn.leadId, listCustomerId: fayIn.listCustomerId }, { leadId: fay, listCustomerId: null });
    check('asked for the lead\'s bucket - its newest conversation\'s', asked, [antibiotics]);
    check('the call left open, nobody\'s, marked hers', await rowOf('IN-F19-1'), { lead_id: fay, list_customer_id: null, agent_id: null, outcome: null, ended: false, seri: true });
    check(
      'recorded as a call in, to Seri - not missed',
      (await pool.query(`SELECT action, detail->>'to' AS to FROM activity_log WHERE detail->>'callSid' = 'IN-F19-1'`)).rows,
      [{ action: 'call.incoming', to: 'seri' }]
    );
    const again = await startIncomingCall({ callSid: 'IN-F19-1', fromPhone: '+15559990190', ringFree: true, seriCanTake: able(false) });
    check('Twilio asking again, nobody free still: hers again, the same row - not asked again', [again.kind, again.kind === 'seri' && again.callId === (fayIn as { callId: number }).callId], ['seri', true]);

    const gus = await makeLead('+15559990191', 'Gus', null);
    const gusIn = await startIncomingCall({ callSid: 'IN-F19-2', fromPhone: '+15559990191', ringFree: true, seriCanTake: able(false) });
    check('Seri unable: missed at once, as before - and the lead to text', [gusIn, (await rowOf('IN-F19-2')).outcome], [{ kind: 'missed', leadId: gus, firstReport: true }, 'missed']);

    asked.length = 0;
    const newIn = await startIncomingCall({ callSid: 'IN-F19-3', fromPhone: '+15559990192', ringFree: true, seriCanTake: able(true) });
    const newLead = (await pool.query(`SELECT id FROM leads WHERE phone = '+15559990192'`)).rows[0].id;
    check('someone we do not know: made a lead, then hers - asked for the first bucket', [newIn.kind === 'seri' && newIn.leadId, asked], [newLead, [antibiotics]]);

    const list = await seedCallList(pool, { name: 'Seri answers', state: 'calling' });
    const hal = await seedListCustomer(pool, list, { phone: '+15559990193', firstName: 'Hal' });
    asked.length = 0;
    const halIn = await startIncomingCall({ callSid: 'IN-F19-4', fromPhone: '+15559990193', ringFree: true, seriCanTake: able(true) });
    check('a list customer calling back: hers, never a lead - asked for their list\'s bucket', [
      halIn.kind === 'seri' && { leadId: halIn.leadId, listCustomerId: halIn.listCustomerId },
      asked,
      (await pool.query(`SELECT count(*)::int AS n FROM leads WHERE phone = '+15559990193'`)).rows[0].n,
    ], [{ leadId: null, listCustomerId: hal }, [antibiotics], 0]);
    check('their call left open, marked hers', await rowOf('IN-F19-4'), { lead_id: null, list_customer_id: hal, agent_id: null, outcome: null, ended: false, seri: true });
    const halAgain = await startIncomingCall({ callSid: 'IN-F19-4', fromPhone: '+15559990193', ringFree: true, seriCanTake: able(false) });
    check('Twilio asking again: hers again', halAgain.kind, 'seri');
    const ida = await seedListCustomer(pool, list, { phone: '+15559990194', firstName: 'Ida' });
    check('Seri unable: missed at once, as before', await startIncomingCall({ callSid: 'IN-F19-5', fromPhone: '+15559990194', ringFree: true, seriCanTake: able(false) }), {
      kind: 'list_missed',
      listCustomerId: ida,
    });

    // A lead with no conversation has no bucket: not hers to take.
    const old = (await seedLead(pool, { phone: '+15559990195', firstName: 'Old', conversation: null })).leadId;
    asked.length = 0;
    const oldIn = await startIncomingCall({ callSid: 'IN-F19-6', fromPhone: '+15559990195', ringFree: true, seriCanTake: able(true) });
    check('a lead with no bucket: missed at once, Seri never asked', [oldIn, asked], [{ kind: 'missed', leadId: old, firstReport: true }, []]);

    // The bucket's Calls switch off (F47): it stops her outgoing calls only - a call to us is still hers, by the
    // real check, for a lead and a list customer alike. Before, one bucket switched off silenced her for every caller.
    {
      const real = seriCanTake({ enabled: true, apiKey: 'sk-test', packs: packKeys, probe: () => ({ ok: true }), pauseMinutes: 15 });
      const wasOn = (await pool.query(`SELECT calls_on FROM buckets WHERE id = $1`, [antibiotics])).rows[0].calls_on;
      await pool.query(`UPDATE buckets SET calls_on = false WHERE id = $1`, [antibiotics]);
      await makeLead('+15559990197', 'Kit', null);
      const kitIn = await startIncomingCall({ callSid: 'IN-F47-1', fromPhone: '+15559990197', ringFree: true, seriCanTake: real });
      check('antibiotics\' calls off, nobody free: a lead\'s call to us still hers (F47)', [kitIn.kind, (await rowOf('IN-F47-1')).seri], ['seri', true]);
      await seedListCustomer(pool, list, { phone: '+15559990198', firstName: 'Lu' });
      const luIn = await startIncomingCall({ callSid: 'IN-F47-2', fromPhone: '+15559990198', ringFree: true, seriCanTake: real });
      check('and a list customer calling back still hers (F47)', [luIn.kind, (await rowOf('IN-F47-2')).seri], ['seri', true]);
      await pool.query(`UPDATE buckets SET calls_on = $2 WHERE id = $1`, [antibiotics, wasOn]);
    }

    // Someone free: rung, as before - Seri is for nobody to ring.
    const pia = await makeUser('Pia');
    await pool.query(`UPDATE users SET taking_calls = true, ringable_until = now() + interval '2 minutes' WHERE id = $1`, [pia]);
    asked.length = 0;
    const jan = await makeLead('+15559990196', 'Jan', null);
    const janIn = await startIncomingCall({ callSid: 'IN-F19-7', fromPhone: '+15559990196', ringFree: true, seriCanTake: able(true) });
    check('someone free: everyone free rung - and marked hers, for if the ring runs out (F20)', [janIn.kind, asked, (await rowOf('IN-F19-7')).seri], ['group', [antibiotics], true]);
    const fayLater = await startIncomingCall({ callSid: 'IN-F19-1', fromPhone: '+15559990190', ringFree: true, seriCanTake: able(true) });
    check('Twilio asking again about hers, someone free now: rung - a person first', [fayLater.kind, jan > 0], ['group', true]);
    await pool.query(`UPDATE users SET ringable_until = NULL WHERE id = $1`, [pia]);
  }

  console.log('\nrung, and nobody picked up: Seri answers (F20)');
  {
    const ola = await makeUser('Ola');
    const onlyOla = () =>
      pool.query(`UPDATE users SET taking_calls = (id = $1), ringable_until = CASE WHEN id = $1 THEN now() + interval '2 minutes' END`, [ola]);
    const yes = async () => true;
    const no = async () => false;
    const rowOf = async (sid: string) =>
      (
        await pool.query(
          `SELECT agent_id, outcome, ended_at IS NOT NULL AS ended, seri_ready_at IS NOT NULL AS seri FROM calls WHERE twilio_call_sid = $1`,
          [sid]
        )
      ).rows[0];
    const missedCallbacks = async (leadId: number) =>
      (await pool.query(`SELECT count(*)::int AS n FROM callbacks WHERE lead_id = $1 AND reason = 'missed_call'`, [leadId])).rows[0].n;

    // A ring to their own agent, marked hers as it came in.
    const kai = await makeLead('+15559990200', 'Kai', ola);
    await onlyOla();
    check('Kai rings: Ola rung alone, the call marked hers', [
      (await startIncomingCall({ callSid: 'IN-F20-1', fromPhone: '+15559990200', ringFree: true, seriCanTake: yes })).kind,
      await rowOf('IN-F20-1'),
    ], ['ring', { agent_id: ola, outcome: null, ended: false, seri: true }]);
    check('Ola is on it: not free', (await freePeople(pool)).includes(ola), false);
    // Ola's leg reports a ring not taken: left open - the end is /incoming/after's.
    const leg = await finishCall({ callSid: 'IN-F20-1', outcome: 'no_answer', durationSec: 0, keepOpenForSeri: true });
    check('her leg\'s report leaves it open', [leg.recorded, (await rowOf('IN-F20-1')).ended], [false, false]);
    const handed = await handToSeriAfterRing('IN-F20-1', yes);
    check('the ring run out: hers - whom it rang returned', handed && handed.rang, ola);
    check('Ola let go of it - free again', [(await rowOf('IN-F20-1')).agent_id, (await freePeople(pool)).includes(ola)], [null, true]);
    check(
      'recorded: handed to Seri, naming whom it rang',
      (await pool.query(`SELECT detail->>'rang' AS rang, subject_user_id FROM activity_log WHERE action = 'call.to_seri' AND lead_id = $1`, [kai])).rows,
      [{ rang: String(ola), subject_user_id: ola }]
    );
    check('Twilio asking again: the same hand-over - recorded once, not asked again', [
      await handToSeriAfterRing('IN-F20-1', no),
      (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'call.to_seri' AND lead_id = $1`, [kai])).rows[0].n,
    ], [handed, 1]);
    await startAiCall(pool, { callId: handed!.callId, callSid: 'IN-F20-1', knowledgeKey: 'antibiotics', knowledgeVersion: 'v' });
    await finishCall({ callSid: 'IN-F20-1', outcome: 'no_answer', durationSec: 0 });
    check('her part over: missed, no missed-call callback for Ola', [(await rowOf('IN-F20-1')).outcome, await missedCallbacks(kai)], ['missed', 0]);

    // Seri unable when it runs out: today's end - the text and Ola's callback.
    const lia = await makeLead('+15559990201', 'Lia', ola);
    await onlyOla();
    await startIncomingCall({ callSid: 'IN-F20-2', fromPhone: '+15559990201', ringFree: true, seriCanTake: yes });
    check('she cannot take it now: not handed, Ola still on it', [await handToSeriAfterRing('IN-F20-2', no), (await rowOf('IN-F20-2')).agent_id], [null, ola]);
    const liaEnd = await finishCall({ callSid: 'IN-F20-2', outcome: 'no_answer', durationSec: 0, seriPassed: true });
    check('today\'s end: missed, the lead to text, Ola\'s callback', [liaEnd.missedLeadId, await missedCallbacks(lia)], [lia, 1]);

    // The caller hung up while it rang: missed, no text, no callback - the next-day call instead.
    const mo = await makeLead('+15559990202', 'Mo', ola);
    await onlyOla();
    await startIncomingCall({ callSid: 'IN-F20-3', fromPhone: '+15559990202', ringFree: true, seriCanTake: yes });
    const moEnd = await finishCall({ callSid: 'IN-F20-3', outcome: 'canceled', durationSec: 0 });
    check('the caller gone: missed, nobody to text, no callback', [moEnd.missedLeadId, (await rowOf('IN-F20-3')).outcome, await missedCallbacks(mo)], [null, 'missed', 0]);

    // Answered: the agent's leg ends it as ever.
    const nia = await makeLead('+15559990203', 'Nia', ola);
    await onlyOla();
    await startIncomingCall({ callSid: 'IN-F20-4', fromPhone: '+15559990203', ringFree: true, seriCanTake: yes });
    await finishCall({ callSid: 'IN-F20-4', outcome: 'answered', durationSec: 40, keepOpenForSeri: true });
    check('Ola took it: answered, ended - kept open only for a ring not taken', [(await rowOf('IN-F20-4')).outcome, nia > 0], ['answered', true]);

    // Never marked: not hers.
    const ona = await makeLead('+15559990204', 'Ona', ola);
    await onlyOla();
    await startIncomingCall({ callSid: 'IN-F20-5', fromPhone: '+15559990204', ringFree: true, seriCanTake: no });
    check('a ring never marked hers: never handed to her', [await handToSeriAfterRing('IN-F20-5', yes), ona > 0], [null, true]);
    await finishCall({ callSid: 'IN-F20-5', outcome: 'no_answer', durationSec: 0 });
    await pool.query(`UPDATE users SET ringable_until = NULL WHERE id = $1`, [ola]);
  }

  console.log('\nan agent comes free: Seri puts a caller to us through (F21)');
  {
    const wren = await makeUser('Wren');
    const sid = (n: number) => `IN-F21-${n}`;
    /** A call to us nobody could take, Seri on it, her part ended with the transfer. */
    const transferring = async (party: { leadId?: number; listCustomerId?: number }, callSid: string) => {
      const id = Number(
        (
          await pool.query(
            `INSERT INTO calls (lead_id, list_customer_id, direction, twilio_call_sid, seri_ready_at, started_at)
             VALUES ($1, $2, 'inbound', $3, now(), now()) RETURNING id`,
            [party.leadId ?? null, party.listCustomerId ?? null, callSid]
          )
        ).rows[0].id
      );
      await startAiCall(pool, { callId: id, callSid, knowledgeKey: 'antibiotics', knowledgeVersion: 'v' });
      await endAiCall(pool, id, { action: 'transfer_to_agent' });
      return id;
    };
    const rowOf = async (callSid: string) =>
      (await pool.query(`SELECT agent_id, outcome, script_result, ai_back_at IS NOT NULL AS back FROM calls WHERE twilio_call_sid = $1`, [callSid])).rows[0];

    const tia = await makeLead('+15559990210', 'Tia', null);
    const tiaCall = await transferring({ leadId: tia }, sid(1));
    check('who the transfer is for, on a call to us: the lead, held by nobody', await transferContext(tiaCall), {
      kind: 'lead',
      lead: { id: tia, name: 'Tia', phone: '+15559990210' },
      heldBy: null,
    });
    check('a call to us hers, not come back yet', await seriCallToUs(tiaCall, sid(1)), { back: false });
    check('Wren accepts through the claim: taken, the lead hers', await takeIncomingCall(sid(1), wren), { ok: true, leadId: tia, tookOverFrom: null });
    check('the call hers - so she is on a call', [(await rowOf(sid(1))).agent_id, (await freePeople(pool)).includes(wren)], [wren, false]);
    check('her result: transferred', (await keepCallResult({ callId: tiaCall, result: 'transferred', blockNumber: false })).saved, true);
    await finishCall({ callSid: sid(1), outcome: 'answered', durationSec: 95 });
    check('the ring over: answered, transferred, Wren on it', await rowOf(sid(1)), { agent_id: wren, outcome: 'answered', script_result: 'transferred', back: false });

    // Nobody took it: she comes back on the call, once - and books the time.
    const uma = await makeLead('+15559990211', 'Uma', null);
    const umaCall = await transferring({ leadId: uma }, sid(2));
    const came = await startComeback(pool, { callId: umaCall, callSid: sid(2) });
    check('nobody took it: her comeback starts', came.ok, true);
    check('come back once: the next ring run out is the goodbye', await seriCallToUs(umaCall, sid(2)), { back: true });
    check('a third session refused', (await startComeback(pool, { callId: umaCall, callSid: sid(2) })).ok, false);
    const later = new Date(Date.now() + 2 * 24 * 3600_000);
    await endAiCall(pool, umaCall, { action: 'book_callback', at: later.toISOString(), timeZone: 'America/Phoenix', reason: 'Called us; nobody was free - wants a call back.' });
    await keepCallResult({ callId: umaCall, result: 'callback_booked', blockNumber: false, callback: { at: later, note: 'Called us; nobody was free - wants a call back.', timeZone: 'America/Phoenix' } });
    await finishCall({ callSid: sid(2), outcome: 'no_answer', durationSec: 0 });
    check('her time booked on the comeback: missed, callback_booked, nobody\'s callback', [
      await rowOf(sid(2)),
      (await pool.query(`SELECT reason, agent_id FROM callbacks WHERE booked_by_call_id = $1`, [umaCall])).rows,
    ], [{ agent_id: null, outcome: 'missed', script_result: 'callback_booked', back: true }, [{ reason: 'ai_booked', agent_id: null }]]);

    // A list customer's call to us: theirs, taken by the rep - never a lead.
    const list = await seedCallList(pool, { name: 'Put through', state: 'calling' });
    const vic = await seedListCustomer(pool, list, { phone: '+15559990212', firstName: 'Vic' });
    const vicCall = await transferring({ listCustomerId: vic }, sid(3));
    check('who it is for: the list customer', (await transferContext(vicCall))?.kind, 'list');
    check('Wren accepts: theirs, taken', await takeIncomingCall(sid(3), wren), { ok: true, listCustomerId: vic, tookOverFrom: null });
    await pool.query(`UPDATE calls SET outcome = 'answered', ended_at = now() WHERE id = $1`, [vicCall]);
  }

  console.log('\na hidden number: Seri asks for one (F24)');
  {
    await pool.query(`UPDATE users SET ringable_until = NULL`);
    const yes = async () => true;
    const no = async () => false;
    const rowOf = async (sid: string) =>
      (await pool.query(`SELECT lead_id, list_customer_id, seri_ready_at IS NOT NULL AS seri, ended_at IS NOT NULL AS ended FROM calls WHERE twilio_call_sid = $1`, [sid])).rows[0];
    const heard = (value: string, confirmed: boolean) => ({ field: 'callback_number' as const, value, confirmed });

    const hidden = await startIncomingCall({ callSid: 'IN-F24-1', fromPhone: 'anonymous', ringFree: true, seriCanTake: yes });
    check('a hidden number, Seri able: hers - the call written naming nobody', [hidden.kind, await rowOf('IN-F24-1')], [
      'seri',
      { lead_id: null, list_customer_id: null, seri: true, ended: false },
    ]);
    const hiddenId = (hidden as { callId: number }).callId;
    check('Twilio asking again: hers still', (await startIncomingCall({ callSid: 'IN-F24-1', fromPhone: 'anonymous', ringFree: true, seriCanTake: no })).kind, 'seri');
    // Her greeting is read with the bucket's calls on - this check's bucket has them off.
    await pool.query(`UPDATE buckets SET calls_on = true WHERE id = (SELECT min(id) FROM buckets)`);
    check('her greeting asks for the number', (await seriGreeting(pool, hiddenId, 'sk-test', { mode: 'intake' }))?.endsWith("What's the best number to reach you?"), true);
    await pool.query(`UPDATE buckets SET calls_on = false WHERE id = (SELECT min(id) FROM buckets)`);
    check('she takes the call naming nobody', (await startAiCall(pool, { callId: hiddenId, callSid: 'IN-F24-1', knowledgeKey: 'antibiotics', knowledgeVersion: 'v' })).ok, true);
    await saveHeard(pool, hiddenId, heard('+15559990230', false));
    check('a number heard, not yet confirmed: nobody named', (await rowOf('IN-F24-1')).lead_id, null);
    await saveHeard(pool, hiddenId, heard('+15559990230', true));
    const made = (await pool.query(`SELECT id FROM leads WHERE phone = '+15559990230'`)).rows[0]?.id;
    check('read back and confirmed: a lead made with it, the call naming them', [made > 0, (await rowOf('IN-F24-1')).lead_id === made], [true, true]);
    check('made as a new caller is: called in, its arrival granting a call - never a text', [
      (await pool.query(`SELECT status FROM conversations WHERE lead_id = $1`, [made])).rows,
      (await pool.query(`SELECT source FROM bucket_arrivals WHERE lead_id = $1`, [made])).rows,
      (await pool.query(`SELECT kind, source FROM contact_permissions WHERE phone = '+15559990230' ORDER BY kind`)).rows,
    ], [[{ status: 'called_in' }], [{ source: 'called_in' }], [{ kind: 'call', source: 'called_us' }]]);
    check('recorded: the caller named, the lead new', (
      await pool.query(`SELECT lead_id, detail->>'phone' AS phone, detail->>'newLead' AS new FROM activity_log WHERE action = 'call.caller_named' AND detail->>'callId' = $1`, [String(hiddenId)])
    ).rows, [{ lead_id: made, phone: '+15559990230', new: 'true' }]);
    await saveHeard(pool, hiddenId, { field: 'first_name', value: 'Hana', confirmed: false });
    check('what she hears after it fills their record', (await pool.query(`SELECT first_name FROM leads WHERE id = $1`, [made])).rows[0].first_name, 'Hana');

    // An existing lead's number: theirs.
    const held = await makeLead('+15559990231', 'Held', null);
    const second = await startIncomingCall({ callSid: 'IN-F24-2', fromPhone: 'anonymous', ringFree: true, seriCanTake: yes });
    await saveHeard(pool, (second as { callId: number }).callId, heard('(555) 999-0231', true));
    check('a lead\'s number, however it was said: the call names them - no lead made', [
      (await rowOf('IN-F24-2')).lead_id,
      (await pool.query(`SELECT count(*)::int AS n FROM leads WHERE phone = '+15559990231'`)).rows[0].n,
    ], [held, 1]);

    // A list customer's number: theirs, never a lead.
    const list = await seedCallList(pool, { name: 'Hidden', state: 'calling' });
    const cust = await seedListCustomer(pool, list, { phone: '+15559990232', firstName: 'Cy' });
    const third = await startIncomingCall({ callSid: 'IN-F24-3', fromPhone: 'anonymous', ringFree: true, seriCanTake: yes });
    await saveHeard(pool, (third as { callId: number }).callId, heard('+15559990232', true));
    check('a list customer\'s number: the call names them - never a lead', [
      (await rowOf('IN-F24-3')).list_customer_id,
      (await pool.query(`SELECT count(*)::int AS n FROM leads WHERE phone = '+15559990232'`)).rows[0].n,
    ], [cust, 0]);

    // A number we cannot call back: in what she heard alone.
    const fourth = await startIncomingCall({ callSid: 'IN-F24-4', fromPhone: 'anonymous', ringFree: true, seriCanTake: yes });
    await saveHeard(pool, (fourth as { callId: number }).callId, heard('+442071234567', true));
    check('a non-US number: heard only - the call names nobody', [
      (await rowOf('IN-F24-4')).lead_id,
      (await pool.query(`SELECT value FROM call_details_heard WHERE call_id = $1`, [(fourth as { callId: number }).callId])).rows,
    ], [null, [{ value: '+442071234567' }]]);

    check('Seri unable: nothing written, kept in the log - as before', [
      await startIncomingCall({ callSid: 'IN-F24-5', fromPhone: 'anonymous', ringFree: true, seriCanTake: no }),
      await rowOf('IN-F24-5'),
    ], [{ kind: 'unknown' }, undefined]);
    check(
      'the table refuses a call naming nobody unless it is a call to us Seri could take',
      await refusal(() => pool.query(`INSERT INTO calls (direction, twilio_call_sid, started_at) VALUES ('inbound', 'IN-F24-BAD', now())`)),
      'calls_one_party'
    );
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
