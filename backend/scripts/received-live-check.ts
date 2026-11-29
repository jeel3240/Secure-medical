/**
 * "Received" and "Source" against a real database - B11, `db/lead-state.ts`.
 *
 * A lead's "Received" is its newest arrival that made the person new (`started`,
 * `held`), else the newest of the rest, else when its row was made; its source
 * is that arrival's. The rule is written in three forms - a look-up per lead
 * (`RECEIVED_SQL`, `SOURCE_SQL`), every lead's at once (`RECEIVED_JOIN`), and a
 * window (`receivedSinceSql`) - because each is fast where the others are slow
 * (docs/QUEUE.md and docs/ADMIN-LEADS.md, "How fast it is"). This seeds one lead
 * for each kind of history, checks the rule's answer for each, that the three
 * forms give the same answer for every lead and every window, and that the
 * look-ups read the indexes migration 029 built for them.
 *
 *   scripts/live-checks.sh received
 */
import { check, failureCount, verdict } from './check';
import { seedArrival, seedLead, type When } from './seed';
import {
  JOINED_RECEIVED_SQL,
  JOINED_SOURCE_SQL,
  RECEIVED_JOIN,
  RECEIVED_SQL,
  receivedSinceSql,
  SOURCE_SQL,
} from '../src/db/lead-state';
import { pool } from '../src/db/pool';

let nextPhone = 801;
const completed = { status: 'completed', step: 1, score: 90, tier: 'HOT' } as const;

/** A lead received `ago`, from `source`, with a conversation and its arrival as the poller writes them. */
async function lead(name: string, source: string, ago: string, conversation: Parameters<typeof seedLead>[1]['conversation'] = completed, arrival?: false) {
  return (await seedLead(pool, { phone: `+15550000${nextPhone++}`, firstName: name, source, received: { ago }, conversation, arrival })).leadId;
}

async function main() {
  const { rows: existing } = await pool.query(`SELECT count(*)::int AS n FROM leads`);
  if (existing[0].n > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }

  // A second bucket, with an active flow, for a person in two at once.
  const second = Number((await pool.query(`INSERT INTO buckets (key, name) VALUES ('second', 'Second') RETURNING id`)).rows[0].id);
  await pool.query(`INSERT INTO flows (key, name, responded_points, review_body, is_active, bucket_id) VALUES ('second', 'Second', 10, 'x', true, $1)`, [second]);

  const once = await lead('Once', 'API', '10 days');
  const back = await lead('Back', 'OldSource', '90 days');
  await seedArrival(pool, back, { result: 'started', at: { ago: '3 minutes' }, source: 'BackSource', conversation: completed });
  const held = await lead('Held', 'API', '60 days');
  await seedArrival(pool, held, { result: 'held', at: { ago: '1 hour' }, source: 'HeldSource' });
  const midFlow = await lead('MidFlow', 'API', '5 days', { start: 'open' });
  await seedArrival(pool, midFlow, { result: 'mid_flow', at: { ago: '1 minute' }, source: 'NotThis' });
  const wrongNumber = await lead('WrongNumber', 'API', '6 days');
  await seedArrival(pool, wrongNumber, { result: 'wrong_number', at: { ago: '2 minutes' }, source: 'NotThis' });
  const blockedOnly = await lead('BlockedOnly', 'Opted', '4 days', { start: 'suppressed' });
  const blockedThenBack = await lead('BlockedThenBack', 'Opted', '30 days', { start: 'suppressed' });
  await seedArrival(pool, blockedThenBack, { result: 'started', at: { ago: '2 days' }, source: 'AfterStart', conversation: { start: 'open' } });
  const backThenBlocked = await lead('BackThenBlocked', 'API', '7 days');
  await seedArrival(pool, backThenBlocked, { result: 'blocked', at: { ago: '1 hour' }, source: 'NotThis' });
  const gap = await lead('Gap', 'API', '2 days', completed, false);
  await pool.query(`UPDATE leads SET ezt_added_at = now() - interval '5 days' WHERE id = $1`, [gap]);
  const scriptOnly = await lead('ScriptOnly', 'API', '8 days', null);
  // Into the second bucket at the very moment it arrived in the first: the later row wins.
  const twoAtOnce = await lead('TwoAtOnce', 'First', '9 days');
  const firstAt: When = (await pool.query(`SELECT arrived_at FROM bucket_arrivals WHERE lead_id = $1`, [twoAtOnce])).rows[0].arrived_at;
  await seedArrival(pool, twoAtOnce, { bucket: second, result: 'started', at: firstAt, source: 'SecondRow', conversation: completed });

  console.log('the rule, for each kind of lead');
  const { rows } = await pool.query(
    `SELECT l.id,
            round(extract(epoch FROM now() - ${RECEIVED_SQL}) / 60)::int AS minutes, ${SOURCE_SQL} AS source,
            ${RECEIVED_SQL} AS received, ${JOINED_RECEIVED_SQL} AS joined_received, ${JOINED_SOURCE_SQL} AS joined_source
     FROM leads l ${RECEIVED_JOIN} ORDER BY l.id`
  );
  const of = (id: number) => rows.find((r) => r.id === id)!;
  const shown = (id: number) => [of(id).minutes, of(id).source];
  check('one arrival: its date and source', shown(once), [10 * 1440, 'API']);
  check('back for a new one: the new one', shown(back), [3, 'BackSource']);
  check('held for an agent: that counts as new', shown(held), [60, 'HeldSource']);
  check('re-delivered mid-flow: not new', shown(midFlow), [5 * 1440, 'API']);
  check('a wrong number: not new', shown(wrongNumber), [6 * 1440, 'API']);
  check('blocked when it arrived, and nothing since: the blocked arrival', shown(blockedOnly), [4 * 1440, 'Opted']);
  check('blocked, then back after START: the new one', shown(blockedThenBack), [2 * 1440, 'AfterStart']);
  check('back, then blocked: still the one before', shown(backThenBlocked), [7 * 1440, 'API']);
  check('no arrival: when its row was made, with no source - not the old column', shown(gap), [2 * 1440, null]);
  check('no conversation, so no arrival: the same', shown(scriptOnly), [8 * 1440, null]);
  check('two at the same moment: the later row', shown(twoAtOnce), [9 * 1440, 'SecondRow']);

  console.log('\nthe three forms agree');
  check('every lead\'s look-up and its joined row: the same date and source',
    rows.filter((r) => r.received.getTime() !== r.joined_received.getTime() || r.source !== r.joined_source).map((r) => r.id), []);
  // Every lead's own moment, and a millisecond either side: the edges, where a
  // window either takes a lead or does not.
  const cutoffs = rows.flatMap((r) => [-1, 0, 1].map((ms) => new Date(r.received.getTime() + ms)));
  const disagree: string[] = [];
  for (const at of cutoffs) {
    const byLookUp = (await pool.query(`SELECT l.id FROM leads l WHERE ${RECEIVED_SQL} >= $1 ORDER BY l.id`, [at])).rows.map((r) => r.id);
    const byWindow = (await pool.query(`SELECT l.id FROM leads l WHERE ${receivedSinceSql('$1::timestamptz')} ORDER BY l.id`, [at])).rows.map((r) => r.id);
    if (JSON.stringify(byLookUp) !== JSON.stringify(byWindow)) disagree.push(`${at.toISOString()}: ${byLookUp} / ${byWindow}`);
  }
  check(`the window takes the same leads as the look-up, at each of ${cutoffs.length} edges`, disagree, []);

  console.log('\nthe look-ups read their indexes');
  const client = await pool.connect();
  try {
    // A few rows read faster from the table, so the planner is told not to: what
    // is checked is that each index fits its look-up - that `MAKES_NEW` and the
    // index's expression still match (migration 029).
    await client.query(`SET enable_seqscan = off`);
    const plan = async (sql: string, values: unknown[] = []) =>
      (await client.query(`EXPLAIN (COSTS OFF) ${sql}`, values)).rows.map((r) => r['QUERY PLAN']).join('\n');
    check('one lead\'s "Received": the index alone',
      /Index Only Scan using bucket_arrivals_received_idx/.test(await plan(`SELECT ${RECEIVED_SQL}, ${SOURCE_SQL} FROM leads l WHERE l.id = $1`, [back])), true);
    check('every lead\'s at once: the same index, in its order',
      /Index Only Scan using bucket_arrivals_received_idx/.test(await plan(`SELECT ${JOINED_RECEIVED_SQL} FROM leads l ${RECEIVED_JOIN}`)), true);
    check('a window: the arrivals since, by when they arrived',
      /bucket_arrivals_arrived_idx/.test(await plan(`SELECT count(*) FROM leads l WHERE ${receivedSinceSql('now() - interval \'7 days\'')}`)), true);
  } finally {
    client.release();
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
