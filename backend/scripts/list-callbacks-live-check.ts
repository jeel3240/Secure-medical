/**
 * A list customer's callback against a real database - F08, docs/CALLBACKS.md, "A
 * list customer's callback".
 *
 * Seri books one at the time they gave (`bookAiCallback` with `listCustomerId`):
 * theirs, nobody's, recorded; a Twilio retry books nothing; a newer time replaces
 * an older one, which is done and recorded. What the table refuses: both parties or
 * neither, a list customer's callback an agent booked, a second open one. Each way
 * of getting back to them finishes it, recorded: their status set, a rep's call
 * from their page, their call back taken, their 1 taken, the form filled. And the
 * lead's screens never count one: My Callbacks, the dashboard, a callback's edit.
 *
 *   scripts/live-checks.sh list-callbacks
 */
import { check, failureCount, refusedBy, verdict } from './check';
import { antibiotics } from './live-flow';
import { seedCallList, seedListCall, seedListCustomer } from './seed';
import { bookAiCallback, listCallbacks, updateCallback } from '../src/db/callbacks';
import { startCustomerCall } from '../src/db/list-calls';
import { setListStatus } from '../src/db/list-customers';
import { startIncomingCall, takeIncomingCall } from '../src/db/calls';
import { takeTransfer } from '../src/db/auto-calls';
import { saveFormAnswers } from '../src/db/list-form';
import { getDashboard } from '../src/db/dashboard';
import { pool } from '../src/db/pool';

const at = new Date(Date.now() - 60_000);
const book = (listCustomerId: number, callId: number) =>
  bookAiCallback(pool, { leadId: null, listCustomerId, callId, at, note: 'Called us; wants a call', timeZone: 'America/Phoenix' });

/** A list customer's callbacks, oldest first: open or done, and why done. */
const callbacksOf = async (listCustomerId: number) =>
  (
    await pool.query(
      `SELECT cb.lead_id, cb.agent_id, cb.reason, cb.done_at IS NOT NULL AS done,
              (SELECT a.detail->>'because' FROM activity_log a
               WHERE a.action = 'callback.done' AND (a.detail->>'callbackId')::int = cb.id) AS because,
              (SELECT a.actor_id FROM activity_log a
               WHERE a.action = 'callback.done' AND (a.detail->>'callbackId')::int = cb.id) AS done_by
       FROM callbacks cb WHERE cb.list_customer_id = $1 ORDER BY cb.id`,
      [listCustomerId]
    )
  ).rows;

async function main() {
  await antibiotics();
  const maya = (
    await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('maya@example.com', 'x', 'Maya', 'agent') RETURNING id`)
  ).rows[0].id as number;
  const list = await seedCallList(pool, { state: 'calling', createdBy: maya });
  let n = 0;
  const customer = (firstName: string) => seedListCustomer(pool, list, { phone: `+155500040${String(10 + n++)}`, firstName });

  console.log('Seri books a list customer\'s callback');
  const ana = await customer('Ana');
  const first = await seedListCall(pool, ana, { callSid: 'LC-1', outcome: 'answered', answeredBy: 'human' });
  const booked = await book(ana, first);
  check('booked: theirs, nobody\'s', booked && booked.agentId, null);
  check('the row names the customer, no lead, Seri\'s kind', await callbacksOf(ana), [
    { lead_id: null, agent_id: null, reason: 'ai_booked', done: false, because: null, done_by: null },
  ]);
  check(
    'recorded, naming the customer',
    (await pool.query(`SELECT list_customer_id, lead_id FROM activity_log WHERE action = 'callback.booked'`)).rows,
    [{ list_customer_id: ana, lead_id: null }]
  );
  check('Twilio asking again books nothing', await book(ana, first), null);
  const second = await seedListCall(pool, ana, { callSid: 'LC-2', outcome: 'answered', answeredBy: 'human' });
  await book(ana, second);
  check('a newer time replaces theirs: the older done, recorded, one open', await callbacksOf(ana), [
    { lead_id: null, agent_id: null, reason: 'ai_booked', done: true, because: 'rebooked', done_by: null },
    { lead_id: null, agent_id: null, reason: 'ai_booked', done: false, because: null, done_by: null },
  ]);

  console.log('\nwhat the table refuses');
  const lead = (await pool.query(`INSERT INTO leads (phone, first_name) VALUES ('+15550004099', 'Lee') RETURNING id`)).rows[0].id;
  check(
    'both a lead and a list customer',
    await refusedBy(() =>
      pool.query(`INSERT INTO callbacks (lead_id, list_customer_id, scheduled_at, reason, booked_by_call_id) VALUES ($1, $2, now(), 'ai_booked', $3)`, [lead, ana, first])
    ),
    'callbacks_one_party'
  );
  check('neither', await refusedBy(() => pool.query(`INSERT INTO callbacks (agent_id, scheduled_at) VALUES ($1, now())`, [maya])), 'callbacks_one_party');
  check(
    'one an agent booked, for a list customer',
    await refusedBy(() => pool.query(`INSERT INTO callbacks (list_customer_id, agent_id, scheduled_at) VALUES ($1, $2, now())`, [ana, maya])),
    'callbacks_list_customer_ai_only'
  );
  const third = await seedListCall(pool, ana, { callSid: 'LC-3', outcome: 'answered' });
  check(
    'a second open one',
    await refusedBy(() =>
      pool.query(`INSERT INTO callbacks (list_customer_id, scheduled_at, reason, booked_by_call_id) VALUES ($1, now(), 'ai_booked', $2)`, [ana, third])
    ),
    'callbacks_one_open_per_list_customer'
  );

  console.log('\nthe lead\'s screens never count one');
  const all = await listCallbacks({ agentId: 'all', when: 'all' });
  check('My Callbacks, every agent\'s: none of theirs', [all.callbacks.length, Object.values(all.counts).every((c) => c === 0)], [0, true]);
  const dashboard = await getDashboard({ id: maya }, 'today');
  check('the dashboard\'s callbacks due: none', [dashboard.team.callbacksDue, dashboard.team.callbacksOverdue], [0, 0]);
  const open = (await pool.query(`SELECT id FROM callbacks WHERE list_customer_id = $1 AND done_at IS NULL`, [ana])).rows[0].id;
  check('a callback\'s edit cannot reach it', await updateCallback(open, maya, true, { done: true }), { ok: false, reason: 'not_found' });

  console.log('\neach way of getting back to them finishes it');
  await setListStatus(ana, 'sms', maya);
  check('their status set', (await callbacksOf(ana)).at(-1), { lead_id: null, agent_id: null, reason: 'ai_booked', done: true, because: 'status_set', done_by: maya });

  const ben = await customer('Ben');
  await book(ben, await seedListCall(pool, ben, { callSid: 'LC-B1', outcome: 'answered' }));
  const placed = await startCustomerCall({ callSid: 'LC-B-REP', listCustomerId: ben, agentId: maya });
  check('a rep\'s call from their page', [placed.ok, (await callbacksOf(ben)).at(-1)?.because], [true, 'called_back']);

  const cal = await customer('Cal');
  await book(cal, await seedListCall(pool, cal, { callSid: 'LC-C1', outcome: 'answered' }));
  await pool.query(`UPDATE users SET taking_calls = true, ringable_until = now() + interval '2 minutes' WHERE id = $1`, [maya]);
  await pool.query(`UPDATE calls SET outcome = 'answered', ended_at = now() WHERE list_customer_id = $1 AND outcome IS NULL`, [ben]);
  const rang = await startIncomingCall({ callSid: 'LC-C-IN', fromPhone: '+15550004012', ringFree: true });
  const taken = await takeIncomingCall('LC-C-IN', maya);
  check('their call back taken', [rang.kind, taken.ok, (await callbacksOf(cal)).at(-1)?.because], ['list', true, 'answered']);
  await pool.query(`UPDATE calls SET outcome = 'answered', ended_at = now() WHERE twilio_call_sid = 'LC-C-IN'`);

  const dee = await customer('Dee');
  await book(dee, await seedListCall(pool, dee, { callSid: 'LC-D1', outcome: 'answered' }));
  const oneCall = await seedListCall(pool, dee, { callSid: 'LC-D-1', keyPressed: '1', answeredBy: 'human' });
  const tookOne = await takeTransfer(oneCall, maya);
  check('their 1 taken', [tookOne.ok, (await callbacksOf(dee)).at(-1)?.because], [true, 'transfer_taken']);

  const eve = await customer('Eve');
  await book(eve, await seedListCall(pool, eve, { callSid: 'LC-E1', outcome: 'answered' }));
  await pool.query(`UPDATE list_customers SET form_code = 'eve-code-f08', form_expires_at = now() + interval '1 month', result = 'form_sent' WHERE id = $1`, [eve]);
  const filled = await saveFormAnswers('eve-code-f08', {
    contactBy: 'email',
    phone: '+15550004014',
    email: 'eve@example.com',
    street: null,
    apt: null,
    city: null,
    state: null,
    zip: null,
  });
  check('the form filled - nobody\'s doing', [filled.kind, (await callbacksOf(eve)).at(-1)], [
    'saved',
    { lead_id: null, agent_id: null, reason: 'ai_booked', done: true, because: 'form_filled', done_by: null },
  ]);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
