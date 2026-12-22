/**
 * Arrivals against a real database - B09, docs/SCHEMA.md, `bucket_arrivals`.
 *
 * The real poll takes in two contacts from the stand-in account (`fake-ezt.ts`,
 * B24) - its read, its move, its send, none leaving this process - and each gets
 * one arrival in its transaction, marked moved once they are in the in-app group. Then what the table refuses: a result it does not
 * know, a `started` arrival with no conversation, a second arrival not yet moved,
 * a conversation that is another lead's or another bucket's; and, add-only, any
 * change but filling `moved_at` once, and every delete. Then taking a person in
 * (B23, `takeIn`): every decision of B22's, end to end - the rows written and
 * nothing else - a stale conversation expired, the skip, two buckets in one read,
 * and two takes of one phone racing.
 *
 *   scripts/live-checks.sh arrivals
 */
import { check, failureCount, refusedBy, rolledBack, verdict } from './check';
import { seedBucket, seedConversation, seedLead } from './seed';
import { antibiotics, ANTIBIOTICS_FLOW } from './live-flow';
import { recordArrival } from '../src/db/arrivals';
import { pool } from '../src/db/pool';
import { takeIn, type ArrivingContact } from '../src/db/take-in';
import { setMainGroup } from '../src/db/bucket-groups';
import { pollOnce } from '../src/worker/poller';
import { FakeEzt } from './fake-ezt';

/** EZ Texting, stood in for: the poller reads, moves and sends through it. */
const ezt = new FakeEzt().install();

const id = async (sql: string, values: unknown[] = []): Promise<number> => Number((await pool.query(sql, values)).rows[0].id);

// A lead, and a conversation, with no arrival: this check writes its arrivals itself.
let nextPhone = 300;
const lead = async () => (await seedLead(pool, { phone: `+15550000${nextPhone++}`, firstName: 'Lead', conversation: null })).leadId;
const conversation = (leadId: number, status = 'completed') =>
  id(`INSERT INTO conversations (lead_id, flow_id, status, score) VALUES ($1, ${ANTIBIOTICS_FLOW}, $2, 0) RETURNING id`, [leadId, status]);

async function main() {
  const bucket = await antibiotics();

  console.log('the poller takes in two contacts');
  const group = ezt.group('Antibiotics');
  await setMainGroup(pool, bucket, 'Antibiotics', { list: ezt.listGroups });
  ezt.add(group, '+15550000201', { firstName: 'Open', source: 'API' });
  ezt.add(group, '+15550000202', { firstName: 'Opted', source: 'API', optOut: true });
  const minuteAgo = (await ezt.listContacts({ groupName: 'Antibiotics', size: 200 })).content.find((c) => c.phoneNumber === '15550000201')!.createdAt;
  // The database's clock, not this process's: `arrived_at` is the database's now().
  const before = (await pool.query(`SELECT now() AS at`)).rows[0].at;
  const [stats] = (await pollOnce()).buckets;
  check('one taken in, one suppressed, one opener sent - here, not to EZ Texting - both moved', [stats.inserted, stats.suppressed, stats.openersSent, ezt.sent.length, stats.moved], [1, 1, 1, 1, 2]);

  const arrivals = async () =>
    (
      await pool.query(
        `SELECT l.phone, a.bucket_id, a.ezt_added_at IS NOT NULL AS ezt_added_at_kept, a.source, a.result,
                a.conversation_id = c.id AS its_conversation, c.status AS conversation_status,
                a.moved_at >= a.arrived_at AS moved, a.arrived_at >= $1::timestamptz AND a.arrived_at <= now() AS arrived_when_taken_in
         FROM bucket_arrivals a JOIN leads l ON l.id = a.lead_id JOIN conversations c ON c.lead_id = l.id
         WHERE l.phone IN ('+15550000201', '+15550000202')
         ORDER BY l.phone`,
        [before]
      )
    ).rows;
  const taken = [
    { phone: '+15550000201', bucket_id: bucket, ezt_added_at_kept: true, source: 'API', result: 'started', its_conversation: true, conversation_status: 'open', moved: true, arrived_when_taken_in: true },
    { phone: '+15550000202', bucket_id: bucket, ezt_added_at_kept: true, source: 'API', result: 'blocked', its_conversation: true, conversation_status: 'suppressed', moved: true, arrived_when_taken_in: true },
  ];
  check('each has one arrival: its bucket, createdAt and source, what it did, its conversation, moved after it arrived', await arrivals(), taken);
  check('the createdAt kept is EZ Texting\'s', (await pool.query(`SELECT a.ezt_added_at = $1::timestamptz AS same FROM bucket_arrivals a JOIN leads l ON l.id = a.lead_id WHERE l.phone = '+15550000201'`, [minuteAgo])).rows[0].same, true);

  // Both moved out of the group: the next read finds nobody.
  const [again] = (await pollOnce()).buckets;
  check('a second poll: the group empty - nobody taken in', [again.fetched, again.inserted, again.suppressed], [0, 0, 0]);
  check('and neither has a second arrival', await arrivals(), taken);

  console.log('\nseeded as the poller takes in (B10, scripts/seed.ts)');
  {
    // The rows of a lead, as the poller or the seed wrote them - all but ids and
    // times, and `moved_at`: the seed's lead is as just taken in, the poller's
    // has been moved to the in-app group since (B24).
    const rowsOf = async (phone: string) =>
      (
        await pool.query(
          `SELECT a.ezt_added_at IS NOT NULL AS has_created_at,
                  c.status, c.step, c.flow_id, c.current_question_id,
                  a.bucket_id, a.result, a.source AS arrival_source, a.conversation_id = c.id AS its_conversation
           FROM leads l JOIN conversations c ON c.lead_id = l.id JOIN bucket_arrivals a ON a.lead_id = l.id
           WHERE l.phone = $1`,
          [phone]
        )
      ).rows;
    const at = new Date(minuteAgo);
    await seedLead(pool, { phone: '+15550000211', firstName: 'Open', source: 'API', received: at, conversation: { start: 'open' } });
    await seedLead(pool, { phone: '+15550000212', firstName: 'Opted', source: 'API', received: at, conversation: { start: 'suppressed' } });
    check('an open lead: the same rows as the poller\'s', await rowsOf('+15550000211'), await rowsOf('+15550000201'));
    check('a blocked lead: the same rows as the poller\'s', await rowsOf('+15550000212'), await rowsOf('+15550000202'));
    check(
      'dated when it was received - its row, and its arrival with its createdAt',
      (
        await pool.query(
          `SELECT a.ezt_added_at = $2::timestamptz AND l.created_at = $2::timestamptz AND a.arrived_at = $2::timestamptz AS dated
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
          `SELECT a.result, a.arrived_at = l.created_at AS dated_as_received, a.source
           FROM bucket_arrivals a JOIN leads l ON l.id = a.lead_id WHERE a.lead_id = $1 ORDER BY a.id`,
          [leadId]
        )
      ).rows;
    check('no conversation, no arrival', [later.conversationId, later.arrivalId, await arrivalsOf(later.leadId)], [null, null, []]);
    await seedConversation(pool, later.leadId, { start: 'open' });
    check('its first conversation brings its arrival, dated when the lead was received, with the source it was seeded with', await arrivalsOf(later.leadId), [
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
    const { bucketId: second, flowId: flow } = await seedBucket(pool, { key: 'second', name: 'Second' });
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


  console.log('\ntaking a person in (B23)');
  {
    const weight = await seedBucket(pool, { key: 'weightloss', name: 'Weight loss' });
    // Its flow given a first question, so a conversation can start there.
    await pool.query(
      `INSERT INTO flow_questions (flow_id, key, position, body, clarify_body, heading) VALUES ($1, 'q1', 10, 'Weight loss: reply 1 or 2', 'Weight loss: 1 or 2?', 'Interest')`,
      [weight.flowId]
    );
    const maya = await id(`INSERT INTO users (email, password_hash, name, role) VALUES ('maya.b23@example.com', 'x', 'Maya', 'agent') RETURNING id`);
    let n = 500;
    const phone = () => `+15550000${n++}`;
    const contact = (p: string, over: Partial<ArrivingContact> = {}): ArrivingContact => ({
      phone: p,
      firstName: 'Pat',
      lastName: null,
      email: null,
      source: 'API',
      createdAt: new Date().toISOString(),
      optOut: false,
      ...over,
    });
    /** A person's rows: their conversations and arrivals by bucket, and their block - with the blocks' records. */
    const rows = async (p: string) => {
      const lead = (await pool.query(`SELECT id FROM leads WHERE phone = $1`, [p])).rows[0];
      if (!lead) return null;
      const conversations = (
        await pool.query(
          `SELECT b.key, c.status FROM conversations c JOIN flows f ON f.id = c.flow_id JOIN buckets b ON b.id = f.bucket_id WHERE c.lead_id = $1 ORDER BY c.id`,
          [lead.id]
        )
      ).rows.map((r) => `${r.key} ${r.status}`);
      const arrivals = (
        await pool.query(
          `SELECT b.key, a.result, a.conversation_id IS NOT NULL AS names FROM bucket_arrivals a JOIN buckets b ON b.id = a.bucket_id WHERE a.lead_id = $1 ORDER BY a.id`,
          [lead.id]
        )
      ).rows.map((r) => `${r.key} ${r.result}${r.names ? ' (its conversation)' : ''}`);
      const block = (await pool.query(`SELECT reason FROM dnc_list WHERE phone = $1 AND released_at IS NULL`, [p])).rows[0]?.reason ?? null;
      const records = Number((await pool.query(`SELECT count(*) FROM activity_log WHERE action = 'dnc.blocked' AND detail->>'phone' = $1`, [p])).rows[0].count);
      return { conversations, arrivals, block, records };
    };
    /** Someone we hold, in antibiotics - their arrival there moved, as B24 will have, unless `unmoved`. */
    const known = async (conversation: Parameters<typeof seedLead>[1]['conversation'], over: { unmoved?: boolean; assignedTo?: number } = {}) => {
      const p = phone();
      const { leadId, conversationId } = await seedLead(pool, { phone: p, firstName: 'Pat', received: { ago: '3 days' }, conversation, assignedTo: over.assignedTo ?? null });
      if (!over.unmoved) await pool.query(`UPDATE bucket_arrivals SET moved_at = now() WHERE lead_id = $1 AND moved_at IS NULL`, [leadId]);
      return { p, leadId, conversationId };
    };
    const done = { status: 'completed', step: 30 } as const;
    const outcome = (r: Awaited<ReturnType<typeof takeIn>>) => (r.taken ? { result: r.result, newPerson: r.newPerson, openerOwed: r.openerOwed } : 'skipped');

    // A new person.
    const fresh = phone();
    check('a new person: saved and started, its first question owed', outcome(await takeIn(contact(fresh), bucket)), { result: 'started', newPerson: true, openerOwed: true });
    check('their rows: the conversation and its arrival, nothing else', await rows(fresh), {
      conversations: ['antibiotics open'],
      arrivals: ['antibiotics started (its conversation)'],
      block: null,
      records: 0,
    });
    const listed = phone();
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ($1, 'manual')`, [listed]);
    check('a new person on the DNC list: saved blocked, nothing owed', outcome(await takeIn(contact(listed), bucket)), { result: 'blocked', newPerson: true, openerOwed: false });
    check('a suppressed conversation and its arrival; the block as it was, no new record', await rows(listed), {
      conversations: ['antibiotics suppressed'],
      arrivals: ['antibiotics blocked (its conversation)'],
      block: 'manual',
      records: 0,
    });
    const released = phone();
    await pool.query(`INSERT INTO dnc_list (phone, reason, released_at, released_reason) VALUES ($1, 'stop_reply', now(), 'start_reply')`, [released]);
    check('a new person whose block was released: no block - started', outcome(await takeIn(contact(released), bucket)), { result: 'started', newPerson: true, openerOwed: true });
    const opted = phone();
    check('a new person opted out in EZ Texting: saved blocked', outcome(await takeIn(contact(opted, { optOut: true }), bucket)), { result: 'blocked', newPerson: true, openerOwed: false });
    check('and the number blocked, with its record', await rows(opted), {
      conversations: ['antibiotics suppressed'],
      arrivals: ['antibiotics blocked (its conversation)'],
      block: 'ezt_opt_out',
      records: 1,
    });

    // Someone we hold - each row of BUCKETS.md's tables.
    const optedKnown = await known(done);
    check('known, opted out, not blocked: the arrival only, and blocked', [outcome(await takeIn(contact(optedKnown.p, { optOut: true }), weight.bucketId)), await rows(optedKnown.p)], [
      { result: 'blocked', newPerson: false, openerOwed: false },
      { conversations: ['antibiotics completed'], arrivals: ['antibiotics started (its conversation)', 'weightloss blocked'], block: 'ezt_opt_out', records: 1 },
    ]);
    const suppressed = await known({ start: 'suppressed' });
    check('known, their newest conversation suppressed, no live block: blocked - nothing, ever', [outcome(await takeIn(contact(suppressed.p), weight.bucketId)), (await rows(suppressed.p))?.arrivals], [
      { result: 'blocked', newPerson: false, openerOwed: false },
      ['antibiotics blocked (its conversation)', 'weightloss blocked'],
    ]);

    const closedAs = async (value: string, reason: string | null, conversation: 'its' | 'none') => {
      const k = await known(done);
      await pool.query(`INSERT INTO dispositions (lead_id, agent_id, value, reason, conversation_id) VALUES ($1, $2, $3, $4, $5)`, [
        k.leadId,
        maya,
        value,
        reason,
        conversation === 'its' ? k.conversationId : null,
      ]);
      return k;
    };
    const wrong = await closedAs('closed', 'wrong_number', 'its');
    check('closed as Wrong number: the arrival only', [outcome(await takeIn(contact(wrong.p), weight.bucketId)), await rows(wrong.p)], [
      { result: 'wrong_number', newPerson: false, openerOwed: false },
      { conversations: ['antibiotics completed'], arrivals: ['antibiotics started (its conversation)', 'weightloss wrong_number'], block: null, records: 0 },
    ]);
    const retired = await closedAs('wrong_number', null, 'none');
    check('the retired `wrong_number`, saved with no conversation after theirs began: the same', outcome(await takeIn(contact(retired.p), weight.bucketId)), {
      result: 'wrong_number',
      newPerson: false,
      openerOwed: false,
    });
    const history = await closedAs('closed', 'wrong_number', 'its');
    await pool.query(`INSERT INTO conversations (lead_id, flow_id, status, step) VALUES ($1, ${ANTIBIOTICS_FLOW}, 'completed', 30)`, [history.leadId]);
    check('a wrong number since followed by another conversation: history - started', outcome(await takeIn(contact(history.p), weight.bucketId)), {
      result: 'started',
      newPerson: false,
      openerOwed: true,
    });
    for (const [label, reason] of [['Sold', 'sold'], ['Not interested', 'not_interested'], ['with no reason', null]] as const) {
      const k = await closedAs('closed', reason, 'its');
      check(`closed ${label}: started in the new bucket`, [outcome(await takeIn(contact(k.p), weight.bucketId)), (await rows(k.p))?.conversations], [
        { result: 'started', newPerson: false, openerOwed: true },
        ['antibiotics completed', 'weightloss open'],
      ]);
    }
    const expired = await known({ status: 'expired', step: 10 });
    check('their questions expired: started', outcome(await takeIn(contact(expired.p), weight.bucketId)), { result: 'started', newPerson: false, openerOwed: true });

    const answering = await known({ start: 'open' });
    check('answering this bucket\'s questions: mid-flow - the arrival only', [outcome(await takeIn(contact(answering.p), bucket)), await rows(answering.p)], [
      { result: 'mid_flow', newPerson: false, openerOwed: false },
      { conversations: ['antibiotics open'], arrivals: ['antibiotics started (its conversation)', 'antibiotics mid_flow'], block: null, records: 0 },
    ]);
    const held = await known({ start: 'open' });
    check('answering another bucket\'s: held - the arrival only, their questions as they were', [outcome(await takeIn(contact(held.p), weight.bucketId)), await rows(held.p)], [
      { result: 'held', newPerson: false, openerOwed: false },
      { conversations: ['antibiotics open'], arrivals: ['antibiotics started (its conversation)', 'weightloss held'], block: null, records: 0 },
    ]);
    const holding = await known(done, { assignedTo: maya });
    check('an agent holding them: held', outcome(await takeIn(contact(holding.p), weight.bucketId)), { result: 'held', newPerson: false, openerOwed: false });
    const gone = await id(`INSERT INTO users (email, password_hash, name, role, is_active) VALUES ('gone.b23@example.com', 'x', 'Gone', 'agent', false) RETURNING id`);
    const heldByGone = await known(done, { assignedTo: gone });
    check('held by an agent since deactivated: nobody holds them - started', outcome(await takeIn(contact(heldByGone.p), weight.bucketId)), {
      result: 'started',
      newPerson: false,
      openerOwed: true,
    });
    const calledBackDone = await known(done);
    await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at, reason, done_at) VALUES ($1, $2, now() - interval '1 day', 'booked', now())`, [calledBackDone.leadId, maya]);
    check('a callback already done: no bar - started', outcome(await takeIn(contact(calledBackDone.p), weight.bucketId)), { result: 'started', newPerson: false, openerOwed: true });
    const calledBack = await known(done);
    await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at, reason) VALUES ($1, $2, now() + interval '1 day', 'booked')`, [calledBack.leadId, maya]);
    check('an open callback: held', outcome(await takeIn(contact(calledBack.p), weight.bucketId)), { result: 'held', newPerson: false, openerOwed: false });
    // E02: a stranger who rang a pay-per-call number, the same phone arriving again from the group.
    const calledIn = await known({ status: 'called_in' });
    check('called in, nobody on them: started - texted the questions, as any returning lead', [outcome(await takeIn(contact(calledIn.p), bucket)), (await rows(calledIn.p))?.conversations], [
      { result: 'started', newPerson: false, openerOwed: true },
      ['antibiotics called_in', 'antibiotics open'],
    ]);
    const calledInHeld = await known({ status: 'called_in' }, { assignedTo: maya });
    check('called in, an agent on them: mid-flow - the arrival only', [outcome(await takeIn(contact(calledInHeld.p), bucket)), (await rows(calledInHeld.p))?.conversations], [
      { result: 'mid_flow', newPerson: false, openerOwed: false },
      ['antibiotics called_in'],
    ]);
    const reviewing = await known({ status: 'review', step: 10 });
    check('their newest conversation in review: held', outcome(await takeIn(contact(reviewing.p), weight.bucketId)), { result: 'held', newPerson: false, openerOwed: false });
    const oldReview = await known({ status: 'review', step: 10 });
    await pool.query(`INSERT INTO conversations (lead_id, flow_id, status, step) VALUES ($1, ${ANTIBIOTICS_FLOW}, 'completed', 30)`, [oldReview.leadId]);
    check('a review followed by another conversation: history - started', outcome(await takeIn(contact(oldReview.p), weight.bucketId)), { result: 'started', newPerson: false, openerOwed: true });
    const inHand = await known(done, { assignedTo: maya });
    check('this bucket already in hand - an agent holding them: mid-flow, not held', outcome(await takeIn(contact(inHand.p), bucket)), { result: 'mid_flow', newPerson: false, openerOwed: false });

    // An open conversation past its deadline: expired, then started.
    const stale = await known({ start: 'open' });
    await pool.query(`UPDATE conversations SET expires_at = now() - interval '1 hour' WHERE lead_id = $1`, [stale.leadId]);
    check('another bucket\'s questions past their deadline: expired, then started here', [outcome(await takeIn(contact(stale.p), weight.bucketId)), (await rows(stale.p))?.conversations], [
      { result: 'started', newPerson: false, openerOwed: true },
      ['antibiotics expired', 'weightloss open'],
    ]);
    const staleHere = await known({ start: 'open' });
    await pool.query(`UPDATE conversations SET expires_at = now() - interval '1 hour' WHERE lead_id = $1`, [staleHere.leadId]);
    check('this bucket\'s past their deadline: expired, and a new conversation here', [outcome(await takeIn(contact(staleHere.p), bucket)), (await rows(staleHere.p))?.conversations], [
      { result: 'started', newPerson: false, openerOwed: true },
      ['antibiotics expired', 'antibiotics open'],
    ]);
    const staleHeld = await known({ start: 'open' }, { assignedTo: maya });
    await pool.query(`UPDATE conversations SET expires_at = now() - interval '1 hour' WHERE lead_id = $1`, [staleHeld.leadId]);
    check('past their deadline but an agent holding them: held, and the conversation left for the sweep', [outcome(await takeIn(contact(staleHeld.p), weight.bucketId)), (await rows(staleHeld.p))?.conversations], [
      { result: 'held', newPerson: false, openerOwed: false },
      ['antibiotics open'],
    ]);

    // The skip: an arrival here not yet moved - the overlap reads the contact again.
    const again = await known({ start: 'open' }, { unmoved: true });
    const before = await rows(again.p);
    check('arrived here already, not yet moved: skipped - nothing written', [outcome(await takeIn(contact(again.p), bucket)), await rows(again.p)], ['skipped', before]);

    // Decision 6: two buckets in one read - the first takes them, the second holds them.
    const both = phone();
    const first = await takeIn(contact(both), bucket);
    const second = await takeIn(contact(both), weight.bucketId);
    check('two buckets in one read: started in the first, held in the second', [outcome(first), outcome(second), (await rows(both))?.arrivals], [
      { result: 'started', newPerson: true, openerOwed: true },
      { result: 'held', newPerson: false, openerOwed: false },
      ['antibiotics started (its conversation)', 'weightloss held'],
    ]);

    // Two takes of one new phone at once: the lead locked, one conversation.
    const raced = phone();
    const results = await Promise.all([takeIn(contact(raced), bucket), takeIn(contact(raced), bucket)]);
    check('two takes of one phone racing: one takes them in, the other skips', results.map(outcome).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))), [
      'skipped',
      { result: 'started', newPerson: true, openerOwed: true },
    ]);
    const racedKnown = await known(done);
    const knownResults = await Promise.all([takeIn(contact(racedKnown.p), weight.bucketId), takeIn(contact(racedKnown.p), weight.bucketId)]);
    check('two takes of someone we hold, racing: the lead locked - one starts them, the other skips', knownResults.map(outcome).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))), [
      'skipped',
      { result: 'started', newPerson: false, openerOwed: true },
    ]);
    check('one lead, one conversation, one arrival', [Number((await pool.query(`SELECT count(*) FROM leads WHERE phone = $1`, [raced])).rows[0].count), await rows(raced)], [
      1,
      { conversations: ['antibiotics open'], arrivals: ['antibiotics started (its conversation)'], block: null, records: 0 },
    ]);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
