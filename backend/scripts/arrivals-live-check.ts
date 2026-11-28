/**
 * Arrivals against a real database - B09, docs/SCHEMA.md, `bucket_arrivals`.
 *
 * The real poll takes in two contacts, with EZ Texting's answers supplied here -
 * the list, and the send, which never leaves this process - and each gets one
 * arrival in its transaction. Then what the table refuses: a result it does not
 * know, a `started` arrival with no conversation, a second arrival not yet moved,
 * a conversation that is another lead's or another bucket's; and, add-only, any
 * change but filling `moved_at` once, and every delete.
 *
 *   scripts/live-checks.sh arrivals
 */
import { check, failureCount, refusedBy, rolledBack, verdict } from './check';
import { seedConversation, seedLead } from './seed';
import { antibiotics, ANTIBIOTICS_FLOW } from './live-flow';
import { recordArrival } from '../src/db/arrivals';
import { pool } from '../src/db/pool';
import * as eztClientModule from '../src/integrations/ezt-client';
import { pollOnce } from '../src/worker/poller';

/** The module the poller reads and sends through, so the check supplies both answers. */
const eztClient = eztClientModule as unknown as {
  listContacts: (...args: unknown[]) => Promise<unknown>;
  sendMessage: (...args: unknown[]) => Promise<unknown>;
};

const id = async (sql: string, values: unknown[] = []): Promise<number> => Number((await pool.query(sql, values)).rows[0].id);

// A lead, and a conversation, with no arrival: this check writes its arrivals itself.
let nextPhone = 300;
const lead = async () => (await seedLead(pool, { phone: `+15550000${nextPhone++}`, firstName: 'Lead', conversation: null })).leadId;
const conversation = (leadId: number, status = 'completed') =>
  id(`INSERT INTO conversations (lead_id, flow_id, status, score) VALUES ($1, ${ANTIBIOTICS_FLOW}, $2, 0) RETURNING id`, [leadId, status]);

async function main() {
  const bucket = await antibiotics();

  console.log('the poller takes in two contacts');
  const minuteAgo = new Date(Date.now() - 60_000).toISOString();
  const sent: unknown[][] = [];
  eztClient.sendMessage = async (...args: unknown[]) => {
    sent.push(args);
    return { id: 'live-check-1' };
  };
  eztClient.listContacts = async () => ({
    content: [
      { phoneNumber: '15550000201', firstName: 'Open', source: 'WebInterface', createdAt: minuteAgo, optOut: false, groups: [{ id: 'g1', name: process.env.EZT_GROUP! }] },
      { phoneNumber: '15550000202', firstName: 'Opted', source: 'API', createdAt: minuteAgo, optOut: true, groups: [{ id: 'g1', name: process.env.EZT_GROUP! }] },
    ],
    last: true,
  });
  // The database's clock, not this process's: `arrived_at` is the database's now().
  const before = (await pool.query(`SELECT now() AS at`)).rows[0].at;
  const stats = await pollOnce();
  check('one taken in, one suppressed, one opener sent - here, not to EZ Texting', [stats.inserted, stats.suppressed, stats.openersSent, sent.length], [1, 1, 1, 1]);

  const arrivals = async () =>
    (
      await pool.query(
        `SELECT l.phone, a.bucket_id, a.ezt_added_at = $1::timestamptz AS ezt_added_at_kept, a.source, a.result,
                a.conversation_id = c.id AS its_conversation, c.status AS conversation_status,
                a.moved_at, a.arrived_at >= $2::timestamptz AND a.arrived_at <= now() AS arrived_when_taken_in
         FROM bucket_arrivals a JOIN leads l ON l.id = a.lead_id JOIN conversations c ON c.lead_id = l.id
         WHERE l.phone IN ('+15550000201', '+15550000202')
         ORDER BY l.phone`,
        [minuteAgo, before]
      )
    ).rows;
  const taken = [
    { phone: '+15550000201', bucket_id: bucket, ezt_added_at_kept: true, source: 'WebInterface', result: 'started', its_conversation: true, conversation_status: 'open', moved_at: null, arrived_when_taken_in: true },
    { phone: '+15550000202', bucket_id: bucket, ezt_added_at_kept: true, source: 'API', result: 'blocked', its_conversation: true, conversation_status: 'suppressed', moved_at: null, arrived_when_taken_in: true },
  ];
  check('each has one arrival: its bucket, createdAt and source, what it did, its conversation, not moved', await arrivals(), taken);

  // Read again - inside the overlap - the two are phones we hold, and are skipped.
  const again = await pollOnce();
  check('a second poll skips both', [again.inserted, again.suppressed, again.skipped], [0, 0, 2]);
  check('and gives neither a second arrival', await arrivals(), taken);

  console.log('\nseeded as the poller takes in (B10, scripts/seed.ts)');
  {
    // The rows of a lead, as the poller or the seed wrote them - all but ids and times.
    const rowsOf = async (phone: string) =>
      (
        await pool.query(
          `SELECT l.source, l.ezt_added_at = a.ezt_added_at AS same_created_at,
                  c.status, c.step, c.flow_id, c.current_question_id,
                  a.bucket_id, a.result, a.source AS arrival_source, a.conversation_id = c.id AS its_conversation, a.moved_at
           FROM leads l JOIN conversations c ON c.lead_id = l.id JOIN bucket_arrivals a ON a.lead_id = l.id
           WHERE l.phone = $1`,
          [phone]
        )
      ).rows;
    const at = new Date(minuteAgo);
    await seedLead(pool, { phone: '+15550000211', firstName: 'Open', source: 'WebInterface', received: at, conversation: { start: 'open' } });
    await seedLead(pool, { phone: '+15550000212', firstName: 'Opted', source: 'API', received: at, conversation: { start: 'suppressed' } });
    check('an open lead: the same rows as the poller\'s', await rowsOf('+15550000211'), await rowsOf('+15550000201'));
    check('a blocked lead: the same rows as the poller\'s', await rowsOf('+15550000212'), await rowsOf('+15550000202'));
    check(
      'dated when it was received - the lead, its row and its arrival',
      (
        await pool.query(
          `SELECT l.ezt_added_at = $2::timestamptz AND l.created_at = $2::timestamptz AND a.arrived_at = $2::timestamptz AS dated
           FROM leads l JOIN bucket_arrivals a ON a.lead_id = l.id WHERE l.phone = $1`,
          ['+15550000211', at]
        )
      ).rows[0].dated,
      true
    );

    const later = await seedLead(pool, { phone: '+15550000213', source: 'API', received: { ago: '2 days' }, conversation: null });
    const arrivalsOf = async (leadId: number) =>
      (
        await pool.query(
          `SELECT a.result, a.arrived_at = l.ezt_added_at AS dated_as_received, a.source
           FROM bucket_arrivals a JOIN leads l ON l.id = a.lead_id WHERE a.lead_id = $1 ORDER BY a.id`,
          [leadId]
        )
      ).rows;
    check('no conversation, no arrival', [later.conversationId, later.arrivalId, await arrivalsOf(later.leadId)], [null, null, []]);
    await seedConversation(pool, later.leadId, { start: 'open' });
    check('its first conversation brings its arrival, dated when the lead was received', await arrivalsOf(later.leadId), [
      { result: 'started', dated_as_received: true, source: 'API' },
    ]);
    await pool.query(`UPDATE conversations SET status = 'expired' WHERE lead_id = $1`, [later.leadId]);
    const again = await seedConversation(pool, later.leadId, { status: 'open', step: 10 });
    check('asked again: a second conversation, not a second arrival', [again.arrivalId, (await arrivalsOf(later.leadId)).length], [null, 1]);
  }

  console.log('\nwhat the table refuses');
  const ada = await lead();
  const adaConversation = await conversation(ada);
  const arrive = (over: Record<string, unknown> = {}) => {
    const a = { lead_id: ada, bucket_id: bucket, result: 'started', conversation_id: adaConversation, ...over };
    return `INSERT INTO bucket_arrivals (lead_id, bucket_id, result, conversation_id)
            VALUES (${a.lead_id}, ${a.bucket_id}, ${a.result === null ? 'NULL' : `'${a.result}'`}, ${a.conversation_id ?? 'NULL'})`;
  };
  await rolledBack(pool, async (tried) => {
    check('a result it does not know', await tried(arrive({ result: 'sold' })), 'bucket_arrivals_result_known');
    check('no result', await tried(arrive({ result: null })), 'null value in column "result" of relation "bucket_arrivals" violates not-null constraint');
    check('`started` with no conversation', await tried(arrive({ conversation_id: null })), 'bucket_arrivals_started_has_conversation');
    // With no conversation, so the foreign key answers, not the conversation's own check.
    const loose = { result: 'blocked', conversation_id: null };
    check('a lead that is not there', await tried(arrive({ ...loose, lead_id: 999999 })), 'bucket_arrivals_lead_fk');
    check('a bucket that is not there', await tried(arrive({ ...loose, bucket_id: 999999 })), 'bucket_arrivals_bucket_fk');
    check('a conversation that is not there', await tried(arrive({ conversation_id: 999999 })), 'bucket_arrivals_conversation_fk');

    const othersConversation = await conversation(await lead());
    check(
      'another lead\'s conversation',
      await tried(arrive({ conversation_id: othersConversation })),
      `bucket_arrivals: conversation ${othersConversation} is not lead ${ada}'s in bucket ${bucket}`
    );

    // A second bucket, with a flow, and a conversation of Ada's in it.
    const second = await id(`INSERT INTO buckets (key, name) VALUES ('second', 'Second') RETURNING id`);
    const flow = await id(
      `INSERT INTO flows (key, name, responded_points, review_body, is_active, bucket_id) VALUES ('second', 'Second', 10, 'x', true, $1) RETURNING id`,
      [second]
    );
    const elsewhere = await id(`INSERT INTO conversations (lead_id, flow_id, status, score) VALUES ($1, $2, 'completed', 0) RETURNING id`, [ada, flow]);
    check(
      'another bucket\'s conversation',
      await tried(arrive({ conversation_id: elsewhere })),
      `bucket_arrivals: conversation ${elsewhere} is not lead ${ada}'s in bucket ${bucket}`
    );
    check('in its own bucket, it is allowed', await tried(arrive({ bucket_id: second, conversation_id: elsewhere })), 'allowed');

    check('`blocked` with no conversation is allowed - an existing person on do-not-call (B23)', await tried(arrive({ result: 'blocked', conversation_id: null })), 'allowed');
  });

  check('recordArrival writes one, and returns its id', typeof (await recordArrival(pool, {
    leadId: ada,
    bucketId: bucket,
    eztAddedAt: null,
    source: null,
    result: 'started',
    conversationId: adaConversation,
  })), 'number');
  check('a second not yet moved, for the same person and bucket', await refusedBy(() => pool.query(arrive())), 'bucket_arrivals_one_unmoved');
  check('a held one, with no conversation, is a second all the same', await refusedBy(() => pool.query(arrive({ result: 'held', conversation_id: null }))), 'bucket_arrivals_one_unmoved');

  console.log('\nadd-only');
  const arrival = await id(`SELECT id FROM bucket_arrivals WHERE lead_id = $1`, [ada]);
  const change = (set: string) => refusedBy(() => pool.query(`UPDATE bucket_arrivals SET ${set} WHERE id = $1`, [arrival]));
  const onlyMoved = "bucket_arrivals: only an arrival's moved_at can be written";
  check('its result cannot be changed', await change(`result = 'held'`), onlyMoved);
  check('nor its source', await change(`source = 'API'`), onlyMoved);
  check('nor when it arrived', await change(`arrived_at = now() - interval '1 day'`), onlyMoved);
  check('nor its conversation', await change(`conversation_id = NULL, result = 'blocked'`), onlyMoved);
  check('nor its source along with moved_at', await change(`moved_at = now(), source = 'API'`), onlyMoved);
  check('it cannot be deleted', await refusedBy(() => pool.query(`DELETE FROM bucket_arrivals WHERE id = $1`, [arrival])), 'bucket_arrivals is add-only: rows cannot be changed or deleted');
  // A lead whose only row is its arrival - a blocked person, no conversation.
  const blockedOnly = await lead();
  await pool.query(`INSERT INTO bucket_arrivals (lead_id, bucket_id, result) VALUES ($1, $2, 'blocked')`, [blockedOnly, bucket]);
  check('nor the lead it names', await refusedBy(() => pool.query(`DELETE FROM leads WHERE id = $1`, [blockedOnly])), 'bucket_arrivals_lead_fk');

  check('moved_at can be filled in', await change(`moved_at = now()`), 'allowed');
  const moved = "bucket_arrivals: a moved arrival cannot be changed";
  check('once: not again', await change(`moved_at = now() + interval '1 minute'`), moved);
  check('nor emptied', await change(`moved_at = NULL`), moved);
  check('nor anything else, once moved', await change(`source = 'API'`), moved);
  check('it cannot be deleted once moved either', await refusedBy(() => pool.query(`DELETE FROM bucket_arrivals WHERE id = $1`, [arrival])), 'bucket_arrivals is add-only: rows cannot be changed or deleted');
  check('once moved, the person can arrive in the bucket again', await refusedBy(() => pool.query(arrive({ result: 'mid_flow', conversation_id: null }))), 'allowed');
  check(
    'and both arrivals are kept',
    (await pool.query(`SELECT result, moved_at IS NOT NULL AS moved FROM bucket_arrivals WHERE lead_id = $1 ORDER BY id`, [ada])).rows,
    [
      { result: 'started', moved: true },
      { result: 'mid_flow', moved: false },
    ]
  );

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
