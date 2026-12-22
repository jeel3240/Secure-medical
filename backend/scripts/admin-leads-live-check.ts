/**
 * Proves the Admin > Leads statuses in db/leads.ts against a real Postgres -
 * above all Working and Closed, added 2026-09-28, which are computed from five
 * tables and cannot be checked with mocks.
 *
 * It writes rows, so it refuses to run against a database that holds any:
 *
 *   docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE leads_check'
 *   DATABASE_URL=postgres://app:app@localhost:5433/leads_check node scripts/migrate.js
 *   DATABASE_URL=postgres://app:app@localhost:5433/leads_check JWT_SECRET=x \
 *     EZT_USERNAME=x EZT_PASSWORD=x npx ts-node --transpile-only scripts/admin-leads-live-check.ts
 */
import { check, failureCount, verdict } from './check';
import { callsOnFor, startRobotCall } from './robot-call';
import { seedArrival, seedBucket, seedLead, seedListCallBeside } from './seed';
import { pool } from '../src/db/pool';
import { antibiotics, startFlow } from './live-flow';
import { startConversation } from '../src/db/flows';
import { lastPollAt, listAdminLeads, listLeadBuckets, listLeadSources } from '../src/db/leads';
import { bookAiCallback } from '../src/db/callbacks';
import { claimLead, releaseLead } from '../src/db/claims';
import { setDisposition } from '../src/db/dispositions';
import { listQueue } from '../src/db/queue';
import { takeIn } from '../src/db/take-in';


let nextPhone = 600;

/** A lead with one conversation. */
async function lead(
  name: string,
  conversation: { status: string; q1?: string; q2?: string; q3?: string; score?: number } | null
): Promise<number> {
  const id = (await seedLead(pool, { phone: `+15550000${nextPhone++}`, firstName: name, source: 'API', conversation: null })).leadId;
  if (conversation) {
    // Through the real flow: one "1" per answer given - Yes, Yes, I know which
    // antibiotic - so the lead has the rows a real one has. Then the status and
    // score the case is about.
    const answered = [conversation.q1, conversation.q2, conversation.q3].filter(Boolean).length;
    const conversationId = await startFlow(id, Array(answered).fill('1'));
    await pool.query(
      `UPDATE conversations
       SET status = $2, score = $3, tier = 'HOT',
           -- Kept where the lead stopped, as the real paths leave it; cleared once finished.
           current_question_id = CASE WHEN $2 IN ('open', 'expired', 'review') THEN current_question_id END
       WHERE id = $1`,
      [conversationId, conversation.status, conversation.score ?? 0]
    );
  }
  return id;
}

const COMPLETED = { status: 'completed', q1: '3', q2: '1', q3: '1', score: 100 };

async function main(): Promise<void> {
  const { rows: existing } = await pool.query(`SELECT count(*)::int AS n FROM leads`);
  if (existing[0].n > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }

  const { rows: u } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ('maya@x.test', 'x', 'Maya', 'agent') RETURNING id`
  );
  const maya = u[0].id;
  const { rows: g } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role, is_active) VALUES ('gone@x.test', 'x', 'Gone', 'agent', false) RETURNING id`
  );
  const gone = g[0].id;
  // Saved against the lead's newest conversation, as the app saves every outcome
  // (B04); one the old code saved without it is its own case (B19).
  const disposition = (id: number, value: string, ago = 0) =>
    pool.query(
      `INSERT INTO dispositions (lead_id, agent_id, value, conversation_id, created_at)
       VALUES ($1, $2, $3, (SELECT c.id FROM conversations c WHERE c.lead_id = $1 ORDER BY c.created_at DESC, c.id DESC LIMIT 1),
               now() - ($4 || ' minutes')::interval)`,
      [id, maya, value, String(ago)]
    );

  // The SMS part, untouched by agents.
  await lead('Waiting', { status: 'open' });
  await lead('Midway', { status: 'open', q1: '2', score: 20 });
  await lead('Ready', COMPLETED);
  await lead('Unclear', { status: 'review', score: 10 });
  await lead('Quiet', { status: 'expired', q1: '1', score: 15 });
  const stopped = await lead('Stopped', COMPLETED);
  await pool.query(`INSERT INTO dnc_list (phone, reason) SELECT phone, 'sms_stop' FROM leads WHERE id = $1`, [stopped]);

  // Working: each kind of trace an agent leaves, on its own.
  const held = await lead('Held', COMPLETED);
  await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [held, maya]);
  const noted = await lead('Noted', COMPLETED);
  await pool.query(`INSERT INTO notes (lead_id, agent_id, body) VALUES ($1, $2, 'left a voicemail')`, [noted, maya]);
  const booked = await lead('Booked', COMPLETED);
  await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at) VALUES ($1, $2, now())`, [booked, maya]);
  const called = await lead('Called', COMPLETED);
  await pool.query(`INSERT INTO calls (lead_id, agent_id, outcome) VALUES ($1, $2, 'no_answer')`, [called, maya]);
  const texted = await lead('Texted', { status: 'open', q1: '1', score: 15 });
  await pool.query(
    `INSERT INTO messages (lead_id, direction, body, ezt_message_id, sent_by) VALUES ($1, 'outbound', 'Hi', 'agent-1', $2)`,
    [texted, maya]
  );
  const tried = await lead('Tried', COMPLETED);
  await disposition(tried, 'no_answer');
  const reviewedWorked = await lead('ReviewWorked', { status: 'review', score: 10 });
  await pool.query(`INSERT INTO notes (lead_id, agent_id, body) VALUES ($1, $2, 'read them')`, [reviewedWorked, maya]);

  // Not working: held by a deactivated agent, and only automated messages.
  const stale = await lead('Stale', COMPLETED);
  await pool.query(`UPDATE leads SET assigned_to = $2 WHERE id = $1`, [stale, gone]);
  const auto = await lead('Auto', COMPLETED);
  await pool.query(`INSERT INTO messages (lead_id, direction, body, ezt_message_id) VALUES ($1, 'outbound', 'Q1', 'auto-1')`, [auto]);

  // A send EZ Texting refused is not activity.
  const refused = await lead('Refused', { status: 'open' });
  await pool.query(
    `INSERT INTO messages (lead_id, direction, body, delivery_status) VALUES ($1, 'outbound', 'Q1', 'failed')`,
    [refused]
  );

  // Closed, and the ways out of it.
  const closed = await lead('Closed', COMPLETED);
  await disposition(closed, 'closed');
  const soldBefore = await lead('SoldBefore', COMPLETED); // retired value, still closes
  await disposition(soldBefore, 'sold');
  const reopened = await lead('Reopened', COMPLETED);
  await disposition(reopened, 'closed', 30);
  await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at) VALUES ($1, $2, now() + interval '1 day')`, [reopened, maya]);
  const wroteBack = await lead('WroteBack', COMPLETED);
  await disposition(wroteBack, 'closed');
  await pool.query(`UPDATE leads SET has_unread_inbound = true WHERE id = $1`, [wroteBack]);
  // Closed, texted, and picked up again: the reply is read, so without the
  // hold rule it read Closed while an agent was working it - 2026-09-29.
  const pickedAgain = await lead('PickedAgain', COMPLETED);
  await disposition(pickedAgain, 'closed');
  await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [pickedAgain, maya]);

  const closedThenBlocked = await lead('ClosedThenBlocked', COMPLETED);
  await disposition(closedThenBlocked, 'closed');
  await pool.query(`INSERT INTO dnc_list (phone, reason) SELECT phone, 'sms_stop' FROM leads WHERE id = $1`, [closedThenBlocked]);

  // "No" on question 1, then the two ways that ends - docs/FLOWS.md.
  const offersOnly = await lead('OffersOnly', null);
  await startFlow(offersOnly, ['2', '1']);
  const wantsRep = await lead('WantsRep', null);
  await startFlow(wantsRep, ['2', 'learn more']);
  const wantsNothing = await lead('WantsNothing', null);
  await startFlow(wantsNothing, ['no', 'no thanks']);
  // Said No, was asked about offers, and went quiet: stopped on a question that is not "Q4".
  const quietOnOffers = await lead('QuietOnOffers', null);
  const quietConversation = await startFlow(quietOnOffers, ['2']);
  await pool.query(`UPDATE conversations SET status = 'expired' WHERE id = $1`, [quietConversation]);

  const all = await listAdminLeads({ pageSize: 200 });
  const by = Object.fromEntries(all.leads.map((l) => [l.firstName, l]));
  const status = (name: string) => by[name]?.status;
  const step = (name: string) => by[name]?.step;

  // Step is the question the lead is on now - 2026-09-29. It read the highest
  // question answered, one behind: "Answering · Q1" while being asked Q2.
  console.log('\nstep');
  check('no reply yet: on Q1', step('Waiting'), 'Q1');
  check('answered Q1: on Q2', step('Midway'), 'Q2');
  check('answered all three: done', step('Ready'), 'done');
  check('went quiet after Q1: stopped at Q2', step('Quiet'), 'Q2');
  check('unclear replies on Q1: stuck at Q1', step('Unclear'), 'Q1');
  // The offers question is asked only after No to question 1: its sub-question.
  check('said No, then went quiet on the sub-question: "Q1-a", not "Q4"', step('QuietOnOffers'), 'Q1-a');

  console.log('\nthe SMS part');
  check('no reply yet: awaiting_reply', status('Waiting'), 'awaiting_reply');
  check('partway: answering (was in_progress)', status('Midway'), 'answering');
  check('all three, nobody has touched it: ready (was completed)', status('Ready'), 'ready');
  check('unclear: needs_review', status('Unclear'), 'needs_review');
  check('asked for offers only: offers, not ready - there is no call to make', status('OffersOnly'), 'offers');
  check('asked to hear from a rep: ready for an agent', status('WantsRep'), 'ready');
  check('said no to both: declined - not ready, nobody is to call them', status('WantsNothing'), 'declined');
  check('went quiet: expired', status('Quiet'), 'expired');
  check('blocked: opted_out', status('Stopped'), 'opted_out');

  console.log('\nworking - any trace of an agent');
  check('held by an active agent', status('Held'), 'working');
  check('a note', status('Noted'), 'working');
  check('a callback', status('Booked'), 'working');
  check('a call', status('Called'), 'working');
  check('an agent\'s own SMS, even partway through the questions', status('Texted'), 'working');
  check('an old try-again outcome (retired no_answer)', status('Tried'), 'working');
  check('outranks needs_review', status('ReviewWorked'), 'working');
  check('not a claim by a deactivated agent', status('Stale'), 'ready');
  check('not our automated messages', status('Auto'), 'ready');

  console.log('\na refused send');
  check('is not the last activity', by.Refused?.lastActivityAt, null);
  check('and the lead is still awaiting a reply', status('Refused'), 'awaiting_reply');

  console.log('\nclosed');
  check('pressed Closed', status('Closed'), 'closed');
  check('a lead closed under a retired value stays closed', status('SoldBefore'), 'closed');
  check('a callback booked after closing makes it working again', status('Reopened'), 'working');
  check('a closed lead that texts us is working again', status('WroteBack'), 'working');
  check('a closed lead an agent picked up again is working', status('PickedAgain'), 'working');
  check('opted_out still outranks closed', status('ClosedThenBlocked'), 'opted_out');

  console.log('\ntabs');
  const closedTab = await listAdminLeads({ status: 'closed', pageSize: 200 });
  check('the closed tab lists exactly the closed leads', closedTab.leads.map((l) => l.firstName).sort(), ['Closed', 'SoldBefore']);
  check('the counts add up per status', all.counts, {
    all: 26,
    awaiting_reply: 2,
    answering: 1,
    offers: 1,
    declined: 1,
    ready: 4,
    working: 10,
    closed: 2,
    needs_review: 1,
    expired: 2,
    opted_out: 2,
  });
  // The total is read from those counts, not counted again.
  check('the total is the chosen tab\'s count', [closedTab.total, all.total], [2, 26]);
  const second = await listAdminLeads({ pageSize: 10, page: 2 });
  check('a later page carries on in the same order, newest first', [second.leads.length, second.page, second.total], [10, 2, 26]);
  const firstIds = (await listAdminLeads({ pageSize: 10 })).leads.map((l) => l.id);
  check('and repeats nothing from the first', second.leads.some((l) => firstIds.includes(l.id)), false);

  // The Call column - T23. The robot's call written as the robot writes it
  // (`startAutomatedCall`), then ended as each kind of call ends. A lead is on
  // two tracks at once: its text status, and its call.
  console.log('\nthe call column');
  // Every robot call is Seri's since B54: her switch on for antibiotics, which a fresh database has off (039).
  await callsOnFor(pool);
  const robotCall = async (name: string, end: { result: string | null; minutesAgo?: number; agent?: number }) => {
    const id = await lead(name, { status: 'open' });
    const started = await startRobotCall(id);
    if (!started.ok) throw new Error(`the robot's call was refused: ${started.reason}`);
    await pool.query(
      `UPDATE calls SET script_result = $2, agent_id = $3,
              outcome = CASE WHEN $2::text IS NULL THEN NULL WHEN $2 = 'unanswered' THEN 'no_answer' ELSE 'answered' END,
              created_at = now() - ($4 || ' minutes')::interval
       WHERE id = $1`,
      [started.callId, end.result, end.agent ?? null, String(end.minutesAgo ?? 0)]
    );
    return id;
  };
  await robotCall('Voicemail', { result: 'voicemail_left' });
  await robotCall('NotInterested', { result: 'not_interested' });
  await robotCall('NoAnswer', { result: 'unanswered' });
  await robotCall('YesMissed', { result: 'transfer_missed' });
  await robotCall('YesTaken', { result: 'transferred', agent: maya });
  await robotCall('Calling', { result: null, minutesAgo: 2 });
  await robotCall('Unreported', { result: null, minutesAgo: 90 });
  await robotCall('NotPlaced', { result: 'not_placed' });
  // Seri booked a call back (A15): the result, and her booking - which is no
  // person's work, so the lead is not Working for it.
  const seriBooked = await robotCall('Booked', { result: 'callback_booked' });
  const bookedCall = (await pool.query(`SELECT id FROM calls WHERE lead_id = $1`, [seriBooked])).rows[0].id;
  await bookAiCallback(pool, { leadId: seriBooked, callId: bookedCall, at: new Date(Date.now() + 86_400_000), note: 'Wants to order', timeZone: 'America/New_York' });

  const withCalls = await listAdminLeads({ pageSize: 200 });
  const row = (name: string) => withCalls.leads.find((l) => l.firstName === name);
  check('each call as its script ended', ['Voicemail', 'NotInterested', 'NoAnswer', 'YesMissed', 'YesTaken'].map((n) => row(n)?.call),
    ['voicemail_left', 'not_interested', 'unanswered', 'transfer_missed', 'transferred']);
  check('two tracks: awaiting a text reply, and the voicemail left', [row('Voicemail')?.status, row('Voicemail')?.call], ['awaiting_reply', 'voicemail_left']);
  check('a "yes" a person took: Working, and the call says so', [row('YesTaken')?.status, row('YesTaken')?.call], ['working', 'transferred']);
  check('a call with no result yet: calling', row('Calling')?.call, 'calling');
  check('none an hour and a half on: its end never reached us - unknown, not calling', row('Unreported')?.call, 'unknown');
  check('a lead the robot never called: nothing', row('Waiting')?.call, null);
  check('nor is an agent\'s call the robot\'s', row('Called')?.call, null);
  check('nor a call Twilio never placed - our account\'s problem, not the lead\'s call', row('NotPlaced')?.call, null);
  check('a call back Seri booked: the call says so, and the lead is not Working - no person has been near it (A15)',
    [row('Booked')?.status, row('Booked')?.call], ['awaiting_reply', 'callback_booked']);
  check('and a filter of its own', (await listAdminLeads({ call: 'callback_booked' })).leads.map((l) => l.firstName), ['Booked']);

  const voicemails = await listAdminLeads({ call: 'voicemail_left', pageSize: 200 });
  check('the filter keeps exactly those leads', voicemails.leads.map((l) => l.firstName), ['Voicemail']);
  check('and the tab counts follow it, as the other filters', [voicemails.counts, voicemails.total], [{ all: 1, awaiting_reply: 1 }, 1]);
  check('with a tab: called and Working', (await listAdminLeads({ call: 'transferred', status: 'working' })).leads.map((l) => l.firstName), ['YesTaken']);
  check('the wrong tab: nobody', (await listAdminLeads({ call: 'transferred', status: 'awaiting_reply' })).total, 0);
  check('calling and unknown are filters too', [
    (await listAdminLeads({ call: 'calling' })).leads.map((l) => l.firstName),
    (await listAdminLeads({ call: 'unknown' })).leads.map((l) => l.firstName),
  ], [['Calling'], ['Unreported']]);
  const notCalled = await listAdminLeads({ call: 'none', pageSize: 200 });
  check('not called: every lead but the eight', [notCalled.total, withCalls.total], [27, 35]);
  check('the agent\'s call among them', notCalled.leads.some((l) => l.firstName === 'Called'), true);
  check('and the call Twilio never placed', notCalled.leads.some((l) => l.firstName === 'NotPlaced'), true);

  // A list customer's robot calls beside them, one of each result the leads' have:
  // never a lead's, so every filter as it was - the filter skips them before its
  // join (C26).
  const filters = ['callback_booked', 'voicemail_left', 'transferred', 'unknown', 'none'] as const;
  const filteredNames = async () =>
    Promise.all(filters.map(async (call) => (await listAdminLeads({ call, pageSize: 200 })).leads.map((l) => l.firstName).sort()));
  const beforeList = await filteredNames();
  for (const scriptResult of ['callback_booked', 'voicemail_left', 'transferred']) {
    await seedListCallBeside(pool, maya, { outcome: 'answered', scriptResult, startedAt: 'now' });
  }
  await seedListCallBeside(pool, maya, { scriptResult: undefined, startedAt: { ago: '2 hours' } });
  check("a list customer's calls beside them: every Call filter as it was", await filteredNames(), beforeList);

  // "Synced": when EZ Texting was last read (B06), else the checkpoint's time.
  console.log('\n"Synced"');
  const setting = (key: string, minutesAgo: number) =>
    pool.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ($1, 'x', now() - ($2 || ' minutes')::interval)
       ON CONFLICT (key) DO UPDATE SET updated_at = EXCLUDED.updated_at`,
      [key, String(minutesAgo)]
    );
  const minutesAgo = async () => {
    const { at } = await lastPollAt();
    return at === null ? null : Math.round((Date.now() - Date.parse(at)) / 60_000);
  };
  check('never polled: nothing to say', await minutesAgo(), null);
  await setting('ezt_poll_checkpoint', 20);
  check('the old checkpoint is not read (B55): still nothing to say', await minutesAgo(), null);
  await setting('ezt_last_read_at', 3);
  check('once EZ Texting has been read: that time', await minutesAgo(), 3);
  check('and the poll interval beside it', (await lastPollAt()).intervalSeconds, 30);

  // "Received" and "Source" are the newest arrival that made the person new -
  // B11, decision 3 (BUCKETS.md) - or, with none, the newest of the rest.
  console.log('\n"Received" and "Source" from the newest arrival (B11)');
  {
    const completed = { status: 'completed', step: 1, q1: '1', q2: '1', q3: '1', score: 90, tier: 'HOT' } as const;
    const seeded = async (phone: string, firstName: string, source: string, ago: string, conversation: Parameters<typeof seedLead>[1]['conversation'], arrival?: false) =>
      (await seedLead(pool, { phone, firstName, source, received: { ago }, conversation, arrival })).leadId;
    const yesterday = await seeded('+15550000701', 'Yesterday', 'API', '1 day', completed);
    const back = await seeded('+15550000702', 'Back', 'OldSource', '90 days', completed);
    await seedArrival(pool, back, { result: 'started', at: { ago: '3 minutes' }, source: 'WebInterface', conversation: completed });
    const redelivered = await seeded('+15550000703', 'Redelivered', 'API', '3 days', completed);
    await seedArrival(pool, redelivered, { result: 'mid_flow', at: { ago: '1 minute' }, source: 'OnlyRedelivered' });
    const gap = await seeded('+15550000704', 'Gap', 'API', '2 days', completed, false);
    const blocked = await seeded('+15550000705', 'Blocked', 'Opted', '4 days', { start: 'suppressed' });
    // The lead row says otherwise, so the checks show the arrival is what is read.
    await pool.query(`UPDATE leads SET created_at = now() - interval '1 day' WHERE id = $1`, [blocked]);

    const dbNow: Date = (await pool.query(`SELECT now() AS t`)).rows[0].t;
    const all = (await listAdminLeads({ pageSize: 200 })).leads;
    const shown = (id: number) => {
      const r = all.find((l) => l.id === id)!;
      return [Math.round((dbNow.getTime() - Date.parse(r.receivedAt!)) / 60_000), r.source];
    };
    const place = (id: number) => all.findIndex((l) => l.id === id);
    check('back for a new arrival: received three minutes ago, from its source this time', shown(back), [3, 'WebInterface']);
    check('and listed as new: above yesterday\'s lead', place(back) < place(yesterday), true);
    check('re-delivered mid-flow: still three days ago, from its first source', shown(redelivered), [3 * 1440, 'API']);
    check('and listed as three days old: below yesterday\'s lead', place(redelivered) > place(yesterday), true);
    check('no arrival: when its row was made, with no source', shown(gap), [2 * 1440, null]);
    check('blocked when it arrived: that arrival\'s date and source', shown(blocked), [4 * 1440, 'Opted']);
    check('the whole list newest first', all.every((l, i) => i === 0 || Date.parse(all[i - 1].receivedAt!) >= Date.parse(l.receivedAt!)), true);

    const ours = [yesterday, back, redelivered, gap, blocked];
    const ids = async (query: { source?: string[]; since?: Date }) =>
      (await listAdminLeads({ pageSize: 200, ...query })).leads.map((l) => l.id).filter((id) => ours.includes(id));
    check('the source filter reads the newest arrival', await ids({ source: ['WebInterface'] }), [back]);
    check('a source only an older arrival had finds nobody', await ids({ source: ['OldSource'] }), []);
    check('nor does one only a re-delivery had', await ids({ source: ['OnlyRedelivered'] }), []);
    const sources = await listLeadSources();
    check('the dropdown: each source a lead shows, and none it does not',
      [sources.includes('WebInterface'), sources.includes('Opted'), sources.includes('OldSource'), sources.includes('OnlyRedelivered')],
      [true, true, false, false]);
    const since = async (sql: string) => (await pool.query(`SELECT now() - interval '${sql}' AS t`)).rows[0].t;
    check('since a day and an hour ago: yesterday\'s and the one back', await ids({ since: await since('25 hours') }), [back, yesterday]);
    check('since four days and an hour: all five', await ids({ since: await since('97 hours') }), [back, yesterday, gap, redelivered, blocked]);
    const tabs = await listAdminLeads({ since: await since('25 hours') });
    check('the tab counts count the same leads the window lists', [tabs.counts.all, tabs.total], [tabs.leads.length, tabs.leads.length]);
  }

  // The Call column follows the newest conversation (B16): the robot's call
  // placed for it, not the lead's newest call whatever its conversation.
  console.log('\nthe call column, per conversation (B16)');
  {
    // Called in the first conversation - a voicemail left - and back for a
    // second, not called yet.
    const back = await robotCall('BackUncalled', { result: 'voicemail_left' });
    await pool.query(`UPDATE conversations SET status = 'expired' WHERE lead_id = $1`, [back]);
    await seedArrival(pool, back, { result: 'started', at: 'now', source: 'API', conversation: { start: 'open' } });
    // Not called in the first, which expired; called in the second.
    const { leadId: later } = await seedLead(pool, {
      phone: '+15550000781', firstName: 'CalledLater', source: 'API', received: { ago: '3 days' },
      conversation: { status: 'expired', step: 10 },
    });
    await seedArrival(pool, later, { result: 'started', at: 'now', source: 'API', conversation: { start: 'open' } });
    const laterCall = await startRobotCall(later);
    if (!laterCall.ok) throw new Error(`the robot's call was refused: ${laterCall.reason}`);
    await pool.query(`UPDATE calls SET script_result = 'not_interested', outcome = 'answered' WHERE id = $1`, [laterCall.callId]);

    const rows = (await listAdminLeads({ pageSize: 200 })).leads;
    const callOf = (id: number) => rows.find((l) => l.id === id)?.call;
    check('a new conversation not called yet: nothing - the first\'s voicemail is not its call', callOf(back), null);
    check('called in the newest conversation: its call', callOf(later), 'not_interested');
    const filtered = async (call: 'none' | 'voicemail_left' | 'not_interested' | 'link_sent') =>
      (await listAdminLeads({ call, pageSize: 200 })).leads.map((l) => l.id);
    check('the filter follows it: Not called takes the new conversation', (await filtered('none')).includes(back), true);
    check('and a voicemail left in the first does not', (await filtered('voicemail_left')).includes(back), false);
    check('called in the newest: under its result', (await filtered('not_interested')).includes(later), true);

    // Called again, for the new conversation (B17) - a second robot call for the
    // person, which one call per lead refused until then.
    const again = await startRobotCall(back);
    if (!again.ok) throw new Error(`the second call was refused: ${again.reason}`);
    await pool.query(`UPDATE calls SET script_result = 'link_sent', outcome = 'answered' WHERE id = $1`, [again.callId]);
    const calledTwice = (await listAdminLeads({ pageSize: 200 })).leads.find((l) => l.id === back);
    check('called in both: the second call\'s result', calledTwice?.call, 'link_sent');
    check('under its filter', (await filtered('link_sent')).includes(back), true);
    check('and neither under Not called nor under the first call\'s', [(await filtered('none')).includes(back), (await filtered('voicemail_left')).includes(back)], [
      false,
      false,
    ]);
  }

  // Closed, then back for a new bucket - a new lead there (B19, decisions 4 and 5):
  // read by the new conversation's rules, its first bucket's work not counted.
  console.log('\nclosed, then back for a new conversation (B19)');
  {
    const statusOf = async (id: number) => (await listAdminLeads({ pageSize: 200 })).leads.find((l) => l.id === id)?.status;
    const back = async (id: number) => {
      await pool.query(`UPDATE conversations SET created_at = now() - interval '5 days' WHERE lead_id = $1`, [id]);
      // Now: after everything saved in the first, as a person comes back.
      await seedArrival(pool, id, { result: 'started', at: 'now', source: 'API', conversation: { status: 'open', step: 10 } });
    };
    const sold = await lead('SoldThenBack', COMPLETED);
    await pool.query(`INSERT INTO notes (lead_id, agent_id, body, created_at) VALUES ($1, $2, 'ordered', now() - interval '4 days')`, [sold, maya]);
    await disposition(sold, 'closed');
    check('closed as sold: Closed', await statusOf(sold), 'closed');
    await back(sold);
    check('back for a new conversation, not answered yet: Awaiting reply - not Closed, not Working', await statusOf(sold), 'awaiting_reply');
    check('and off the Closed tab', (await listAdminLeads({ status: 'closed', pageSize: 200 })).leads.some((l) => l.id === sold), false);
    await pool.query(`INSERT INTO notes (lead_id, agent_id, body) VALUES ($1, $2, 'called about weight loss')`, [sold, maya]);
    check('worked in the new one: Working', await statusOf(sold), 'working');
    await disposition(sold, 'closed');
    check('closed in the new one: Closed again', await statusOf(sold), 'closed');

    // An outcome the old code saved without its conversation, while 025 deployed:
    // the newest one begun at or before it.
    const oldCode = await lead('OldCodeClosed', COMPLETED);
    await pool.query(`INSERT INTO dispositions (lead_id, agent_id, value) VALUES ($1, $2, 'closed')`, [oldCode, maya]);
    check('saved without its conversation: Closed, the conversation it was saved in', await statusOf(oldCode), 'closed');
    await back(oldCode);
    check('then a new conversation began after it: Awaiting reply', await statusOf(oldCode), 'awaiting_reply');
    const noConversation = (await seedLead(pool, { phone: '+15550000799', firstName: 'NoConversation', conversation: null })).leadId;
    await pool.query(`INSERT INTO dispositions (lead_id, agent_id, value) VALUES ($1, $2, 'closed')`, [noConversation, maya]);
    check('a lead with no conversation closed: Closed', await statusOf(noConversation), 'closed');
    const workedNoConversation = (await seedLead(pool, { phone: '+15550000798', firstName: 'NotedNoConversation', conversation: null })).leadId;
    await pool.query(`INSERT INTO notes (lead_id, agent_id, body) VALUES ($1, $2, 'x')`, [workedNoConversation, maya]);
    check('and one worked: Working - any work counts', await statusOf(workedNoConversation), 'working');
  }

  // Buckets on Admin > Leads (B29): each lead's bucket - its newest
  // conversation's - the filter and the list; and a person held for a second
  // bucket under Needs review until someone picks them up (decision 1), each
  // taken in by the poller's own `takeIn`.
  console.log('\nbuckets, and a person held for a second bucket (B29)');
  {
    const weightloss = await seedBucket(pool, { key: 'weightloss', name: 'Weight loss' });
    const done = { status: 'completed', step: 1, q1: '1', q2: '1', q3: '1', score: 90, tier: 'HOT' } as const;
    const WEIGHT_LOSS = { key: 'weightloss', name: 'Weight loss' };
    const ANTIBIOTICS = { key: 'antibiotics', name: 'Antibiotics' };
    const { leadId: wendy } = await seedLead(pool, { phone: '+15550000801', firstName: 'Wendy', source: 'API', bucket: 'weightloss', conversation: done });
    // Antibiotics first, back for weight loss: the newest conversation's bucket.
    const switched = (await seedLead(pool, { phone: '+15550000802', firstName: 'Switched', source: 'API', received: { ago: '9 days' }, conversation: done })).leadId;
    await seedArrival(pool, switched, { result: 'started', at: 'now', source: 'API', bucket: 'weightloss', conversation: done });
    const bare = (await seedLead(pool, { phone: '+15550000803', firstName: 'NoBucket', conversation: null })).leadId;
    const ready = (await seedLead(pool, { phone: '+15550000804', firstName: 'StillAntibiotics', source: 'API', conversation: done })).leadId;

    const page = async (query: Parameters<typeof listAdminLeads>[0] = {}) => listAdminLeads({ pageSize: 200, ...query });
    const all = await page();
    const bucketOf = (id: number) => all.leads.find((l) => l.id === id)?.bucket;
    check('each lead\'s bucket, its name too: weight loss', bucketOf(wendy), WEIGHT_LOSS);
    check('back for weight loss after antibiotics: weight loss - the newest conversation\'s', bucketOf(switched), WEIGHT_LOSS);
    check('in antibiotics alone: antibiotics', bucketOf(ready), ANTIBIOTICS);
    check('a lead with no conversation: none', bucketOf(bare), null);

    const inWeightloss = await page({ bucket: ['weightloss'] });
    check('the filter: weight loss\'s leads alone', inWeightloss.leads.map((l) => l.id).sort((a, b) => a - b), [wendy, switched]);
    check('the tab counts count the same leads - both Ready', inWeightloss.counts, { all: 2, ready: 2 });
    check('with a status: weight loss\'s Ready', (await page({ bucket: ['weightloss'], status: 'ready' })).total, 2);
    const inAntibiotics = (await page({ bucket: ['antibiotics'] })).leads.map((l) => l.id);
    check('antibiotics\': neither of them, and the lead still there', [inAntibiotics.includes(wendy), inAntibiotics.includes(switched), inAntibiotics.includes(ready)], [false, false, true]);
    const conversationless: number = (await pool.query(`SELECT count(*)::int AS n FROM leads l WHERE NOT EXISTS (SELECT 1 FROM conversations c WHERE c.lead_id = l.id)`)).rows[0].n;
    check('both at once: every lead with a conversation - one with none is in no bucket',
      (await page({ bucket: ['antibiotics', 'weightloss'] })).total, all.total - conversationless);
    check('the list for the filter: every bucket, in the order made', await listLeadBuckets(), [ANTIBIOTICS, WEIGHT_LOSS]);

    const contact = (phone: string) => ({
      phone, firstName: null, lastName: null, email: null, source: 'API', createdAt: new Date().toISOString(), optOut: false, group: null,
    });
    const phoneOf = async (id: number): Promise<string> => (await pool.query(`SELECT phone FROM leads WHERE id = $1`, [id])).rows[0].phone;
    const sendToWeightloss = async (id: number) => {
      const taken = await takeIn(contact(await phoneOf(id)), weightloss.bucketId);
      return taken.taken ? taken.result : 'not taken';
    };
    const rowOf = async (id: number) => (await page()).leads.find((l) => l.id === id);
    const statusOf = async (id: number) => (await rowOf(id))?.status;
    const queueTag = async (id: number) => (await listQueue({ limit: 500 })).leads.find((l) => l.id === id)?.tag ?? 'not in the queue';

    // Partway through antibiotics' questions, then sent to weight loss.
    const twin = await lead('TwoBuckets', { status: 'open', q1: '1', score: 20 });
    check('partway through the questions: Answering', await statusOf(twin), 'answering');
    check('sent to a second bucket meanwhile: held', await sendToWeightloss(twin), 'held');
    check('held: Needs review, under its current bucket', [await statusOf(twin), (await rowOf(twin))?.bucket], ['needs_review', ANTIBIOTICS]);
    const reviewTab = await page({ status: 'needs_review' });
    check('listed on the Needs review tab, and counted there', [reviewTab.leads.some((l) => l.id === twin), reviewTab.total === reviewTab.counts.needs_review], [true, true]);
    check('under antibiotics\' filter, not weight loss\'s - its bucket is its newest conversation\'s',
      [(await page({ bucket: ['antibiotics'] })).leads.some((l) => l.id === twin), (await page({ bucket: ['weightloss'] })).leads.some((l) => l.id === twin)], [true, false]);
    await claimLead(twin, maya);
    check('picked up: Working', await statusOf(twin), 'working');
    await releaseLead(twin, maya, false);
    check('let go untouched: Answering again - picked up since it arrived', await statusOf(twin), 'answering');

    // An agent held them as they arrived, then closed their first bucket.
    const busy = await lead('BusyTwo', COMPLETED);
    await claimLead(busy, maya);
    check('picked up, then sent to a second bucket: held', await sendToWeightloss(busy), 'held');
    check('while the agent holds them: Working', await statusOf(busy), 'working');
    await setDisposition(busy, maya, 'closed', 'sold');
    check('then closed by that agent: Needs review, not Closed - the arrival came after their pick-up', await statusOf(busy), 'needs_review');
    check('as the queue has them: tagged Needs review · 2 buckets', await queueTag(busy), { kind: 'two_buckets' });
    await claimLead(busy, maya);
    check('picked up again: Working', await statusOf(busy), 'working');
    await setDisposition(busy, maya, 'closed', 'sold');
    check('and closed: Closed - picked up since it arrived', await statusOf(busy), 'closed');

    // Worked and let go, then held: the work was the first bucket's.
    const worked = await lead('WorkedTwo', { status: 'open', q1: '1', score: 20 });
    await pool.query(`INSERT INTO notes (lead_id, agent_id, body) VALUES ($1, $2, 'asked about antibiotics')`, [worked, maya]);
    check('noted: Working', await statusOf(worked), 'working');
    check('sent to a second bucket: held', await sendToWeightloss(worked), 'held');
    check('held: Needs review, over Working', await statusOf(worked), 'needs_review');
    await claimLead(worked, maya);
    await releaseLead(worked, maya, false);
    check('picked up and let go: Working again - the note, and nobody waiting on the second bucket', await statusOf(worked), 'working');

    // Held, then a deactivated agent's claim: nobody holds them.
    const stale = await lead('StaleTwo', { status: 'open', q1: '1', score: 20 });
    await sendToWeightloss(stale);
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [stale, gone]);
    check('held and claimed by a deactivated agent: still Needs review - nobody has them', await statusOf(stale), 'needs_review');

    // Held, then STOP: an opt-out is absolute.
    const stopped = await lead('StoppedTwo', { status: 'open', q1: '1', score: 20 });
    await sendToWeightloss(stopped);
    check('held: Needs review', await statusOf(stopped), 'needs_review');
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ($1, 'sms_stop')`, [await phoneOf(stopped)]);
    check('then on the DNC list: Opted out, held or not', await statusOf(stopped), 'opted_out');
  }

  console.log('\ncalled in - a stranger who rang a pay-per-call number (E02)');
  {
    const calledIn = await lead('CalledIn', null);
    await startConversation(pool, calledIn, 'called_in', await antibiotics());
    const rowOf = async (id: number) => (await listAdminLeads({ pageSize: 500 })).leads.find((l) => l.id === id);
    check('nobody has touched them: Ready - asked for us by calling', (await rowOf(calledIn))?.status, 'ready');
    check('no step: never asked a question', (await rowOf(calledIn))?.step, null);
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [calledIn, maya]);
    check('held by an agent: Working', (await rowOf(calledIn))?.status, 'working');
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
