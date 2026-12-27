/**
 * Proves db/callbacks.ts against a real Postgres.
 *
 * The tab windows are date arithmetic - "the rest of today", "from tomorrow",
 * "past and not done" - and a mocked database says nothing about whether they
 * hold. Nor about whether marking a done callback done again rewrites when the
 * work happened.
 *
 * It writes rows, so it refuses to run against a database that holds any:
 *
 *   docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE cb_check'
 *   DATABASE_URL=postgres://app:app@localhost:5433/cb_check node scripts/migrate.js
 *   DATABASE_URL=postgres://app:app@localhost:5433/cb_check JWT_SECRET=x \
 *     EZT_USERNAME=x EZT_PASSWORD=x npx ts-node --transpile-only scripts/callbacks-live-check.ts
 */
import { check, failureCount, verdict } from './check';
import { seedArrival, seedCallList, seedConversation, seedLead, seedListCustomer } from './seed';
import { pool } from '../src/db/pool';
import { startOfTodaySql, startOfTomorrowSql } from '../src/db/sql';
import { bookAiCallback, createCallback, listCallbacks, updateCallback } from '../src/db/callbacks';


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

async function makeLead(phone: string): Promise<number> {
  return (await seedLead(pool, { phone, firstName: 'Jordan', source: 'API', conversation: null })).leadId;
}

/** Minutes from now, so every case sits on the right side of "now". */
const inMinutes = (n: number) => new Date(Date.now() + n * 60_000);

async function main(): Promise<void> {
  await refuseIfNotEmpty();

  const maya = await makeUser('Maya');
  const sam = await makeUser('Sam');
  const lead = await makeLead('+15550000401');

  console.log('\nthe day the clocks change (review M11)');
  {
    // New York, 2026-11-01: the clocks go back, so that day is 25 hours long. The day's end is worked out at noon
    // that day - `now()` in the SQL stood in for by that moment.
    const at = `'2026-11-01 12:00:00 America/New_York'::timestamptz`;
    const tz = 'America/New_York';
    const { rows } = await pool.query(
      `SELECT EXTRACT(EPOCH FROM (${startOfTomorrowSql(tz).replace(/now\(\)/g, at)} - ${startOfTodaySql(tz).replace(/now\(\)/g, at)})) / 3600 AS hours,
              to_char(${startOfTomorrowSql(tz).replace(/now\(\)/g, at)} AT TIME ZONE '${tz}', 'YYYY-MM-DD HH24:MI') AS ends`
    );
    check('that day is 25 hours, ending at its own midnight', [Number(rows[0].hours), rows[0].ends], [25, '2026-11-02 00:00']);
  }

  console.log('\nthe tab windows');
  {
    // Placed relative to now rather than to a fixed clock, so the checks hold
    // whatever time of day they run - with one exception: within 30 minutes of
    // midnight the "today" case lands tomorrow and that check fails. Rerun it
    // at any other hour rather than reading it as a bug.
    const overdue = await createCallback(lead, maya, inMinutes(-90));
    const soon = await createCallback(lead, maya, inMinutes(30));
    const tomorrow = await createCallback(lead, maya, inMinutes(60 * 30));

    const ids = async (when: 'today' | 'upcoming' | 'overdue' | 'all') =>
      (await listCallbacks({ agentId: maya, when })).callbacks.map((c) => c.id);

    check('overdue holds the past one', await ids('overdue'), [
      overdue.ok ? overdue.callback.id : -1,
    ]);
    check('today holds the one still to come', await ids('today'), [soon.ok ? soon.callback.id : -1]);
    check('upcoming holds tomorrow', await ids('upcoming'), [
      tomorrow.ok ? tomorrow.callback.id : -1,
    ]);

    // A callback at 9am seen at 3pm is overdue, not "today" - showing it under
    // both would hide that it was missed.
    check('a missed one is not also today', (await ids('today')).length, 1);
    check('all holds every one', (await ids('all')).length, 3);

    const { counts } = await listCallbacks({ agentId: maya, when: 'today' });
    check('counts cover every tab', counts, { today: 1, upcoming: 1, overdue: 1, all: 3 });
  }

  console.log('\nanother agent');
  {
    await createCallback(lead, sam, inMinutes(30));
    const mine = await listCallbacks({ agentId: maya, when: 'all' });
    const theirs = await listCallbacks({ agentId: sam, when: 'all' });

    check('sees only their own', theirs.callbacks.length, 1);
    check("and not the other agent's", mine.callbacks.every((c) => c.agentId === maya), true);

    // A superadmin's "All agents" - 2026-09-28.
    const everyone = await listCallbacks({ agentId: 'all', when: 'all' });
    check('all agents is both lists together', everyone.callbacks.length, mine.callbacks.length + theirs.callbacks.length);
    check('and its counts add up too', everyone.counts.all, mine.counts.all + theirs.counts.all);
  }

  console.log("\nthe viewer's day, not the database's - 2026-09-28");
  {
    // 11:59 PM tonight and 12:01 AM tomorrow, in a zone far from UTC.
    const tz = 'Pacific/Honolulu';
    const at = async (sql: string) => (await pool.query(`SELECT ${sql} AS t`)).rows[0].t as Date;
    const tonight = await at(`date_trunc('day', now() AT TIME ZONE '${tz}') AT TIME ZONE '${tz}' + interval '1 day' - interval '1 minute'`);
    const tomorrow = await at(`date_trunc('day', now() AT TIME ZONE '${tz}') AT TIME ZONE '${tz}' + interval '1 day' + interval '1 minute'`);
    const hon = await makeUser('Honolulu');
    const late = await createCallback(lead, hon, tonight);
    const early = await createCallback(lead, hon, tomorrow);

    const today = await listCallbacks({ agentId: hon, when: 'today', timeZone: tz });
    const upcoming = await listCallbacks({ agentId: hon, when: 'upcoming', timeZone: tz });
    const lateId = late.ok ? late.callback.id : -1;
    const earlyId = early.ok ? early.callback.id : -1;
    check('11:59 PM local is today', today.callbacks.map((c) => c.id), [lateId]);
    check('12:01 AM local tomorrow is upcoming', upcoming.callbacks.map((c) => c.id), [earlyId]);
  }

  console.log('\nmarking done');
  {
    const made = await createCallback(lead, maya, inMinutes(-10));
    const id = made.ok ? made.callback.id : -1;

    const done = await updateCallback(id, maya, false, { done: true });
    check('sets done_at', done.ok && done.callback.doneAt !== null, true);
    const first = done.ok ? done.callback.doneAt : null;

    await new Promise((r) => setTimeout(r, 20));
    const again = await updateCallback(id, maya, false, { done: true });
    // Overwriting would rewrite when the work actually happened.
    check('marking done twice keeps the first time', again.ok && again.callback.doneAt, first);

    const listed = await listCallbacks({ agentId: maya, when: 'overdue' });
    check('a done callback leaves overdue', listed.callbacks.some((c) => c.id === id), false);
  }

  console.log('\nrescheduling');
  {
    const made = await createCallback(lead, maya, inMinutes(-30));
    const id = made.ok ? made.callback.id : -1;

    const moved = await updateCallback(id, maya, false, { scheduledAt: inMinutes(60 * 30) });
    check('changes the time', moved.ok, true);

    const upcoming = await listCallbacks({ agentId: maya, when: 'upcoming' });
    check('and moves it between tabs', upcoming.callbacks.some((c) => c.id === id), true);
  }

  console.log('\nwhose callback it is');
  {
    const made = await createCallback(lead, maya, inMinutes(30));
    const id = made.ok ? made.callback.id : -1;

    const bySam = await updateCallback(id, sam, false, { done: true });
    check('an agent cannot change another', bySam.ok === false && bySam.reason, 'not_yours');
    check('and is told whose it is', bySam.ok === false && bySam.reason === 'not_yours' && bySam.ownerName, 'Maya');

    // How a callback left by someone off sick gets moved.
    const forced = await updateCallback(id, sam, true, { done: true });
    check('a superadmin can', forced.ok, true);
  }

  console.log('\nthe list row carries what the screen shows');
  {
    // Every tab, not today's: this is about what a row carries, and 45 minutes
    // on is tomorrow after 23:15 UTC - it failed then, whatever the code did.
    const other = await makeLead('+15550000402');
    await seedConversation(pool, other, { status: 'completed', step: 3, score: 100, tier: 'HOT' });
    await pool.query(`INSERT INTO notes (lead_id, agent_id, body) VALUES ($1, $2, 'older note')`, [other, maya]);
    await pool.query(`INSERT INTO notes (lead_id, agent_id, body) VALUES ($1, $2, 'newest note')`, [other, maya]);
    await createCallback(other, sam, inMinutes(45));

    const row = (await listCallbacks({ agentId: sam, when: 'all' })).callbacks.find(
      (c) => c.leadId === other
    );
    check('the lead phone', row?.lead.phone, '+15550000402');
    check('the tier', row?.lead.tier, 'HOT');
    check('and the newest note', row?.latestNote, 'newest note');
    check('nobody holds it, so the screen offers Pick up', row?.holder, null);

    // The holder, so the row says Resume to them and View to anyone else.
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [other, sam]);
    const held = (await listCallbacks({ agentId: sam, when: 'all' })).callbacks.find((c) => c.leadId === other);
    check('who holds the lead', held?.holder, { id: sam, name: 'Sam' });
    await pool.query(`UPDATE users SET is_active = false WHERE id = $1`, [sam]);
    const gone = (await listCallbacks({ agentId: sam, when: 'all' })).callbacks.find((c) => c.leadId === other);
    check('but not a deactivated holder', gone?.holder, null);
    await pool.query(`UPDATE users SET is_active = true WHERE id = $1`, [sam]);

    // The source is the newest arrival that made the person new (B11).
    const sourceNow = async () => (await listCallbacks({ agentId: sam, when: 'all' })).callbacks.find((c) => c.leadId === other)?.lead.source;
    check('the source, from its arrival', await sourceNow(), 'API');
    await seedArrival(pool, other, { result: 'started', at: 'now', source: 'WebInterface', conversation: { status: 'completed', step: 3, score: 100, tier: 'HOT' } });
    check('back for a new arrival: its source this time', await sourceNow(), 'WebInterface');
    await seedArrival(pool, other, { result: 'mid_flow', at: 'now', source: 'OnlyRedelivered' });
    check('not a re-delivery\'s', await sourceNow(), 'WebInterface');
  }

  console.log("\nSeri books one on a call to us: the missed call's is done (F15)");
  {
    const rang = await makeLead('+15550000403');
    const missed = (
      await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at, reason) VALUES ($1, $2, now(), 'missed_call') RETURNING id`, [rang, maya])
    ).rows[0].id as number;
    const own = await createCallback(rang, sam, inMinutes(60));
    const callToUs = async (party: { leadId?: number; listCustomerId?: number }, sid: string): Promise<number> =>
      (
        await pool.query(
          `INSERT INTO calls (lead_id, list_customer_id, direction, twilio_call_sid, seri_ready_at)
           VALUES ($1, $2, 'inbound', $3, now()) RETURNING id`,
          [party.leadId ?? null, party.listCustomerId ?? null, sid]
        )
      ).rows[0].id;
    const call = await callToUs({ leadId: rang }, 'CA-F15-CB');
    const book = () =>
      bookAiCallback(pool, { leadId: rang, callId: call, at: inMinutes(120), note: 'Called us; nobody was free - wants a call back.', timeZone: 'America/Phoenix' });
    const booked = await book();
    check('hers booked for the lead - nobody holds them, so nobody\'s', booked && booked.agentId, null);
    const state = async () =>
      (await pool.query(`SELECT reason, agent_id, done_at IS NOT NULL AS done, note FROM callbacks WHERE lead_id = $1 ORDER BY id`, [rang])).rows;
    check('the missed call\'s done; the one an agent booked stays open; hers open, the note saying they called us', await state(), [
      { reason: 'missed_call', agent_id: maya, done: true, note: null },
      { reason: 'booked', agent_id: sam, done: false, note: null },
      { reason: 'ai_booked', agent_id: null, done: false, note: 'Called us; nobody was free - wants a call back.' },
    ]);
    const doneRecords = async () =>
      (await pool.query(`SELECT actor_id, subject_user_id, detail->>'because' AS because, (detail->>'callbackId')::int AS cb, (detail->>'bookedCallbackId')::int AS by
                         FROM activity_log WHERE action = 'callback.done' AND lead_id = $1`, [rang])).rows;
    check('recorded: by nobody, because Seri booked one, naming hers', await doneRecords(), [
      { actor_id: null, subject_user_id: maya, because: 'seri_booked', cb: missed, by: booked ? booked.callbackId : -1 },
    ]);
    check('Twilio asking again: nothing booked, nothing more done', [await book(), (await doneRecords()).length], [null, 1]);
    check('the agent\'s own still theirs', own.ok, true);

    const list = await seedCallList(pool, { state: 'calling', createdBy: maya });
    const cust = await seedListCustomer(pool, list, { phone: '+15550000404', firstName: 'Ana' });
    const custBooked = await bookAiCallback(pool, {
      leadId: null,
      listCustomerId: cust,
      callId: await callToUs({ listCustomerId: cust }, 'CA-F15-CB-LIST'),
      at: inMinutes(120),
      note: 'Called us; nobody was free - wants a call back.',
      timeZone: 'America/Phoenix',
    });
    check(
      'hers for a list customer on their call to us: theirs, nobody\'s',
      [custBooked && custBooked.agentId, (await pool.query(`SELECT lead_id, reason FROM callbacks WHERE list_customer_id = $1`, [cust])).rows],
      [null, [{ lead_id: null, reason: 'ai_booked' }]]
    );
  }

  console.log('\nbad input');
  {
    const noLead = await createCallback(999999, maya, inMinutes(30));
    check('an unknown lead is rejected', noLead.ok === false && noLead.reason, 'lead_not_found');

    const noAgent = await createCallback(lead, 999999, inMinutes(30));
    check('an unknown agent is rejected', noAgent.ok === false && noAgent.reason, 'agent_not_found');

    const missing = await updateCallback(999999, maya, false, { done: true });
    check('an unknown callback is rejected', missing.ok === false && missing.reason, 'not_found');
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
