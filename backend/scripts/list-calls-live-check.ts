/**
 * Proves starting a list customer's call - C12, docs/CALL-LISTS.md, rules 3 and 4
 * - against a real Postgres: each refusal recorded and the stops written; the call
 * row and `call.started` together, naming the list customer; two starts at once,
 * one call; a pause and a start at once, never a call after the pause; a call
 * Twilio never confirmed closed `not_placed` and its try settled. The key and its
 * record (C15). Every end of a list call settling its customer's try with its
 * result, once, whichever path ends it (C16). A 2: the link's code and month with
 * the key, and its text - sent, unconfirmed, blocked or refused, before and after
 * the call settles - with EZ Texting replaced (C17).
 *
 * It writes rows, so it refuses to run against a database that holds any list:
 *
 *   scripts/live-checks.sh list-calls
 */
import { check, failureCount, verdict } from './check';
import { seedCallList, seedLead, seedListCall, seedListCustomer } from './seed';
import { closeFromTwilio } from '../src/api/left-open';
import { actOnVerdict, callsOnHold, failAutomatedCall, handListCallToSeri, keepCallResult, listCallResult, missTransfer, settleAutomatedCall } from '../src/db/auto-calls';
import { missedListCalls } from '../src/db/missed-list-calls';
import { closeUnplacedCalls } from '../src/db/auto-dial';
import { finishCall } from '../src/db/calls';
import { moveList } from '../src/db/call-lists';
import { listCallSpeech, startListCall } from '../src/db/list-calls';
import { sendFormText, type FormTextSend } from '../src/db/list-texts';
import { tidyLists } from '../src/db/list-dial';
import { pool } from '../src/db/pool';

let nextPhone = 500;
const phone = () => `+1555555${String(nextPhone++).padStart(4, '0')}`;
const anyone = () => true;

const refusals = async (listCustomerId: number) =>
  (
    await pool.query(
      `SELECT detail->>'reason' AS reason, lead_id, list_customer_id FROM activity_log WHERE action = 'call.refused' AND list_customer_id = $1 ORDER BY id`,
      [listCustomerId]
    )
  ).rows;
const resultOf = async (id: number) => (await pool.query(`SELECT result FROM list_customers WHERE id = $1`, [id])).rows[0].result;

async function main(): Promise<void> {
  const { rows: existing } = await pool.query(`SELECT count(*)::int AS n FROM call_lists`);
  if (existing[0].n > 0) {
    console.error('Refusing to run: this database already holds call lists. Use a scratch database.');
    process.exit(1);
  }
  const agent: number = (await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('rep@example.com', 'x', 'Rep', 'agent') RETURNING id`))
    .rows[0].id;
  const list = await seedCallList(pool, { state: 'calling', createdBy: agent });
  const customer = (opts: Partial<Parameters<typeof seedListCustomer>[2]> = {}) => seedListCustomer(pool, list, { phone: phone(), ...opts });

  console.log('\neach refusal, in order, recorded');
  {
    check('no such customer', await startListCall(999999, anyone), { ok: false, reason: 'not_found' });
    check(
      'recorded with the id kept, naming nobody',
      (await pool.query(`SELECT list_customer_id, detail FROM activity_log WHERE action = 'call.refused' AND (detail->>'listCustomerId')::int = 999999`)).rows,
      [{ list_customer_id: null, detail: { reason: 'not_found', direction: 'automated', listCustomerId: 999999 } }]
    );

    const paused = await seedCallList(pool, { state: 'paused', createdBy: agent });
    const inPaused = await seedListCustomer(pool, paused, { phone: phone() });
    check('their list paused: list_not_calling', await startListCall(inPaused, anyone), { ok: false, reason: 'list_not_calling' });

    const dncPhone = phone();
    const blocked = await customer({ phone: dncPhone });
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ($1, 'sms_stop')`, [dncPhone]);
    check('their phone now on the DNC list: blocked', await startListCall(blocked, anyone), { ok: false, reason: 'blocked' });
    check('and stopped - stopped_dnc - with its record', [await resultOf(blocked), (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'list_customer.stopped' AND list_customer_id = $1`, [blocked])).rows[0].n], ['stopped_dnc', 1]);

    const ungranted = await customer({ phone: phone(), grant: false });
    check('no permission to be called (F04): no_permission', await startListCall(ungranted, anyone), { ok: false, reason: 'no_permission' });
    check('recorded, not stopped', [
      (await pool.query(`SELECT detail->>'reason' AS reason FROM activity_log WHERE action = 'call.refused' AND list_customer_id = $1`, [ungranted])).rows.map((r) => r.reason),
      await resultOf(ungranted),
    ], [['no_permission'], null]);

    const leadPhone = phone();
    const aLead = await customer({ phone: leadPhone });
    await seedLead(pool, { phone: leadPhone, firstName: 'Lead', conversation: { start: 'open' } });
    check("their phone now a lead's: lead", await startListCall(aLead, anyone), { ok: false, reason: 'lead' });
    check('and stopped - stopped_lead', await resultOf(aLead), 'stopped_lead');

    const reached = await customer({ result: 'reached', tries: 1 });
    const later = await customer();
    await pool.query(`UPDATE list_customers SET next_try_at = now() + interval '1 day' WHERE id = $1`, [later]);
    const outOfTries = await customer({ tries: 5 });
    const aside = await customer({ setAside: 'duplicate' });
    const badNumber = await customer({ phone: null });
    check(
      'with a result, due later, out of tries, set aside, no phone: not_due',
      await Promise.all([reached, later, outOfTries, aside, badNumber].map((id) => startListCall(id, anyone))),
      Array(5).fill({ ok: false, reason: 'not_due' })
    );

    const sharedPhone = phone();
    const ringing = await customer({ phone: sharedPhone });
    await seedListCall(pool, ringing, { callSid: 'LIST-C12-1' });
    const otherList = await seedCallList(pool, { state: 'calling', createdBy: agent });
    const samePhone = await seedListCustomer(pool, otherList, { phone: sharedPhone });
    check('a call under way to them: under_way', await startListCall(ringing, anyone), { ok: false, reason: 'under_way' });
    check('or to their phone, from another list: under_way', await startListCall(samePhone, anyone), { ok: false, reason: 'under_way' });

    const notOurs = await customer();
    check('outside production, not a test number: not_test_number', await startListCall(notOurs, () => false), { ok: false, reason: 'not_test_number' });
    check('each recorded, naming the list customer and no lead', [...(await refusals(blocked)), ...(await refusals(notOurs))], [
      { reason: 'blocked', lead_id: null, list_customer_id: blocked },
      { reason: 'not_test_number', lead_id: null, list_customer_id: notOurs },
    ]);
    check('no call row for any of them', (await pool.query(`SELECT count(*)::int AS n FROM calls WHERE list_customer_id = ANY($1)`, [[blocked, aLead, reached, later, notOurs, inPaused]])).rows[0].n, 0);
  }

  console.log('\nstarted: the row and its record together');
  {
    const due = await customer();
    const started = await startListCall(due, anyone);
    check('started, with the phone to ring', started.ok && started.phone.startsWith('+1555555'), true);
    const callId = started.ok ? started.callId : 0;
    check(
      'an automated call, the customer\'s, no lead, no conversation, under way',
      (await pool.query(`SELECT direction, lead_id, list_customer_id, conversation_id, outcome, started_at IS NOT NULL AS started FROM calls WHERE id = $1`, [callId])).rows[0],
      { direction: 'automated', lead_id: null, list_customer_id: due, conversation_id: null, outcome: null, started: true }
    );
    check(
      'call.started, naming the list customer',
      (await pool.query(`SELECT lead_id, list_customer_id, detail FROM activity_log WHERE action = 'call.started' AND (detail->>'callId')::int = $1`, [callId])).rows,
      [{ lead_id: null, list_customer_id: due, detail: { callId, direction: 'automated' } }]
    );
    check('a second start while it is under way: under_way', await startListCall(due, anyone), { ok: false, reason: 'under_way' });
  }

  console.log('\ntwo starts at once: one call');
  {
    const twice = await customer();
    const both = await Promise.all([startListCall(twice, anyone), startListCall(twice, anyone)]);
    check('one started, the other under_way', both.map((r) => (r.ok ? 'started' : r.reason)).sort(), ['started', 'under_way']);
    check('one call row', (await pool.query(`SELECT count(*)::int AS n FROM calls WHERE list_customer_id = $1`, [twice])).rows[0].n, 1);
  }

  console.log('\na pause and a start at once: never a call after the pause');
  {
    await pool.query(`UPDATE settings SET value = 'true' WHERE key = 'call_lists_on'`);
    const racing = await seedCallList(pool, { state: 'calling', createdBy: agent });
    const waiting = await seedListCustomer(pool, racing, { phone: phone() });
    // A pause part-way: the list's row locked and paused, not yet committed.
    const pausing = await pool.connect();
    await pausing.query('BEGIN');
    await pausing.query(`SELECT id FROM call_lists WHERE id = $1 FOR UPDATE`, [racing]);
    await pausing.query(`UPDATE call_lists SET state = 'paused' WHERE id = $1`, [racing]);
    let settled = false;
    const start = startListCall(waiting, anyone).then((r) => {
      settled = true;
      return r;
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    check('the start waits for the pause', settled, false);
    await pausing.query('COMMIT');
    pausing.release();
    check('then sees it: list_not_calling, no call', [await start, (await pool.query(`SELECT count(*)::int AS n FROM calls WHERE list_customer_id = $1`, [waiting])).rows[0].n], [
      { ok: false, reason: 'list_not_calling' },
      0,
    ]);

    // The other way: a start part-way holds the list's row; the pause waits for it.
    await pool.query(`UPDATE call_lists SET state = 'calling' WHERE id = $1`, [racing]);
    const starting = await pool.connect();
    await starting.query('BEGIN');
    await starting.query(`SELECT id FROM call_lists WHERE id = $1 FOR SHARE`, [racing]);
    let paused = false;
    const pause = moveList(racing, 'pause', agent).then((m) => {
      paused = true;
      return m;
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    check('a pause waits for a start in progress', paused, false);
    await starting.query('COMMIT');
    starting.release();
    check('then pauses', (await pause).ok, true);
    await pool.query(`UPDATE settings SET value = 'false' WHERE key = 'call_lists_on'`);
  }

  console.log('\na call Twilio never confirmed: closed not_placed, its try settled');
  {
    const unconfirmed = await customer();
    const started = await startListCall(unconfirmed, anyone);
    const callId = started.ok ? started.callId : 0;
    await pool.query(`UPDATE calls SET started_at = now() - interval '11 minutes' WHERE id = $1`, [callId]);
    await closeUnplacedCalls();
    await pool.query(`UPDATE calls SET ended_at = now() - interval '2 minutes' WHERE id = $1`, [callId]);
    const tidy = await tidyLists();
    check('settled by the look\'s tidying', tidy.settled >= 1, true);
    check(
      'not_placed - no try, one call not placed, due again at once',
      (await pool.query(`SELECT tries, not_placed, next_try_at, result FROM list_customers WHERE id = $1`, [unconfirmed])).rows[0],
      { tries: 0, not_placed: 1, next_try_at: null, result: null }
    );
  }

  console.log('\nthe key, and its record (C15)');
  {
    const pressing = await customer({ firstName: 'Cleo', product: 'Doxy' });
    const call = await seedListCall(pool, pressing, { callSid: 'LIST-P1', answeredBy: 'human' });
    check(
      "the call's words: its list's lines and caller, the customer's own name and product",
      await listCallSpeech(call).then((sp) => sp && { id: sp.listCustomerId, caller: sp.callerName, firstName: sp.firstName, product: sp.product, ask: sp.lines.ask }),
      { id: pressing, caller: 'Test caller', firstName: 'Cleo', product: 'Doxy', ask: 'ask line' }
    );
    check('a lead\'s call has none', await listCallSpeech(999999), null);
    check('a 1, kept', await listCallResult(call, { key: '1' }), { saved: false, keySaved: true, takenByVerdict: false });
    check(
      'list_call.pressed with it, naming the list customer and no lead, the system\'s',
      (await pool.query(`SELECT actor_id, lead_id, list_customer_id, detail FROM activity_log WHERE action = 'list_call.pressed' AND (detail->>'callId')::int = $1`, [call])).rows,
      [{ actor_id: null, lead_id: null, list_customer_id: pressing, detail: { callId: call, key: '1' } }]
    );
    check(
      "Twilio's verdict right after the 1 - a beep: carry on - the key is seen, the voicemail never sent over it",
      await actOnVerdict(call, 'beep', async () => true),
      { action: 'carry_on', tookOver: false }
    );
    check('the call\'s result untouched by the verdict', (await pool.query(`SELECT script_result FROM calls WHERE id = $1`, [call])).rows[0].script_result, null);

  }

  console.log("\nthe call's end settles its customer's try, once, whichever path ends it (C16)");
  {
    const tryOf = async (id: number) =>
      (await pool.query(`SELECT tries, not_placed, result, next_try_at IS NOT NULL AS due_later FROM list_customers WHERE id = $1`, [id])).rows[0];
    const settledRecords = async (id: number) =>
      (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'list_customer.settled' AND list_customer_id = $1`, [id])).rows[0].n;
    const resultOfCall = async (id: number) => (await pool.query(`SELECT script_result FROM calls WHERE id = $1`, [id])).rows[0].script_result;
    const ended = async (callSid: string, outcome: 'answered' | 'no_answer') => {
      await finishCall({ callSid, outcome, durationSec: outcome === 'answered' ? 30 : 0 });
    };

    const ringing = await customer();
    const unanswered = await seedListCall(pool, ringing, { callSid: 'LIST-C16-U' });
    check('a first try: not the last - the voicemail promises another call', (await listCallSpeech(unanswered))?.lastTry, false);
    await ended('LIST-C16-U', 'no_answer');
    const out = await settleAutomatedCall(unanswered);
    check('/auto/status\'s settle: unanswered, and the try returned', [await resultOfCall(unanswered), out?.tries, out?.result], ['unanswered', 1, null]);
    check('its customer: one try, due again later', await tryOf(ringing), { tries: 1, not_placed: 0, result: null, due_later: true });
    const close = closeFromTwilio({
      callEnd: async () => ({ status: 'no-answer', durationSec: 0 }),
      finishCall,
      settleAutomatedCall,
      // A robot's list call is no call to us (E12): none of these is asked.
      incomingRings: async () => null,
      identityOf: (id) => `agent-${id}`,
      sendMissedCallText: async () => false,
      settleCallToUs: async () => undefined,
    });
    check('then the left-open sweep reaching the same call: ended already, settled again - nothing', await close('LIST-C16-U', unanswered), true);
    check('still one try, one record', [(await tryOf(ringing)).tries, await settledRecords(ringing)], [1, 1]);

    const bothAtOnce = await customer();
    const racing = await seedListCall(pool, bothAtOnce, { callSid: 'LIST-C16-R' });
    await ended('LIST-C16-R', 'no_answer');
    const both = await Promise.all([settleAutomatedCall(racing), close('LIST-C16-R', racing)]);
    check('/auto/status and closeFromTwilio at once: one settles it', [both[0] === null ? 'none' : 'settled', both[1]], ['settled', true]);
    check('one try, one record', [(await tryOf(bothAtOnce)).tries, await settledRecords(bothAtOnce)], [1, 1]);

    const fifth = await customer({ tries: 4 });
    const last = await seedListCall(pool, fifth, { callSid: 'LIST-C16-5' });
    check('the fifth try is the last: the last voicemail', (await listCallSpeech(last))?.lastTry, true);
    await ended('LIST-C16-5', 'no_answer');
    await settleAutomatedCall(last);
    check('the fifth unanswered: not_reached, never due again', await tryOf(fifth), { tries: 5, not_placed: 0, result: 'not_reached', due_later: false });

    const taken = await customer();
    const transfer = await seedListCall(pool, taken, { callSid: 'LIST-C16-T', answeredBy: 'human', keyPressed: '1', scriptResult: 'transferred', agentId: agent });
    await ended('LIST-C16-T', 'answered');
    await settleAutomatedCall(transfer);
    check('transferred, kept as it was: reached', [await resultOfCall(transfer), await tryOf(taken)], [
      'transferred',
      { tries: 1, not_placed: 0, result: 'reached', due_later: false },
    ]);

    const machine = await customer();
    const left = await seedListCall(pool, machine, { callSid: 'LIST-C16-M', answeredBy: 'machine' });
    check('a machine, no key: the voicemail', (await actOnVerdict(left, 'machine', async () => true))?.action, 'voicemail');
    await ended('LIST-C16-M', 'answered');
    await settleAutomatedCall(left);
    check('voicemail_left, kept: a try, due again later', [await resultOfCall(left), await tryOf(machine)], [
      'voicemail_left',
      { tries: 1, not_placed: 0, result: null, due_later: true },
    ]);

    const silent = await customer();
    const goodbye = await seedListCall(pool, silent, { callSid: 'LIST-C16-N', answeredBy: 'human' });
    await listCallResult(goodbye, { result: 'no_response' });
    await ended('LIST-C16-N', 'answered');
    await settleAutomatedCall(goodbye);
    check('no_response, kept: a try, due again later', [await resultOfCall(goodbye), await tryOf(silent)], [
      'no_response',
      { tries: 1, not_placed: 0, result: null, due_later: true },
    ]);

    const hungUp = await customer();
    const gone = await seedListCall(pool, hungUp, { callSid: 'LIST-C16-H', answeredBy: 'human' });
    await ended('LIST-C16-H', 'answered');
    await settleAutomatedCall(gone);
    check('answered, nothing kept: hung_up, a try', [await resultOfCall(gone), (await tryOf(hungUp)).tries], ['hung_up', 1]);

    const neverRang = await customer();
    const refused = await startListCall(neverRang, anyone);
    const refusedId = refused.ok ? refused.callId : 0;
    await failAutomatedCall(refusedId, { status: 429, code: 20429, forTheNumber: false });
    check('Twilio refusing the call, not for the number: not_placed - no try, due again at once', [await resultOfCall(refusedId), await tryOf(neverRang)], [
      'not_placed',
      { tries: 0, not_placed: 1, result: null, due_later: false },
    ]);
    check('settled with the failure, its record once', await settledRecords(neverRang), 1);

    const badNumber = await customer();
    const refusedForIt = await startListCall(badNumber, anyone);
    const forItId = refusedForIt.ok ? refusedForIt.callId : 0;
    await failAutomatedCall(forItId, { status: 400, code: 21211, forTheNumber: true });
    check('refused for the number: unanswered, a try', [await resultOfCall(forItId), (await tryOf(badNumber)).tries], ['unanswered', 1]);

    check("a lead's call settles no try: null", await (async () => {
      const lead = await seedLead(pool, { phone: phone(), firstName: 'Lead', conversation: { start: 'open' } });
      const leadCall = (
        await pool.query(
          `INSERT INTO calls (lead_id, conversation_id, direction, twilio_call_sid, outcome, started_at, ended_at)
           VALUES ($1, $2, 'automated', 'LEAD-C16', 'no_answer', now(), now()) RETURNING id`,
          [lead.leadId, lead.conversationId]
        )
      ).rows[0].id;
      return [await settleAutomatedCall(leadCall), await resultOfCall(leadCall)];
    })(), [null, 'unanswered']);
  }

  console.log("\na 2: the link with the key, then its text (C17)");
  {
    const BASE = 'https://app.example.com';
    const sent: string[] = [];
    const answer = (fn: () => Promise<{ id: string }>): FormTextSend => async (phones, body) => {
      sent.push(`${phones.join()} ${body}`);
      return fn();
    };
    const ok = (id: string) => answer(async () => ({ id }));
    const refuse = answer(() => Promise.reject(Object.assign(new Error('refused'), { response: { status: 400, data: { message: 'refused' } } })));
    const block = answer(() => Promise.reject(Object.assign(new Error('blocked'), { name: 'BlockedNumberError' })));
    const timeOut = answer(() => Promise.reject(Object.assign(new Error('timeout'), { code: 'ECONNABORTED' })));

    const customerOf = async (id: number) =>
      (
        await pool.query(
          `SELECT form_code, form_expires_at, result, tries, next_try_at IS NOT NULL AS due_later,
                  form_expires_at BETWEEN now() + interval '1 month' - interval '1 minute' AND now() + interval '1 month' AS month_on
           FROM list_customers WHERE id = $1`,
          [id]
        )
      ).rows[0];
    const textsOf = async (id: number) =>
      (await pool.query(`SELECT state, ezt_message_id, body FROM list_texts WHERE list_customer_id = $1 ORDER BY id`, [id])).rows;
    // Each record's detail, its text's id read as whether it names one.
    const recordsOf = async (id: number, action: string) =>
      (await pool.query(`SELECT detail FROM activity_log WHERE action = $2 AND list_customer_id = $1 ORDER BY id`, [id, action])).rows.map((r) =>
        'textId' in r.detail ? { ...r.detail, textId: typeof r.detail.textId } : r.detail
      );
    const resultOfCall = async (id: number) => (await pool.query(`SELECT script_result FROM calls WHERE id = $1`, [id])).rows[0].script_result;
    let sids = 0;
    /** A call to the customer, under way, its 2 kept. */
    const pressed = async (id: number) => {
      const call = await seedListCall(pool, id, { callSid: `LIST-C17-${++sids}`, answeredBy: 'human' });
      const kept = await listCallResult(call, { key: '2', result: 'link_sent' });
      return { call, kept, sid: `LIST-C17-${sids}` };
    };
    const settle = async (call: { call: number; sid: string }) => {
      await finishCall({ callSid: call.sid, outcome: 'answered', durationSec: 20 });
      return settleAutomatedCall(call.call);
    };

    const ann = await customer();
    const first = await pressed(ann);
    const annNow = await customerOf(ann);
    check('the 2 kept', first.kept, { saved: true, keySaved: true, takenByVerdict: false });
    check(
      'with it: link_sent, a code of 22 characters, a month on, Form sent',
      [await resultOfCall(first.call), /^[A-Za-z0-9_-]{22}$/.test(annNow.form_code), annNow.month_on, annNow.result],
      ['link_sent', true, true, 'form_sent']
    );
    check('list_call.pressed with it', await recordsOf(ann, 'list_call.pressed'), [{ callId: first.call, key: '2' }]);
    check('the text sent', await sendFormText(first.call, { formBase: BASE, send: ok('EZT-C17-1') }), 'sent');
    check(
      'its row: sent, EZ Texting\'s id, the link in its words - to their phone',
      [await textsOf(ann), sent.at(-1)?.startsWith('+1555555')],
      [[{ state: 'sent', ezt_message_id: 'EZT-C17-1', body: `form text ${BASE}/f/${annNow.form_code}` }], true]
    );
    check('list_customer.form_sent', await recordsOf(ann, 'list_customer.form_sent'), [{ callId: first.call, textId: 'number', eztMessageId: 'EZT-C17-1', confirmed: true }]);
    const sentBefore = sent.length;
    check('asked again for the same call: nothing sent', [await sendFormText(first.call, { formBase: BASE, send: ok('EZT-C17-X') }), sent.length], ['not_sent', sentBefore]);
    await settle(first);
    check('the call settles: form_sent, the tries over', await customerOf(ann).then((c) => [c.result, c.tries, c.due_later]), ['form_sent', 1, false]);
    const again = await pressed(ann);
    check('a 2 on another call while the text stands: the code and month kept, nothing sent', [
      await customerOf(ann).then((c) => [c.form_code, c.form_expires_at.getTime()]),
      await sendFormText(again.call, { formBase: BASE, send: ok('EZT-C17-Y') }),
    ], [[annNow.form_code, annNow.form_expires_at.getTime()], 'not_sent']);

    const bea = await customer();
    const refused = await pressed(bea);
    const beaCode = (await customerOf(bea)).form_code;
    check('refused before the call settled: failed', await sendFormText(refused.call, { formBase: BASE, send: refuse }), 'failed');
    check('the row failed, Form sent taken back', [await textsOf(bea).then((t) => t.map((r) => r.state)), (await customerOf(bea)).result], [['failed'], null]);
    check('list_customer.form_failed', await recordsOf(bea, 'list_customer.form_failed'), [
      { listId: list, callId: refused.call, textId: 'number', settled: false, result: null, nextTryAt: null },
    ]);
    await settle(refused);
    check('then the settle: a try like any - due the next calling day', await customerOf(bea).then((c) => [c.result, c.tries, c.due_later]), [null, 1, true]);
    const secondExpiry = (await customerOf(bea)).form_expires_at.getTime();
    const pressedAgain = await pressed(bea);
    const beaAgain = await customerOf(bea);
    check('a 2 on the next call: the same code, a new month', [beaAgain.form_code, beaAgain.form_expires_at.getTime() > secondExpiry, beaAgain.result], [beaCode, true, 'form_sent']);
    check('a new text, the refused one kept', [await sendFormText(pressedAgain.call, { formBase: BASE, send: ok('EZT-C17-2') }), await textsOf(bea).then((t) => t.map((r) => r.state))], [
      'sent',
      ['failed', 'sent'],
    ]);
    await settle(pressedAgain);
    check('settled: form_sent', (await customerOf(bea)).result, 'form_sent');

    const cal = await customer();
    const settledFirst = await pressed(cal);
    await settle(settledFirst);
    check('settled before the text: form_sent', (await customerOf(cal)).result, 'form_sent');
    await sendFormText(settledFirst.call, { formBase: BASE, send: refuse });
    check('then refused: the try redone - due the next calling day, the try kept', await customerOf(cal).then((c) => [c.result, c.tries, c.due_later]), [null, 1, true]);
    check('recorded, settled', (await recordsOf(cal, 'list_customer.form_failed'))[0].settled, true);

    const dee = await customer({ tries: 4 });
    const lastTry = await pressed(dee);
    await settle(lastTry);
    await sendFormText(lastTry.call, { formBase: BASE, send: refuse });
    check('refused after the last try settled: not_reached', await customerOf(dee).then((c) => [c.result, c.tries, c.due_later]), ['not_reached', 5, false]);

    const eve = await customer();
    const blocked = await pressed(eve);
    check('a blocked number: blocked', await sendFormText(blocked.call, { formBase: BASE, send: block }), 'blocked');
    check('the row blocked, the customer stopped_dnc, recorded', [
      await textsOf(eve).then((t) => t.map((r) => r.state)),
      (await customerOf(eve)).result,
      (await recordsOf(eve, 'list_customer.stopped')).map((d) => d.why),
    ], [['blocked'], 'stopped_dnc', ['dnc']]);
    await settle(blocked);
    check('then the settle: stopped_dnc kept, the try counted', await customerOf(eve).then((c) => [c.result, c.tries]), ['stopped_dnc', 1]);

    const fay = await customer();
    const blockedLate = await pressed(fay);
    await settle(blockedLate);
    await sendFormText(blockedLate.call, { formBase: BASE, send: block });
    check('blocked after the call settled as form_sent: stopped_dnc all the same', (await customerOf(fay)).result, 'stopped_dnc');

    const gus = await customer();
    const unsure = await pressed(gus);
    check('no answer in time: unconfirmed', await sendFormText(unsure.call, { formBase: BASE, send: timeOut }), 'unconfirmed');
    check('left sending, counted as sent - Form sent, recorded unconfirmed', [
      await textsOf(gus).then((t) => t.map((r) => r.state)),
      (await customerOf(gus)).result,
      (await recordsOf(gus, 'list_customer.form_sent')).map((d) => d.confirmed),
    ], [['sending'], 'form_sent', [false]]);

    const hal = await customer();
    const machine = await seedListCall(pool, hal, { callSid: 'LIST-C17-M', answeredBy: 'machine' });
    await actOnVerdict(machine, 'beep', async () => true);
    check('a 2 after the voicemail took the call: nothing kept', await listCallResult(machine, { key: '2', result: 'link_sent' }), { saved: false, keySaved: false, takenByVerdict: true });
    check('no code, no result, no text', [await customerOf(hal).then((c) => [c.form_code, c.result]), await sendFormText(machine, { formBase: BASE, send: ok('EZT-C17-Z') })], [[null, null], 'not_sent']);

    check(
      'the code is the customer\'s for good: changing it is refused',
      await pool.query(`UPDATE list_customers SET form_code = $2 WHERE id = $1`, [ann, 'B'.repeat(22)]).then(() => 'changed', (e: Error) => e.message),
      "list_customers: a form's code cannot be changed"
    );
  }

  console.log("\na 1 nobody took goes to Seri (F22)");
  {
    const yes = async () => true;
    const no = async () => false;
    const callOf = async (id: number) =>
      (await pool.query(`SELECT script_result, seri_ready_at IS NOT NULL AS seri FROM calls WHERE id = $1`, [id])).rows[0];
    const tries = async (id: number) =>
      (await pool.query(`SELECT tries, result, next_try_at IS NOT NULL AS due_later FROM list_customers WHERE id = $1`, [id])).rows[0];
    const onCard = async (id: number) => (await missedListCalls()).find((m) => m.listCustomerId === id);

    // Nobody free at the 1: hers.
    const kim = await customer({ firstName: 'Kim' });
    const kimCall = await seedListCall(pool, kim, { callSid: 'LIST-F22-1', keyPressed: '1', answeredBy: 'human' });
    check('a 1 nobody could take: hers', await handListCallToSeri(kimCall, yes, 'press_1'), true);
    check('marked hers, recorded with how the 1 went unanswered', [
      (await callOf(kimCall)).seri,
      (await pool.query(`SELECT detail->>'via' AS via FROM activity_log WHERE action = 'call.to_seri' AND list_customer_id = $1`, [kim])).rows,
    ], [true, [{ via: 'press_1' }]]);
    check('handed once', await handListCallToSeri(kimCall, yes, 'press_1'), false);
    const later = new Date(Date.now() + 2 * 24 * 3600_000);
    const kept = await keepCallResult({ callId: kimCall, result: 'callback_booked', blockNumber: false, callback: { at: later, note: 'Pressed 1; nobody was free - wants a call back.', timeZone: 'America/Phoenix' } });
    check('her result kept on the robot\'s list call, her callback theirs', [kept.saved, kept.callbackId !== null], [true, true]);
    check('on the card with her time', (await onCard(kim))?.callbackAt, later.toISOString());
    await finishCall({ callSid: 'LIST-F22-1', outcome: 'answered', durationSec: 120 });
    await settleAutomatedCall(kimCall);
    check('the try: reached - a person calls them then, the robot never again', await tries(kim), { tries: 1, result: 'reached', due_later: false });

    // On hold, the hold over: hers - and no longer on hold, so nobody offers it.
    const lee = await customer({ firstName: 'Lee' });
    const leeCall = await seedListCall(pool, lee, { callSid: 'LIST-F22-2', keyPressed: '1', answeredBy: 'human', heldAt: 'now' });
    check('on hold first', (await callsOnHold()).some((c) => c.callId === leeCall), true);
    await handListCallToSeri(leeCall, yes, 'hold');
    check('hers: the hold over for it - never offered or rechecked', (await callsOnHold()).some((c) => c.callId === leeCall), false);
    await keepCallResult({ callId: leeCall, result: 'hung_up', blockNumber: false });
    await finishCall({ callSid: 'LIST-F22-2', outcome: 'answered', durationSec: 40 });
    await settleAutomatedCall(leeCall);
    check('hung up on her: a try, due again', await tries(lee), { tries: 1, result: null, due_later: true });
    check('not on the card: she answered, nothing was missed', await onCard(lee), undefined);

    // She cannot: the busy line, transfer_missed - on the card, no callback; got back to, off it.
    const max = await customer({ firstName: 'Max' });
    const maxCall = await seedListCall(pool, max, { callSid: 'LIST-F22-3', keyPressed: '1', answeredBy: 'human' });
    check('she cannot take it: not hers', [await handListCallToSeri(maxCall, no, 'ring'), (await callOf(maxCall)).seri], [false, false]);
    await missTransfer(maxCall);
    await finishCall({ callSid: 'LIST-F22-3', outcome: 'answered', durationSec: 20 });
    await settleAutomatedCall(maxCall);
    const maxRow = await onCard(max);
    check('on the Missed calls card - one call, no callback', maxRow && { calls: maxRow.calls, callbackAt: maxRow.callbackAt }, { calls: 1, callbackAt: null });
    await pool.query(
      `INSERT INTO calls (list_customer_id, agent_id, direction, twilio_call_sid, outcome, started_at, ended_at) VALUES ($1, $2, 'outbound', 'LIST-F22-REP', 'answered', now(), now())`,
      [max, agent]
    );
    check('a rep called them from their page: off it', await onCard(max), undefined);

    // A lead's automated call is never handed here.
    const lead = (await seedLead(pool, { phone: phone(), firstName: 'Lou', conversation: { start: 'open' } })).leadId;
    const leadCall = Number(
      (
        await pool.query(
          `INSERT INTO calls (lead_id, conversation_id, direction, twilio_call_sid, started_at)
           SELECT $1, id, 'automated', 'LIST-F22-LEAD', now() FROM conversations WHERE lead_id = $1 RETURNING id`,
          [lead]
        )
      ).rows[0].id
    );
    check('a lead\'s call: never hers this way', await handListCallToSeri(leadCall, yes, 'ring'), false);
  }

  console.log("\nSeri's next-day call to a list customer is no try (F26)");
  {
    const nia = await customer({ firstName: 'Nia' });
    const missedOne = await seedListCall(pool, nia, { callSid: 'LIST-F26-1', keyPressed: '1', answeredBy: 'human', outcome: 'answered', scriptResult: 'hung_up' });
    await pool.query(`UPDATE calls SET seri_ready_at = now() - interval '8 days', try_settled_at = now() WHERE id = $1`, [missedOne]);
    const before = (await pool.query(`SELECT tries, result FROM list_customers WHERE id = $1`, [nia])).rows[0];
    const nextDay = Number(
      (
        await pool.query(
          `INSERT INTO calls (list_customer_id, direction, call_back_of, twilio_call_sid, started_at) VALUES ($1, 'automated', $2, 'LIST-F26-2', now()) RETURNING id`,
          [nia, missedOne]
        )
      ).rows[0].id
    );
    await finishCall({ callSid: 'LIST-F26-2', outcome: 'no_answer', durationSec: 0 });
    await settleAutomatedCall(nextDay);
    check('her next-day call ended unanswered: no try counted, no result written', (await pool.query(`SELECT tries, result FROM list_customers WHERE id = $1`, [nia])).rows[0], before);
    check('its try never settled - it was none', (await pool.query(`SELECT try_settled_at FROM calls WHERE id = $1`, [nextDay])).rows[0].try_settled_at, null);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
