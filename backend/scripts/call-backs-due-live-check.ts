/**
 * Who is due Seri's next-day call, against a real database - F25,
 * docs/MISSED-CALLS.md, "The next-day call"; `db/call-backs-due.ts`.
 *
 * Each kind of call due - a call to us hung up on her or before she answered, a
 * list customer's 1 handed to her, her own yes nobody took - once its time has
 * come; never without `seri_ready_at`, with a callback booked, after someone got
 * back, on the DNC list, without a call permission, with a robot try due, or once
 * its next-day call is placed; three missed calls from one person, one due.
 *
 *   scripts/live-checks.sh call-backs-due
 */
import { check, failureCount, verdict } from './check';
import { seedCallList, seedLead, seedListCustomer } from './seed';
import { callBacksDue, CALL_BACKS_DUE_SQL } from '../src/db/call-backs-due';
import { blockNumber, DNC_REASONS } from '../src/db/dnc';
import { switchCalls } from '../src/db/buckets';
import { pool } from '../src/db/pool';

const id = async (sql: string, values: unknown[] = []): Promise<number> => Number((await pool.query(sql, values)).rows[0].id);

/** A week ago: a calling day and its time are past, whatever today is. */
const WEEK_AGO = `now() - interval '8 days'`;

async function main() {
  const { rows: existing } = await pool.query(`SELECT count(*)::int AS n FROM leads`);
  if (existing[0].n > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }
  const lead = async (phone: string) => (await seedLead(pool, { phone, firstName: 'Pat', conversation: { start: 'open' } })).leadId;
  const conversationOf = async (leadId: number) => id(`SELECT id FROM conversations WHERE lead_id = $1`, [leadId]);
  /** A call to us Seri could take, ended missed - `at` an SQL time, `result` hers. */
  const toUs = (party: { leadId?: number; listCustomerId?: number }, at = WEEK_AGO, result: string | null = 'hung_up', seri = true) =>
    id(
      `INSERT INTO calls (lead_id, list_customer_id, direction, outcome, script_result, seri_ready_at, created_at, started_at, ended_at)
       VALUES ($1, $2, 'inbound', 'missed', $3, CASE WHEN $4 THEN ${at} END, ${at}, ${at}, ${at}) RETURNING id`,
      [party.leadId ?? null, party.listCustomerId ?? null, result, seri]
    );
  const dueIds = async () => (await callBacksDue(100)).map((d) => d.callId);
  // Antibiotics' calls on, as production's - a fresh database has them off (044); F48 shows off changes nothing here.
  const antibiotics = id(`SELECT id FROM buckets ORDER BY id LIMIT 1`);
  await switchCalls(pool, await antibiotics, true);

  console.log('each kind of call due, once its time has come');
  const ana = await lead('+15550006501');
  const anaCall = await toUs({ leadId: ana });
  const ben = await lead('+15550006502');
  const benCall = await toUs({ leadId: ben }, WEEK_AGO, null);
  const own = await lead('+15550006503');
  const ownCall = await id(
    `INSERT INTO calls (lead_id, conversation_id, direction, outcome, script_result, ai_started_at, ai_knowledge_key, ai_knowledge_version, ai_ended_with, seri_ready_at, created_at, started_at, ended_at)
     VALUES ($1, $2, 'automated', 'answered', 'transfer_missed', ${WEEK_AGO}, 'antibiotics', 'v', 'transfer_to_agent', ${WEEK_AGO}, ${WEEK_AGO}, ${WEEK_AGO}, ${WEEK_AGO}) RETURNING id`,
    [own, await conversationOf(own)]
  );
  const list = await seedCallList(pool, { state: 'calling' });
  // Their tries used: no robot try due.
  const cal = await seedListCustomer(pool, list, { phone: '+15550006504', firstName: 'Cal', tries: 5, result: 'not_reached' });
  const calCall = await id(
    `INSERT INTO calls (list_customer_id, direction, outcome, script_result, key_pressed, pressed_at, seri_ready_at, created_at, started_at, ended_at)
     VALUES ($1, 'automated', 'answered', 'hung_up', '1', ${WEEK_AGO}, ${WEEK_AGO}, ${WEEK_AGO}, ${WEEK_AGO}, ${WEEK_AGO}) RETURNING id`,
    [cal]
  );
  const due = await callBacksDue(100);
  check('hung up on her, gone before she answered, her own yes nobody took, a list customer\'s 1: each due, oldest first', due.map((d) => d.callId).sort(), [anaCall, benCall, ownCall, calCall].sort());
  check('with whom, and their phone', due.find((d) => d.callId === calCall) && { leadId: due.find((d) => d.callId === calCall)!.leadId, listCustomerId: due.find((d) => d.callId === calCall)!.listCustomerId, phone: due.find((d) => d.callId === calCall)!.phone }, { leadId: null, listCustomerId: cal, phone: '+15550006504' });
  check('due from after the call', due.every((d) => d.dueFrom > d.calledAt), true);

  console.log('\nnot due');
  const fresh = await lead('+15550006510');
  const freshCall = await toUs({ leadId: fresh }, 'now()');
  check('a call just now: not before the next calling day', (await dueIds()).includes(freshCall), false);
  check('due by then - asked as of next week', (await callBacksDue(100, new Date(Date.now() + 8 * 24 * 3600_000))).some((d) => d.callId === freshCall), true);
  const plain = await lead('+15550006511');
  const plainCall = await toUs({ leadId: plain }, WEEK_AGO, null, false);
  check('a missed call she could not take - no seri_ready_at: never, it was texted', (await dueIds()).includes(plainCall), false);
  const booked = await lead('+15550006512');
  const bookedCall = await toUs({ leadId: booked }, WEEK_AGO, 'callback_booked');
  await pool.query(`INSERT INTO callbacks (lead_id, scheduled_at, reason, booked_by_call_id, note) VALUES ($1, now() + interval '1 day', 'ai_booked', $2, 'Wants a call.')`, [booked, bookedCall]);
  check('a time given - a callback booked from it: no', (await dueIds()).includes(bookedCall), false);
  const stopped = await lead('+15550006513');
  const stopCall = await toUs({ leadId: stopped }, WEEK_AGO, 'opted_out');
  check('a stop: no', (await dueIds()).includes(stopCall), false);
  const gotBack = await lead('+15550006514');
  const gotBackCall = await toUs({ leadId: gotBack });
  const agent = await id(`INSERT INTO users (email, password_hash, name, role) VALUES ('ann@example.com', 'x', 'Ann', 'agent') RETURNING id`);
  await pool.query(`INSERT INTO calls (lead_id, agent_id, direction, outcome, started_at, ended_at) VALUES ($1, $2, 'outbound', 'answered', now(), now())`, [gotBack, agent]);
  check('someone got back to them since - an agent called: no', (await dueIds()).includes(gotBackCall), false);
  const blocked = await lead('+15550006515');
  const blockedCall = await toUs({ leadId: blocked });
  await blockNumber(pool, '+15550006515', DNC_REASONS.smsStop);
  check('on the DNC list: no', (await dueIds()).includes(blockedCall), false);
  const ungranted = (await seedLead(pool, { phone: '+15550006516', firstName: 'Pat', conversation: { start: 'open' }, arrival: false })).leadId;
  const ungrantedCall = await toUs({ leadId: ungranted });
  check('no call permission: no', (await dueIds()).includes(ungrantedCall), false);
  const waiting = await seedListCustomer(pool, list, { phone: '+15550006517', firstName: 'Wes', tries: 1 });
  const waitingCall = await id(
    `INSERT INTO calls (list_customer_id, direction, outcome, script_result, key_pressed, pressed_at, seri_ready_at, created_at, started_at, ended_at)
     VALUES ($1, 'automated', 'answered', 'hung_up', '1', ${WEEK_AGO}, ${WEEK_AGO}, ${WEEK_AGO}, ${WEEK_AGO}, ${WEEK_AGO}) RETURNING id`,
    [waiting]
  );
  check('a list customer with a robot try due: no - the robot calls them', (await dueIds()).includes(waitingCall), false);

  console.log('\nSeri unable to take it for its bucket (F26) - its calls switch never (F48)');
  const dueBefore = await dueIds();
  await switchCalls(pool, await antibiotics, false);
  check('its bucket\'s calls off: the same due - they called us, no call to its leads (F48)', await dueIds(), dueBefore);
  await switchCalls(pool, await antibiotics, true);
  const packOf = (await pool.query(`SELECT knowledge_key FROM buckets WHERE id = $1`, [await antibiotics])).rows[0].knowledge_key as string;
  await pool.query(`UPDATE buckets SET knowledge_key = NULL WHERE id = $1`, [await antibiotics]);
  check('its bucket with no pack: none due - a look would only refuse them', (await dueIds()).length, 0);
  await pool.query(`UPDATE buckets SET knowledge_key = $2 WHERE id = $1`, [await antibiotics, packOf]);
  check('held back for her: none of that bucket\'s', (await callBacksDue(100, new Date(), { held: [await antibiotics] })).length, 0);
  check('outside production, only the test numbers', (await callBacksDue(100, new Date(), { only: ['+15550006502'] })).map((d) => d.callId), [benCall]);

  console.log('\nonce per call, one per person');
  await pool.query(
    `INSERT INTO calls (lead_id, conversation_id, direction, call_back_of, started_at) VALUES ($1, $2, 'automated', $3, now())`,
    [ana, await conversationOf(ana), anaCall]
  );
  check('its next-day call placed - and under way: no longer due', (await dueIds()).includes(anaCall), false);
  await pool.query(`UPDATE calls SET outcome = 'no_answer', ended_at = now() WHERE call_back_of = $1`, [anaCall]);
  check('over, unanswered: still not due - one try', (await dueIds()).includes(anaCall), false);
  const tri = await lead('+15550006520');
  const triCalls = [
    await toUs({ leadId: tri }, `now() - interval '10 days'`),
    await toUs({ leadId: tri }, `now() - interval '9 days'`),
    await toUs({ leadId: tri }, WEEK_AGO),
  ];
  const triDue = (await callBacksDue(100)).filter((d) => d.leadId === tri).map((d) => d.callId);
  check('three missed calls from one person: one due - the newest', triDue, [triCalls[2]]);

  console.log('\nhow it reads');
  const plan = (await pool.query(`EXPLAIN ${CALL_BACKS_DUE_SQL}`, [5, null, []])).rows.map((r) => r['QUERY PLAN']).join('\n');
  await pool.query('SET enable_seqscan = off');
  const planNoSeq = (await pool.query(`EXPLAIN ${CALL_BACKS_DUE_SQL}`, [5, null, []])).rows.map((r) => r['QUERY PLAN']).join('\n');
  await pool.query('SET enable_seqscan = on');
  check('the candidates read on calls_seri_ready when the table is large', [plan.length > 0, planNoSeq.includes('calls_seri_ready')], [true, true]);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
