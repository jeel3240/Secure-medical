/**
 * Proves db/lead-detail.ts against a real Postgres.
 *
 * The jest tests mock the database, so they cover status codes and nothing
 * else. What lives only in the SQL: which conversation is picked when a lead
 * has several, that a released dnc_list row no longer raises the DNC flag, and
 * that a claim by a deactivated agent is not reported as a holder.
 *
 * It writes rows, so it refuses to run against a database that holds any:
 *
 *   docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE detail_check'
 *   DATABASE_URL=postgres://app:app@localhost:5433/detail_check node scripts/migrate.js
 *   DATABASE_URL=postgres://app:app@localhost:5433/detail_check JWT_SECRET=x \
 *     EZT_USERNAME=x EZT_PASSWORD=x npx ts-node --transpile-only scripts/lead-detail-live-check.ts
 */
import { check, failureCount, verdict } from './check';
import { seedArrival, seedBucket, seedConversation, seedLead } from './seed';
import { pool } from '../src/db/pool';
import { getLeadDetail, saveLeadDetails } from '../src/db/lead-detail';
import { takeIn } from '../src/db/take-in';
import { antibiotics } from './live-flow';
import { listQueue } from '../src/db/queue';
import { replyAs, startFlow } from './live-flow';


async function refuseIfNotEmpty(): Promise<void> {
  const { rows } = await pool.query(`SELECT count(*)::int AS leads FROM leads`);
  if (rows[0].leads > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }
}

async function makeLead(
  phone: string,
  over: { firstName?: string | null; lastName?: string | null; source?: string | null; unread?: boolean } = {}
): Promise<number> {
  const seeded = await seedLead(pool, {
    phone,
    firstName: over.firstName ?? 'Jordan',
    lastName: over.lastName ?? 'Meyer',
    source: over.source ?? 'API',
    unread: over.unread ?? false,
    conversation: null,
  });
  return seeded.leadId;
}

async function makeUser(name: string, active = true): Promise<number> {
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role, is_active)
     VALUES ($1, 'x', $2, 'agent', $3) RETURNING id`,
    [`${name.toLowerCase()}@example.com`, name, active]
  );
  return rows[0].id;
}

async function main(): Promise<void> {
  await refuseIfNotEmpty();

  console.log('\na completed lead');
  {
    const lead = await makeLead('+15550000201');
    // Yes, Yes, Talk to an agent: 10 + 20 + 15 + 45 + 10.
    await startFlow(lead, ['1', '1', '2']);

    const d = await getLeadDetail(lead);
    check('score and tier', [d?.conversation?.score, d?.conversation?.tier], [100, 'HOT']);
    check(
      'chips read as words',
      d?.chips.map((c) => `${c.heading}: ${c.answer}`),
      ['Requested info: Yes', 'Used telemedicine: Yes', 'Next step: Talk to an agent']
    );
    check(
      'the breakdown adds up to the score',
      d?.breakdown.reduce((n, l) => n + l.points, 0),
      100
    );
    check('no flags raised - and, from EZ Texting, may be texted', d?.flags, { dnc: false, needsReview: false, unread: false, expired: false, missedCall: false, missedYes: false, mayText: true });
  }

  console.log('\nthe newest conversation wins');
  {
    const lead = await makeLead('+15550000202');
    // An old conversation that answered Yes and went quiet, then a new one
    // that answered No.
    const old = await startFlow(lead, ['1']);
    await pool.query(
      `UPDATE conversations SET status = 'expired', current_question_id = NULL, created_at = now() - interval '30 days' WHERE id = $1`,
      [old]
    );
    await startFlow(lead, ['2']);

    const d = await getLeadDetail(lead);
    // History stays on the lead; the card shows the conversation in play.
    check('reports the newer one', d?.conversation?.status, 'open');
    check('and its answer, not the old one', d?.chips.map((c) => c.answer), ['No']);
    check('expired flag follows the newest', d?.flags.expired, false);
  }

  console.log('\na blocked number');
  {
    const lead = await makeLead('+15550000203');
    await seedConversation(pool, lead, { status: 'suppressed', step: null, score: 10 });
    await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ($1, 'sms_stop')`, ['+15550000203']);

    check('raises the DNC flag', (await getLeadDetail(lead))?.flags.dnc, true);
    check('the permission apart from it: still granted', (await getLeadDetail(lead))?.flags.mayText, true);

    // A number that texted START is contactable again - migration 002.
    await pool.query(
      `UPDATE dnc_list SET released_at = now(), released_reason = 'sms_start' WHERE phone = $1`,
      ['+15550000203']
    );
    check('a released row no longer blocks', (await getLeadDetail(lead))?.flags.dnc, false);
  }

  console.log('\nflags');
  {
    const review = await makeLead('+15550000204', { unread: true });
    await seedConversation(pool, review, { status: 'review', step: 1, invalidCount: 2, score: 10 });
    const d = await getLeadDetail(review);
    check('needs review', d?.flags.needsReview, true);
    check('unread', d?.flags.unread, true);

    const expired = await makeLead('+15550000205');
    await seedConversation(pool, expired, { status: 'expired', step: 1, score: 10 });
    check('expired', (await getLeadDetail(expired))?.flags.expired, true);
  }

  console.log('\nwho is working it');
  {
    const lead = await makeLead('+15550000206');
    await seedConversation(pool, lead, { status: 'open', step: 1, score: 10 });

    const maya = await makeUser('Maya');
    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [lead, maya]);
    check('reports the holder', (await getLeadDetail(lead))?.claimedBy?.name, 'Maya');

    const gone = await makeUser('Gone', false);
    await pool.query(`UPDATE leads SET assigned_to = $2 WHERE id = $1`, [lead, gone]);
    // The queue ignores a deactivated agent's claim; the card has to agree, or
    // it would show a lead as held by someone who cannot work it.
    check('ignores a deactivated agent', (await getLeadDetail(lead))?.claimedBy, null);
  }

  console.log('\na part-way lead');
  {
    const lead = await makeLead('+15550000207');
    await startFlow(lead, ['1']);

    const d = await getLeadDetail(lead);
    check('shows only what was earned', d?.breakdown.map((l) => [l.label, l.points]), [['Responded', 10], ['Yes', 20]]);
    check('one chip per question answered - none for what is still to come', d?.chips.map((c) => c.heading), ['Requested info']);
  }

  console.log('\na lead with no conversation');
  {
    const lead = await makeLead('+15550000208');
    const d = await getLeadDetail(lead);
    check('returns the lead', d?.id, lead);
    check('with no conversation', d?.conversation, null);
    check('and an empty breakdown', d?.breakdown, []);
  }

  console.log('\na lead that does not exist');
  check('is null', await getLeadDetail(999999), null);

  console.log('\n"No", then offers');
  {
    const lead = await makeLead('+15550000209');
    await startFlow(lead, ['2', '1']);
    const d = await getLeadDetail(lead);
    check('the chips are the two questions they were asked', d?.chips.map((c) => `${c.heading}: ${c.answer}`), [
      'Requested info: No',
      'Offers: Special offers',
    ]);
    check('no completion award: they did not finish the questions', d?.breakdown.map((l) => [l.label, l.points]), [
      ['Responded', 10],
      ['No', 0],
      ['Special offers', 0],
    ]);
    check('and how it ended is on the card', [d?.conversation?.flow, d?.conversation?.endOutcome], ['antibiotics', 'offers']);
  }

  console.log('\nan answer keeps the word and the points it had when it was given');
  {
    const answersOf = async (lead: number) =>
      (
        await pool.query(
          `SELECT question_key, choice, label, points FROM conversation_answers WHERE lead_id = $1 ORDER BY position`,
          [lead]
        )
      ).rows;

    const early = await makeLead('+15550000230');
    await startFlow(early, ['1']);
    check('saved as its own row, when the answer is given', await answersOf(early), [
      { question_key: 'q1', choice: '1', label: 'Yes', points: 20 },
    ]);
    await replyAs(early, 'not sure');
    check('an unclear reply saves nothing', (await answersOf(early)).length, 1);
    await replyAs(early, '2');
    check('the next answer adds its own row and leaves the first', (await answersOf(early)).map((a) => a.label), ['Yes', 'No']);

    // The client renames choice 1 of question 1 and changes what it is worth.
    await pool.query(
      `UPDATE flow_choices SET label = 'Yes, I did', points = 25
       WHERE choice = '1' AND question_id = (
         SELECT fq.id FROM flow_questions fq JOIN flows f ON f.id = fq.flow_id WHERE f.key = 'antibiotics' AND fq.key = 'q1')`
    );
    const late = await makeLead('+15550000231');
    await startFlow(late, ['1']);
    const first = async (lead: number) => (await getLeadDetail(lead))?.breakdown.find((l) => l.code === 'q1_1');
    check('a lead who answers after the change gets the new word and points', await first(late), { code: 'q1_1', label: 'Yes, I did', heading: 'Requested info', points: 25 });
    check('one who answered before it keeps what they chose and earned', await first(early), { code: 'q1_1', label: 'Yes', heading: 'Requested info', points: 20 });

    // The queue holds finished leads; finish these two so it lists them.
    await replyAs(early, '2');
    await replyAs(late, '1');
    await replyAs(late, '2');
    const queue = (await listQueue({ limit: 200 })).leads;
    check('and in the queue', [queue.find((l) => l.id === early)?.answers[0].label, queue.find((l) => l.id === late)?.answers[0].label], [
      'Yes',
      'Yes, I did',
    ]);

    let refused = '';
    await pool.query(`UPDATE conversation_answers SET label = 'changed' WHERE lead_id = $1`, [early]).catch((err: Error) => {
      refused = err.message;
    });
    check('a saved answer cannot be edited', refused, 'conversation_answers is add-only: rows cannot be changed or deleted');
  }

  // The card's age and source are the newest arrival that made the person new -
  // B11, decision 3 (BUCKETS.md) - as the queue's and Admin > Leads' are.
  console.log('\n"Received" and "Source" from the newest arrival (B11)');
  {
    const completed = { status: 'completed', step: 1, q1: '1', q2: '1', q3: '1', score: 90, tier: 'HOT' } as const;
    const dbNow = async (): Promise<number> => (await pool.query(`SELECT now() AS t`)).rows[0].t.getTime();
    const card = async (id: number) => {
      const d = (await getLeadDetail(id))!;
      return [Math.round(((await dbNow()) - Date.parse(d.receivedAt!)) / 60_000), d.source];
    };
    const { leadId: back } = await seedLead(pool, { phone: '+15550000301', source: 'OldSource', received: { ago: '90 days' }, conversation: completed });
    await seedArrival(pool, back, { result: 'started', at: { ago: '3 minutes' }, source: 'WebInterface', conversation: completed });
    check('back for a new arrival: received three minutes ago, from its source this time', await card(back), [3, 'WebInterface']);

    const { leadId: redelivered } = await seedLead(pool, { phone: '+15550000302', source: 'API', received: { ago: '3 days' }, conversation: { start: 'open' } });
    await seedArrival(pool, redelivered, { result: 'mid_flow', at: { ago: '1 minute' }, source: 'WebInterface' });
    check('re-delivered mid-flow: still three days ago, from its first source', await card(redelivered), [3 * 1440, 'API']);

    const { leadId: gap } = await seedLead(pool, { phone: '+15550000303', source: 'API', received: { ago: '2 days' }, conversation: completed, arrival: false });
    check('no arrival: when its row was made, with no source', await card(gap), [2 * 1440, null]);
  }

  console.log('\nthe person\'s buckets (B30)');
  {
    const open = { status: 'open', step: 10 } as const;
    const done = { status: 'completed', step: 30, score: 40, tier: 'LOW' } as const;
    const bucketsOf = async (id: number) => {
      const d = (await getLeadDetail(id))!;
      return { buckets: d.buckets, count: d.bucketCount };
    };
    const abx = { key: 'antibiotics', name: 'Antibiotics' };

    const { leadId: one } = await seedLead(pool, { phone: '+15550000401', conversation: { start: 'open' } });
    check('one bucket: its own, current - and one bucket there', await bucketsOf(one), { buckets: [{ ...abx, current: true, held: false }], count: 1 });

    await seedBucket(pool, { key: 'weightloss', name: 'Weight loss' });
    const wl = { key: 'weightloss', name: 'Weight loss' };

    const { leadId: two } = await seedLead(pool, { phone: '+15550000402', received: { ago: '9 days' }, conversation: done });
    await seedArrival(pool, two, { result: 'started', at: { ago: '1 hour' }, bucket: 'weightloss', conversation: open });
    check('back for a second bucket: the new one current and first, then the first - two buckets there', await bucketsOf(two), {
      buckets: [{ ...wl, current: true, held: false }, { ...abx, current: false, held: false }],
      count: 2,
    });

    const { leadId: held } = await seedLead(pool, { phone: '+15550000403', received: { ago: '2 days' }, conversation: open });
    await seedArrival(pool, held, { result: 'held', at: { ago: '1 hour' }, bucket: 'weightloss' });
    check('arrived in a second bucket while active in the first: that one held, the first still current', await bucketsOf(held), {
      buckets: [{ ...abx, current: true, held: false }, { ...wl, current: false, held: true }],
      count: 2,
    });

    const { leadId: later } = await seedLead(pool, { phone: '+15550000404', received: { ago: '30 days' }, conversation: done });
    await seedArrival(pool, later, { result: 'held', at: { ago: '20 days' }, bucket: 'weightloss' });
    await seedArrival(pool, later, { result: 'started', at: { ago: '1 day' }, bucket: 'weightloss', conversation: open });
    check('held once, then back there and started: held no longer - its newest arrival counts', (await bucketsOf(later)).buckets, [
      { ...wl, current: true, held: false },
      { ...abx, current: false, held: false },
    ]);

    const { leadId: older } = await seedLead(pool, { phone: '+15550000405', received: { ago: '30 days' }, bucket: 'weightloss', conversation: done });
    await seedArrival(pool, older, { result: 'held', at: { ago: '2 days' }, bucket: 'antibiotics' });
    check('the current one first even when another arrival is newer', (await bucketsOf(older)).buckets.map((b) => b.key), ['weightloss', 'antibiotics']);

    const { leadId: none } = await seedLead(pool, { phone: '+15550000406', conversation: null });
    check('no arrival and no conversation: none', await bucketsOf(none), { buckets: [], count: 2 });

    const { leadId: noArrival } = await seedLead(pool, { phone: '+15550000407', conversation: open, arrival: false });
    check('a conversation with no arrival of its own: its bucket all the same, current', (await bucketsOf(noArrival)).buckets, [{ ...abx, current: true, held: false }]);
  }

  console.log('\na lead\'s name and email, as an agent types them (E06)');
  {
    const maya = (await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('maya.e06@example.com', 'x', 'Maya', 'agent') RETURNING id`)).rows[0].id as number;
    const { leadId } = await seedLead(pool, { phone: '+15550000960', firstName: null, conversation: { status: 'called_in' } });
    const records = async () =>
      (await pool.query(`SELECT actor_id, detail->'changed' AS changed FROM activity_log WHERE action = 'lead.details_saved' AND lead_id = $1 ORDER BY id`, [leadId])).rows;

    const saved = await saveLeadDetails(leadId, maya, { firstName: 'Priya', lastName: 'Sharma', email: 'priya@example.com' });
    check('saved: the lead\'s row, and what changed', [saved.ok && saved.changed, (await getLeadDetail(leadId))?.firstName, (await getLeadDetail(leadId))?.email], [
      ['firstName', 'lastName', 'email'],
      'Priya',
      'priya@example.com',
    ]);
    check('recorded by her, each field from and to', await records(), [
      {
        actor_id: maya,
        changed: {
          firstName: { from: null, to: 'Priya' },
          lastName: { from: null, to: 'Sharma' },
          email: { from: null, to: 'priya@example.com' },
        },
      },
    ]);
    const same = await saveLeadDetails(leadId, maya, { firstName: 'Priya' });
    check('nothing changed: nothing written, nothing recorded', [same.ok && same.changed, (await records()).length], [[], 1]);
    await saveLeadDetails(leadId, maya, { email: null });
    check('cleared: the old email kept in the record', (await records())[1]?.changed, { email: { from: 'priya@example.com', to: null } });
    check('a field not sent is left as it was', (await getLeadDetail(leadId))?.lastName, 'Sharma');
    check('no such lead', await saveLeadDetails(999999, maya, { firstName: 'X' }), { ok: false, why: 'not_found' });

    // The same phone arriving from EZ Texting with another name: the poller saves a person once, by phone.
    await takeIn({ phone: '+15550000960', firstName: 'Pat', lastName: 'Other', email: 'pat@example.com', source: 'API', createdAt: new Date().toISOString(), optOut: false }, await antibiotics());
    check('the poller taking the phone again keeps what she typed', [(await getLeadDetail(leadId))?.firstName, (await getLeadDetail(leadId))?.lastName], ['Priya', 'Sharma']);
  }

  console.log('\nwho may be texted (F03)');
  {
    const { leadId: cara } = await seedLead(pool, { phone: '+15550000399', firstName: 'Cara', source: 'called_in', conversation: { start: 'open' } });
    check('one who called us: no permission to be texted', (await getLeadDetail(cara))?.flags.mayText, false);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
