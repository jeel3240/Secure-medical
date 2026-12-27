/**
 * Proves db/queue.ts against a real Postgres.
 *
 * The jest tests cover the tag rules and the route; they cannot cover the SQL,
 * which is where the queue's rules actually live - who is included, the order,
 * the counts. This seeds one lead per case and asserts what comes back.
 *
 * It writes rows, so it refuses to run against a database that holds any. Make
 * a scratch one:
 *
 *   docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE queue_check'
 *   DATABASE_URL=postgres://app:app@localhost:5433/queue_check node scripts/migrate.js
 *   DATABASE_URL=postgres://app:app@localhost:5433/queue_check JWT_SECRET=x \
 *     EZT_USERNAME=x EZT_PASSWORD=x npx ts-node --transpile-only scripts/queue-live-check.ts
 *
 * Re-running needs a fresh database: DROP and re-migrate - or
 * `scripts/live-checks.sh queue`.
 */
import { check, failureCount, verdict } from './check';
import { callsOnFor, startRobotCall } from './robot-call';
import { seedArrival, seedBucket, seedLead, seedListCallBeside, type ConversationRow } from './seed';
import { pool } from '../src/db/pool';
import { ANTIBIOTICS_FLOW, startFlow } from './live-flow';
import { bucketKeys, listQueue } from '../src/db/queue';
import { getLeadDetail } from '../src/db/lead-detail';
import { keepCallResult, missTransfer } from '../src/db/auto-calls';
import { bookAiCallback, createCallback, listCallbacks } from '../src/db/callbacks';
import { claimLead, releaseLead } from '../src/db/claims';
import { startCall } from '../src/db/calls';
import { setDisposition } from '../src/db/dispositions';
import { bucketByKey } from '../src/db/buckets';
import { takeIn } from '../src/db/take-in';

async function lead(opts: {
  phone: string; first: string; source: string; ageMin: number;
  /** Null: no conversation yet - the caller starts one through the real flow. */
  status: ConversationRow['status'] | null; q1?: string | null; q2?: string | null; q3?: string | null;
  score: number; tier: ConversationRow['tier']; unread?: boolean; assignedTo?: number | null;
  /** Received at this moment, in place of `ageMin` - for two leads that arrive at once. */
  at?: Date;
}) {
  // Placed by hand: these cases are about the queue's rules, which read the
  // conversation's status and score. The answer columns are no longer read.
  const { leadId } = await seedLead(pool, {
    phone: opts.phone,
    firstName: opts.first,
    lastName: 'Test',
    source: opts.source,
    received: opts.at ?? { ago: `${opts.ageMin} minutes` },
    unread: opts.unread ?? false,
    assignedTo: opts.assignedTo ?? null,
    conversation:
      opts.status === null
        ? null
        : { status: opts.status, step: 1, q1: opts.q1 ?? null, q2: opts.q2 ?? null, q3: opts.q3 ?? null, score: opts.score, tier: opts.tier },
  });
  return leadId;
}

async function main() {
  const { rows: existing } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM leads`);
  if (existing[0].n > 0) {
    console.error(
      `Refusing to run: this database already holds ${existing[0].n} lead(s).\n` +
        `It seeds test rows - point DATABASE_URL at an empty scratch database.`
    );
    process.exit(1);
  }

  const { rows: u } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ('michael@x.test','x','Michael','agent') RETURNING id`
  );
  const michael = u[0].id as number;
  const { rows: u2 } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role, is_active) VALUES ('gone@x.test','x','Gone','agent', false) RETURNING id`
  );
  const gone = u2[0].id as number;

  // --- included ---
  const hot = await lead({ phone: '+15550000001', first: 'Hot', source: 'CORE-G-27', ageMin: 5, status: 'completed', q1: '3', q2: '1', q3: '1', score: 90, tier: 'HOT' });
  await lead({ phone: '+15550000002', first: 'Warm', source: 'CORE-G-31', ageMin: 60, status: 'open', q1: '1', score: 45, tier: 'WARM' });
  await lead({ phone: '+15550000003', first: 'Low', source: 'CORE-G-27', ageMin: 3000, status: 'review', score: 10, tier: 'LOW' });
  await lead({ phone: '+15550000004', first: 'Held', source: 'CORE-G-27', ageMin: 10, status: 'completed', q1: '1', q2: '1', q3: '1', score: 80, tier: 'HOT', assignedTo: michael });
  await lead({ phone: '+15550000005', first: 'Back', source: 'CORE-G-27', ageMin: 20, status: 'expired', q1: '1', score: 20, tier: 'LOW', unread: true });
  const released = await lead({ phone: '+15550000006', first: 'Released', source: 'CORE-G-27', ageMin: 30, status: 'completed', q1: '1', q2: '1', q3: '1', score: 70, tier: 'WARM' });
  await pool.query(`INSERT INTO dnc_list (phone, reason, released_at, released_reason) VALUES ('+15550000006','sms_stop', now(), 'sms_start')`);
  // held by a deactivated agent: the claim is stale, the lead must stay workable
  const stale = await lead({ phone: '+15550000007', first: 'Stale', source: 'CORE-G-27', ageMin: 40, status: 'completed', q1: '1', q2: '1', q3: '1', score: 60, tier: 'WARM', assignedTo: gone });

  // --- excluded ---
  await lead({ phone: '+15550000101', first: 'Silent', source: 'CORE-G-27', ageMin: 5, status: 'open', score: 0, tier: null });
  await lead({ phone: '+15550000102', first: 'Blocked', source: 'CORE-G-27', ageMin: 5, status: 'suppressed', q1: '1', score: 10, tier: 'LOW' });
  await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ('+15550000102','sms_stop')`);
  await lead({ phone: '+15550000103', first: 'Quiet', source: 'CORE-G-27', ageMin: 5, status: 'expired', q1: '1', score: 20, tier: 'LOW' });
  await lead({ phone: '+15550000104', first: 'Stopped', source: 'CORE-G-27', ageMin: 5, status: 'suppressed', q1: '1', score: 20, tier: 'LOW' });

  await lead({ phone: '+15550000009', first: 'Tie-older', source: 'CORE-G-27', ageMin: 120, status: 'completed', q1: '1', q2: '1', q3: '1', score: 55, tier: 'WARM' });
  await lead({ phone: '+15550000010', first: 'Tie-newer', source: 'CORE-G-27', ageMin: 2, status: 'completed', q1: '1', q2: '1', q3: '1', score: 55, tier: 'WARM' });
  // Partway through the questions but being worked - these must stay in.
  await lead({ phone: '+15550000011', first: 'Busy', source: 'CORE-G-31', ageMin: 28, status: 'open', q1: '3', score: 25, tier: 'LOW', assignedTo: michael });
  const booked = await lead({ phone: '+15550000012', first: 'Booked', source: 'CORE-G-27', ageMin: 35, status: 'open', q1: '1', score: 15, tier: 'LOW' });
  await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at) VALUES ($1,$2, now() + interval '5 hours')`, [booked, michael]);
  const handover = await lead({ phone: '+15550000013', first: 'Handover', source: 'CORE-G-27', ageMin: 45, status: 'open', q1: '2', score: 20, tier: 'LOW', unread: true });
  await pool.query(`UPDATE conversations SET agent_took_over_at = now() - interval '30 minutes' WHERE lead_id = $1`, [handover]);

  const called = await lead({ phone: '+15550000008', first: 'Called', source: 'CORE-G-27', ageMin: 15, status: 'completed', q1: '2', q2: '2', q3: '2', score: 50, tier: 'WARM' });

  // history that must not multiply rows
  await pool.query(`INSERT INTO conversations (lead_id, flow_id, status, step, score, tier) VALUES ($1,${ANTIBIOTICS_FLOW},'expired',1,20,'LOW')`, [hot]);
  await pool.query(`UPDATE conversations SET created_at = now() - interval '2 days' WHERE lead_id = $1 AND status = 'expired'`, [hot]);
  await pool.query(`INSERT INTO calls (lead_id, agent_id, outcome) VALUES ($1,$2,'no_answer'),($1,$2,'no_answer')`, [called, michael]);
  await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at) VALUES ($1,$2, now() + interval '3 hours'),($1,$2, now() + interval '1 hour')`, [released, michael]);
  await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at, done_at) VALUES ($1,$2, now(), now())`, [stale, michael]);

  const all = await listQueue();
  // Tier first, then newest - B01, Jeel 2026-11-27. The cases one by one are
  // in "order: tier first, then newest", at the end.
  check('order: tier first, then newest', all.leads.map((l) => l.firstName), ['Hot', 'Held', 'Tie-newer', 'Called', 'Released', 'Stale', 'Tie-older', 'Back', 'Busy', 'Booked', 'Handover', 'Low']);
  // Jeel, 2026-09-28: only leads that need a person. Warm answered one question
  // and is still open - not asked for a call yet, so not here.
  check('a lead partway through the questions is not in the queue', all.leads.some((l) => l.firstName === 'Warm'), false);
  check('within a tier, the newest on top, whatever the score', all.leads.filter((l) => l.tier === 'WARM').map((l) => [l.firstName, l.score]),
    [['Tie-newer', 55], ['Called', 50], ['Released', 70], ['Stale', 60], ['Tie-older', 55]]);
  check('excluded the rest', all.total, 12);
  check('tier counts', all.counts, { all: 12, HOT: 2, WARM: 5, LOW: 5 });
  check('sources', all.sources, ['CORE-G-27', 'CORE-G-31']);
  check('one row per lead despite two conversations', all.leads.filter((l) => l.id === hot).length, 1);
  check('newest conversation wins', all.leads.find((l) => l.id === hot)?.conversationStatus, 'completed');

  // Jeel, 2026-09-28: only In progress, Inbound reply and Needs review. A
  // callback or past calls keep a lead in the queue but show no status.
  const tags: Record<string, any> = Object.fromEntries(all.leads.map((l) => [l.firstName, l.tag]));
  check('tag: nothing to say', tags.Hot, null);
  check('tag: held by an agent, with their id', tags.Held, { kind: 'working', agentId: michael, agentName: 'Michael' });
  check('tag: stale claim by a deactivated agent is ignored', tags.Stale, null);
  // Callback was dropped from the queue on 2026-09-28 and restored the next day,
  // naming whose it is.
  check('tag: a booked callback names whose it is', (tags.Released as { kind?: string; agentName?: string } | null)?.kind === 'callback' && (tags.Released as { agentName?: string }).agentName === 'Michael', true);
  check('tag: unread reply', tags.Back, { kind: 'inbound_reply' });
  check('tag: unreadable replies need a human', tags.Low, { kind: 'needs_review' });
  check('tag: call attempts show no status', tags.Called, null);
  check('partway, but an agent holds it: stays, Working', tags.Busy, { kind: 'working', agentId: michael, agentName: 'Michael' });
  check('partway, but a callback is booked: stays, Callback', (tags.Booked as { kind?: string } | null)?.kind, 'callback');
  check('partway, taken over, lead replied: stays, Inbound reply', tags.Handover, { kind: 'inbound_reply' });

  const hotOnly = await listQueue({ tier: ['HOT'] });
  check('tier filter narrows the rows', hotOnly.leads.map((l) => l.firstName), ['Hot', 'Held']);
  check('tier filter does not change the pills', hotOnly.counts, { all: 12, HOT: 2, WARM: 5, LOW: 5 });
  check('tier filter changes the total', hotOnly.total, 2);

  const oneSource = await listQueue({ source: ['CORE-G-31'] });
  check('source filter narrows the rows', oneSource.leads.map((l) => l.firstName), ['Busy']);
  check('source filter leaves the dropdown whole', oneSource.sources, ['CORE-G-27', 'CORE-G-31']);
  check('source filter narrows the pills', oneSource.counts, { all: 1, LOW: 1 });

  const recent = await listQueue({ since: new Date(Date.now() - 25 * 60_000) });
  check('since keeps only fresh leads', recent.leads.map((l) => l.firstName), ['Hot', 'Held', 'Tie-newer', 'Called', 'Back']);

  check('search by name', (await listQueue({ q: 'busy' })).leads.map((l) => l.firstName), ['Busy']);
  check('search cannot find a lead that is not in the queue', (await listQueue({ q: 'warm' })).leads.length, 0);
  check('search by last name', (await listQueue({ q: 'Test' })).total, 12);
  check('search by formatted phone', (await listQueue({ q: '(555) 000-0011' })).leads.map((l) => l.firstName), ['Busy']);
  check('search by phone fragment', (await listQueue({ q: '0000003' })).leads.map((l) => l.firstName), ['Low']);
  check('search with no match', (await listQueue({ q: 'nobody' })).leads.length, 0);
  check("a typed % is text, not a wildcard", (await listQueue({ q: '%' })).leads.length, 0);
  check("a typed _ is text, not a wildcard", (await listQueue({ q: 'H_t' })).leads.length, 0);
  check("search does not break on a quote", (await listQueue({ q: "o'brien" })).leads.length, 0);

  const two = await listQueue({ limit: 2 });
  check('limit cuts the rows', two.leads.map((l) => l.firstName), ['Hot', 'Held']);
  check('limit does not hide the total', two.total, 12);
  check('limit is reported back', two.limit, 2);
  check('limit is clamped, never rejected', (await listQueue({ limit: 9999 })).limit, 500);

  const combined = await listQueue({ tier: ['HOT', 'WARM'], source: ['CORE-G-27'], q: 'e' });
  check('filters combine', combined.leads.map((l) => l.firstName), ['Hot', 'Held', 'Tie-newer', 'Called', 'Released', 'Stale', 'Tie-older']);

  // Never answered a question - score 0 - then texted after the conversation
  // ended. Flagged for a person, and until 2026-09-28 kept out by score > 0,
  // where nobody would ever see it.
  const wrote = await lead({ phone: '+15550000199', first: 'Wrote', source: 'CORE-G-27', ageMin: 9 * 1440, status: 'expired', score: 0, tier: null, unread: true });
  const withWrote = await listQueue({ limit: 500 });
  check('a lead with no score who texted us is in the queue', withWrote.leads.some((l) => l.id === wrote), true);

  // Picked up before answering anything - from Admin > Leads. It read Working
  // there but was missing from the queue until 2026-09-29.
  const pickedEarly = await lead({ phone: '+15550000198', first: 'PickedEarly', source: 'CORE-G-27', ageMin: 3, status: 'open', score: 0, tier: null });
  const holderId = (await pool.query(`SELECT id FROM users ORDER BY id LIMIT 1`)).rows[0].id;
  await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [pickedEarly, holderId]);
  const withEarly = await listQueue({ limit: 200 });
  check('a lead held before it answered is in the queue', withEarly.leads.some((l) => l.id === pickedEarly), true);
  check('as working', withEarly.leads.find((l) => l.id === pickedEarly)?.tag?.kind, 'working');
  await pool.query(`UPDATE leads SET assigned_to = NULL, assigned_at = NULL WHERE id = $1`, [pickedEarly]);
  check('and leaves once let go', (await listQueue({ limit: 200 })).leads.some((l) => l.id === pickedEarly), false);

  // "No" on question 1, through the real flow - docs/FLOWS.md.
  const offersOnly = await lead({ phone: '+15550000196', first: 'OffersOnly', source: 'CORE-G-27', ageMin: 4, status: null, score: 0, tier: null });
  await startFlow(offersOnly, ['2', '1']);
  const wantsRep = await lead({ phone: '+15550000195', first: 'WantsRep', source: 'CORE-G-27', ageMin: 4, status: null, score: 0, tier: null });
  await startFlow(wantsRep, ['2', 'learn more']);
  const finished = await lead({ phone: '+15550000194', first: 'Finished', source: 'CORE-G-27', ageMin: 4, status: null, score: 0, tier: null });
  await startFlow(finished, ['1', '2', '3']);
  const wantsNothing = await lead({ phone: '+15550000193', first: 'WantsNothing', source: 'CORE-G-27', ageMin: 4, status: null, score: 0, tier: null });
  await startFlow(wantsNothing, ['no', 'no']);
  const afterNo = await listQueue({ limit: 200 });
  const row = (id: number) => afterNo.leads.find((l) => l.id === id);
  check('a lead who asked for offers only is not in the queue: no call to make', row(offersOnly), undefined);
  check('nor is one who said no to the offers and to a rep: they asked for nothing', row(wantsNothing), undefined);
  check('one who asked to hear from a rep is, at its own low score', [row(wantsRep)?.score, row(wantsRep)?.tier], [10, 'LOW']);
  check('tagged, so an agent sees why it is there', row(wantsRep)?.tag, { kind: 'wants_call' });
  check('a row carries its answers, as many as the lead gave', row(wantsRep)?.answers, [
    { key: 'q1', heading: 'Requested info', label: 'No' },
    { key: 'q1-a', heading: 'Offers', label: 'Learn more' },
  ]);
  check('three for a lead who finished', row(finished)?.answers.map((a) => a.label), ['Yes', 'No', 'Order online']);
  check('"Order online" is WARM: called, after the HOT ones', [row(finished)?.score, row(finished)?.tier], [55, 'WARM']);
  await pool.query(`UPDATE leads SET has_unread_inbound = true WHERE id = $1`, [offersOnly]);
  check('an offers lead who texts us is still shown to a person', (await listQueue({ limit: 200 })).leads.find((l) => l.id === offersOnly)?.tag, { kind: 'inbound_reply' });
  await pool.query(`UPDATE leads SET has_unread_inbound = false WHERE id = $1`, [offersOnly]);

  // A pending callback names whose it is - 2026-09-29.
  const promised = await lead({ phone: '+15550000197', first: 'Promised', source: 'CORE-G-27', ageMin: 30, status: 'completed', score: 50, tier: 'WARM' });
  await pool.query(
    `INSERT INTO callbacks (lead_id, agent_id, scheduled_at) VALUES ($1, $2, now() + interval '2 hours'), ($1, $2, now() + interval '1 hour')`,
    [promised, holderId]
  );
  const promisedTag = (await listQueue({ limit: 200 })).leads.find((l) => l.id === promised)?.tag;
  check('a pending callback shows whose it is', promisedTag?.kind === 'callback' && promisedTag.agentId === holderId, true);
  check('and the soonest one', promisedTag?.at && Math.round((Date.parse(promisedTag.at) - Date.now()) / 60_000), 60);
  await pool.query(`UPDATE callbacks SET done_at = now() WHERE lead_id = $1`, [promised]);
  check('once done, nothing to say', (await listQueue({ limit: 200 })).leads.find((l) => l.id === promised)?.tag, null);
  check('as an inbound reply', withWrote.leads.find((l) => l.id === wrote)?.tag, { kind: 'inbound_reply' });

  // A "yes" on the robot's call that nobody took - T22, AUTO-CALLS.md. Through
  // the real writes: the robot's call (`startAutomatedCall`), nobody taking it
  // (`missTransfer`), an agent's call (`startCall`), an outcome
  // (`setDisposition`). The robot calls only leads who never replied: no score.
  // Every robot call is Seri's since B54: her switch on for antibiotics, which a fresh database has off (039).
  await callsOnFor(pool);
  const robotCall = async (leadId: number, minutesAgo: number, result: 'transfer_missed' | 'voicemail_left') => {
    const started = await startRobotCall(leadId);
    if (!started.ok) throw new Error(`the robot's call was refused: ${started.reason}`);
    if (result === 'transfer_missed') await missTransfer(started.callId);
    else await pool.query(`UPDATE calls SET script_result = $2 WHERE id = $1`, [started.callId, result]);
    await pool.query(`UPDATE calls SET created_at = now() - ($2 || ' minutes')::interval WHERE id = $1`, [started.callId, String(minutesAgo)]);
  };
  const before = (await listQueue()).total;
  const silentLead = (phone: string, first: string) =>
    lead({ phone, first, source: 'CORE-G-27', ageMin: 180, status: 'open', score: 0, tier: null });
  const yesCalled = await silentLead('+15550000301', 'YesCalled');
  const yesClosed = await silentLead('+15550000302', 'YesClosed');
  const yesTexted = await silentLead('+15550000303', 'YesTexted');
  const voicemail = await silentLead('+15550000304', 'Voicemail');
  await robotCall(yesCalled, 30, 'transfer_missed');
  await robotCall(yesClosed, 20, 'transfer_missed');
  await robotCall(yesTexted, 10, 'transfer_missed');
  await robotCall(voicemail, 25, 'voicemail_left');

  const queueNow = async () => (await listQueue({ limit: 200 })).leads;
  const at = (rows: { id: number }[], id: number) => rows.findIndex((l) => l.id === id);
  let rows = await queueNow();
  check('a "yes" nobody took is first - before every HOT lead - the longest waiting on top',
    rows.slice(0, 4).map((l) => l.firstName), ['YesCalled', 'YesClosed', 'YesTexted', 'Hot']);
  check('with no score, tagged Wants a call', [rows[0].score, rows[0].tag], [0, { kind: 'wants_call' }]);
  check('the lead card says so too', (await getLeadDetail(yesCalled))?.flags.missedYes, true);
  check('a robot call that ended any other way puts nobody in the queue', at(rows, voicemail), -1);
  check('nor raises the card\'s flag', (await getLeadDetail(voicemail))?.flags.missedYes, false);
  const withYes = await listQueue();
  check('counted in the total, under no tier', [withYes.total, withYes.counts.all, withYes.counts.HOT], [before + 3, before + 3, 2]);

  // What does not get back to them.
  await pool.query(
    `INSERT INTO messages (lead_id, direction, body, delivery_status) VALUES ($1, 'outbound', 'eDrugstore: the link', 'sent')`,
    [yesTexted]
  );
  await pool.query(
    `INSERT INTO messages (lead_id, direction, body, sent_by, delivery_status) VALUES ($1, 'outbound', 'hi', $2, 'failed')`,
    [yesTexted, michael]
  );
  check('an automated text, or an agent\'s EZ Texting refused, has not got back to them',
    (await getLeadDetail(yesTexted))?.flags.missedYes, true);
  await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [yesCalled, michael]);
  rows = await queueNow();
  check('picked up: Working, and still first - holding it is not calling them',
    [at(rows, yesCalled), rows[0].tag?.kind, (await getLeadDetail(yesCalled))?.flags.missedYes], [0, 'working', true]);

  // What does - each on its own lead.
  const placed = await startCall({ callSid: 'CA-T22-1', leadId: yesCalled, agentId: michael });
  check('the agent\'s call is placed', placed.ok, true);
  rows = await queueNow();
  check('called: no longer first - still in, as Michael holds it, in its own place', [at(rows, yesCalled) > 0, rows[at(rows, yesCalled)]?.tag?.kind, (await getLeadDetail(yesCalled))?.flags.missedYes], [true, 'working', false]);
  await pool.query(`UPDATE leads SET assigned_to = NULL, assigned_at = NULL WHERE id = $1`, [yesCalled]);
  check('and once let go, out of the queue - it never replied', at(await queueNow(), yesCalled), -1);

  await pool.query(
    `INSERT INTO messages (lead_id, direction, body, sent_by, delivery_status) VALUES ($1, 'outbound', 'Sorry we missed you', $2, 'sent')`,
    [yesTexted, michael]
  );
  check('an agent\'s text: out of the queue, the flag gone', [at(await queueNow(), yesTexted), (await getLeadDetail(yesTexted))?.flags.missedYes], [-1, false]);

  check('the outcome is saved', (await setDisposition(yesClosed, michael, 'closed', 'not_interested')).ok, true);
  check('an outcome: out of the queue, the flag gone', [at(await queueNow(), yesClosed), (await getLeadDetail(yesClosed))?.flags.missedYes], [-1, false]);
  check('the queue is as it was before the robot\'s calls', (await listQueue()).total, before);

  // A call back Seri booked - A16, AI-AGENT.md section 4. Booked as
  // /auto/ai-after books it (`keepCallResult`), taken as an agent picks the
  // lead up (`claimLead`). The robot calls only leads who never replied: no score.
  console.log('\nSeri\'s call backs (A16)');
  const seriBook = async (leadId: number, minutesFromNow: number) => {
    const started = await startRobotCall(leadId);
    if (!started.ok) throw new Error(`the robot's call was refused: ${started.reason}`);
    const at = new Date(Date.now() + minutesFromNow * 60_000);
    await keepCallResult({ callId: started.callId, result: 'callback_booked', blockNumber: false, callback: { at, note: 'Wants to order', timeZone: 'America/New_York' } });
    return at;
  };
  const seriLead = await silentLead('+15550000311', 'SeriBooked');
  await seriBook(seriLead, 30);
  check('booked, not yet due: not pushed up - not in the queue at all, it never replied', at(await queueNow(), seriLead), -1);
  await pool.query(`UPDATE callbacks SET scheduled_at = now() - interval '1 minute' WHERE lead_id = $1`, [seriLead]);
  const dueAt = (await pool.query(`SELECT scheduled_at FROM callbacks WHERE lead_id = $1`, [seriLead])).rows[0].scheduled_at.toISOString();
  rows = await queueNow();
  check('due: in, and first - before every HOT lead - with no score', [rows[0].firstName, rows[0].score, rows[1].firstName], ['SeriBooked', 0, 'Hot']);
  check('tagged as a callback, nobody\'s yet, due', rows[0].tag, { kind: 'callback', at: dueAt, due: true });

  const late = await silentLead('+15550000312', 'SeriLate');
  await seriBook(late, -45);
  const yesNow = await silentLead('+15550000313', 'YesNow');
  await robotCall(yesNow, 10, 'transfer_missed');
  rows = await queueNow();
  check('overdue: stays at the top - the longest waiting first, beside a missed "yes"',
    rows.slice(0, 4).map((l) => l.firstName), ['SeriLate', 'YesNow', 'SeriBooked', 'Hot']);

  check('the first agent to pick the lead up takes it', (await claimLead(seriLead, michael)).ok, true);
  check('the call back is theirs now', (await pool.query(`SELECT agent_id FROM callbacks WHERE lead_id = $1`, [seriLead])).rows[0].agent_id, michael);
  check(
    'recorded, by them, in the same statement',
    (await pool.query(`SELECT actor_id, subject_user_id, detail->>'callbackId' IS NOT NULL AS named FROM activity_log WHERE action = 'callback.taken' AND lead_id = $1`, [seriLead])).rows,
    [{ actor_id: michael, subject_user_id: michael, named: true }]
  );
  check('on their My Callbacks, overdue', (await listCallbacks({ agentId: michael, when: 'overdue' })).callbacks.map((c) => [c.leadId, c.reason, c.note]),
    [[seriLead, 'ai_booked', 'Wants to order']]);
  rows = await queueNow();
  check('picked up: Working, and still among the first - holding it is not calling them', [rows[at(rows, seriLead)]?.tag?.kind, at(rows, seriLead) < 3], ['working', true]);
  check('put back: still due - now named as theirs, bold, at the top', (await releaseLead(seriLead, michael, false)).ok, true);
  rows = await queueNow();
  check('the row', rows[at(rows, seriLead)]?.tag, { kind: 'callback', agentId: michael, agentName: 'Michael', at: dueAt, due: true });

  const { rows: ana } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ('ana-a16@example.com', 'x', 'Ana', 'agent') RETURNING id`
  );
  await claimLead(seriLead, ana[0].id);
  check('another agent picking it up later: the call back stays the first one\'s, taken once',
    [(await pool.query(`SELECT agent_id FROM callbacks WHERE lead_id = $1`, [seriLead])).rows[0].agent_id,
     (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'callback.taken' AND lead_id = $1`, [seriLead])).rows[0].n],
    [michael, 1]);

  check('the outcome is saved', (await setDisposition(late, michael, 'closed', 'not_interested')).ok, true);
  check('an outcome finishes it: out of the queue', at(await queueNow(), late), -1);

  // A deactivated agent's call back - review D2, Jeel 2026-11-23: nobody's,
  // as one Seri booked that nobody took; nothing rewritten when they go.
  console.log('\na deactivated agent\'s call back (D2)');
  const { rows: leaving } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ('leaving-d2@example.com', 'x', 'Leaving', 'agent') RETURNING id`
  );
  const leaver = leaving[0].id as number;
  const owed = await lead({ phone: '+15550000321', first: 'Owed', source: 'CORE-G-27', ageMin: 300, status: 'completed', q1: '1', q2: '1', q3: '1', score: 20, tier: 'LOW' });
  check('booked by its agent', (await createCallback(owed, leaver, new Date(Date.now() - 10 * 60_000))).ok, true);
  const owedAt = (await pool.query(`SELECT scheduled_at FROM callbacks WHERE lead_id = $1`, [owed])).rows[0].scheduled_at.toISOString();
  rows = await queueNow();
  check('their own, due: named, not pushed up - theirs to make', [rows[at(rows, owed)]?.tag, at(rows, owed) > at(rows, hot)],
    [{ kind: 'callback', agentId: leaver, agentName: 'Leaving', at: owedAt }, true]);

  await pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [leaver]);
  rows = await queueNow();
  check('deactivated: nobody\'s - no name, bold, ahead of every HOT lead', [rows[at(rows, owed)]?.tag, at(rows, owed) < at(rows, hot)],
    [{ kind: 'callback', at: owedAt, due: true }, true]);
  check('nothing rewritten: the row still says whose it was',
    (await pool.query(`SELECT agent_id FROM callbacks WHERE lead_id = $1`, [owed])).rows[0].agent_id, leaver);

  await pool.query(`UPDATE users SET is_active = true WHERE id = $1`, [leaver]);
  rows = await queueNow();
  check('reactivated: theirs again', rows[at(rows, owed)]?.tag, { kind: 'callback', agentId: leaver, agentName: 'Leaving', at: owedAt });
  await pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [leaver]);

  check('the first agent to pick the lead up takes it', (await claimLead(owed, michael)).ok, true);
  check('the call back is theirs now', (await pool.query(`SELECT agent_id FROM callbacks WHERE lead_id = $1`, [owed])).rows[0].agent_id, michael);
  check(
    'recorded, by them, with whose it was',
    (await pool.query(
      `SELECT actor_id, subject_user_id, (detail->>'from')::int AS from_agent FROM activity_log WHERE action = 'callback.taken' AND lead_id = $1`,
      [owed]
    )).rows,
    [{ actor_id: michael, subject_user_id: michael, from_agent: leaver }]
  );
  check('on their My Callbacks', (await listCallbacks({ agentId: michael, when: 'overdue' })).callbacks.some((c) => c.leadId === owed), true);
  check('put back: theirs, named - an active agent\'s, so not pushed up', (await releaseLead(owed, michael, false)).ok, true);
  rows = await queueNow();
  check('the row', rows[at(rows, owed)]?.tag, { kind: 'callback', agentId: michael, agentName: 'Michael', at: owedAt });

  // Tier first, then newest, after the promised calls - B01, Jeel 2026-11-27
  // (QUEUE.md, "The order"). Score first kept a HOT 90 that had waited five
  // days above a HOT 85 that arrived two minutes ago.
  console.log('\norder: tier first, then newest (B01)');
  const tiered = (phone: string, first: string, ageMin: number, score: number, tier: ConversationRow['tier'], at?: Date) =>
    lead({ phone, first, source: 'CORE-G-27', ageMin, status: 'completed', q1: '1', q2: '1', q3: '1', score, tier, at });
  const oldNinety = await tiered('+15550000401', 'OldNinety', 5 * 1440, 90, 'HOT');
  const newEightyFive = await tiered('+15550000402', 'NewEightyFive', 2, 85, 'HOT');
  const newWarm = await tiered('+15550000403', 'NewWarm', 1, 74, 'WARM');
  const newLow = await tiered('+15550000404', 'NewLow', 1, 44, 'LOW');
  // Received at the same moment - the database's, ten hours ago.
  const twinsAt: Date = (await pool.query(`SELECT now() - interval '600 minutes' AS at`)).rows[0].at;
  const twinA = await tiered('+15550000405', 'TwinA', 600, 50, 'WARM', twinsAt);
  const twinB = await tiered('+15550000406', 'TwinB', 600, 50, 'WARM', twinsAt);
  // Texted us without answering anything: in the queue, with no tier - the newest lead of all.
  const untiered = await lead({ phone: '+15550000407', first: 'Untiered', source: 'CORE-G-27', ageMin: 0, status: 'expired', score: 0, tier: null, unread: true });
  const yesB01 = await silentLead('+15550000408', 'YesB01');
  await robotCall(yesB01, 1, 'transfer_missed');
  rows = await queueNow();
  const ours = [oldNinety, newEightyFive, newWarm, newLow, twinA, twinB, untiered, yesB01];
  check('the order of these, among the rest',
    rows.filter((l) => ours.includes(l.id)).map((l) => l.firstName),
    ['YesB01', 'NewEightyFive', 'OldNinety', 'NewWarm', 'TwinB', 'TwinA', 'NewLow', 'Untiered']);
  check('a HOT 85 from two minutes ago above a HOT 90 from five days ago', at(rows, newEightyFive) < at(rows, oldNinety), true);
  const rank: Record<string, number> = { HOT: 1, WARM: 2, LOW: 3 };
  const withTier = rows.filter((l) => l.tier !== null);
  check('across the whole queue: every HOT above every WARM, every WARM above every LOW, however new',
    withTier.every((l, i) => i === 0 || rank[withTier[i - 1].tier!] <= rank[l.tier!]), true);
  check('and inside each tier, the newest first',
    withTier.every((l, i) => i === 0 || withTier[i - 1].tier !== l.tier || Date.parse(withTier[i - 1].receivedAt!) >= Date.parse(l.receivedAt!)), true);
  check('a lead with no tier after every LOW, though it is the newest of all',
    at(rows, untiered) > Math.max(...rows.map((l, i) => (l.tier === 'LOW' ? i : -1))), true);
  check('a missed "yes" and a due call back of Seri\'s still come first',
    [at(rows, yesB01) < at(rows, newEightyFive), at(rows, seriLead) >= 0 && at(rows, seriLead) < at(rows, newEightyFive)], [true, true]);
  check('two identical rows: the higher id first, so they never swap', at(rows, twinB) + 1, at(rows, twinA));

  // "Received" is the newest arrival that made the person new - B11, decision 3
  // (BUCKETS.md). Someone who comes back counts as new that day; a re-delivery
  // to someone mid-flow does not; a lead the old poller took in while 028 was
  // deploying has no arrival, and reads when we saved it.
  console.log('\n"Received" and "Source" from the newest arrival (B11)');
  const minutesAgo = async (iso: string | null) =>
    Math.round(((await pool.query(`SELECT now() AS t`)).rows[0].t.getTime() - Date.parse(iso!)) / 60_000);
  const back = await tiered('+15550000411', 'Back', 90 * 1440, 60, 'WARM');
  await seedArrival(pool, back, {
    result: 'started', at: { ago: '3 minutes' }, source: 'WebInterface',
    conversation: { status: 'completed', step: 1, q1: '1', q2: '1', q3: '1', score: 60, tier: 'WARM' },
  });
  const redelivered = await tiered('+15550000412', 'Redelivered', 3 * 1440, 60, 'WARM');
  await seedArrival(pool, redelivered, { result: 'mid_flow', at: { ago: '1 minute' }, source: 'WebInterface' });
  const { leadId: gap } = await seedLead(pool, {
    phone: '+15550000413', firstName: 'Gap', source: 'CORE-G-27', received: { ago: '2 days' },
    conversation: { status: 'completed', step: 1, q1: '1', q2: '1', q3: '1', score: 60, tier: 'WARM' }, arrival: false,
  });
  rows = await queueNow();
  const rowOf = (id: number) => rows.find((l) => l.id === id)!;
  check('back for a new arrival: received three minutes ago, from its source this time',
    [await minutesAgo(rowOf(back).receivedAt), rowOf(back).source], [3, 'WebInterface']);
  check('and sorted as new: above a WARM lead from ten hours ago', at(rows, back) < at(rows, twinB), true);
  check('re-delivered mid-flow: still received three days ago, from its first source',
    [await minutesAgo(rowOf(redelivered).receivedAt), rowOf(redelivered).source], [3 * 1440, 'CORE-G-27']);
  check('and sorted as three days old: below the WARM lead from ten hours ago', at(rows, redelivered) > at(rows, twinA), true);
  check('no arrival: received when its row was made, with no source',
    [await minutesAgo(rowOf(gap).receivedAt), rowOf(gap).source], [2 * 1440, null]);

  const ids = async (query: { source?: string[]; since?: Date }) => (await listQueue({ limit: 200, ...query })).leads.map((l) => l.id);
  const ours11 = (list: number[]) => [back, redelivered, gap].filter((id) => list.includes(id));
  check('the source filter reads the newest arrival: WebInterface', ours11(await ids({ source: ['WebInterface'] })), [back]);
  check('the source filter: its first source still finds the re-delivered one', ours11(await ids({ source: ['CORE-G-27'] })), [redelivered]);
  check('the dropdown offers the new source', (await listQueue()).sources.includes('WebInterface'), true);
  const daysAgo = async (days: number) => (await pool.query(`SELECT now() - make_interval(days => $1) - interval '1 hour' AS t`, [days])).rows[0].t;
  check('the last day: only the one back, not the re-delivery a minute ago', ours11(await ids({ since: await daysAgo(0) })), [back]);
  check('the last two days and an hour: the one with no arrival too', ours11(await ids({ since: await daysAgo(2) })), [back, gap]);
  check('the last three days and an hour: all three', ours11(await ids({ since: await daysAgo(3) })), [back, redelivered, gap]);

  // Closed, then back for a new bucket - in the queue by the new conversation's
  // rules, like a new lead (B19, decisions 4 and 5).
  console.log('\nclosed, then back for a new conversation (B19)');
  {
    const inQueue = async (id: number) => (await queueNow()).some((l) => l.id === id);
    const sold = await tiered('+15550000421', 'SoldBack', 5 * 1440, 90, 'HOT');
    await setDisposition(sold, michael, 'closed', 'sold');
    check('closed as sold: out of the queue', await inQueue(sold), false);
    await seedArrival(pool, sold, {
      result: 'started', at: { ago: '3 minutes' }, source: 'API',
      conversation: { status: 'completed', step: 1, q1: '1', q2: '1', q3: '1', score: 80, tier: 'HOT' },
    });
    check('back, its new questions answered HOT: in the queue, as a new lead', await inQueue(sold), true);
    check('by the new conversation: HOT, 80', (await queueNow()).filter((l) => l.id === sold).map((l) => [l.tier, l.score]), [['HOT', 80]]);
    await setDisposition(sold, michael, 'closed', 'not_interested');
    check('closed in the newest: out, as today', await inQueue(sold), false);

    const partway = await tiered('+15550000422', 'PartwayBack', 5 * 1440, 60, 'WARM');
    await setDisposition(partway, michael, 'closed', 'not_interested');
    await seedArrival(pool, partway, { result: 'started', at: { ago: '2 minutes' }, source: 'API', conversation: { status: 'open', step: 20, q1: '1', score: 20 } });
    check('back, partway through the new questions: not in the queue - as any lead partway', await inQueue(partway), false);
    check('and not Closed on its card', (await getLeadDetail(partway))?.closed ?? null, null);

    // The old code's outcome, saved without its conversation while 025 deployed.
    const oldCode = await tiered('+15550000423', 'OldCodeBack', 5 * 1440, 90, 'HOT');
    await pool.query(`INSERT INTO dispositions (lead_id, agent_id, value, created_at) VALUES ($1, $2, 'closed', now() - interval '1 day')`, [oldCode, michael]);
    check('closed by the old code, no conversation saved: out', await inQueue(oldCode), false);
    await seedArrival(pool, oldCode, {
      result: 'started', at: { ago: '1 minute' }, source: 'API',
      conversation: { status: 'completed', step: 1, q1: '1', q2: '1', q3: '1', score: 85, tier: 'HOT' },
    });
    check('a new conversation begun after it: in the queue', await inQueue(oldCode), true);
  }

  // Each lead's bucket, and the filter (B27).
  console.log('\nthe Bucket column and filter (B27)');
  {
    check('one bucket: every row antibiotics\', and the list holds it alone',
      [[...new Set((await queueNow()).map((l) => l.bucket.key))], (await listQueue()).buckets.map((b) => b.key)], [['antibiotics'], ['antibiotics']]);
    const weightloss = await seedBucket(pool, { key: 'weightloss', name: 'Weight loss' });
    const done = { status: 'completed' as const, step: 1, q1: '1', q2: '1', q3: '1', score: 80, tier: 'HOT' as const };
    const { leadId: wendy } = await seedLead(pool, { phone: '+15550000431', firstName: 'Wendy', source: 'API', bucket: weightloss.bucketId, conversation: done });
    const { leadId: wes } = await seedLead(pool, { phone: '+15550000432', firstName: 'Wes', source: 'CORE-G-31', bucket: weightloss.bucketId, conversation: { ...done, tier: 'LOW', score: 30 } });
    // Back for weight loss after antibiotics: the newest conversation's bucket.
    const switched = await tiered('+15550000433', 'Switched', 3 * 1440, 70, 'WARM');
    await seedArrival(pool, switched, { result: 'started', at: { ago: '2 minutes' }, source: 'API', bucket: weightloss.bucketId, conversation: done });

    const all = await listQueue({ limit: 500 });
    const bucketOf = (id: number) => all.leads.find((l) => l.id === id)?.bucket;
    check('a lead\'s bucket is its newest conversation\'s, with its name', [bucketOf(wendy), bucketOf(switched)], [
      { key: 'weightloss', name: 'Weight loss' },
      { key: 'weightloss', name: 'Weight loss' },
    ]);
    check('the rest: antibiotics', bucketOf(oldNinety), { key: 'antibiotics', name: 'Antibiotics' });
    const inWeightloss = all.leads.filter((l) => l.bucket.key === 'weightloss').length;
    check('every bucket listed, in the order made, each counted', all.buckets, [
      { key: 'antibiotics', name: 'Antibiotics', n: all.total - inWeightloss },
      { key: 'weightloss', name: 'Weight loss', n: 3 },
    ]);
    check('the filter keeps that bucket\'s leads alone', (await listQueue({ bucket: ['weightloss'], limit: 500 })).leads.map((l) => l.id).sort((a, b) => a - b),
      [wendy, wes, switched].sort((a, b) => a - b));
    const filtered = await listQueue({ bucket: ['weightloss'], limit: 500 });
    check('with it, the tier pills and the total count that bucket', [filtered.counts, filtered.total], [{ all: 3, HOT: 2, LOW: 1 }, 3]);
    check('and the bucket list still counts every bucket - its own filter ignored', filtered.buckets.map((b) => b.n), all.buckets.map((b) => b.n));
    check('the sources offered are that bucket\'s', filtered.sources, ['API', 'CORE-G-31']);
    const hotOnly = await listQueue({ tier: ['HOT'], limit: 500 });
    check('the bucket counts follow the other filters: Hot only', hotOnly.buckets.find((b) => b.key === 'weightloss')?.n, 2);
    check('both buckets at once: everyone', (await listQueue({ bucket: ['antibiotics', 'weightloss'], limit: 500 })).total, all.total);
    check('the keys the filter takes, for the route\'s check', await bucketKeys(), ['antibiotics', 'weightloss']);
  }

  // Held for a second bucket - in the queue as Needs review · 2 buckets until an
  // agent picks them up (B28, decision 1). Taken in by the poller's own
  // transaction (`takeIn`, B23), so the queue reads what intake writes.
  console.log('\nNeeds review · 2 buckets (B28)');
  {
    const weightloss = (await bucketByKey(pool, 'weightloss')) as number;
    const contact = (phone: string) => ({
      phone, firstName: null, lastName: null, email: null, source: 'API', createdAt: new Date().toISOString(), optOut: false,
    });
    const rowFor = async (id: number) => (await listQueue({ limit: 500 })).leads.find((l) => l.id === id) ?? null;
    const partwayLead = (phone: string, first: string) =>
      lead({ phone, first, source: 'CORE-G-27', ageMin: 1440, status: 'open', q1: '1', score: 20, tier: 'LOW' });

    // Partway through antibiotics' questions, then sent to weight loss.
    const twin = await partwayLead('+15550000441', 'TwoBuckets');
    check('partway through the questions: not in the queue', await rowFor(twin), null);
    const taken = await takeIn(contact('+15550000441'), weightloss);
    check('sent to a second bucket meanwhile: held', taken.taken && taken.result, 'held');
    const heldRow = await rowFor(twin);
    check('in the queue, tagged Needs review · 2 buckets, under its current bucket', [heldRow?.tag, heldRow?.bucket.key], [{ kind: 'two_buckets' }, 'antibiotics']);
    check('received now - a held arrival makes the person new (decision 3)', await minutesAgo(heldRow?.receivedAt ?? null), 0);
    const tagged = async () => (await listQueue({ limit: 500 })).leads.filter((l) => l.tag?.kind === 'two_buckets').map((l) => l.id);
    check('the one row so tagged - every other arrival was started, mid-flow or blocked', await tagged(), [twin]);

    await claimLead(twin, michael);
    check('picked up: Working - Michael', (await rowFor(twin))?.tag, { kind: 'working', agentId: michael, agentName: 'Michael' });
    await releaseLead(twin, michael, false);
    check('let go with nothing done: picked up since it arrived, so not tagged - and partway, so out of the queue', await rowFor(twin), null);

    // An agent held them as they arrived: that pick-up was the first bucket's.
    const busy = await tiered('+15550000442', 'BusyTwo', 60, 80, 'HOT');
    await claimLead(busy, michael);
    const busyTaken = await takeIn(contact('+15550000442'), weightloss);
    check('picked up, then sent to a second bucket: held', busyTaken.taken && busyTaken.result, 'held');
    check('while held by the agent: Working - Michael', (await rowFor(busy))?.tag?.kind, 'working');
    await releaseLead(busy, michael, false);
    check('let go: Needs review · 2 buckets - picked up before it arrived, never since', (await rowFor(busy))?.tag, { kind: 'two_buckets' });
    await claimLead(busy, michael);
    await releaseLead(busy, michael, false);
    check('picked up again and let go: still in the queue for its finished questions, not tagged', [(await rowFor(busy))?.id, (await rowFor(busy))?.tag], [busy, null]);

    // Held, then STOP: an opt-out is absolute.
    const stopped = await partwayLead('+15550000443', 'StoppedTwo');
    await takeIn(contact('+15550000443'), weightloss);
    check('held: in the queue', (await rowFor(stopped))?.tag, { kind: 'two_buckets' });
    await claimLead(twin, michael);
    check('someone else picked up meanwhile: still tagged - only their own pick-up clears it', (await rowFor(stopped))?.tag, { kind: 'two_buckets' });
    await releaseLead(twin, michael, false);
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ('+15550000443', 'sms_stop')`);
    check('then on the DNC list: out, held or not', await rowFor(stopped), null);
  }

  console.log('\na list call\'s missed transfer puts nobody in the queue (C05)');
  {
    const queueNow = async () => {
      const q = await listQueue();
      return { total: q.total, counts: q.counts, leads: q.leads.map((l) => [l.id, l.tag]) };
    };
    const before = await queueNow();
    // A "1" nobody took, and one taken - each as a lead's would put them first.
    await seedListCallBeside(pool, michael, { outcome: 'answered', scriptResult: 'transfer_missed', startedAt: { ago: '5 minutes' } });
    await seedListCallBeside(pool, michael, { agentId: michael, outcome: 'answered', scriptResult: 'transferred', startedAt: { ago: '4 minutes' } });
    check('the queue as it was: nobody added, no tag changed', await queueNow(), before);
  }

  console.log('\nsomeone who rang us, made a lead - called_in (E03)');
  {
    const page = async () => (await listQueue({ limit: 500 })).leads;
    const hot = await lead({ phone: '+15550000901', first: 'HotE03', source: 'API', ageMin: 1, status: 'completed', q1: '1', q2: '1', q3: '1', score: 95, tier: 'HOT' });
    const caller = await lead({ phone: '+15550000902', first: 'CalledInE03', source: 'called_in', ageMin: 3, status: 'called_in', score: 0, tier: null });
    let rows = await page();
    check('in the queue with no score - asked for us by calling', at(rows, caller) >= 0, true);
    check('answered or not yet rung: no tier, so after every tiered lead', at(rows, caller) > at(rows, hot), true);

    // They rang, and nobody answered: a missed call, as a ring to everyone free leaves it.
    await pool.query(
      `INSERT INTO calls (lead_id, agent_id, twilio_call_sid, direction, outcome, duration_sec, started_at, ended_at, created_at)
       VALUES ($1, NULL, 'IN-E03', 'inbound', 'missed', 0, now() - interval '2 minutes', now() - interval '2 minutes', now() - interval '2 minutes')`,
      [caller]
    );
    rows = await page();
    const row = rows.find((l) => l.id === caller);
    check('missed: first, with the promised calls - above a HOT lead', at(rows, caller) < at(rows, hot), true);
    check('tagged Missed call, as any missed call', row?.tag?.kind, 'missed_call');

    // An agent calls them back: nobody waiting on us now - back to its place, still in.
    await pool.query(
      `INSERT INTO calls (lead_id, agent_id, twilio_call_sid, direction, outcome, duration_sec, started_at, ended_at)
       VALUES ($1, $2, 'CA-E03', 'outbound', 'no_answer', 0, now(), now())`,
      [caller, michael]
    );
    rows = await page();
    check('called back: back after the tiered leads, still in', [at(rows, caller) > at(rows, hot), at(rows, caller) >= 0], [true, true]);

    // Closed: out, as any closed lead with nothing standing on its own.
    await pool.query(`UPDATE leads SET assigned_to = NULL WHERE id = $1`, [caller]);
    await pool.query(
      `INSERT INTO dispositions (lead_id, agent_id, value, reason, conversation_id)
       VALUES ($1, $2, 'closed', 'not_interested', (SELECT id FROM conversations WHERE lead_id = $1 ORDER BY id DESC LIMIT 1))`,
      [caller, michael]
    );
    check('closed: out', at(await page(), caller), -1);
  }

  console.log('\na call to us nobody took: every lead first; a time given to Seri (F16)');
  {
    const page = async () => (await listQueue({ limit: 500 })).leads;
    const where = (rows: { id: number }[], id: number) => rows.findIndex((l) => l.id === id);
    const tagOf = (rows: { id: number; tag: unknown }[], id: number) => rows.find((l) => l.id === id)?.tag;
    const missedCall = async (leadId: number, sid: string, minutesAgo: number, seri = false) =>
      (
        await pool.query(
          `INSERT INTO calls (lead_id, twilio_call_sid, direction, outcome, duration_sec, started_at, ended_at, created_at, seri_ready_at)
           VALUES ($1, $2, 'inbound', 'missed', 0, now() - $3::interval, now() - $3::interval, now() - $3::interval,
                   CASE WHEN $4 THEN now() - $3::interval END)
           RETURNING id`,
          [leadId, sid, `${minutesAgo} minutes`, seri]
        )
      ).rows[0].id as number;
    const hotF16 = await lead({ phone: '+15550000951', first: 'HotF16', source: 'API', ageMin: 1, status: 'completed', q1: '1', q2: '1', q3: '1', score: 97, tier: 'HOT' });
    const sms = await lead({ phone: '+15550000952', first: 'SmsF16', source: 'API', ageMin: 300, status: 'completed', q1: '2', q2: '2', q3: '2', score: 20, tier: 'LOW' });
    let rows = await page();
    check('an SMS lead, LOW: after the HOT lead, as its tier says', where(rows, sms) > where(rows, hotF16), true);

    await missedCall(sms, 'IN-F16-SMS', 4);
    rows = await page();
    check('its call nobody took, Seri unable: first - above the HOT lead - Missed call', [where(rows, sms) < where(rows, hotF16), tagOf(rows, sms)], [
      true,
      { kind: 'missed_call' },
    ]);
    await pool.query(
      `INSERT INTO calls (lead_id, agent_id, twilio_call_sid, direction, outcome, duration_sec, started_at, ended_at)
       VALUES ($1, $2, 'CA-F16-SMS', 'outbound', 'no_answer', 0, now(), now())`,
      [sms, michael]
    );
    rows = await page();
    check('got back to - an agent called: neither first nor tagged', [where(rows, sms) > where(rows, hotF16), tagOf(rows, sms) ?? null], [true, null]);

    // They rang, nobody took it, and they gave Seri a time - booked as her session books it (F15).
    const ana = await silentLead('+15550000953', 'AnaF16');
    const seriCall = await missedCall(ana, 'IN-F16-SERI', 2, true);
    const wanted = new Date(Date.now() + 2 * 3_600_000);
    await bookAiCallback(pool, { leadId: ana, callId: seriCall, at: wanted, note: 'Called us; nobody was free - wants a call back.', timeZone: 'America/Phoenix' });
    rows = await page();
    check('her call back: in, though it never replied', where(rows, ana) >= 0, true);
    check('tagged Wants a call, with the time they gave', tagOf(rows, ana), { kind: 'wants_call', at: wanted.toISOString() });
    check('not first until its time: after the HOT lead', where(rows, ana) > where(rows, hotF16), true);

    await pool.query(`UPDATE callbacks SET scheduled_at = now() - interval '1 minute' WHERE lead_id = $1`, [ana]);
    const dueAt = (await pool.query(`SELECT scheduled_at FROM callbacks WHERE lead_id = $1`, [ana])).rows[0].scheduled_at.toISOString();
    rows = await page();
    check('at its time: first, bold', [where(rows, ana) < where(rows, hotF16), tagOf(rows, ana)], [true, { kind: 'wants_call', at: dueAt, due: true }]);

    // Before its time again, and a later call she did not answer: first again, from then.
    await pool.query(`UPDATE callbacks SET scheduled_at = now() + interval '3 hours' WHERE lead_id = $1`, [ana]);
    await missedCall(ana, 'IN-F16-LATER', 1);
    rows = await page();
    check('a later missed call Seri did not answer: first again', where(rows, ana) < where(rows, hotF16), true);
    check('still Wants a call - the time stands', (tagOf(rows, ana) as { kind: string }).kind, 'wants_call');

    await setDisposition(ana, michael, 'closed', 'not_interested');
    check('an outcome finishes her call back: out', where(await page(), ana), -1);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
