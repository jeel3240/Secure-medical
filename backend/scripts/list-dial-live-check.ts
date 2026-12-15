/**
 * Proves who on the call lists is due, and each list call's end turned into its
 * customer's try - C10, docs/CALL-LISTS.md, "Tries" and "Set aside" - against a
 * real Postgres: each reason a customer is not due, one at a time; the order;
 * the customers no longer due stopped; a try settled once, a final result kept;
 * each write and its record in one transaction; the pick on its index.
 *
 * It writes rows, so it refuses to run against a database that holds any list:
 *
 *   scripts/live-checks.sh list-dial
 */
import { check, failureCount, verdict } from './check';
import { seedCallList, seedLead, seedListCall, seedListCustomer } from './seed';
import { pool } from '../src/db/pool';
import { closeUnplacedCalls } from '../src/db/auto-dial';
import { finishDoneLists } from '../src/db/call-lists';
import {
  LIST_PICK_SQL,
  listCustomersToCall,
  settleListTry,
  settleOpenListTries,
  stillDueListCustomer,
  stopListCustomer,
  stopUnreachableListCustomers,
  tidyLists,
} from '../src/db/list-dial';

let nextPhone = 400;
const phone = () => `+1555555${String(nextPhone++).padStart(4, '0')}`;

/** The ids due now, of these customers only - the check's own, in order. */
const dueOf = async (ids: number[]) => (await listCustomersToCall(1000, null)).due.map((d) => d.listCustomerId).filter((id) => ids.includes(id));

/** A transaction on one connection, committed. */
async function inTransaction<T>(fn: (q: import('pg').PoolClient) => Promise<T>, commit = true): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query(commit ? 'COMMIT' : 'ROLLBACK');
    return out;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function main(): Promise<void> {
  const { rows: existing } = await pool.query(`SELECT count(*)::int AS n FROM call_lists`);
  if (existing[0].n > 0) {
    console.error('Refusing to run: this database already holds call lists. Use a scratch database.');
    process.exit(1);
  }
  const agent: number = (await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('rep@example.com', 'x', 'Rep', 'agent') RETURNING id`))
    .rows[0].id;

  console.log('\nwho is due - each reason not, one at a time');
  {
    const list = await seedCallList(pool, { state: 'calling', createdBy: agent });
    const customer = (opts: Parameters<typeof seedListCustomer>[2] = { phone: phone() }) => seedListCustomer(pool, list, opts);
    const due = await customer();
    check('waiting in a list calling: due', await dueOf([due]), [due]);

    const draftList = await seedCallList(pool, { state: 'draft', createdBy: agent });
    const pausedList = await seedCallList(pool, { state: 'paused', createdBy: agent });
    const inDraft = await seedListCustomer(pool, draftList, { phone: phone() });
    const inPaused = await seedListCustomer(pool, pausedList, { phone: phone() });
    check('a list a draft, or paused: not due', await dueOf([inDraft, inPaused]), []);

    const asideDup = await customer({ phone: phone(), setAside: 'duplicate' });
    const reached = await customer({ phone: phone(), result: 'reached', tries: 1 });
    check('set aside, or with a result: not due', await dueOf([asideDup, reached]), []);

    const used = await customer({ phone: phone(), tries: 5 });
    const four = await customer({ phone: phone(), tries: 4 });
    check('five tries - the setting: not due; four: due', await dueOf([used, four]), [four]);
    await pool.query(`UPDATE settings SET value = '4' WHERE key = 'list_call_tries'`);
    check('the setting lowered to 4: four tries not due either', await dueOf([four]), []);
    await pool.query(`UPDATE settings SET value = '5' WHERE key = 'list_call_tries'`);

    const later = await customer();
    await pool.query(`UPDATE list_customers SET next_try_at = now() + interval '1 hour' WHERE id = $1`, [later]);
    check('due again later: not yet', await dueOf([later]), []);
    await pool.query(`UPDATE list_customers SET next_try_at = now() - interval '1 minute' WHERE id = $1`, [later]);
    check('that time past: due', await dueOf([later]), [later]);

    const ringing = await customer();
    const callId = await seedListCall(pool, ringing, { callSid: 'LIST-UW-1' });
    check('a call under way to them: not due', await dueOf([ringing]), []);
    await pool.query(`UPDATE calls SET outcome = 'no_answer', ended_at = now() WHERE id = $1`, [callId]);
    check('once it has ended: due', await dueOf([ringing]), [ringing]);

    const sharedPhone = phone();
    const here = await customer({ phone: sharedPhone });
    const otherList = await seedCallList(pool, { state: 'calling', createdBy: agent });
    const there = await seedListCustomer(pool, otherList, { phone: sharedPhone });
    await seedListCall(pool, there, { callSid: 'LIST-UW-2' });
    check('a call under way to the same phone from another list: not due', await dueOf([here]), []);

    const blocked = await customer();
    const blockedPhone = (await pool.query(`SELECT phone FROM list_customers WHERE id = $1`, [blocked])).rows[0].phone;
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ($1, 'sms_stop')`, [blockedPhone]);
    check('the phone on the DNC list: not due', await dueOf([blocked]), []);
    await pool.query(`UPDATE dnc_list SET released_at = now(), released_reason = 'sms_start' WHERE phone = $1`, [blockedPhone]);
    check('the block lifted: due', await dueOf([blocked]), [blocked]);

    const leadPhone = phone();
    const aLead = await customer({ phone: leadPhone });
    await seedLead(pool, { phone: leadPhone, firstName: 'Lead', conversation: { start: 'open' } });
    check("the phone now a lead's: not due", await dueOf([aLead]), []);

    const only = (await pool.query(`SELECT phone FROM list_customers WHERE id = $1`, [due])).rows[0].phone;
    check(
      'with the test numbers given: only theirs',
      (await listCustomersToCall(1000, [only])).due.map((d) => d.listCustomerId),
      [due]
    );
    check('nothing asked for: nothing given', (await listCustomersToCall(0, null)).due, []);

    await inTransaction(async (q) => {
      check('stillDueListCustomer agrees: due', await stillDueListCustomer(q, due, null), true);
      check('and not due', await stillDueListCustomer(q, aLead, null), false);
      check('outside the test numbers', await stillDueListCustomer(q, due, ['+15555550001']), false);
    });
  }

  console.log('\nthe order');
  {
    // Earlier lists out of the way: only these two calling.
    await pool.query(`UPDATE call_lists SET state = 'paused' WHERE state = 'calling'`);
    const firstList = await seedCallList(pool, { state: 'calling', createdBy: agent });
    const secondList = await seedCallList(pool, { state: 'calling', createdBy: agent });
    await pool.query(`UPDATE call_lists SET started_at = now() - interval '2 days' WHERE id = $1`, [firstList]);
    await pool.query(`UPDATE call_lists SET started_at = now() - interval '1 day' WHERE id = $1`, [secondList]);
    const b1 = await seedListCustomer(pool, secondList, { phone: phone(), rowNumber: 1 });
    const a3 = await seedListCustomer(pool, firstList, { phone: phone(), rowNumber: 3 });
    const a1 = await seedListCustomer(pool, firstList, { phone: phone(), rowNumber: 1, tries: 2 });
    const a2 = await seedListCustomer(pool, firstList, { phone: phone(), rowNumber: 2, notPlaced: 1 });
    const a4 = await seedListCustomer(pool, firstList, { phone: phone(), rowNumber: 4, tries: 1 });
    check(
      'the list started first, then fewest not placed, fewest tries, the file\'s order',
      (await listCustomersToCall(10, null)).due.map((d) => d.listCustomerId),
      [a3, a4, a1, a2, b1]
    );
    check('at most the limit', (await listCustomersToCall(2, null)).due.map((d) => d.listCustomerId), [a3, a4]);
  }

  console.log('\nthe customers no longer due stopped');
  {
    await pool.query(`UPDATE call_lists SET state = 'done' WHERE state IN ('calling', 'paused')`);
    const list = await seedCallList(pool, { state: 'calling', createdBy: agent });
    const dncPhone = phone();
    const leadPhone = phone();
    const nowDnc = await seedListCustomer(pool, list, { phone: dncPhone });
    const nowLead = await seedListCustomer(pool, list, { phone: leadPhone });
    const overTries = await seedListCustomer(pool, list, { phone: phone(), tries: 3 });
    const stillDue = await seedListCustomer(pool, list, { phone: phone(), tries: 2 });
    const callingPhone = phone();
    const onCall = await seedListCustomer(pool, list, { phone: callingPhone, tries: 3 });
    await seedListCall(pool, onCall, { callSid: 'LIST-UW-3' });
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ($1, 'agent_disposition')`, [dncPhone]);
    await seedLead(pool, { phone: leadPhone, firstName: 'Lead', conversation: { start: 'open' } });
    await pool.query(`UPDATE settings SET value = '3' WHERE key = 'list_call_tries'`);

    const counts = await inTransaction((q) => stopUnreachableListCustomers(q));
    check('one each way', counts, { dnc: 1, lead: 1, tries: 1 });
    check(
      'a DNC number, a new lead, one over the lowered setting stopped; one due and one on a call left',
      (await pool.query(`SELECT id, result FROM list_customers WHERE id = ANY($1) ORDER BY id`, [[nowDnc, nowLead, overTries, stillDue, onCall]])).rows,
      [
        { id: nowDnc, result: 'stopped_dnc' },
        { id: nowLead, result: 'stopped_lead' },
        { id: overTries, result: 'not_reached' },
        { id: stillDue, result: null },
        { id: onCall, result: null },
      ]
    );
    check(
      'each recorded, naming the list customer and why',
      (
        await pool.query(
          `SELECT list_customer_id, lead_id, detail->>'why' AS why FROM activity_log WHERE action = 'list_customer.stopped' ORDER BY list_customer_id`
        )
      ).rows,
      [
        { list_customer_id: nowDnc, lead_id: null, why: 'dnc' },
        { list_customer_id: nowLead, lead_id: null, why: 'lead' },
        { list_customer_id: overTries, lead_id: null, why: 'tries' },
      ]
    );
    check('run again: nothing more', await inTransaction((q) => stopUnreachableListCustomers(q)), { dnc: 0, lead: 0, tries: 0 });
    await pool.query(`UPDATE settings SET value = '5' WHERE key = 'list_call_tries'`);
  }

  console.log('\na try settled once');
  {
    const list = await seedCallList(pool, { state: 'calling', createdBy: agent });
    const customer = await seedListCustomer(pool, list, { phone: phone(), tries: 1 });
    const call = await seedListCall(pool, customer, { callSid: 'LIST-S-1' });
    check('not ended yet: nothing to settle', await inTransaction((q) => settleListTry(q, call)), null);
    await pool.query(`UPDATE calls SET outcome = 'no_answer', ended_at = now(), script_result = 'unanswered' WHERE id = $1`, [call]);
    const settled = await inTransaction((q) => settleListTry(q, call));
    check('ended: a try - two now, due the next calling day', [settled?.tries, settled?.notPlaced, settled?.result, settled?.nextTryAt !== null], [2, 0, null, true]);
    check('settled a second time: nothing', await inTransaction((q) => settleListTry(q, call)), null);
    check(
      'the customer counted once, the call marked settled, one record',
      [
        (await pool.query(`SELECT tries FROM list_customers WHERE id = $1`, [customer])).rows[0].tries,
        (await pool.query(`SELECT try_settled_at IS NOT NULL AS settled FROM calls WHERE id = $1`, [call])).rows[0].settled,
        (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'list_customer.settled' AND list_customer_id = $1`, [customer])).rows[0].n,
      ],
      [2, true, 1]
    );
    check(
      'its record: the call, the tries and when next',
      (await pool.query(`SELECT detail->>'callId' AS call, detail->>'tries' AS tries, detail->>'nextTryAt' IS NOT NULL AS next FROM activity_log WHERE action = 'list_customer.settled' AND list_customer_id = $1`, [customer])).rows,
      [{ call: String(call), tries: '2', next: true }]
    );

    const filled = await seedListCustomer(pool, list, { phone: phone() });
    const pressed = await seedListCall(pool, filled, { callSid: 'LIST-S-2', keyPressed: '2' });
    // The form filled in while the call was still open - then the call ends late.
    await pool.query(`UPDATE list_customers SET result = 'form_filled' WHERE id = $1`, [filled]);
    await pool.query(`UPDATE calls SET outcome = 'answered', ended_at = now(), script_result = 'no_response' WHERE id = $1`, [pressed]);
    await inTransaction((q) => settleListTry(q, pressed));
    check('a form filled, then the try settled late: still form_filled', (await pool.query(`SELECT result, tries FROM list_customers WHERE id = $1`, [filled])).rows[0], {
      result: 'form_filled',
      tries: 1,
    });

    const transferred = await seedListCustomer(pool, list, { phone: phone() });
    const taken = await seedListCall(pool, transferred, { callSid: 'LIST-S-3', agentId: agent, outcome: 'answered', scriptResult: 'transferred', keyPressed: '1' });
    await inTransaction((q) => settleListTry(q, taken));
    check('a rep took the call: reached', (await pool.query(`SELECT result FROM list_customers WHERE id = $1`, [transferred])).rows[0].result, 'reached');
  }

  console.log('\neach write and its record in one transaction');
  {
    const list = await seedCallList(pool, { state: 'calling', createdBy: agent });
    const customer = await seedListCustomer(pool, list, { phone: phone() });
    const call = await seedListCall(pool, customer, { callSid: 'LIST-T-1', outcome: 'no_answer', scriptResult: 'unanswered' });
    const records = async () => (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE list_customer_id = $1`, [customer])).rows[0].n;
    await inTransaction((q) => settleListTry(q, call), false);
    check('a settling rolled back: neither the try nor its record', [(await pool.query(`SELECT tries FROM list_customers WHERE id = $1`, [customer])).rows[0].tries, await records()], [0, 0]);
    await inTransaction((q) => stopListCustomer(q, customer, 'dnc'), false);
    check('a stop rolled back: neither the result nor its record', [(await pool.query(`SELECT result FROM list_customers WHERE id = $1`, [customer])).rows[0].result, await records()], [null, 0]);
    check('a stop', await inTransaction((q) => stopListCustomer(q, customer, 'lead')), true);
    check('written, with its record', [(await pool.query(`SELECT result FROM list_customers WHERE id = $1`, [customer])).rows[0].result, await records()], ['stopped_lead', 1]);
    check('a second stop: nothing - not waiting', await inTransaction((q) => stopListCustomer(q, customer, 'dnc')), false);
  }

  console.log('\nlist calls left open');
  {
    const list = await seedCallList(pool, { state: 'calling', createdBy: agent });
    const customer = await seedListCustomer(pool, list, { phone: phone() });
    const before = (await listCustomersToCall(1, null)).stuck;
    await seedListCall(pool, customer, { callSid: 'LIST-STUCK', startedAt: { ago: '20 minutes' } });
    check('one open past 15 minutes: counted, for the worker to log', (await listCustomersToCall(1, null)).stuck, before + 1);
  }

  console.log('\nlist calls left unsettled, settled by the sweep (C11)');
  {
    await pool.query(`UPDATE call_lists SET state = 'done' WHERE state IN ('calling', 'paused')`);
    const list = await seedCallList(pool, { state: 'calling', createdBy: agent });
    const unplacedCustomer = await seedListCustomer(pool, list, { phone: phone() });
    const silentCustomer = await seedListCustomer(pool, list, { phone: phone() });
    const freshCustomer = await seedListCustomer(pool, list, { phone: phone() });
    // Never confirmed by Twilio, eleven minutes on: closed by closeUnplacedCalls - not_placed.
    const unplaced = await seedListCall(pool, unplacedCustomer, { startedAt: { ago: '11 minutes' } });
    await closeUnplacedCalls();
    await pool.query(`UPDATE calls SET ended_at = now() - interval '2 minutes' WHERE id = $1`, [unplaced]);
    // Ended a while ago with no result - its /auto/status never came.
    const silent = await seedListCall(pool, silentCustomer, { callSid: 'LIST-SW-1', outcome: 'no_answer', startedAt: { ago: '5 minutes' } });
    // Ended seconds ago: /auto/status may be settling it now.
    const fresh = await seedListCall(pool, freshCustomer, { callSid: 'LIST-SW-2', outcome: 'no_answer', startedAt: 'now' });
    await pool.query(`UPDATE calls SET ended_at = now() - interval '5 seconds' WHERE id = $1`, [fresh]);

    check('two settled', await settleOpenListTries(), 2);
    const calls = async () =>
      (await pool.query(`SELECT id, script_result, try_settled_at IS NOT NULL AS settled FROM calls WHERE id = ANY($1) ORDER BY id`, [[unplaced, silent, fresh]])).rows;
    check('the one closed unplaced: settled as not placed; the silent one given its result first, unanswered; the fresh one left', await calls(), [
      { id: unplaced, script_result: 'not_placed', settled: true },
      { id: silent, script_result: 'unanswered', settled: true },
      { id: fresh, script_result: null, settled: false },
    ]);
    check(
      'the customers: not placed is no try; unanswered is one',
      (await pool.query(`SELECT id, tries, not_placed FROM list_customers WHERE id = ANY($1) ORDER BY id`, [[unplacedCustomer, silentCustomer]])).rows,
      [
        { id: unplacedCustomer, tries: 0, not_placed: 1 },
        { id: silentCustomer, tries: 1, not_placed: 0 },
      ]
    );
    check('nothing settled twice', await settleOpenListTries(), 0);
  }

  console.log('\nlists finished, once nobody is left (C11)');
  {
    const finishing = await seedCallList(pool, { state: 'calling', createdBy: agent });
    const last = await seedListCustomer(pool, finishing, { phone: phone() });
    await seedListCustomer(pool, finishing, { phone: phone(), result: 'reached', tries: 1 });
    await seedListCustomer(pool, finishing, { phone: null });
    const pausedWaiting = await seedCallList(pool, { state: 'paused', createdBy: agent });
    await seedListCustomer(pool, pausedWaiting, { phone: phone() });
    const transaction = async <T>(fn: (q: import('pg').PoolClient) => Promise<T>) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(client);
        await client.query('COMMIT');
        return out;
      } finally {
        client.release();
      }
    };
    check('a customer still to call: no list done', await transaction((q) => finishDoneLists(q)), 0);
    await pool.query(`UPDATE list_customers SET result = 'not_reached', tries = 5 WHERE id = $1`, [last]);
    check('its last customer with a result: done', await transaction((q) => finishDoneLists(q)), 1);
    check(
      'done, with its time; the paused one with a customer still to call left',
      (await pool.query(`SELECT id, state, done_at IS NOT NULL AS ended FROM call_lists WHERE id = ANY($1) ORDER BY id`, [[finishing, pausedWaiting]])).rows,
      [
        { id: finishing, state: 'done', ended: true },
        { id: pausedWaiting, state: 'paused', ended: false },
      ]
    );
    check(
      'list.done, by the system, from and to',
      (await pool.query(`SELECT actor_id, detail FROM activity_log WHERE action = 'list.done' AND (detail->>'listId')::int = $1`, [finishing])).rows,
      [{ actor_id: null, detail: { listId: finishing, from: 'calling', to: 'done' } }]
    );
    // The paused list's last customer becomes a lead: the look's tidying stops them and finishes it.
    const lastPhone = (await pool.query(`SELECT phone FROM list_customers WHERE list_id = $1`, [pausedWaiting])).rows[0].phone;
    await seedLead(pool, { phone: lastPhone, firstName: 'Lead', conversation: { start: 'open' } });
    check('one look\'s tidying: stopped, then the list done - the same look', await tidyLists(), { settled: 0, stopped: 1, done: 1 });
    check('done', (await pool.query(`SELECT state FROM call_lists WHERE id = $1`, [pausedWaiting])).rows[0].state, 'done');
  }

  console.log('\nthe pick reads its index');
  {
    // As a database with a past holds them: most rows finished - lists done, and
    // the calling list's customers mostly tried to the end - a few still waiting.
    // (With half the table waiting, reading it all and keeping the first few is
    // as quick, and Postgres does that: 42 ms for 100,000 waiting of 200,000.)
    const done = await seedCallList(pool, { state: 'done', createdBy: agent });
    const calling = await seedCallList(pool, { state: 'calling', createdBy: agent });
    await pool.query(
      `INSERT INTO list_customers (list_id, row_number, phone_given, phone, tries, result)
       SELECT $1, g, '555', '+1555' || lpad(g::text, 7, '0'), 5, 'not_reached' FROM generate_series(1, 20000) g`,
      [done]
    );
    await pool.query(
      `INSERT INTO list_customers (list_id, row_number, phone_given, phone, tries, result)
       SELECT $1, g, '555', '+1556' || lpad(g::text, 7, '0'), CASE WHEN g <= 200 THEN 1 ELSE 5 END, CASE WHEN g <= 200 THEN NULL ELSE 'not_reached' END
       FROM generate_series(1, 20000) g`,
      [calling]
    );
    await pool.query(`ANALYZE list_customers`);
    const plan = (await pool.query(`EXPLAIN ${LIST_PICK_SQL}`, [5, null, 10])).rows.map((r) => r['QUERY PLAN']).join('\n');
    check('on list_customers_due_idx', /list_customers_due_idx/.test(plan), true);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
