/**
 * Proves db/dispositions.ts against a real Postgres.
 *
 * What mocks cannot show: that the disposition and the dnc_list block commit
 * together, that blocking reuses the one row a number is allowed, that a
 * blocked lead actually leaves the queue, that a block set by an agent looks
 * to everything downstream exactly like one set by a STOP reply - and, since
 * 2026-09-28, that a closing outcome takes a lead out of the queue and what
 * brings it back.
 *
 * It writes rows, so it refuses to run against a database that holds any:
 *
 *   docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE disp_check'
 *   DATABASE_URL=postgres://app:app@localhost:5433/disp_check node scripts/migrate.js
 *   DATABASE_URL=postgres://app:app@localhost:5433/disp_check JWT_SECRET=x \
 *     EZT_USERNAME=x EZT_PASSWORD=x npx ts-node --transpile-only scripts/dispositions-live-check.ts
 */
import { check, failureCount, refusedBy, verdict } from './check';
import { seedLead } from './seed';
import { pool } from '../src/db/pool';
import { setDisposition } from '../src/db/dispositions';
import { blockNumber, DNC_REASONS, releaseNumber } from '../src/db/dnc';
import { listQueue } from '../src/db/queue';
import { getTimeline } from '../src/db/timeline';
import { getLeadDetail } from '../src/db/lead-detail';
import { ANTIBIOTICS_FLOW } from './live-flow';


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

/** A lead that answered, so it qualifies for the queue (score > 0). */
async function makeQueuedLead(phone: string, name: string): Promise<number> {
  const { leadId } = await seedLead(pool, {
    phone,
    firstName: name,
    source: 'API',
    conversation: { status: 'completed', step: 3, score: 100, tier: 'HOT' },
  });
  return leadId;
}

const dncRow = async (phone: string) =>
  (
    await pool.query(
      `SELECT reason, released_at, released_reason FROM dnc_list WHERE phone = $1`,
      [phone]
    )
  ).rows[0] ?? null;

const inQueue = async (leadId: number) =>
  (await listQueue({})).leads.some((l: { id: number }) => l.id === leadId);

async function main(): Promise<void> {
  await refuseIfNotEmpty();

  const maya = await makeUser('Maya');

  console.log('\nclosing a lead');
  {
    const lead = await makeQueuedLead('+15550000501', 'Ordinary');
    const res = await setDisposition(lead, maya, 'closed', 'not_interested');

    check('is recorded', res.ok && res.disposition.value, 'closed');
    check('names the agent', res.ok && res.disposition.agentName, 'Maya');
    check('blocks nothing', res.ok && res.disposition.blockedNumber, false);
    check('writes no dnc row', await dncRow('+15550000501'), null);

    // Until 2026-09-28 the queue did not read dispositions, and this lead
    // stayed queued at full score for the next agent to call again.
    check('and the lead leaves the queue', await inQueue(lead), false);
  }

  console.log('\nretired values still close a lead they closed before');
  {
    let n = 510;
    for (const value of ['sold', 'not_interested', 'wrong_number']) {
      const lead = await makeQueuedLead(`+15550000${n++}`, value);
      await pool.query(`INSERT INTO dispositions (lead_id, agent_id, value) VALUES ($1, $2, $3)`, [lead, maya, value]);
      check(`${value}: out of the queue`, await inQueue(lead), false);
    }
    const lead = await makeQueuedLead(`+15550000${n++}`, 'no_answer');
    await pool.query(`INSERT INTO dispositions (lead_id, agent_id, value) VALUES ($1, $2, 'no_answer')`, [lead, maya]);
    check('no_answer: never closed anything, still in', await inQueue(lead), true);
  }

  console.log('\nwhat keeps or brings a closed lead back');
  {
    const wrote = await makeQueuedLead('+15550000521', 'Wrote');
    await setDisposition(wrote, maya, 'closed', 'not_interested');
    await pool.query(`UPDATE leads SET has_unread_inbound = true WHERE id = $1`, [wrote]);
    check('texting us afterwards brings it back, for a person to read', await inQueue(wrote), true);
    await pool.query(`UPDATE leads SET has_unread_inbound = false WHERE id = $1`, [wrote]);
    check('and once read it is closed again', await inQueue(wrote), false);

    // Until 2026-09-29 a held lead stayed in the queue as "Working - Maya"
    // after she closed it, until she pressed Back to queue. Closing now lets go
    // of it, so it leaves at once.
    const held = await makeQueuedLead('+15550000522', 'Held');
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [held, maya]);
    check('a held lead is in the queue', await inQueue(held), true);
    const closedHeld = await setDisposition(held, maya, 'closed', 'not_interested');
    check('closing it reports the release', closedHeld.ok && closedHeld.disposition.released, true);
    const claim = (await pool.query(`SELECT assigned_to, assigned_at FROM leads WHERE id = $1`, [held])).rows[0];
    check('the claim is cleared', [claim.assigned_to, claim.assigned_at], [null, null]);
    check('and it leaves the queue at once', await inQueue(held), false);

    const card = await getLeadDetail(held);
    check('the card says it is closed, and by whom', card?.closed?.by, 'Maya');
    check('and when', typeof card?.closed?.at === 'string' && card.closed.at.length > 0, true);

    // An unread reply the closing agent was looking at does not hold it in.
    const unread = await makeQueuedLead('+15550000527', 'Unread');
    await pool.query(
      `UPDATE leads SET assigned_to = $2, assigned_at = now(), has_unread_inbound = true WHERE id = $1`,
      [unread, maya]
    );
    await setDisposition(unread, maya, 'closed', 'not_interested');
    check('closing clears an unread reply too', await inQueue(unread), false);

    await pool.query(`UPDATE leads SET has_unread_inbound = true WHERE id = $1`, [held]);
    check('a text after closing reopens it on the card', (await getLeadDetail(held))?.closed, null);
    await pool.query(`UPDATE leads SET has_unread_inbound = false WHERE id = $1`, [held]);

    const dncHeld = await makeQueuedLead('+15550000528', 'DncHeld');
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [dncHeld, maya]);
    await setDisposition(dncHeld, maya, 'dnc');
    check('DNC releases it too', (await pool.query(`SELECT assigned_to FROM leads WHERE id = $1`, [dncHeld])).rows[0].assigned_to, null);

    const before = await makeQueuedLead('+15550000523', 'Before');
    await pool.query(
      `INSERT INTO callbacks (lead_id, agent_id, scheduled_at, created_at)
       VALUES ($1, $2, now() + interval '1 day', now() - interval '1 hour')`,
      [before, maya]
    );
    await setDisposition(before, maya, 'closed', 'not_interested');
    check('a callback booked before closing does not hold it', await inQueue(before), false);
    // And closing finishes it, so it leaves My Callbacks too - 2026-09-29.
    const open = await pool.query(`SELECT count(*)::int AS n FROM callbacks WHERE lead_id = $1 AND done_at IS NULL`, [before]);
    check('closing marks it done', open.rows[0].n, 0);

    const after = await makeQueuedLead('+15550000524', 'After');
    // Saved against its conversation, as the app saves every outcome (B04) - an
    // hour back, so the callback after it is booked after it.
    await pool.query(
      `INSERT INTO dispositions (lead_id, agent_id, value, conversation_id, created_at)
       VALUES ($1, $2, 'closed', (SELECT id FROM conversations WHERE lead_id = $1), now() - interval '1 hour')`,
      [after, maya]
    );
    await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at) VALUES ($1, $2, now() + interval '1 day')`, [after, maya]);
    check('a callback booked after closing reopens it', await inQueue(after), true);
    await pool.query(`UPDATE callbacks SET done_at = now() WHERE lead_id = $1`, [after]);
    check('and once that callback is done, it is closed again', await inQueue(after), false);
  }

  console.log('\nappend-only');
  {
    const lead = await makeQueuedLead('+15550000502', 'Repeat');
    await setDisposition(lead, maya, 'closed', 'not_interested');
    await setDisposition(lead, maya, 'closed', 'not_interested');

    const { rows } = await pool.query(
      `SELECT value FROM dispositions WHERE lead_id = $1 ORDER BY id`,
      [lead]
    );
    check('every one is kept', rows.map((r) => r.value), ['closed', 'closed']);

    const timeline = await getTimeline(lead);
    const values = (timeline ?? [])
      .filter((e) => e.kind === 'disposition')
      .map((e) => e.detail.value);
    check('and the timeline shows the sequence', values, ['closed', 'closed']);
  }

  console.log('\nthe DNC disposition');
  {
    const lead = await makeQueuedLead('+15550000503', 'Blocked');
    check('starts in the queue', await inQueue(lead), true);

    const res = await setDisposition(lead, maya, 'dnc');
    check('reports that it blocked the number', res.ok && res.disposition.blockedNumber, true);

    const row = await dncRow('+15550000503');
    check('writes a live dnc row', row?.released_at, null);
    // So the DNC screen can tell an agent's decision from a lead's own opt-out.
    check('recorded as the agent\'s decision', row?.reason, DNC_REASONS.agentDisposition);
    check('and the lead leaves the queue', await inQueue(lead), false);
    check('a finished conversation is left as it was', (await pool.query(`SELECT status FROM conversations WHERE lead_id = $1`, [lead])).rows[0].status, 'completed');

    // A lead still being asked the questions: the flow is over, as after a STOP.
    const midFlow = await makeQueuedLead('+15550000529', 'MidFlow');
    await pool.query(`UPDATE conversations SET status = 'open', step = 2 WHERE lead_id = $1`, [midFlow]);
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [midFlow, maya]);
    await setDisposition(midFlow, maya, 'dnc');
    check('an open conversation is suppressed', (await pool.query(`SELECT status FROM conversations WHERE lead_id = $1`, [midFlow])).rows[0].status, 'suppressed');
  }

  console.log('\nthe same row a STOP writes');
  {
    const phone = '+15550000504';
    const lead = await makeQueuedLead(phone, 'Both');

    // Blocked by a STOP first, then by an agent: one number, one row.
    await blockNumber(pool, phone, DNC_REASONS.smsStop);
    await setDisposition(lead, maya, 'dnc');

    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM dnc_list WHERE phone = $1`, [
      phone,
    ]);
    check('still one row for the number', rows[0].n, 1);
    check('carrying the newest reason', (await dncRow(phone))?.reason, DNC_REASONS.agentDisposition);

    // Jeel's decision, 2026-09-22: a START releases an agent's block too.
    const released = await releaseNumber(pool, phone);
    check('a START releases it', released, 1);
    check('and the lead returns to the queue', await inQueue(lead), true);

    const after = await dncRow(phone);
    check('the row is kept as the record', after?.released_reason, 'sms_start');
  }

  console.log('\nre-blocking after a release');
  {
    const phone = '+15550000505';
    const lead = await makeQueuedLead(phone, 'Again');

    await setDisposition(lead, maya, 'dnc');
    await releaseNumber(pool, phone);
    await setDisposition(lead, maya, 'dnc');

    const row = await dncRow(phone);
    check('the block is live again', row?.released_at, null);
    check('and the release columns are cleared', row?.released_reason, null);
    check('the lead is out of the queue', await inQueue(lead), false);
  }

  console.log('\nsomeone else holds it now (review M10), and an unread reply cleared (review M20)');
  {
    const sam = await makeUser('Sam');
    const lead = await makeQueuedLead('+15550000591', 'Taken');
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [lead, sam]);
    const res = await setDisposition(lead, maya, 'closed', 'not_interested');
    check('refused: not hers', res.ok === false && res.reason, 'not_yours');
    const after = (await pool.query(`SELECT assigned_to FROM leads WHERE id = $1`, [lead])).rows[0];
    check('Sam still holds it', after.assigned_to, sam);
    check('and nothing is written', (await pool.query(`SELECT count(*)::int AS n FROM dispositions WHERE lead_id = $1`, [lead])).rows[0].n, 0);

    const unread = await makeQueuedLead('+15550000592', 'Unread');
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now(), has_unread_inbound = true WHERE id = $1`, [unread, maya]);
    check('an outcome on her own lead with a reply unread is saved', (await setDisposition(unread, maya, 'closed', 'not_interested')).ok, true);
    const read = await pool.query(
      `SELECT actor_id, detail->>'because' AS because FROM activity_log WHERE lead_id = $1 AND action = 'reply.read'`,
      [unread]
    );
    check('and the reply is recorded read, by her, because of the outcome', read.rows, [{ actor_id: maya, because: 'outcome' }]);
  }

  console.log('\nwhy it was closed, and the conversation it closed (B04)');
  {
    // Two conversations: the outcome belongs to the newest, the one the agent saw.
    const lead = await makeQueuedLead('+15550000601', 'Sold');
    await pool.query(`UPDATE conversations SET created_at = now() - interval '2 days' WHERE lead_id = $1`, [lead]);
    const { rows: newer } = await pool.query(
      `INSERT INTO conversations (lead_id, flow_id, status, step, score, tier) VALUES ($1, ${ANTIBIOTICS_FLOW}, 'completed', 3, 90, 'HOT') RETURNING id`,
      [lead]
    );
    const res = await setDisposition(lead, maya, 'closed', 'sold');
    check('the reason and the newest conversation come back', res.ok && [res.disposition.reason, res.disposition.conversationId], ['sold', newer[0].id]);
    check('and are saved in the row',
      (await pool.query(`SELECT value, reason, conversation_id FROM dispositions WHERE lead_id = $1`, [lead])).rows,
      [{ value: 'closed', reason: 'sold', conversation_id: newer[0].id }]);
    check('the timeline says why', (await getTimeline(lead))?.filter((e) => e.kind === 'disposition').map((e) => e.detail),
      [{ value: 'closed', reason: 'sold' }]);
    check('so does the lead card', (await getLeadDetail(lead))?.closed?.reason, 'sold');

    // A Closed from before the reason was required (B52) - the old page's, or one
    // from before B04 - is written as it was then: setDisposition no longer takes one.
    const none = await makeQueuedLead('+15550000602', 'NoReason');
    await pool.query(`INSERT INTO dispositions (lead_id, agent_id, value) VALUES ($1, $2, 'closed')`, [none, maya]);
    check('a Closed with no reason, from before, is kept with none',
      (await pool.query(`SELECT reason FROM dispositions WHERE lead_id = $1`, [none])).rows, [{ reason: null }]);
    check('and reads Closed alone', [(await getLeadDetail(none))?.closed?.reason,
      (await getTimeline(none))?.filter((e) => e.kind === 'disposition').map((e) => e.detail)], [null, [{ value: 'closed' }]]);
    let thrown = '';
    try {
      await (setDisposition as (l: number, a: number, v: string) => Promise<unknown>)(none, maya, 'closed');
    } catch (err) {
      thrown = (err as Error).message;
    }
    check('a caller that slips past the types is stopped before anything is saved (B52)', thrown, 'A Closed needs its reason (B52).');

    const dnc = await makeQueuedLead('+15550000603', 'DncNoReason');
    const blocked = await setDisposition(dnc, maya, 'dnc');
    check('DNC has no reason', blocked.ok && blocked.disposition.reason, null);

    const bare = await seedLead(pool, { phone: '+15550000604', firstName: 'NoConversation', source: 'API', conversation: null });
    const noConversation = await setDisposition(bare.leadId, maya, 'closed', 'wrong_number');
    check('a lead with no conversation yet: saved, naming none', noConversation.ok && [noConversation.disposition.reason, noConversation.disposition.conversationId], ['wrong_number', null]);

    const write = (value: string, reason: string | null, conversationId: number | null = null) =>
      refusedBy(() => pool.query(`INSERT INTO dispositions (lead_id, agent_id, value, reason, conversation_id) VALUES ($1, $2, $3, $4, $5)`,
        [lead, maya, value, reason, conversationId]));
    check('the database refuses a reason on DNC', await write('dnc', 'sold'), 'dispositions_reason_only_closed');
    check('and a reason it does not know', await write('closed', 'moved_away'), 'dispositions_reason_known');
    check('and a conversation that does not exist', await write('closed', 'sold', 999999), 'dispositions_conversation_fk');
    check('each of the three is allowed on Closed',
      [await write('closed', 'sold'), await write('closed', 'not_interested'), await write('closed', 'wrong_number')],
      ['allowed', 'allowed', 'allowed']);
  }

  console.log('\nan unknown lead');
  {
    const res = await setDisposition(999999, maya, 'closed', 'not_interested');
    check('is rejected', res.ok === false && res.reason, 'lead_not_found');

    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM dispositions WHERE lead_id = 999999`);
    check('and nothing is written', rows[0].n, 0);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
