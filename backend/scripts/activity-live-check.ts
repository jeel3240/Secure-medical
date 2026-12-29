/**
 * Proves the activity log against a real Postgres - docs/AUDIT.md.
 *
 * The company keeps data as proof. Whether each action leaves its record - in
 * the same statement or transaction as the action - and whether the log can be
 * altered afterwards are properties of the SQL and the database's triggers,
 * which the jest tests mock away. This runs them for real.
 *
 * It writes rows, so it refuses to run against a database that holds any:
 *
 *   docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE activity_check'
 *   DATABASE_URL=postgres://app:app@localhost:5433/activity_check node scripts/migrate.js
 *   DATABASE_URL=postgres://app:app@localhost:5433/activity_check JWT_SECRET=x \
 *     EZT_USERNAME=x EZT_PASSWORD=x npx ts-node --transpile-only scripts/activity-live-check.ts
 */
import { check, failureCount, verdict } from './check';
import { bucketInsertSql, seedCallList, seedLead, seedListCustomer } from './seed';
import { pool } from '../src/db/pool';
import { readSeriCallsAnywhere, readSeriTakesAnywhere, seriBucketIds } from '../src/ai/settings';
import { archiveWebhook, recordActivity } from '../src/db/activity';
import { bucketByKey, switchCalls, switchTexts } from '../src/db/buckets';
import { checkBucketGroups, ensureInAppGroup, setMainGroup } from '../src/db/bucket-groups';
import { createCallback, updateCallback } from '../src/db/callbacks';
import { finishCall, startCall } from '../src/db/calls';
import { claimLead, releaseLead } from '../src/db/claims';
import { setDisposition } from '../src/db/dispositions';
import { blockNumber, DNC_REASONS, releaseNumber } from '../src/db/dnc';
import { addNote } from '../src/db/notes';
import { markLeadRead } from '../src/db/read-flag';
import { pollOnce } from '../src/worker/poller';
import { FakeEzt } from './fake-ezt';


async function refuseIfNotEmpty(): Promise<void> {
  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM leads)::int AS leads, (SELECT count(*) FROM users)::int AS users`
  );
  if (rows[0].leads > 0 || rows[0].users > 0) {
    console.error('Refusing to run: this database already holds rows. Use a scratch database.');
    process.exit(1);
  }
}

async function makeUser(name: string, role = 'agent', active = true): Promise<number> {
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role, is_active) VALUES ($1, 'x', $2, $3, $4) RETURNING id`,
    [`${name.toLowerCase()}@example.com`, name, role, active]
  );
  return rows[0].id;
}

let nextPhone = 801;
async function makeLead(): Promise<{ id: number; phone: string }> {
  const phone = `+15550000${nextPhone++}`;
  const { leadId } = await seedLead(pool, {
    phone,
    firstName: 'Lead',
    conversation: { status: 'completed', step: 3, q1: '1', q2: '1', q3: '1', score: 90, tier: 'HOT' },
  });
  return { id: leadId, phone };
}

interface Row {
  action: string;
  actor: number | null;
  subject: number | null;
  detail: Record<string, unknown>;
}

/** What the log holds for a lead, oldest first. */
async function logFor(leadId: number): Promise<Row[]> {
  const { rows } = await pool.query(
    `SELECT action, actor_id AS actor, subject_user_id AS subject, detail
     FROM activity_log WHERE lead_id = $1 ORDER BY id`,
    [leadId]
  );
  return rows;
}
const actions = (rows: Row[]) => rows.map((r) => r.action);

async function refuses(sql: string): Promise<string> {
  try {
    await pool.query(sql);
    return 'allowed';
  } catch (err) {
    return (err as Error).message;
  }
}

async function main(): Promise<void> {
  await refuseIfNotEmpty();
  const maya = await makeUser('Maya');
  const sam = await makeUser('Sam');
  const boss = await makeUser('Boss', 'superadmin');
  const gone = await makeUser('Gone', 'agent', false);

  console.log('\nwho held a lead, and when');
  {
    const lead = await makeLead();
    await claimLead(lead.id, maya);
    await claimLead(lead.id, maya); // Resume: not a new pick-up.
    check('picking up is recorded once, resuming is not', (await logFor(lead.id)).map((r) => [r.action, r.actor]), [
      ['lead.picked_up', maya],
    ]);

    const held = (await pool.query(`SELECT assigned_at FROM leads WHERE id = $1`, [lead.id])).rows[0].assigned_at;
    await releaseLead(lead.id, maya, false);
    const released = (await logFor(lead.id))[1];
    check('releasing is recorded, with who held it', [released.action, released.actor, released.subject], ['lead.released', maya, maya]);
    check('and since when - what the release itself erases', new Date(released.detail.heldSince as string).getTime(), held.getTime());
    check('not forced', released.detail.forced, false);

    await releaseLead(lead.id, maya, false);
    check('releasing a lead nobody holds records nothing', (await logFor(lead.id)).length, 2);

    await claimLead(lead.id, sam);
    await releaseLead(lead.id, boss, true);
    const forced = (await logFor(lead.id)).at(-1)!;
    check('a superadmin releasing another agent is recorded as forced, against that agent', [forced.actor, forced.subject, forced.detail.forced], [boss, sam, true]);

    await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [lead.id, gone]);
    await claimLead(lead.id, maya);
    check('taking over from a deactivated agent says who from', (await logFor(lead.id)).at(-1)!.detail, { tookOverFrom: gone });

    const refused = await claimLead(lead.id, sam);
    check('a refused pick-up records nothing', [refused.ok, (await logFor(lead.id)).filter((r) => r.actor === sam && r.action === 'lead.picked_up').length], [false, 1]);
  }

  console.log('\na callback that is moved');
  {
    const lead = await makeLead();
    const first = new Date(Date.now() + 3600_000);
    const second = new Date(Date.now() + 2 * 86400_000);
    const made = await createCallback(lead.id, maya, first, boss);
    const id = made.ok ? made.callback.id : 0;

    const booked = (await logFor(lead.id))[0];
    check('booking is recorded: who booked it, and for whom', [booked.action, booked.actor, booked.subject], ['callback.booked', boss, maya]);

    await updateCallback(id, maya, false, { scheduledAt: second });
    const moved = (await logFor(lead.id))[1];
    check('rescheduling keeps the original time', [moved.action, new Date(moved.detail.from as string).getTime(), new Date(moved.detail.to as string).getTime()], [
      'callback.rescheduled',
      first.getTime(),
      second.getTime(),
    ]);

    await updateCallback(id, maya, false, { scheduledAt: second });
    check('moving it to the time it already has records nothing', (await logFor(lead.id)).length, 2);

    await updateCallback(id, maya, false, { done: true });
    await updateCallback(id, maya, false, { done: true });
    check('done is recorded once', actions(await logFor(lead.id)).slice(2), ['callback.done']);

    await updateCallback(id, maya, false, { done: false });
    const reopened = (await logFor(lead.id)).at(-1)!;
    check('reopening keeps when it had been done', [reopened.action, typeof reopened.detail.wasDoneAt], ['callback.reopened', 'string']);

    await updateCallback(id, boss, true, { scheduledAt: first, done: true });
    check('a move and a done in one save are two records', actions(await logFor(lead.id)).slice(-2), ['callback.rescheduled', 'callback.done']);
  }

  console.log('\nnotes and reading a reply');
  {
    const lead = await makeLead();
    const note = await addNote(lead.id, maya, 'Left a voicemail.');
    await pool.query(`UPDATE leads SET has_unread_inbound = true WHERE id = $1`, [lead.id]);
    await markLeadRead(lead.id, maya);
    await markLeadRead(lead.id, maya);
    const rows = await logFor(lead.id);
    check('a note is recorded, pointing at the note', [rows[0].action, rows[0].detail], ['note.added', { noteId: note.ok ? note.note.id : 0 }]);
    check('reading a reply is recorded once, by whom', rows.slice(1).map((r) => [r.action, r.actor]), [['reply.read', maya]]);
  }

  console.log('\nan outcome, and everything it does');
  {
    const lead = await makeLead();
    await claimLead(lead.id, maya);
    await createCallback(lead.id, maya, new Date(Date.now() + 3600_000));
    await setDisposition(lead.id, maya, 'closed', 'sold');
    const rows = (await logFor(lead.id)).slice(2);
    check('the outcome, the release it causes and the callback it finishes are all recorded', actions(rows), [
      'outcome.set',
      'lead.released',
      'callback.done',
    ]);
    check('the outcome keeps why it was closed (B04)', [rows[0].detail.value, rows[0].detail.reason], ['closed', 'sold']);
    check('the release says it was the outcome', rows[1].detail.because, 'outcome');
    check('and so does the finished callback', rows[2].detail.because, 'outcome');
  }

  console.log('\nthe do-not-call list');
  {
    const lead = await makeLead();
    await blockNumber(pool, lead.phone, DNC_REASONS.smsStop);
    await releaseNumber(pool, lead.phone);
    await blockNumber(pool, lead.phone, DNC_REASONS.agentDisposition, maya);
    const rows = await logFor(lead.id);
    check('block, release and block again are three records', actions(rows), ['dnc.blocked', 'dnc.released', 'dnc.blocked']);
    check('the first block has no earlier one', 'previous' in rows[0].detail, false);
    const previous = rows[2].detail.previous as Record<string, unknown>;
    check('re-blocking keeps what the row said before it was overwritten', [previous.reason, typeof previous.releasedAt, previous.releaseReason], [
      'sms_stop',
      'string',
      'sms_start',
    ]);
    check('an agent blocking is recorded as that agent', rows[2].actor, maya);

    await blockNumber(pool, '+15559990000', DNC_REASONS.eztOptOut);
    const { rows: orphan } = await pool.query(`SELECT lead_id, detail->>'phone' AS phone FROM activity_log WHERE detail->>'phone' = '+15559990000'`);
    check('a number with no lead is still recorded, by its phone', orphan, [{ lead_id: null, phone: '+15559990000' }]);
  }

  console.log('\na contact that arrives from EZ Texting already opted out');
  {
    // The real poll, from the stand-in account (`fake-ezt.ts`, B24). Only
    // opted-out contacts, so nothing is ever sent.
    const ezt = new FakeEzt().install();
    const group = ezt.group('Antibiotics');
    await setMainGroup(pool, (await bucketByKey(pool, 'antibiotics'))!, 'Antibiotics', { list: ezt.listGroups });
    const arrive = async (phone: string) => {
      ezt.add(group, phone, { firstName: 'Opted', optOut: true });
      return (await pollOnce()).buckets[0];
    };
    const dnc = async (phone: string) =>
      (await pool.query(`SELECT reason, released_at IS NULL AS live FROM dnc_list WHERE phone = $1`, [phone])).rows[0];
    const blocks = async (phone: string) =>
      (
        await pool.query(
          `SELECT actor_id, lead_id IS NOT NULL AS has_lead, detail->>'reason' AS reason,
                  detail->'previous'->>'reason' AS previous
           FROM activity_log WHERE action = 'dnc.blocked' AND detail->>'phone' = $1 ORDER BY id`,
          [phone]
        )
      ).rows;

    const stats = await arrive('+15550000750');
    check('is saved suppressed', stats.suppressed, 1);
    check('is blocked', await dnc('+15550000750'), { reason: 'ezt_opt_out', live: true });
    check('and the block is recorded, against its lead, as the system\'s doing', await blocks('+15550000750'), [
      { actor_id: null, has_lead: true, reason: 'ezt_opt_out', previous: null },
    ]);

    // STOP, then START, then EZ Texting delivers them opted out again.
    await blockNumber(pool, '+15550000751', DNC_REASONS.smsStop);
    await releaseNumber(pool, '+15550000751');
    await arrive('+15550000751');
    check('a number released by START is blocked again', await dnc('+15550000751'), { reason: 'ezt_opt_out', live: true });
    check('recorded, with what the row said before', (await blocks('+15550000751')).map((b) => [b.reason, b.previous]), [
      ['sms_stop', null],
      ['ezt_opt_out', 'sms_stop'],
    ]);

    // Already blocked for its own reason: that reason and its record stand.
    await blockNumber(pool, '+15550000752', DNC_REASONS.smsStop);
    await arrive('+15550000752');
    check('a number already blocked keeps its own reason', await dnc('+15550000752'), { reason: 'sms_stop', live: true });
    check('and nothing more is recorded, since nothing changed', (await blocks('+15550000752')).length, 1);
    // The groups section below starts antibiotics with none, as a new database
    // has: this scratch database's groups, cleared - its records kept.
    await pool.query(`UPDATE buckets SET ezt_group_id = NULL, ezt_group_name = NULL, ezt_in_app_group_id = NULL, ezt_in_app_group_name = NULL`);
  }

  console.log('\ncalls');
  {
    const lead = await makeLead();
    await startCall({ callSid: 'CA-none', leadId: lead.id, agentId: maya });
    await claimLead(lead.id, maya);
    await startCall({ callSid: 'CA-ok', leadId: lead.id, agentId: maya });
    await startCall({ callSid: 'CA-ok', leadId: lead.id, agentId: maya });
    await finishCall({ callSid: 'CA-ok', outcome: 'answered', durationSec: 42 });
    await finishCall({ callSid: 'CA-ok', outcome: 'failed', durationSec: 0 });
    const rows = await logFor(lead.id);
    check('a refused call, a started call and its end are recorded, each once', actions(rows), [
      'call.refused',
      'lead.picked_up',
      'call.started',
      'call.ended',
    ]);
    check('the refusal says why - its only record, there being no call row', rows[0].detail.reason, 'not_holder');
    check('the end is Twilio’s report, against the agent who called', [rows[3].actor, rows[3].subject, rows[3].detail.outcome, rows[3].detail.durationSec], [null, maya, 'answered', 42]);
  }

  console.log('\nSeri\'s switch joined into the calls switch (B58, AI-AGENT.md section 7)');
  {
    const antibiotics = (await bucketByKey(pool, 'antibiotics'))!;
    const joined = (await pool.query(`SELECT actor_id, lead_id, detail FROM activity_log WHERE action = 'bucket.switches_joined' ORDER BY id`)).rows;
    // 034 left its calls on; 039 her switch off, as the setting it copies was; 044 joined them.
    check('044 kept antibiotics\' two switches as they were - the only record of hers - the system\'s', joined, [
      { actor_id: null, lead_id: null, detail: { bucketId: antibiotics, callsOn: true, seriOn: false, callsOnNow: false } },
    ]);
    const callsOn = async (bucketId = antibiotics) => (await pool.query(`SELECT calls_on FROM buckets WHERE id = $1`, [bucketId])).rows[0].calls_on;
    check('so its calls are off: nothing off was switched on', await callsOn(), false);
    check('Seri has no switch of her own', (await pool.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'buckets' AND column_name = 'ai_agent_on'`)).rowCount, 0);
    check('the old settings row gone (B13) - 039 copied it, the activity log keeps every switch', (await pool.query(`SELECT 1 FROM settings WHERE key = 'ai_agent'`)).rowCount, 0);

    check('no bucket\'s calls on: Seri calls nowhere, as the dialler asks', await readSeriCallsAnywhere(pool, 'sk-test'), false);
    check('but she takes calls - a pack, her key: her next-day calls go whatever the switch (F48)', await readSeriTakesAnywhere(pool, 'sk-test'), true);
    check('and the buckets her health is asked for: antibiotics, its calls off (F48)', await seriBucketIds(pool, 'sk-test'), [antibiotics]);
    check('without her key: she takes none', await readSeriTakesAnywhere(pool, ''), false);
    await pool.query(`UPDATE buckets SET calls_on = true WHERE id = $1`, [antibiotics]);
    check('antibiotics\' calls on, with its pack: she calls there', await readSeriCallsAnywhere(pool, 'sk-test'), true);
    check('the buckets her health is asked for: antibiotics', await seriBucketIds(pool, 'sk-test'), [antibiotics]);
    const weight = (await pool.query(`${bucketInsertSql('weightloss', 'Weight loss')} RETURNING id`)).rows[0].id as number;
    await pool.query(`UPDATE buckets SET calls_on = true, knowledge_key = NULL WHERE id = $1`, [weight]);
    check('a bucket with its calls on but no pack: not hers - antibiotics alone', await seriBucketIds(pool, 'sk-test'), [antibiotics]);
    await pool.query(`UPDATE buckets SET calls_on = false WHERE id = $1`, [antibiotics]);
    check('antibiotics off, weight loss with no pack: she calls nowhere', await readSeriCallsAnywhere(pool, 'sk-test'), false);
    await pool.query(`UPDATE buckets SET knowledge_key = NULL WHERE id = $1`, [antibiotics]);
    check('and no bucket with a pack: she takes calls nowhere either', await readSeriTakesAnywhere(pool, 'sk-test'), false);
    await pool.query(`UPDATE buckets SET knowledge_key = 'antibiotics' WHERE id = $1`, [antibiotics]);
    await pool.query(`DELETE FROM buckets WHERE id = $1`, [weight]);
    // As 034 left it, for the calls switch's own checks below: written directly, a check's setting.
    await pool.query(`UPDATE buckets SET calls_on = true WHERE id = $1`, [antibiotics]);
    check('and no ai_agent.switched written by any of it', (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'ai_agent.switched'`)).rows[0].n, 0);
  }

  console.log('\na bucket\'s robot calls switched on and off (B34)');
  {
    const antibiotics = (await bucketByKey(pool, 'antibiotics'))!;
    const records = async () =>
      (await pool.query(`SELECT actor_id, lead_id, detail FROM activity_log WHERE action = 'bucket.switched' ORDER BY id`)).rows;
    const stored = async () =>
      (await pool.query(`SELECT calls_on, calls_since FROM buckets WHERE id = $1`, [antibiotics])).rows[0] as { calls_on: boolean; calls_since: Date | null };

    const before = await stored();
    check('on, as migration 034 left it (put back above, after 044 joined Seri\'s switch into it)', before.calls_on, true);
    check('on again changes nothing', await switchCalls(pool, antibiotics, true), { from: true, to: true, changed: false, since: before.calls_since });
    check('and records nothing', (await records()).length, 0);

    const off = await switchCalls(pool, antibiotics, false);
    check('switched off', off && [off.from, off.to, off.changed], [true, false, true]);
    check('its start kept as it was', (await stored()).calls_since, before.calls_since);
    check(
      'recorded once, by nobody signed in, with no lead - no start, nothing overwritten',
      (await records()).map((r) => [r.actor_id, r.lead_id, r.detail]),
      [[null, null, { bucketId: antibiotics, which: 'calls', from: true, to: false, via: 'command' }]]
    );

    const on = await switchCalls(pool, antibiotics, true);
    const now = await stored();
    const since = now.calls_since?.toISOString() ?? null;
    check('switched on: a fresh start, now', now.calls_on && now.calls_since !== null && Math.abs(Date.now() - now.calls_since.getTime()) < 60_000, true);
    check('returned as stored', on?.since?.toISOString() ?? null, since);
    check(
      'recorded, with the start it replaced',
      (await records())[1].detail,
      {
        bucketId: antibiotics,
        which: 'calls',
        from: false,
        to: true,
        via: 'command',
        since,
        previousSince: before.calls_since === null ? null : before.calls_since.toISOString(),
      }
    );

    const both = await Promise.all([switchCalls(pool, antibiotics, false), switchCalls(pool, antibiotics, false)]);
    check('two at once take turns: one switches, the other finds it done', both.map((r) => r?.changed).sort(), [false, true]);
    check('and one record between them', (await records()).length, 3);
    check('from the website: the superadmin who clicked', (await switchCalls(pool, antibiotics, true, { via: 'website', userId: boss }))?.changed, true);
    check('recorded as by them', [(await records())[3].actor_id, (await records())[3].detail.via], [boss, 'website']);
    check('no such bucket: nothing switched, nothing recorded', [await switchCalls(pool, 999999, true), (await records()).length], [null, 4]);
  }

  console.log('\na bucket\'s texts switched on and off (B26)');
  {
    const antibiotics = (await bucketByKey(pool, 'antibiotics'))!;
    const records = async () =>
      (await pool.query(`SELECT actor_id, lead_id, detail FROM activity_log WHERE action = 'bucket.switched' AND detail->>'which' = 'texts' ORDER BY id`)).rows;
    const textsOn = async () => (await pool.query(`SELECT texts_on FROM buckets WHERE id = $1`, [antibiotics])).rows[0].texts_on;

    check('migration 043 leaves antibiotics\' texts on', await textsOn(), true);
    check('on again changes nothing', await switchTexts(pool, antibiotics, true), { from: true, to: true, changed: false });
    check('and records nothing', (await records()).length, 0);
    check('switched off', await switchTexts(pool, antibiotics, false), { from: true, to: false, changed: true });
    check(
      'recorded once, by nobody signed in, with no lead',
      (await records()).map((r) => [r.actor_id, r.lead_id, r.detail]),
      [[null, null, { bucketId: antibiotics, which: 'texts', from: true, to: false, via: 'command' }]]
    );
    const both = await Promise.all([switchTexts(pool, antibiotics, true), switchTexts(pool, antibiotics, true)]);
    check('two at once take turns: one switches, the other finds it done', [both.map((r) => r?.changed).sort(), (await records()).length], [[false, true], 2]);
    check('from the website: the superadmin who clicked', (await switchTexts(pool, antibiotics, false, { via: 'website', userId: boss }))?.changed, true);
    check('recorded as by them', [(await records())[2].actor_id, (await records())[2].detail.via], [boss, 'website']);
    check('no such bucket: nothing switched, nothing recorded', [await switchTexts(pool, 999999, true), (await records()).length], [null, 3]);
    await switchTexts(pool, antibiotics, true);
  }

  // Each action's detail in depth is bucket-groups-live-check's; here, that each
  // is recorded by the system, and goes with its change or not at all.
  console.log('\na bucket\'s EZ Texting groups (B21)');
  {
    const antibiotics = (await bucketByKey(pool, 'antibiotics'))!;
    let account = [{ id: '8', name: 'weightloss' }];
    const list = async () => account.map((g) => ({ ...g }));
    const create = async (name: string) => {
      account.push({ id: '20', name });
      return '20';
    };
    const since = (await pool.query(`SELECT COALESCE(max(id), 0) AS id FROM activity_log`)).rows[0].id;
    const actions = async () =>
      (
        await pool.query(
          `SELECT action, actor_id FROM activity_log WHERE id > $1 AND (action LIKE 'bucket.group%' OR action = 'bucket.in_app_group_created') ORDER BY id`,
          [since]
        )
      ).rows.map((r) => [r.action, r.actor_id]);

    // Set by the command, as every main group is since B55 - the worker no longer fills one.
    await setMainGroup(pool, antibiotics, 'weightloss', { list });
    await ensureInAppGroup(pool, antibiotics, { list, create });
    account = [{ id: '8', name: 'Antibiotics' }];
    await checkBucketGroups(pool, { list });
    account = [{ id: '8', name: 'Antibiotics' }, { id: '20', name: 'weightloss - In app' }];
    await checkBucketGroups(pool, { list });
    check('each recorded, by the system - set, created, renamed, gone, found', await actions(), [
      ['bucket.group_set', null],
      ['bucket.in_app_group_created', null],
      ['bucket.group_renamed', null],
      ['bucket.group_missing', null],
      ['bucket.group_found', null],
    ]);
    const command = await setMainGroup(pool, antibiotics, 'Antibiotics', { list: async () => [{ id: '9', name: 'Antibiotics' }] });
    check('the command\'s: set, no actor - run on the server', [command.result, (await actions()).at(-1)], ['set', ['bucket.group_set', null]]);

    // Two changes in one look - the main group gone, written first, then the
    // in-app group renamed, its write refused (a name EZ Texting would never
    // give, over 25): neither written, neither recorded.
    const before = (await actions()).length;
    const failed = await checkBucketGroups(pool, {
      list: async () => [{ id: '20', name: 'x'.repeat(26) }],
    }).catch((err) => err.constraint);
    check('a look whose write fails is thrown', failed, 'buckets_ezt_in_app_group_name_length');
    check('...and the change before it in the same look is not recorded either', (await actions()).length, before);
    check('...nor written', (await pool.query(`SELECT ezt_group_missing_since FROM buckets WHERE id = $1`, [antibiotics])).rows[0].ezt_group_missing_since, null);
  }

  console.log('\nthe log cannot be altered');
  {
    check('an edit is refused', await refuses(`UPDATE activity_log SET action = 'x'`), 'activity_log is add-only: rows cannot be changed or deleted');
    check('a delete is refused', await refuses(`DELETE FROM activity_log`), 'activity_log is add-only: rows cannot be changed or deleted');
    const before = (await pool.query(`SELECT count(*)::int AS n FROM activity_log`)).rows[0].n;
    await recordActivity(pool, { action: 'auth.signed_in', actorId: maya });
    check('adding still works', (await pool.query(`SELECT count(*)::int AS n FROM activity_log`)).rows[0].n, before + 1);
  }

  console.log('\nthe raw webhook archive');
  {
    const payload = { type: 'inbound_text.received', fromNumber: '15550000801', message: 'STOP' };
    await archiveWebhook(pool, { source: 'eztexting', path: '/api/webhooks/eztexting', payload });
    const { rows } = await pool.query(`SELECT source, path, payload FROM webhook_events`);
    check('keeps the request as it arrived', rows, [{ source: 'eztexting', path: '/api/webhooks/eztexting', payload }]);
    check('and cannot be edited', await refuses(`UPDATE webhook_events SET payload = '{}'`), 'webhook_events is add-only: rows cannot be changed or deleted');
    check('or deleted', await refuses(`DELETE FROM webhook_events`), 'webhook_events is add-only: rows cannot be changed or deleted');
  }

  console.log('\na lead with history cannot be deleted');
  {
    const lead = await makeLead();
    await addNote(lead.id, maya, 'Spoke briefly.');
    const result = await refuses(`DELETE FROM leads WHERE id = ${lead.id}`);
    check('the database refuses', /violates foreign key constraint/.test(result), true);
    check('and the lead, its note and its record are all still there', (await pool.query(
      `SELECT (SELECT count(*) FROM leads WHERE id = $1)::int AS lead,
              (SELECT count(*) FROM notes WHERE lead_id = $1)::int AS notes,
              (SELECT count(*) FROM activity_log WHERE lead_id = $1)::int AS log`,
      [lead.id]
    )).rows[0], { lead: 1, notes: 1, log: 1 });
  }

  console.log('\na record names a list customer (C04)');
  {
    const listId = await seedCallList(pool, { createdBy: maya });
    const customer = await seedListCustomer(pool, listId, { phone: '+15555550851' });
    const lead = await makeLead();
    const row = async (action: string) =>
      (await pool.query(`SELECT actor_id, lead_id, list_customer_id FROM activity_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];

    // No list action exists before the tickets that add them; any action shows the column written.
    await recordActivity(pool, { action: 'note.added', actorId: maya, listCustomerId: customer, detail: { noteId: 1 } });
    check('recordActivity with a list customer names it, and no lead', await row('note.added'), {
      actor_id: maya,
      lead_id: null,
      list_customer_id: customer,
    });
    await recordActivity(pool, { action: 'reply.read', actorId: maya, leadId: lead.id });
    check('without one, as before: the lead, no list customer', await row('reply.read'), { actor_id: maya, lead_id: lead.id, list_customer_id: null });

    await blockNumber(pool, '+15555550851', DNC_REASONS.smsStop, maya, customer);
    check('blockNumber for a list customer names it - no lead holds the number', await row('dnc.blocked'), {
      actor_id: maya,
      lead_id: null,
      list_customer_id: customer,
    });
    await blockNumber(pool, lead.phone, DNC_REASONS.agentDisposition, maya);
    check('for a lead, as before', await row('dnc.blocked'), { actor_id: maya, lead_id: lead.id, list_customer_id: null });
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
