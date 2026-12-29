/**
 * Proves the robot's dialling against a real Postgres - T20, docs/AUTO-CALLS.md
 * "When a lead is called" and "Traffic": db/auto-dial.ts, with the worker's
 * look (`worker/auto-calls.ts`) run on it.
 *
 * What a mock cannot show: which leads the SQL picks - the hour's wait, a
 * reply, a call from them, held, worked, Closed, blocked, already called, the
 * test numbers - and in what order: new leads before those already waiting
 * at the switch-on; that a lead whose hour ended overnight is first at 11am; that
 * the room counts five calls for each person free (T29) and the robot's calls
 * still going, and is nothing while a lead waits on hold; that two workers never dial at once;
 * and that a call that never reached Twilio is closed; and that a person back
 * for a new bucket is called for that conversation, whatever happened in the
 * first (B17); and that only a bucket with its calls on and Seri on for it, with
 * a pack, is called - an old robot script makes no bucket callable since B54 -
 * one switched on later keeping its backlog behind the others' new leads (B34).
 * Getting those wrong calls a lead who already replied, holds a
 * new lead up behind the backlog, rings more leads than anyone can take,
 * never calls a returning person at all, or calls a bucket nobody switched on.
 *
 * It writes rows, so it refuses to run against a database that holds leads.
 * Run it with the others: scripts/live-checks.sh auto-dial
 */
import { check, failureCount, verdict } from './check';
import { newestConversationId, callsOnFor, startRobotCall } from './robot-call';
import { seedArrival, seedBucket, seedLead, seedListCallBeside } from './seed';
import { callsToPlace, DEFAULT_CALL_HOURS } from '../src/core/auto-dial';
import { failAutomatedCall, startAutomatedCall, startCallBack, holdCall, linkAutomatedCall } from '../src/db/auto-calls';
import { callBacksDue } from '../src/db/call-backs-due';
import { bucketByKey, switchCalls } from '../src/db/buckets';
import {
  autoCallsSince,
  closeUnplacedCalls,
  dialRoom,
  leadsToCall,
  recordAutoCallsSwitch,
  stillDue,
  withDialLock,
} from '../src/db/auto-dial';
import { pool } from '../src/db/pool';
import { setRingable } from '../src/db/presence';
import { pgUserStore } from '../src/db/users';
import { dialDueLeads, type DialDeps } from '../src/worker/auto-calls';


async function refuseIfNotEmpty(): Promise<void> {
  const { rows } = await pool.query(`SELECT count(*)::int AS leads FROM leads`);
  if (rows[0].leads > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }
}

const minutes = (n: number) => n * 60_000;
// Monday 2026-10-26, noon in Arizona (UTC-7, all year).
const NOW = new Date('2026-10-26T19:00:00Z');
const SINCE = new Date('2026-10-20T00:00:00Z');
const ARRIVED = new Date('2026-10-26T15:00:00Z');

let phones = 0;
/** A lead whose first text went out at `sent` (null: never), arrived at `arrived`. */
async function lead(opts: { sent: Date | null; arrived?: Date; status?: string; phone?: string }): Promise<number> {
  const phone = opts.phone ?? `+1555000${String(1000 + ++phones)}`;
  const arrived = opts.arrived ?? ARRIVED;
  const { leadId: id } = await seedLead(pool, { phone, firstName: 'Pat', received: arrived, conversation: { start: 'open' } });
  await pool.query(
    `UPDATE conversations SET question_sent_at = $2, expires_at = $2::timestamptz + interval '7 days', status = $3 WHERE lead_id = $1`,
    [id, opts.sent, opts.status ?? 'open']
  );
  return id;
}

/**
 * A person back for a new bucket (B17): their first conversation, begun at
 * `first` - ten days before the second when not given - and expired; then a
 * second, begun at `began`, its first text out at `sent`. Both in the one bucket
 * there is: the dialler reads conversations, never buckets.
 */
async function backAgain(opts: { phone: string; began: Date; sent: Date; first?: Date }): Promise<{ id: number; first: number; second: number }> {
  const firstAt = opts.first ?? new Date(opts.began.getTime() - 10 * 864e5);
  const { leadId, conversationId: first } = await seedLead(pool, { phone: opts.phone, firstName: 'Pat', received: firstAt, conversation: { start: 'open' } });
  await pool.query(
    `UPDATE conversations SET status = 'expired', question_sent_at = $2, expires_at = $2::timestamptz + interval '7 days' WHERE id = $1`,
    [first, firstAt]
  );
  const { conversationId: second } = await seedArrival(pool, leadId, { result: 'started', at: opts.began, conversation: { start: 'open' } });
  await pool.query(`UPDATE conversations SET question_sent_at = $2, expires_at = $2::timestamptz + interval '7 days' WHERE id = $1`, [second, opts.sent]);
  return { id: leadId, first: first!, second: second! };
}

async function person(email: string, free: boolean): Promise<number> {
  const { rows } = await pool.query(
    `INSERT INTO users (email, name, role, password_hash, taking_calls, ringable_until)
     VALUES ($1, $1, 'agent', 'x', $2, CASE WHEN $2 THEN now() + interval '2 minutes' END) RETURNING id`,
    [email, free]
  );
  return rows[0].id;
}

/**
 * Seri reachable - her key set, OpenAI answering - as the worker reads her
 * (`readSeriCallsAnywhere`): every automated call is hers since B54, so without
 * it no bucket is called. A check about her unreachable leaves it out.
 */
const SERI = { seriOn: true } as const;

/** The leads due, by id, Seri reachable - each call's conversation is checked on its own ("the conversation it is for"). */
const due = async (opts: Partial<{ now: Date; since: Date; only: string[] | null; limit: number }> = {}) =>
  (await leadsToCall({ now: NOW, since: SINCE, waitMinutes: 60, only: null, limit: 100, ...SERI, ...opts })).map((call) => call.leadId);

/** The room, Seri reachable. */
const room = () => dialRoom(SERI);

async function main(): Promise<void> {
  await refuseIfNotEmpty();
  // Antibiotics' calls on - Seri's, every call hers (B54): 044 joined them with her switch, off on a fresh database (039).
  await callsOnFor(pool);
  const maya = await person('maya@example.com', false);
  // C02: a list customer's call beside the leads', with no lead - every read below gives the leads the same answer.
  await seedListCallBeside(pool, maya);
  // List calls off, as before 051 (C29) turned them on: the room below is the
  // leads' alone, its lists switched on only where the lists' own part says so.
  await pool.query(`UPDATE settings SET value = 'false' WHERE key = 'call_lists_on'`);
  // Conversation ids far from lead ids: in a fresh database each lead's one
  // conversation would share its lead's id, and a call naming the one for the
  // other would pass unseen (B15).
  await pool.query(`SELECT setval('conversations_id_seq', 1000)`);

  console.log('\nwhen automated calls were switched on - each time afresh');
  {
    const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
    const first = await autoCallsSince();
    check('missing: written now', Math.abs(Date.now() - first.getTime()) < 60_000, true);
    await pause();
    check('read again: the same', (await autoCallsSince()).toISOString(), first.toISOString());

    const switches = async () =>
      (
        await pool.query(
          `SELECT detail->>'since' AS since, detail->>'previousSince' AS previous FROM activity_log WHERE action = 'auto_calls.switched_on' ORDER BY id`
        )
      ).rows;
    await pause();
    await recordAutoCallsSwitch(true);
    const on = await autoCallsSince();
    check('the worker starts with them on, never on before: a fresh start', on.getTime() > first.getTime(), true);
    check('recorded, with the time it replaced', await switches(), [{ since: on.toISOString(), previous: first.toISOString() }]);
    await pause();
    await recordAutoCallsSwitch(true);
    check('restarted while on: nothing changes', [(await autoCallsSince()).toISOString(), (await switches()).length], [on.toISOString(), 1]);
    await recordAutoCallsSwitch(false);
    check('switched off: the start is kept', (await autoCallsSince()).toISOString(), on.toISOString());
    await pause();
    await recordAutoCallsSwitch(true);
    const again = await autoCallsSince();
    check('on again: a new start - leads from before it are called after the new ones', again.getTime() > on.getTime(), true);
    check('each switch-on recorded', (await switches()).length, 2);

    await pool.query(`UPDATE settings SET value = 'yesterday' WHERE key = 'auto_calls_since'`);
    let refused = 'accepted';
    try {
      await autoCallsSince();
    } catch (err) {
      refused = (err as Error).message;
    }
    check('a value that is not a time: an error, never a guess', refused, 'settings.auto_calls_since is not a time: yesterday');
    await pool.query(`UPDATE settings SET value = $1 WHERE key = 'auto_calls_since'`, [again.toISOString()]);
  }

  console.log('\nwho is picked');
  {
    const ready = await lead({ sent: new Date(NOW.getTime() - minutes(61)) });
    check('first text an hour ago, no reply, nobody\'s: picked', await due(), [ready]);

    const notYet = await lead({ sent: new Date(NOW.getTime() - minutes(59)) });
    const neverTexted = await lead({ sent: null });
    const before = await lead({ sent: new Date(NOW.getTime() - minutes(90)), arrived: new Date('2026-10-19T12:00:00Z') });
    const sent = new Date(NOW.getTime() - minutes(90));
    const texted = await lead({ sent });
    await pool.query(`INSERT INTO messages (lead_id, direction, body) VALUES ($1, 'inbound', 'who is this')`, [texted]);
    const rang = await lead({ sent });
    await pool.query(
      `INSERT INTO calls (lead_id, twilio_call_sid, direction, started_at, outcome, duration_sec, ended_at) VALUES ($1, 'IN-1', 'inbound', now(), 'missed', 0, now())`,
      [rang]
    );
    const held = await lead({ sent });
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [held, maya]);
    const noted = await lead({ sent });
    await pool.query(`INSERT INTO notes (lead_id, agent_id, body) VALUES ($1, $2, 'spoke to them')`, [noted, maya]);
    const closed = await lead({ sent });
    await pool.query(`INSERT INTO dispositions (lead_id, agent_id, value) VALUES ($1, $2, 'closed')`, [closed, maya]);
    const blocked = await lead({ sent });
    await pool.query(`INSERT INTO dnc_list (phone, reason) SELECT phone, 'sms_stop' FROM leads WHERE id = $1`, [blocked]);
    const released = await lead({ sent });
    await pool.query(
      `INSERT INTO dnc_list (phone, reason, released_at, released_reason) SELECT phone, 'sms_stop', now(), 'sms_start' FROM leads WHERE id = $1`,
      [released]
    );
    const called = await lead({ sent });
    await startRobotCall(called);
    // With no arrival - none since 045 - no permission to be called (F04).
    const { leadId: ungranted } = await seedLead(pool, { phone: `+1555000${String(1000 + ++phones)}`, firstName: 'Pat', received: ARRIVED, conversation: { start: 'open' }, arrival: false });
    await pool.query(`UPDATE conversations SET question_sent_at = $2 WHERE lead_id = $1`, [ungranted, sent]);
    const finished = await lead({ sent, status: 'completed' });
    const expired = await lead({ sent, status: 'expired' });
    const stopped = await lead({ sent, status: 'suppressed' });

    const picked = await due();
    const excluded = { notYet, neverTexted, texted, rang, held, noted, closed, blocked, called, ungranted, finished, expired, stopped };
    for (const [why, id] of Object.entries(excluded)) {
      check(`not picked: ${why}`, picked.includes(id), false);
    }
    check('a block lifted by START: picked', picked.includes(released), true);
    check('oldest first text first - and one from before the switch-on after them', picked, [released, ready, before]);

    check('only the test numbers, outside production', await due({ only: ['+15550001001'] }), [ready]);
    check('up to the room', await due({ limit: 1 }), [released]);
  }

  console.log('\nthe leads already waiting at the switch-on - called too, after the new ones');
  {
    // Two that arrived before the switch-on and never replied; two new ones.
    const only = ['+15550009201', '+15550009202', '+15550009203', '+15550009204'];
    const oldest = await lead({ sent: new Date('2026-10-19T19:30:00Z'), arrived: new Date('2026-10-19T19:30:00Z'), phone: only[0] });
    const older = await lead({ sent: new Date('2026-10-19T21:00:00Z'), arrived: new Date('2026-10-19T21:00:00Z'), phone: only[1] });
    const newer = await lead({ sent: new Date(NOW.getTime() - minutes(120)), phone: only[2] });
    const newest = await lead({ sent: new Date(NOW.getTime() - minutes(90)), phone: only[3] });
    check('the new leads first, then the waiting ones, oldest first', await due({ only }), [newer, newest, oldest, older]);
    check('the room goes to the new leads first', await due({ only, limit: 2 }), [newer, newest]);
    check('and what is left to the waiting ones', await due({ only, limit: 3 }), [newer, newest, oldest]);
    check('asked again just before its call: still due', (await stillDue({ now: NOW, since: SINCE, waitMinutes: 60, only, leadId: oldest, ...SERI })) !== null, true);
    await pool.query(`INSERT INTO messages (lead_id, direction, body) VALUES ($1, 'inbound', 'stop texting')`, [older]);
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [newest, maya]);
    check('the same rules as any lead: one who replied, one picked up - never', await due({ only }), [newer, oldest]);
  }

  console.log('\na call Twilio never placed - not the lead\'s call');
  {
    const only = ['+15550009301', '+15550009302'];
    const tried = await lead({ sent: new Date(NOW.getTime() - minutes(200)), phone: only[0] });
    const fresh = await lead({ sent: new Date(NOW.getTime() - minutes(100)), phone: only[1] });
    const notPlaced = async () => {
      const s = await startRobotCall(tried);
      await failAutomatedCall(s.ok ? s.callId : 0, { status: 429, code: 20429, forTheNumber: false });
    };
    await notPlaced();
    check('refused for our account: still called - after a lead not tried, though older', await due({ only }), [fresh, tried]);
    check('asked again just before its call: still due', (await stillDue({ now: NOW, since: SINCE, waitMinutes: 60, only, leadId: tried, ...SERI })) !== null, true);
    await notPlaced();
    await notPlaced();
    check('three times: its call counts as used', await due({ only }), [fresh]);
    // Long enough ago not to pause the robot for the sections below.
    await pool.query(`UPDATE calls SET ended_at = now() - interval '1 hour' WHERE lead_id = $1`, [tried]);
  }

  console.log('\nwhen - the first look after the hour is up, and overnight');
  {
    // Fresh leads for this section, looked at by their own numbers alone.
    const evening = await lead({ sent: new Date('2026-10-26T23:30:00Z'), phone: '+15550009001' }); // Monday 16:30
    const morning = await lead({ sent: new Date('2026-10-27T17:30:00Z'), phone: '+15550009002' }); // Tuesday 10:30
    const only = ['+15550009001', '+15550009002'];
    const at = (iso: string) => due({ now: new Date(iso), only });
    check('an hour after: not a second before', await at('2026-10-27T00:29:59Z'), []);
    check('and on the first look after', await at('2026-10-27T00:30:01Z'), [evening]);
    check('its hour ended outside the hours - at 11am the next day, it is first', await at('2026-10-27T18:00:00Z'), [evening]);
    check('the morning\'s lead once its own hour is up, after it', await at('2026-10-27T18:31:00Z'), [evening, morning]);
  }

  console.log('\nthe room - people free, the robot\'s calls going, a lead on hold');
  {
    // The robot's call above, for the lead already called, is going: placed,
    // no end, nobody on it.
    check('nobody free; one of the robot\'s calls going', await room(), {
      free: 0,
      perPerson: 5,
      underway: 1,
      onHold: false,
      silent: 0,
      callsOn: true,
      callable: true,
      refused: false,
      listsCalling: false,
      listRefused: false,
    });
    await person('ann@example.com', true);
    await person('ben@example.com', true);
    await person('off@example.com', false);
    check('two free - not the one with the switch off', (await dialRoom()).free, 2);
    await pool.query(`UPDATE settings SET value = '2' WHERE key = 'auto_call_calls_per_person'`);
    check('calls for each person free, as the setting says', (await dialRoom()).perPerson, 2);
    await pool.query(`UPDATE settings SET value = 'lots' WHERE key = 'auto_call_calls_per_person'`);
    check('one it cannot read: migration 021\'s 5', (await dialRoom()).perPerson, 5);
    await pool.query(`UPDATE settings SET value = '5' WHERE key = 'auto_call_calls_per_person'`);

    const going = await lead({ sent: new Date(NOW.getTime() - minutes(90)) });
    const started = await startRobotCall(going);
    const callId = started.ok ? started.callId : 0;
    await linkAutomatedCall(callId, 'CA-DIAL-1');
    check('another going: two', (await dialRoom()).underway, 2);
    await holdCall(callId);
    check('a lead on hold', (await dialRoom()).onHold, true);
    await pool.query(`UPDATE calls SET held_at = now() - interval '13 minutes' WHERE id = $1`, [callId]);
    check('on hold longer than the safety stop and two minutes: a call whose end never came - not counted', (await dialRoom()).onHold, false);
    await pool.query(`UPDATE calls SET outcome = 'answered', ended_at = now(), script_result = 'transfer_missed' WHERE id = $1`, [callId]);
    check('ended: neither going nor on hold', await room(), {
      free: 2,
      perPerson: 5,
      underway: 1,
      onHold: false,
      silent: 0,
      callsOn: true,
      callable: true,
      refused: false,
      listsCalling: false,
      listRefused: false,
    });

    // Twilio's reports not reaching us: a call placed a while ago, never heard of.
    const quiet = await lead({ sent: new Date(NOW.getTime() - minutes(90)) });
    const q = await startRobotCall(quiet);
    const quietId = q.ok ? q.callId : 0;
    await linkAutomatedCall(quietId, 'CA-QUIET-1');
    await pool.query(`UPDATE calls SET started_at = now() - interval '5 minutes' WHERE id = $1`, [quietId]);
    check('placed 5 minutes ago, no end, no verdict: silent', (await dialRoom()).silent, 1);
    await pool.query(`UPDATE calls SET answered_by = 'human' WHERE id = $1`, [quietId]);
    check('a verdict came: heard of', (await dialRoom()).silent, 0);
    await pool.query(`UPDATE calls SET answered_by = NULL, started_at = now() - interval '61 minutes' WHERE id = $1`, [quietId]);
    check('silent, but over an hour ago: no longer stops it', (await dialRoom()).silent, 0);
    await pool.query(`UPDATE calls SET outcome = 'completed', ended_at = now(), script_result = 'hung_up' WHERE id = $1`, [quietId]);

    // Nobody to answer: every call is Seri's since B54.
    await pool.query(`UPDATE buckets SET knowledge_key = NULL WHERE key = 'antibiotics'`);
    check('the one bucket\'s calls on, but no knowledge pack: nobody to answer', (await room()).callable, false);
    await pool.query(`UPDATE call_scripts SET is_active = true WHERE key = 'antibiotics'`);
    check('its old robot script switched on again: still nobody - no script answers a call (B54)', (await room()).callable, false);
    await pool.query(`UPDATE call_scripts SET is_active = false`);
    await pool.query(`UPDATE buckets SET knowledge_key = 'antibiotics' WHERE key = 'antibiotics'`);
    check('its calls on, its pack, but her not reachable - no key, or OpenAI down: nobody', (await dialRoom({ seriOn: false })).callable, false);
    check('reachable: callable again', (await room()).callable, true);

    // Twilio refusing our calls: one not placed, just now.
    const refusedLead = await lead({ sent: new Date(NOW.getTime() - minutes(90)) });
    const r = await startRobotCall(refusedLead);
    const refusedId = r.ok ? r.callId : 0;
    await failAutomatedCall(refusedId, { status: 401, code: 20003, forTheNumber: false });
    check('Twilio refused one for our account just now: paused', (await dialRoom()).refused, true);
    await pool.query(`UPDATE calls SET ended_at = now() - interval '16 minutes' WHERE id = $1`, [refusedId]);
    check('fifteen minutes on: no longer', (await dialRoom()).refused, false);
    const n = await lead({ sent: new Date(NOW.getTime() - minutes(90)) });
    const nr = await startRobotCall(n);
    await failAutomatedCall(nr.ok ? nr.callId : 0, { status: 400, code: 21211, forTheNumber: true });
    check('Twilio refusing a lead\'s number does not pause it', (await dialRoom()).refused, false);
  }

  console.log('\na look, end to end - never more than five calls for each person free');
  {
    // Twelve more due, two free, one of the robot's calls still going: nine calls.
    const only = Array.from({ length: 12 }, (_, i) => `+155500091${String(i + 1).padStart(2, '0')}`);
    for (const phone of only) await lead({ sent: new Date(NOW.getTime() - minutes(120)), phone });
    const placed: number[] = [];
    const look: DialDeps = {
      closeUnplacedCalls: async () => 0,
      autoCallsSince: async () => SINCE,
      readCallHours: async () => DEFAULT_CALL_HOURS,
      dialRoom,
      leadsToCall: (opts) => leadsToCall({ ...opts, only }),
      stillDue: (opts) => stillDue({ ...opts, only }),
      // Seri reachable: her key set (B54 - every call hers).
      seriOn: async () => true,
      // Twilio not asked: the row is what counts here.
      placeAutoCall: async ({ leadId, conversationId, seriOn }) => {
        const started = await startAutomatedCall({ leadId, conversationId, mayRing: () => true, seriOn });
        if (started.ok) placed.push(leadId);
        return started.ok ? { kind: 'placed', callId: started.callId } : { kind: 'refused', reason: started.reason };
      },
      withDialLock,
    };
    const first = await dialDueLeads(look, NOW);
    check('two free, five each, one going: nine calls placed', [first.room, first.due, first.placed], [9, 9, 9]);
    const second = await dialDueLeads(look, NOW);
    check('the next look: that call going too - none', [second.room, second.placed], [0, 0]);
    check('each lead called once at most', new Set(placed).size, placed.length);
  }

  console.log('\ntwo workers never dial at once');
  {
    let release: () => void = () => undefined;
    const holding = withDialLock(() => new Promise<string>((resolve) => (release = () => resolve('first'))));
    await new Promise((resolve) => setTimeout(resolve, 50));
    check('while one dials, another looks up nothing', await withDialLock(async () => 'second'), null);
    release();
    check('the first finishes', await holding, 'first');
    check('then the lock is free again', await withDialLock(async () => 'third'), 'third');
  }

  console.log('\na call that never reached Twilio');
  {
    const stale = await lead({ sent: new Date(NOW.getTime() - minutes(90)) });
    const s = await startRobotCall(stale);
    const staleId = s.ok ? s.callId : 0;
    await pool.query(`UPDATE calls SET started_at = now() - interval '11 minutes' WHERE id = $1`, [staleId]);
    const fresh = await lead({ sent: new Date(NOW.getTime() - minutes(90)) });
    const f = await startRobotCall(fresh);
    const freshId = f.ok ? f.callId : 0;
    const before = await closeUnplacedCalls();
    const { rows } = await pool.query(
      `SELECT id, outcome, script_result, ended_at IS NOT NULL AS ended FROM calls WHERE id = ANY($1) ORDER BY id`,
      [[staleId, freshId]]
    );
    check('ten minutes with no webhook naming it: closed, failed, not placed', rows, [
      { id: staleId, outcome: 'failed', script_result: 'not_placed', ended: true },
      { id: freshId, outcome: null, script_result: null, ended: false },
    ]);
    check('the others left alone - one closed (the calls above reached Twilio, or are newer)', before >= 1, true);
    const ended = await pool.query(
      `SELECT detail->>'reason' AS reason FROM activity_log WHERE action = 'call.ended' AND (detail->>'callId')::int = $1`,
      [staleId]
    );
    check('with its record - no webhook named it, which is all that is known', ended.rows, [{ reason: 'no_webhook' }]);
    check('closed once', await closeUnplacedCalls(), 0);
    check('a webhook naming it after that is not taken for it', await linkAutomatedCall(staleId, 'CA-LATE-1'), false);
    check('one naming a call still open is, as ever', await linkAutomatedCall(freshId, 'CA-FRESH-1'), true);
  }

  console.log('\nasked again just before its call');
  {
    const due = { now: NOW, since: SINCE, waitMinutes: 60, only: null };
    const ready = await lead({ sent: new Date(NOW.getTime() - minutes(70)) });
    check('still due - for its newest conversation, which the call records (B15)', await stillDue({ ...due, leadId: ready, ...SERI }), {
      leadId: ready,
      conversationId: await newestConversationId(pool, ready),
    });
    await pool.query(`INSERT INTO messages (lead_id, direction, body) VALUES ($1, 'inbound', 'call me later')`, [ready]);
    check('replied meanwhile: no longer', await stillDue({ ...due, leadId: ready, ...SERI }), null);
    const picked = await lead({ sent: new Date(NOW.getTime() - minutes(70)) });
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [picked, maya]);
    check('picked up meanwhile: no longer', await stillDue({ ...due, leadId: picked, ...SERI }), null);
  }

  console.log('\nhow far back it looks');
  {
    const old = await lead({ sent: new Date(NOW.getTime() - minutes(70)), arrived: new Date('2026-09-20T12:00:00Z') });
    const looked = await leadsToCall({ now: NOW, since: new Date('2026-01-01T00:00:00Z'), waitMinutes: 60, only: null, limit: 100, ...SERI });
    check('a conversation begun over 30 days back is not looked at - none stays open that long', looked.some((call) => call.leadId === old), false);
  }

  console.log('\na person back for a new bucket - called again, for that conversation (B17)');
  {
    // The second conversation began after the switch-on, the first - and the
    // lead row - before it; its first text went out an hour ago.
    const began = new Date(NOW.getTime() - minutes(75));
    const sent = new Date(NOW.getTime() - minutes(61));
    const inFirst = new Date(began.getTime() - 9 * 864e5);
    const only: string[] = [];
    const back = (opts: { first?: Date } = {}) => {
      only.push(`+155500094${String(only.length + 1).padStart(2, '0')}`);
      return backAgain({ phone: only[only.length - 1], began, sent, ...opts });
    };
    const robotCall = async (leadId: number, conversationId: number) => {
      const s = await startAutomatedCall({ leadId, conversationId, mayRing: () => true, ...SERI });
      if (!s.ok) throw new Error(`robot call refused: ${s.reason}`);
      return s.callId;
    };
    /** A call of the robot's Twilio never placed, for that conversation - an hour ago, so the robot is not paused. */
    const notPlaced = async (leadId: number, conversationId: number) => {
      const callId = await robotCall(leadId, conversationId);
      await failAutomatedCall(callId, { status: 429, code: 20429, forTheNumber: false });
      await pool.query(`UPDATE calls SET ended_at = now() - interval '1 hour' WHERE id = $1`, [callId]);
    };

    // Due for the second conversation, whatever happened in the first.
    const sold = await back();
    await pool.query(`INSERT INTO notes (lead_id, agent_id, body, created_at) VALUES ($1, $2, 'ordered', $3)`, [sold.id, maya, inFirst]);
    await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at, done_at, created_at) VALUES ($1, $2, $3, $3, $3)`, [sold.id, maya, inFirst]);
    await pool.query(
      `INSERT INTO calls (lead_id, agent_id, twilio_call_sid, direction, started_at, ended_at, outcome, duration_sec, created_at)
       VALUES ($1, $2, 'CA-B17-SOLD', 'outbound', $3, $3, 'answered', 300, $3)`,
      [sold.id, maya, inFirst]
    );
    await pool.query(`INSERT INTO messages (lead_id, direction, body, sent_by, created_at) VALUES ($1, 'outbound', 'your order is on its way', $2, $3)`, [
      sold.id,
      maya,
      inFirst,
    ]);
    await pool.query(
      `INSERT INTO dispositions (lead_id, agent_id, value, reason, conversation_id, created_at) VALUES ($1, $2, 'closed', 'sold', $3, $4)`,
      [sold.id, maya, sold.first, inFirst]
    );
    const soldRobot = await robotCall(sold.id, sold.first);
    await pool.query(`UPDATE calls SET outcome = 'answered', script_result = 'transferred', ended_at = $2 WHERE id = $1`, [soldRobot, inFirst]);
    const repliedBefore = await back();
    await pool.query(`INSERT INTO messages (lead_id, direction, body, created_at) VALUES ($1, 'inbound', 'who is this', $2)`, [repliedBefore.id, inFirst]);
    await pool.query(
      `INSERT INTO calls (lead_id, twilio_call_sid, direction, started_at, outcome, duration_sec, ended_at, created_at)
       VALUES ($1, 'IN-B17-1', 'inbound', $2, 'missed', 0, $2, $2)`,
      [repliedBefore.id, inFirst]
    );
    const calledBefore = await back();
    const firstCall = await robotCall(calledBefore.id, calledBefore.first);
    await pool.query(`UPDATE calls SET outcome = 'answered', script_result = 'not_interested', ended_at = $2 WHERE id = $1`, [firstCall, inFirst]);
    const notPlacedBefore = await back();
    for (let i = 0; i < 3; i++) await notPlaced(notPlacedBefore.id, notPlacedBefore.first);
    const oldLead = await back({ first: new Date(NOW.getTime() - 60 * 864e5) });
    const triedOnce = await back();
    await notPlaced(triedOnce.id, triedOnce.second);

    // Not due: what stops a call happened in the second.
    const repliedNow = await back();
    await pool.query(`INSERT INTO messages (lead_id, direction, body) VALUES ($1, 'inbound', 'not now')`, [repliedNow.id]);
    const rangNow = await back();
    await pool.query(
      `INSERT INTO calls (lead_id, twilio_call_sid, direction, started_at, outcome, duration_sec, ended_at) VALUES ($1, 'IN-B17-2', 'inbound', now(), 'missed', 0, now())`,
      [rangNow.id]
    );
    const workedNow = await back();
    await pool.query(`INSERT INTO messages (lead_id, direction, body, sent_by) VALUES ($1, 'outbound', 'hi, it is Maya', $2)`, [workedNow.id, maya]);
    const closedNow = await back();
    await pool.query(`INSERT INTO dispositions (lead_id, agent_id, value, reason, conversation_id) VALUES ($1, $2, 'closed', 'not_interested', $3)`, [
      closedNow.id,
      maya,
      closedNow.second,
    ]);
    const heldNow = await back();
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = $3 WHERE id = $1`, [heldNow.id, maya, inFirst]);
    const calledNow = await back();
    await robotCall(calledNow.id, calledNow.second);
    const notPlacedNow = await back();
    for (let i = 0; i < 3; i++) await notPlaced(notPlacedNow.id, notPlacedNow.second);
    // The newest is the one read: expired, with an older one somehow left open.
    const olderOpen = await back();
    await pool.query(`UPDATE conversations SET status = 'expired' WHERE id = $1`, [olderOpen.second]);
    await pool.query(`UPDATE conversations SET status = 'open' WHERE id = $1`, [olderOpen.first]);

    // One whose only conversation began before the switch-on, texted before all of them.
    only.push('+15550009499');
    const waiting = await lead({ sent: new Date('2026-10-19T20:00:00Z'), arrived: new Date('2026-10-19T19:30:00Z'), phone: '+15550009499' });

    const picked = await due({ only });
    const pickedAnyway = { sold, repliedBefore, calledBefore, notPlacedBefore, oldLead };
    for (const [why, p] of Object.entries(pickedAnyway)) check(`picked, for the second conversation: ${why} in the first`, picked.includes(p.id), true);
    const stopped = { repliedNow, rangNow, workedNow, closedNow, heldNow, calledNow, notPlacedNow, olderOpen };
    for (const [why, p] of Object.entries(stopped)) check(`not picked: ${why}`, picked.includes(p.id), false);
    check(
      'new by when the conversation began, not the lead; fewest not placed for it; then oldest - the waiting one last',
      picked,
      [sold.id, repliedBefore.id, calledBefore.id, notPlacedBefore.id, oldLead.id, triedOnce.id, waiting]
    );
    check('each call for the second conversation', (await leadsToCall({ now: NOW, since: SINCE, waitMinutes: 60, only, limit: 100, ...SERI })).slice(0, 3), [
      { leadId: sold.id, conversationId: sold.second },
      { leadId: repliedBefore.id, conversationId: repliedBefore.second },
      { leadId: calledBefore.id, conversationId: calledBefore.second },
    ]);
    check('asked again just before its call: due, for the second', await stillDue({ now: NOW, since: SINCE, waitMinutes: 60, only, leadId: calledBefore.id, ...SERI }), {
      leadId: calledBefore.id,
      conversationId: calledBefore.second,
    });
    const secondCall = await startAutomatedCall({ leadId: calledBefore.id, conversationId: calledBefore.second, mayRing: () => true, ...SERI });
    check('placed - a second robot call for the person, the first for that conversation', secondCall.ok, true);
    check('both kept', (await pool.query(`SELECT conversation_id FROM calls WHERE lead_id = $1 AND direction = 'automated' ORDER BY id`, [calledBefore.id])).rows.map((r) => r.conversation_id), [
      calledBefore.first,
      calledBefore.second,
    ]);
    check('then no longer due', (await due({ only })).includes(calledBefore.id), false);
  }

  console.log('\neach bucket\'s calls switched on or off (B34)');
  {
    const only: string[] = [];
    const phone = () => {
      only.push(`+155500095${String(only.length + 1).padStart(2, '0')}`);
      return only[only.length - 1];
    };
    const at = (h: number, m = 0) => new Date(Date.UTC(2026, 9, 26, h, m));
    /** A lead in the bucket, its conversation begun at `began`, its first text out at `sent`. */
    const inBucket = async (bucket: number, began: Date, sent: Date) => {
      const { leadId } = await seedLead(pool, { phone: phone(), firstName: 'Pat', received: began, bucket, conversation: { status: 'open', step: 10 } });
      await pool.query(`UPDATE conversations SET question_sent_at = $2, expires_at = $2::timestamptz + interval '7 days' WHERE lead_id = $1`, [leadId, sent]);
      return leadId;
    };
    const antibiotics = (await bucketByKey(pool, 'antibiotics'))!;
    // Hair care and weight loss with a pack for her, their calls off; skin care's calls on, with no pack for her.
    const hair = await seedBucket(pool, { key: 'haircare', name: 'Hair care', pack: true });
    const skin = await seedBucket(pool, { key: 'skincare', name: 'Skin care', calls: true });
    const weight = await seedBucket(pool, { key: 'weightloss', name: 'Weight loss', pack: true });

    // Antibiotics, on from the start: one new - begun after SINCE - one waiting since before it.
    const antibioticsNew = await lead({ sent: at(16, 5), arrived: at(16), phone: phone() });
    const antibioticsWaiting = await lead({ sent: new Date('2026-10-19T20:00:00Z'), arrived: new Date('2026-10-19T19:30:00Z'), phone: phone() });
    // Weight loss: one begun before its switch-on at 17:00 - texted before antibiotics' new one - one after;
    // and one begun before automated calls were switched on at all (SINCE).
    const weightWaiting = await inBucket(weight.bucketId, at(15), at(15, 5));
    const weightNew = await inBucket(weight.bucketId, at(17, 30), at(17, 35));
    const weightOld = await inBucket(weight.bucketId, new Date('2026-10-19T21:00:00Z'), new Date('2026-10-19T21:05:00Z'));
    // Hair care, its calls off - as every new bucket starts; skin care on, with no pack.
    const hairLead = await inBucket(hair.bucketId, at(16), at(16, 5));
    const skinLead = await inBucket(skin.bucketId, at(16), at(16, 5));

    check('a new bucket\'s calls start off: none of its leads, nor of one with no pack', await due({ only }), [antibioticsNew, antibioticsWaiting]);
    check('asked again just before its call: not due', await stillDue({ now: NOW, since: SINCE, waitMinutes: 60, only, leadId: weightNew, ...SERI }), null);

    await switchCalls(pool, weight.bucketId, true);
    await pool.query(`UPDATE buckets SET calls_since = $2 WHERE id = $1`, [weight.bucketId, at(17)]);
    check(
      'weight loss switched on at 17:00: its lead from after it among the new, its backlog after every bucket\'s new leads',
      await due({ only }),
      [antibioticsNew, weightNew, antibioticsWaiting, weightOld, weightWaiting]
    );
    check('asked again just before its call: due, for its conversation', (await stillDue({ now: NOW, since: SINCE, waitMinutes: 60, only, leadId: weightNew, ...SERI }))?.leadId, weightNew);
    await pool.query(`UPDATE buckets SET calls_since = '2026-10-01T00:00:00Z' WHERE id = $1`, [weight.bucketId]);
    check(
      'switched on before automated calls were: theirs is the start that counts - the later of the two',
      await due({ only }),
      [weightWaiting, antibioticsNew, weightNew, antibioticsWaiting, weightOld]
    );

    await switchCalls(pool, antibiotics, false);
    check('antibiotics switched off: only weight loss is called', await due({ only }), [weightWaiting, weightNew, weightOld]);
    check('still some bucket on, with a pack', [(await room()).callsOn, (await room()).callable], [true, true]);
    await switchCalls(pool, weight.bucketId, false);
    check('only skin care on - no pack: nobody to answer', [(await room()).callsOn, (await room()).callable], [true, false]);
    check('and none of its leads due', await due({ only }), []);
    // A robot script active in it, as a bucket could hold before B54: it answers nothing now.
    await pool.query(
      `INSERT INTO call_scripts (key, name, no_response_body, is_active, bucket_id)
       VALUES ('skincare', 'Skin care', 'x', true, $1)`,
      [skin.bucketId]
    );
    check('skin care with an old robot script active, no pack: still nobody to answer (B54)', [(await room()).callable, await due({ only })], [false, []]);
    await pool.query(`UPDATE call_scripts SET is_active = false WHERE bucket_id = $1`, [skin.bucketId]);
    await switchCalls(pool, skin.bucketId, false);
    check('every bucket off: by decision, not for want of Seri', [(await room()).callsOn, (await room()).callable], [false, false]);
    await switchCalls(pool, hair.bucketId, true);
    check('hair care on, with its pack: called', [(await room()).callable, await due({ only })], [true, [hairLead]]);
    await switchCalls(pool, antibiotics, true);
    check('no pack: nobody in skin care ever due - nobody to answer', (await due({ only })).includes(skinLead), false);

    console.log('\n  Her pack, each bucket\'s own, and its calls - one switch, hers too (B36, B53, B58)');
    const seri = SERI;
    await switchCalls(pool, skin.bucketId, true);
    // No knowledge pack: she knows nothing of the bucket - not hers to call (B36).
    check('skin care, no pack: not due even with her reachable', (await leadsToCall({ now: NOW, since: SINCE, waitMinutes: 60, only, limit: 100, ...seri })).map((c) => c.leadId).includes(skinLead), false);
    await pool.query(`UPDATE buckets SET knowledge_key = 'antibiotics' WHERE id = $1`, [skin.bucketId]);
    // No switch of her own since B58: its calls on and a pack, she takes them.
    check('skin care, calls on, a pack: due', (await leadsToCall({ now: NOW, since: SINCE, waitMinutes: 60, only, limit: 100, ...seri })).map((c) => c.leadId).includes(skinLead), true);
    // Held back for Seri (B41): OpenAI down, or its calls of hers falling back - its leads not due; every other bucket's still are.
    const dueWith = async (held: number[]) => (await leadsToCall({ now: NOW, since: SINCE, waitMinutes: 60, only, limit: 100, ...seri, held })).map((c) => c.leadId);
    check('skin care held back for Seri: not due (B41)', (await dueWith([skin.bucketId])).includes(skinLead), false);
    check('the other buckets\' leads still due meanwhile - hair care\'s', (await dueWith([skin.bucketId])).includes(hairLead), true);
    check('asked again just before its call: not due while held',
      await stillDue({ now: NOW, since: SINCE, waitMinutes: 60, only, leadId: skinLead, ...seri, held: [skin.bucketId] }), null);
    check('antibiotics held back as well: hair care still due, skin care\'s lead not', [
      (await dueWith([antibiotics, skin.bucketId])).includes(hairLead),
      (await dueWith([antibiotics, skin.bucketId])).includes(skinLead),
    ], [true, false]);
    check('asked again just before its call: due with her, not without', [
      (await stillDue({ now: NOW, since: SINCE, waitMinutes: 60, only, leadId: skinLead, ...seri }))?.leadId,
      await stillDue({ now: NOW, since: SINCE, waitMinutes: 60, only, leadId: skinLead }),
    ], [skinLead, null]);
    await switchCalls(pool, skin.bucketId, false);
    check('its calls off: not even with her', (await leadsToCall({ now: NOW, since: SINCE, waitMinutes: 60, only, limit: 100, ...seri })).map((c) => c.leadId).includes(skinLead), false);
    await switchCalls(pool, skin.bucketId, true);
    for (const b of [antibiotics, weight.bucketId, hair.bucketId]) await switchCalls(pool, b, false);
    check('only skin care on: nobody to answer without her, someone with her', [(await dialRoom()).callable, (await dialRoom(seri)).callable], [false, true]);
    await switchCalls(pool, skin.bucketId, false);
    check('and its calls off - hers too: nobody, reachable or not', (await dialRoom(seri)).callable, false);
    for (const b of [antibiotics, weight.bucketId, hair.bucketId]) await switchCalls(pool, b, true);
  }

  console.log('\na list call Twilio never confirmed placing (C04)');
  {
    const unconfirmed = await seedListCallBeside(pool, maya, { callSid: undefined, outcome: undefined, scriptResult: undefined, startedAt: { ago: '11 minutes' } });
    const customer: number = (await pool.query(`SELECT list_customer_id FROM calls WHERE id = $1`, [unconfirmed])).rows[0].list_customer_id;
    await closeUnplacedCalls();
    check(
      'closed, not placed, its record naming the list customer and no lead',
      (
        await pool.query(
          `SELECT c.script_result, a.lead_id, a.list_customer_id, a.detail->>'reason' AS reason
           FROM calls c JOIN activity_log a ON a.action = 'call.ended' AND (a.detail->>'callId')::int = c.id WHERE c.id = $1`,
          [unconfirmed]
        )
      ).rows,
      [{ script_result: 'not_placed', lead_id: null, list_customer_id: customer, reason: 'no_webhook' }]
    );
    check(
      "and every robot call it closed for a lead names its lead, as before",
      (
        await pool.query(
          `SELECT count(*)::int AS n FROM activity_log a JOIN calls c ON c.id = (a.detail->>'callId')::int
           WHERE a.action = 'call.ended' AND (a.lead_id IS DISTINCT FROM c.lead_id OR a.list_customer_id IS DISTINCT FROM c.list_customer_id)`
        )
      ).rows[0].n,
      0
    );
  }

  console.log('\nthe room counts list calls; a list call refused does not pause Seri (C05)');
  {
    const room = () => dialRoom();
    const before = await room();
    const underway = await seedListCallBeside(pool, maya, { callSid: 'LIST-UW', outcome: undefined, scriptResult: undefined, startedAt: 'now' });
    check('a list call under way takes a place in the room', (await room()).underway, before.underway + 1);
    check('nothing on hold yet', (await room()).onHold, false);
    await pool.query(`UPDATE calls SET held_at = now() WHERE id = $1`, [underway]);
    check('held - a "1" waiting for a rep: the robot stops, as for a held lead', (await room()).onHold, true);
    await pool.query(`UPDATE calls SET outcome = 'answered', ended_at = now(), script_result = 'transfer_missed' WHERE id = $1`, [underway]);
    check('its end frees the room and the hold', [(await room()).underway, (await room()).onHold], [before.underway, false]);

    // Every refusal so far an hour old: nothing pausing.
    await pool.query(`UPDATE calls SET ended_at = now() - interval '1 hour' WHERE script_result = 'not_placed'`);
    check('no refusal in the last 15 minutes: not paused', [(await room()).refused, (await room()).listRefused], [false, false]);
    await seedListCallBeside(pool, maya, { outcome: 'failed', scriptResult: 'not_placed', startedAt: 'now' });
    check('a list call Twilio refused for our reasons: Seri not paused - old numbers are refused more often', (await room()).refused, false);
    check('the lists paused instead (C11)', (await room()).listRefused, true);
    await pool.query(
      `UPDATE calls SET ended_at = now() WHERE id = (SELECT min(id) FROM calls WHERE script_result = 'not_placed' AND lead_id IS NOT NULL)`
    );
    check('a lead\'s call refused: paused, as before', (await room()).refused, true);
  }

  console.log('\nthe room with Seri off, for the lists (C11)');
  {
    // Every refusal an hour old again: nothing pausing.
    await pool.query(`UPDATE calls SET ended_at = now() - interval '1 hour' WHERE script_result = 'not_placed'`);
    const calling = (await pool.query(`SELECT count(*)::int AS n FROM call_lists WHERE state = 'calling'`)).rows[0].n;
    check('lists calling - the ones seeded beside the leads', calling > 0, true);
    check('list calls off on this server - as every server before 051: no list calling, as the room reads it', (await room()).listsCalling, false);
    await pool.query(`UPDATE settings SET value = 'true' WHERE key = 'call_lists_on'`);
    check('on: lists calling', (await room()).listsCalling, true);
    // Seri off: no bucket's calls on.
    const on = (await pool.query(`SELECT id FROM buckets WHERE calls_on`)).rows.map((r) => r.id as number);
    await pool.query(`UPDATE buckets SET calls_on = false`);
    await pgUserStore.update(maya, { takingCalls: { on: true, why: 'by_hand' } });
    await setRingable(pool, maya, true);
    const off = await room();
    check('Seri off - every bucket\'s calls off: her stops as before', [off.callsOn, off.callable], [false, false]);
    check('and still room, for the lists: the free people\'s calls, less those going', [off.free > 0, callsToPlace(off)], [true, Math.max(0, off.free * off.perPerson - off.underway)]);
    check('some room', callsToPlace(off) > 0, true);
    await pool.query(`UPDATE buckets SET calls_on = true WHERE id = ANY($1)`, [on]);
    await pool.query(`UPDATE settings SET value = 'false' WHERE key = 'call_lists_on'`);
    await pgUserStore.update(maya, { takingCalls: { on: false, why: 'by_hand' } });
  }

  console.log("\nSeri's next-day calls in a look (F26)");
  {
    // A fresh room: every call ended, one person free.
    await pool.query(`UPDATE calls SET outcome = COALESCE(outcome, 'no_answer'), ended_at = COALESCE(ended_at, now())`);
    await pool.query(`UPDATE users SET ringable_until = NULL`);
    const ola = await person('ola-f26@example.com', true);
    const backPhone = '+15550009701';
    const newPhone = '+15550009702';
    const back = await lead({ sent: new Date(NOW.getTime() - minutes(60 * 24 * 9)), phone: backPhone });
    // They rang us eight days before NOW, hung up on Seri.
    const missed = Number(
      (
        await pool.query(
          `INSERT INTO calls (lead_id, direction, outcome, script_result, seri_ready_at, created_at, started_at, ended_at)
           VALUES ($1, 'inbound', 'missed', 'hung_up', $2, $2, $2, $2) RETURNING id`,
          [back, new Date(NOW.getTime() - minutes(60 * 24 * 8))]
        )
      ).rows[0].id
    );
    await lead({ sent: new Date(NOW.getTime() - minutes(120)), phone: newPhone });
    const idOf = async (phone: string): Promise<number> => (await pool.query(`SELECT id FROM leads WHERE phone = $1`, [phone])).rows[0].id;
    const placed: string[] = [];
    const look: DialDeps = {
      closeUnplacedCalls: async () => 0,
      autoCallsSince: async () => SINCE,
      readCallHours: async () => DEFAULT_CALL_HOURS,
      dialRoom,
      leadsToCall: (opts) => leadsToCall({ ...opts, only: [newPhone] }),
      stillDue: (opts) => stillDue({ ...opts, only: [newPhone] }),
      seriOn: async () => true,
      // A pack and her key: her next-day calls go whatever any calls switch (F48).
      seriTakes: async () => true,
      placeAutoCall: async ({ leadId, conversationId, seriOn }) => {
        const started = await startAutomatedCall({ leadId, conversationId, mayRing: () => true, seriOn });
        if (started.ok) placed.push(`lead:${leadId}`);
        return started.ok ? { kind: 'placed', callId: started.callId } : { kind: 'refused', reason: started.reason };
      },
      withDialLock,
      callBacksDue: (limit, now, held) => callBacksDue(limit, now, { only: [backPhone], held }),
      // Twilio not asked: the row is what counts here.
      placeCallBack: async ({ callId, seriOn, held }) => {
        const started = await startCallBack({ callId, seriOn, held, mayRing: () => true });
        if (started.ok) placed.push(`back:${callId}`);
        return { kind: started.ok ? 'placed' : 'refused' };
      },
    };
    const first = await dialDueLeads(look, NOW);
    check('her next-day call placed first, then the new lead\'s first call', placed, [`back:${missed}`, `lead:${await idOf(newPhone)}`]);
    check('the look counts it', [first.callBacksDue, first.callBacksPlaced], [1, 1]);
    check(
      'the row: automated, to them, naming the call it returns',
      (await pool.query(`SELECT lead_id, direction FROM calls WHERE call_back_of = $1`, [missed])).rows,
      [{ lead_id: back, direction: 'automated' }]
    );
    check('placed: no longer due', (await callBacksDue(10, NOW, { only: [backPhone] })).length, 0);

    // Nobody free: nothing placed - still due the next time someone is.
    const again = await lead({ sent: new Date(NOW.getTime() - minutes(60 * 24 * 9)), phone: '+15550009703' });
    const missedAgain = Number(
      (
        await pool.query(
          `INSERT INTO calls (lead_id, direction, outcome, script_result, seri_ready_at, created_at, started_at, ended_at)
           VALUES ($1, 'inbound', 'missed', 'hung_up', $2, $2, $2, $2) RETURNING id`,
          [again, new Date(NOW.getTime() - minutes(60 * 24 * 8))]
        )
      ).rows[0].id
    );
    await pool.query(`UPDATE calls SET outcome = COALESCE(outcome, 'answered'), ended_at = COALESCE(ended_at, now())`);
    await pool.query(`UPDATE users SET ringable_until = NULL WHERE id = $1`, [ola]);
    const nobody = await dialDueLeads({ ...look, callBacksDue: (limit, now, held) => callBacksDue(limit, now, { only: ['+15550009703'], held }) }, NOW);
    check('nobody free: no room, nothing placed', [nobody.room, nobody.callBacksPlaced], [0, 0]);
    check('still due', (await callBacksDue(10, NOW, { only: ['+15550009703'] })).map((d) => d.callId), [missedAgain]);
    const early = await dialDueLeads(look, new Date('2026-10-26T12:00:00Z'));
    check('outside the calling hours: nothing', [early.inside, early.callBacksDue], [false, 0]);

    // Every bucket's calls off (F48): none of their leads is called, and her next-day call goes all the same -
    // they called us, and someone free is what it needs. The real room, the real list of who is due.
    await pool.query(`UPDATE users SET ringable_until = now() + interval '2 minutes' WHERE id = $1`, [ola]);
    const wasOn = (await pool.query(`SELECT id, calls_on FROM buckets`)).rows as { id: number; calls_on: boolean }[];
    await pool.query(`UPDATE buckets SET calls_on = false`);
    placed.length = 0;
    const off = await dialDueLeads({ ...look, seriOn: async () => false, callBacksDue: (limit, now, held) => callBacksDue(limit, now, { only: ['+15550009703'], held }) }, NOW);
    check('every bucket\'s calls off: why - and no room for its leads (F48)', [off.stopped, off.room, off.placed], ['calls_off', 0, 0]);
    check('but her next-day call placed, in the room someone free makes (F48)', placed, [`back:${missedAgain}`]);
    check('and the look counts it', [off.callBacksDue, off.callBacksPlaced], [1, 1]);
    for (const b of wasOn) await pool.query(`UPDATE buckets SET calls_on = $2 WHERE id = $1`, [b.id, b.calls_on]);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
