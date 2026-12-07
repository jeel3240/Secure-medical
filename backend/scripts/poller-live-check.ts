/**
 * Proves the two-group read against a real Postgres - B24, `pollOnce`
 * (worker/poller.ts), docs/POLLER.md. EZ Texting is the stand-in account of
 * `fake-ezt.ts`: its groups and contacts, and the poller's every call - the
 * read, the in-app group, the move, the text - answered from them.
 *
 * What it proves, each through the real poll: a new contact taken in, texted,
 * and moved to an in-app group the app made; a move that failed retried the next
 * cycle with no second arrival and no text; a returning person held or started
 * by B22's rules; two buckets in one read - the lower takes them, the higher
 * holds them; a 429 stopping the poll, the rest taken in next cycle; an unmoved
 * arrival of someone no longer in the group settled; a contact listed for a
 * group's name but not in it by its id, or of another source, left alone; a
 * bucket whose group is gone not read.
 *
 * And first, the switch-over (B25), as production meets it: a group holding the
 * leads the old poller took in, contacts it never took in, and contacts newer
 * than its checkpoint - only the new one texted; everyone moved, in two cycles;
 * every old arrival moved; `switched_over_at` filled and the record kept, once.
 *
 * The list lagging behind a move (B56), as the account's does: the switch-over
 * passing over those it just moved, and the read after it leaving alone the last
 * it moved - never taken in; someone just taken in, their questions ended, listed
 * again - left alone, never texted again.
 *
 * It writes rows, so it refuses to run against a database that holds any:
 *
 *   docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE poller_check'
 *   DATABASE_URL=postgres://app:app@localhost:5433/poller_check node scripts/migrate.js
 *   DATABASE_URL=postgres://app:app@localhost:5433/poller_check JWT_SECRET=x \
 *     EZT_USERNAME=x EZT_PASSWORD=x npx ts-node --transpile-only scripts/poller-live-check.ts
 */
import { check, failureCount, verdict } from './check';
import { FakeEzt } from './fake-ezt';
import { seedBucket, seedLead } from './seed';
import { pool } from '../src/db/pool';
import { bucketByKey, switchTexts } from '../src/db/buckets';
import { checkBucketGroups, readBucketGroups, setMainGroup } from '../src/db/bucket-groups';
import { setDisposition } from '../src/db/dispositions';
import { EztRateLimitError } from '../src/integrations/ezt-client';
import { pollOnce, type BucketPoll } from '../src/worker/poller';
import { SWITCH_OVER_BATCH } from '../src/core/switch-over';

async function refuseIfNotEmpty(): Promise<void> {
  const { rows } = await pool.query(`SELECT (SELECT count(*) FROM leads)::int AS leads, (SELECT count(*) FROM users)::int AS users`);
  if (rows[0].leads > 0 || rows[0].users > 0) {
    console.error('Refusing to run: this database already holds rows. Use a scratch database.');
    process.exit(1);
  }
}

const ezt = new FakeEzt().install();

/** One bucket's counts from a poll, but its time. */
const counts = (b: BucketPoll | undefined) => {
  if (!b) return undefined;
  const { durationMs: _ms, ...rest } = b;
  return rest;
};
const none = {
  fetched: 0,
  inserted: 0,
  returned: 0,
  noted: 0,
  skipped: 0,
  lagging: 0,
  suppressed: 0,
  openersSent: 0,
  moved: 0,
  settled: 0,
  failed: 0,
  whole: true,
  switchingOver: false,
  fromBefore: 0,
  switchedOver: null,
};

/** A person's arrivals, oldest first: bucket key, result, moved. */
async function arrivals(phone: string) {
  const { rows } = await pool.query(
    `SELECT b.key, a.result, a.moved_at IS NOT NULL AS moved
     FROM bucket_arrivals a JOIN buckets b ON b.id = a.bucket_id JOIN leads l ON l.id = a.lead_id
     WHERE l.phone = $1 ORDER BY a.id`,
    [phone]
  );
  return rows.map((r) => [r.key, r.result, r.moved]);
}
/** A bucket's flow given one question, `<name>: Hi {first_name}, reply 1 or 2`, and its two choices. */
async function oneQuestion(flowId: number, name: string): Promise<void> {
  const q1 = (
    await pool.query(
      `INSERT INTO flow_questions (flow_id, key, position, body, clarify_body, heading)
       VALUES ($1, 'q1', 10, $2, 'Reply 1 or 2', 'Interest') RETURNING id`,
      [flowId, `${name}: Hi {first_name}, reply 1 or 2`]
    )
  ).rows[0].id;
  await pool.query(
    `INSERT INTO flow_choices (flow_id, question_id, choice, label, words, points, reply_body, ending)
     VALUES ($1, $2, '1', 'Yes', '{yes}', 10, 'Thanks', 'completed'), ($1, $2, '2', 'No', '{no}', 0, 'Okay', 'declined')`,
    [flowId, q1]
  );
}

/** The texts sent to a phone, by their first words. */
const textsTo = (phone: string) => ezt.sent.filter((t) => t.to.includes(phone)).map((t) => t.message.split(' ').slice(0, 2).join(' '));

async function main(): Promise<void> {
  await refuseIfNotEmpty();
  const abx = (await bucketByKey(pool, 'antibiotics'))!;
  const main = ezt.group('Antibiotics');
  ezt.group('Antibiotics - sent');
  check('antibiotics given its main group by the command', (await setMainGroup(pool, abx, 'Antibiotics', { list: ezt.listGroups })).result, 'set');

  console.log('\nthe switch-over - B25, as production meets it');
  {
    check('none to run on a database with no past: 042 filled antibiotics\' in', (await pool.query(`SELECT switched_over_at IS NOT NULL AS done FROM buckets WHERE id = $1`, [abx])).rows[0].done, true);
    // Production's past: the old poller's checkpoint, half an hour ago, and
    // 042 leaving antibiotics' switch-over to run.
    const checkpoint = new Date(Date.now() - 30 * 60_000).toISOString();
    await pool.query(`INSERT INTO settings (key, value) VALUES ('ezt_poll_checkpoint', $1)`, [checkpoint]);
    await pool.query(`UPDATE buckets SET switched_over_at = NULL WHERE id = $1`, [abx]);
    const daysAgo = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const minuteAgo = new Date(Date.now() - 60_000).toISOString();
    // Leads the old poller took in - each with its arrival, unmoved, as 028 backfilled it.
    await seedLead(pool, { phone: '+15550000301', firstName: 'Old', received: { ago: '2 days' }, conversation: { status: 'completed', score: 40, tier: 'WARM', completedAt: { ago: '2 days' } } });
    await seedLead(pool, { phone: '+15550000302', firstName: 'Mid', received: { ago: '1 hour' }, conversation: { start: 'open' } });
    // One no longer in the group - taken out by hand, say: settled when it finishes.
    await seedLead(pool, { phone: '+15550000303', firstName: 'Gone', received: { ago: '3 days' }, conversation: { status: 'completed', score: 10, tier: 'LOW', completedAt: { ago: '3 days' } } });
    // One newer than the checkpoint the old poller had taken in all the same - behind a contact that failed.
    await seedLead(pool, { phone: '+15550000304', firstName: 'Late', received: { ago: '2 minutes' }, conversation: { start: 'open' } });
    ezt.add(main, '+15550000301', { firstName: 'Old', createdAt: daysAgo });
    ezt.add(main, '+15550000302', { firstName: 'Mid', createdAt: daysAgo });
    ezt.add(main, '+15550000304', { firstName: 'Late', createdAt: minuteAgo });
    // Contacts it never took in - older than its first look back, or before the app.
    const neverTaken = Array.from({ length: SWITCH_OVER_BATCH }, (_, i) => `+1555000${String(3100 + i)}`);
    for (const phone of neverTaken) ezt.add(main, phone, { createdAt: daysAgo });
    // And one the partner added after the old poller's last read: a lead to take in.
    ezt.add(main, '+15550000399', { firstName: 'New', createdAt: minuteAgo });
    const fromBefore = 2 + neverTaken.length;
    // The account's list a read behind each move, as it lags on the account (B56).
    ezt.listLag = 1;

    const first = await pollOnce();
    check(`the first cycle: ${SWITCH_OVER_BATCH} from before moved without a text; New taken in, texted, moved; Late only moved`, counts(first.buckets[0]), {
      ...none,
      bucketId: abx,
      fetched: fromBefore + 2,
      inserted: 1,
      openersSent: 1,
      moved: 2,
      whole: true,
      switchingOver: true,
      fromBefore: SWITCH_OVER_BATCH,
    });
    check('not finished: some from before still in the group', [ezt.inGroup(main).length, (await pool.query(`SELECT switched_over_at FROM buckets WHERE id = $1`, [abx])).rows[0].switched_over_at], [fromBefore - SWITCH_OVER_BATCH, null]);

    const second = await pollOnce();
    check('the second: the rest moved, and finished - its totals, and Gone\'s arrival settled', [second.buckets[0]?.fromBefore, second.buckets[0]?.switchedOver], [
      fromBefore - SWITCH_OVER_BATCH,
      { moved: fromBefore, takenIn: 1, settled: 1 },
    ]);
    check(`the list still behind the first cycle's moves (B56): the ${SWITCH_OVER_BATCH} moved from before passed over, New and Late read alone and left alone`, [
      second.buckets[0]?.fetched,
      second.buckets[0]?.lagging,
      ezt.readAlone.filter((p) => p === '+15550000399').length,
    ], [fromBefore + 2, SWITCH_OVER_BATCH + 2, 2]);
    const inApp = ezt.idOf('Antibiotics - In app');
    check('the in-app group made on the account, "Antibiotics - In app", and held by the bucket', [inApp !== undefined, (await readBucketGroups(pool)).find((b) => b.bucketId === abx)?.inApp?.id], [true, inApp]);
    check('everyone moved: the main group empty, all of them in the in-app group', [ezt.inGroup(main), ezt.inGroup(inApp!).length], [[], fromBefore + 2]);
    check('only New texted', ezt.sent.map((t) => t.to), [['+15550000399']]);
    check('every old arrival moved; New\'s and Late\'s their only one', [
      await arrivals('+15550000301'), await arrivals('+15550000302'), await arrivals('+15550000303'), await arrivals('+15550000304'), await arrivals('+15550000399'),
    ], [
      [['antibiotics', 'started', true]], [['antibiotics', 'started', true]], [['antibiotics', 'started', true]], [['antibiotics', 'started', true]], [['antibiotics', 'started', true]],
    ]);
    check('nobody it never took in made a lead', (await pool.query(`SELECT count(*)::int AS n FROM leads WHERE phone = ANY($1)`, [neverTaken])).rows[0].n, 0);
    check('Mid\'s questions still open, untouched', (await pool.query(`SELECT c.status FROM conversations c JOIN leads l ON l.id = c.lead_id WHERE l.phone = '+15550000302'`)).rows, [{ status: 'open' }]);
    check('switched_over_at filled', (await pool.query(`SELECT switched_over_at IS NOT NULL AS done FROM buckets WHERE id = $1`, [abx])).rows[0].done, true);
    const records = (await pool.query(`SELECT action, detail FROM activity_log WHERE action IN ('bucket.switch_over_moved', 'bucket.switched_over') ORDER BY id`)).rows;
    check('recorded: each cycle\'s moves, then the end - with the old checkpoint, the only record of it', records, [
      { action: 'bucket.switch_over_moved', detail: { bucketId: abx, moved: SWITCH_OVER_BATCH, takenIn: 1, fromGroupId: main, toGroupId: inApp } },
      { action: 'bucket.switch_over_moved', detail: { bucketId: abx, moved: fromBefore - SWITCH_OVER_BATCH, takenIn: 0, fromGroupId: main, toGroupId: inApp } },
      { action: 'bucket.switched_over', detail: { bucketId: abx, checkpoint, moved: fromBefore, takenIn: 1, settled: 1 } },
    ]);

    const third = await pollOnce();
    check('once: the next cycle is a read like any - the list still behind the last two it moved, never taken in: read alone, left alone (B56)', counts(third.buckets[0]), {
      ...none,
      bucketId: abx,
      fetched: 2,
      lagging: 2,
    });
    check('still: no lead made of anyone it never took in, only New texted', [
      (await pool.query(`SELECT count(*)::int AS n FROM leads WHERE phone = ANY($1)`, [neverTaken])).rows[0].n,
      ezt.sent.map((t) => t.to),
    ], [0, [['+15550000399']]]);
    ezt.listLag = 0;
    check('the list caught up: nothing listed, nothing of the switch-over', counts((await pollOnce()).buckets[0]), { ...none, bucketId: abx });
    check('and nothing more recorded', (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action IN ('bucket.switch_over_moved', 'bucket.switched_over')`)).rows[0].n, 3);
  }

  console.log('\na new contact: taken in, texted, moved');
  {
    const sentBefore = ezt.sent.length;
    ezt.add(main, '+15550000401', { firstName: 'Ann' });
    const stats = await pollOnce();
    check('one bucket read: Ann new, texted, moved', counts(stats.buckets[0]), { ...none, bucketId: abx, fetched: 1, inserted: 1, openersSent: 1, moved: 1 });
    check('texted antibiotics\' question 1, with her name', textsTo('+15550000401').length === 1 && ezt.sent.at(-1)!.message.includes('Ann'), true);
    const inApp = ezt.idOf('Antibiotics - In app')!;
    check('Ann out of the main group, in the in-app group', [ezt.inGroup(main), ezt.inGroup(inApp).includes('+15550000401')], [[], true]);
    check('her arrival: started, moved', await arrivals('+15550000401'), [['antibiotics', 'started', true]]);
    const again = await pollOnce();
    check('the next poll: the group empty, nothing done, nothing more texted', [counts(again.buckets[0]), ezt.sent.length - sentBefore], [{ ...none, bucketId: abx }, 1]);
  }

  console.log('\na move that failed - retried, no second arrival, no text');
  {
    ezt.add(main, '+15550000402', { firstName: 'Bo' });
    ezt.failNextMove = new Error('Request failed with status code 500');
    const first = await pollOnce();
    check('Bo taken in and texted, the move failed', counts(first.buckets[0]), { ...none, bucketId: abx, fetched: 1, inserted: 1, openersSent: 1, failed: 1 });
    check('still in the main group, his arrival unmoved', [ezt.inGroup(main), await arrivals('+15550000402')], [['+15550000402'], [['antibiotics', 'started', false]]]);
    const second = await pollOnce();
    check('the next poll: only the move', counts(second.buckets[0]), { ...none, bucketId: abx, fetched: 1, moved: 1 });
    check('one arrival, moved; one text', [await arrivals('+15550000402'), textsTo('+15550000402').length], [[['antibiotics', 'started', true]], 1]);
  }

  console.log('\nthe list lagging behind a move - B56, as B45 met it');
  {
    ezt.listLag = 2;
    ezt.add(main, '+15550000420', { firstName: 'Eve' });
    const first = await pollOnce();
    check('Eve taken in, texted, moved', counts(first.buckets[0]), { ...none, bucketId: abx, fetched: 1, inserted: 1, openersSent: 1, moved: 1 });
    // A "2" to the first question: her questions ended - listed and taken in again, she would be started again.
    await pool.query(
      `UPDATE conversations c SET status = 'completed', end_outcome = 'declined', completed_at = now() FROM leads l WHERE l.id = c.lead_id AND l.phone = '+15550000420'`
    );
    for (const read of ['the next read', 'and the one after']) {
      const again = await pollOnce();
      check(`${read}: the list still has her in the main group - read alone, out of it: left alone`, counts(again.buckets[0]), { ...none, bucketId: abx, fetched: 1, lagging: 1 });
    }
    check('one text, one arrival, her conversation as she ended it', [
      textsTo('+15550000420').length,
      await arrivals('+15550000420'),
      (await pool.query(`SELECT c.status FROM conversations c JOIN leads l ON l.id = c.lead_id WHERE l.phone = '+15550000420'`)).rows,
    ], [1, [['antibiotics', 'started', true]], [{ status: 'completed' }]]);
    check('the list caught up: nobody listed', counts((await pollOnce()).buckets[0]), { ...none, bucketId: abx });
    ezt.listLag = 0;
  }

  console.log('\na returning person - B22\'s rules');
  {
    ezt.add(main, '+15550000401');
    const midFlow = await pollOnce();
    check('Ann back while her questions are open: mid-flow - an arrival, no text, moved', counts(midFlow.buckets[0]), { ...none, bucketId: abx, fetched: 1, noted: 1, moved: 1 });
    check('her arrivals', await arrivals('+15550000401'), [['antibiotics', 'started', true], ['antibiotics', 'mid_flow', true]]);

    const agent = (await pool.query(`INSERT INTO users (email, password_hash, name, role) VALUES ('agent@example.com', 'x', 'Agent', 'agent') RETURNING id`)).rows[0].id;
    const { leadId: cara } = await seedLead(pool, {
      phone: '+15550000403',
      firstName: 'Cara',
      received: { ago: '3 days' },
      conversation: { status: 'completed', score: 90, tier: 'HOT', completedAt: { ago: '3 days' } },
    });
    await setDisposition(cara, agent, 'closed', 'sold');
    // Seeded with her arrival unmoved, as if a move had failed: a read without
    // her in the group settles it first - else she would be a move to retry.
    check('a read without her in the group settles her seeded arrival', (await pollOnce()).buckets[0]?.settled, 1);
    ezt.add(main, '+15550000403', { firstName: 'Cara' });
    const back = await pollOnce();
    check('Cara, closed as sold, back: started again - returned, texted, moved', counts(back.buckets[0]), { ...none, bucketId: abx, fetched: 1, returned: 1, openersSent: 1, moved: 1 });
    check('her arrivals: the seeded one, settled, then this one', await arrivals('+15550000403'), [
      ['antibiotics', 'started', true],
      ['antibiotics', 'started', true],
    ]);
  }

  console.log('\nan unmoved arrival of someone no longer in the group: settled');
  {
    await seedLead(pool, { phone: '+15550000404', firstName: 'Dee', conversation: { start: 'open' } });
    check('seeded with an unmoved arrival', await arrivals('+15550000404'), [['antibiotics', 'started', false]]);
    const stats = await pollOnce();
    check('a whole read of the group, without her: settled', [stats.buckets[0]?.whole, stats.buckets[0]?.settled], [true, 1]);
    check('her arrival moved - not waiting any more', await arrivals('+15550000404'), [['antibiotics', 'started', true]]);
  }

  console.log('\nlisted for the name but not in the group, or of another source: left alone');
  {
    const lower = ezt.group('antibiotics');
    ezt.add(lower, '+15550000405');
    ezt.add(main, '+15550000406', { source: 'WebInterface' });
    const stats = await pollOnce();
    check('"antibiotics" listed - the filter takes any case - and skipped by its id', [stats.buckets[0]?.fetched, stats.buckets[0]?.skipped, stats.buckets[0]?.inserted], [1, 1, 0]);
    check('the other source not listed at all, and left in the group', ezt.inGroup(main), ['+15550000406']);
    check('neither taken in', (await pool.query(`SELECT count(*)::int AS n FROM leads WHERE phone IN ('+15550000405', '+15550000406')`)).rows[0].n, 0);
    ezt.deleteGroup(lower);
    ezt.remove(main, '+15550000406');
  }

  console.log('\ntwo buckets in one read - decision 6');
  const wl = await seedBucket(pool, { key: 'weightloss', name: 'Weight loss', texts: true });
  {
    await oneQuestion(wl.flowId, 'Weight loss');
    const wlMain = ezt.group('Weight loss');
    check('the second bucket given its group', (await setMainGroup(pool, wl.bucketId, 'Weight loss', { list: ezt.listGroups })).result, 'set');
    ezt.add(main, '+15550000407', { firstName: 'Eli' });
    ezt.add(wlMain, '+15550000407');
    ezt.add(wlMain, '+15550000408', { firstName: 'Fay' });
    const stats = await pollOnce();
    check('both read, in bucket id order', stats.buckets.map((b) => b.bucketId), [abx, wl.bucketId]);
    check('antibiotics: Eli new, texted, moved', counts(stats.buckets[0]), { ...none, bucketId: abx, fetched: 1, inserted: 1, openersSent: 1, moved: 1 });
    check('weight loss: Eli held, Fay new and texted - both moved', counts(stats.buckets[1]), { ...none, bucketId: wl.bucketId, fetched: 2, noted: 1, inserted: 1, openersSent: 1, moved: 2 });
    check('Eli\'s arrivals: antibiotics started, weight loss held', await arrivals('+15550000407'), [['antibiotics', 'started', true], ['weightloss', 'held', true]]);
    check('Eli texted once, antibiotics\' words; Fay weight loss\'', [textsTo('+15550000407'), textsTo('+15550000408')], [['eDrugstore: Hi'], ['Weight loss:']]);
    check('weight loss\'s in-app group made, both in it; both main groups empty', [ezt.inGroup(ezt.idOf('Weight loss - In app')!), ezt.inGroup(main), ezt.inGroup(wlMain)], [
      ['+15550000407', '+15550000408'], [], [],
    ]);

    console.log('\na bucket whose group is gone: not read');
    ezt.deleteGroup(wlMain);
    await checkBucketGroups(pool, { envGroup: undefined, list: ezt.listGroups });
    check('marked missing by the look, then left out of the poll', (await pollOnce()).buckets.map((b) => b.bucketId), [abx]);
  }

  console.log('\na 429: the poll stops, the rest next cycle');
  {
    ezt.add(main, '+15550000409', { firstName: 'Gus' });
    ezt.add(main, '+15550000410', { firstName: 'Hal' });
    ezt.failNextMove = new EztRateLimitError(1000);
    const stopped = await pollOnce();
    check('rate limited: the first taken in and texted, not moved; the second not taken in', [
      stopped.rateLimited, stopped.buckets[0]?.inserted, stopped.buckets[0]?.moved, ezt.inGroup(main).length,
    ], [true, 1, 0, 2]);
    const first = ezt.moves.at(-1)![0];
    const second = first === '+15550000409' ? '+15550000410' : '+15550000409';
    check('the second has no lead yet', (await pool.query(`SELECT count(*)::int AS n FROM leads WHERE phone = $1`, [second])).rows[0].n, 0);
    const next = await pollOnce();
    check('the next cycle: the first only moved, the second taken in, texted, moved', counts(next.buckets[0]), { ...none, bucketId: abx, fetched: 2, inserted: 1, openersSent: 1, moved: 2 });
    check('each texted once', [textsTo(first).length, textsTo(second).length], [1, 1]);
  }

  console.log('\na bucket with its texts off - B26');
  {
    const later = await seedBucket(pool, { key: 'later', name: 'Later' });
    await oneQuestion(later.flowId, 'Later');
    const laterMain = ezt.group('Later');
    check('a new bucket\'s texts off, as it is made', (await pool.query(`SELECT texts_on FROM buckets WHERE id = $1`, [later.bucketId])).rows[0].texts_on, false);
    check('its group set', (await setMainGroup(pool, later.bucketId, 'Later', { list: ezt.listGroups })).result, 'set');
    const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
    ezt.add(laterMain, '+15550000411', { firstName: 'Ida', createdAt: weekAgo });
    ezt.add(laterMain, '+15550000412', { firstName: 'Jon' });
    const listedFor = () => ezt.listed.filter((name) => name === 'Later').length;
    const off = await pollOnce();
    check('not read: its group not asked for, no line of its own', [off.buckets.map((b) => b.bucketId).includes(later.bucketId), listedFor()], [false, 0]);
    check('its people wait in its group - no lead, nobody moved, nothing sent', [
      ezt.inGroup(laterMain),
      (await pool.query(`SELECT count(*)::int AS n FROM leads WHERE phone IN ('+15550000411', '+15550000412')`)).rows[0].n,
      textsTo('+15550000411').length + textsTo('+15550000412').length,
    ], [['+15550000411', '+15550000412'], 0, 0]);
    check('switched on', (await switchTexts(pool, later.bucketId, true))?.changed, true);
    const on = await pollOnce();
    check('the next read takes in and texts everyone waiting - Ida, a week in the group, too', counts(on.buckets.find((b) => b.bucketId === later.bucketId)), {
      ...none,
      bucketId: later.bucketId,
      fetched: 2,
      inserted: 2,
      openersSent: 2,
      moved: 2,
    });
    check('each texted its question 1, once', [textsTo('+15550000411'), textsTo('+15550000412')], [['Later: Hi'], ['Later: Hi']]);
    check('switched off: not read again', [(await switchTexts(pool, later.bucketId, false))?.changed, (await pollOnce()).buckets.map((b) => b.bucketId).includes(later.bucketId)], [true, false]);
  }
}

main()
  .then(() => {
    console.log(verdict());
    return pool.end().then(() => process.exit(failureCount() === 0 ? 0 : 1));
  })
  .catch((err) => {
    console.error(err);
    pool.end().finally(() => process.exit(1));
  });
