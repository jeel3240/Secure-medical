/**
 * Proves db/health.ts against a real Postgres.
 *
 * The check that matters here is the one a mock would have got wrong: the
 * poller's liveness comes from when it last read EZ Texting - the
 * `ezt_last_read_at` row (B06) - never from a contact's createdAt, which stands
 * still on a quiet account while the worker polls happily every 30 seconds.
 * The old poller's checkpoint, and the fallback to its time, went in B55: a row
 * of it left behind is not read.
 *
 * It writes rows, so it refuses to run against a database that holds any:
 *
 *   docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE health_check'
 *   DATABASE_URL=postgres://app:app@localhost:5433/health_check node scripts/migrate.js
 *   DATABASE_URL=postgres://app:app@localhost:5433/health_check JWT_SECRET=x \
 *     EZT_USERNAME=x EZT_PASSWORD=x EZT_SEND_GROUP=x \
 *     npx ts-node --transpile-only scripts/health-live-check.ts
 */
import { check, failureCount, verdict } from './check';
import { seedLead } from './seed';
import { pool } from '../src/db/pool';
import { getHealth, type HealthCheck } from '../src/db/health';
import { setMainGroup } from '../src/db/bucket-groups';
import { bucketByKey } from '../src/db/buckets';
import { seriCanTake } from '../src/ai/health';
import { packKeys } from '../src/ai/knowledge';


async function refuseIfNotEmpty(): Promise<void> {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM leads`);
  if (rows[0].n > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }
}

const named = (checks: HealthCheck[], name: string) => checks.find((c) => c.name === name);

/** Writes when EZ Texting was last read, as the poller does (B06), that many minutes ago. */
async function setLastRead(minutesAgo: number): Promise<void> {
  await pool.query(
    `INSERT INTO settings (key, value, updated_at)
     VALUES ('ezt_last_read_at', (now() - ($1 || ' minutes')::interval)::text, now() - ($1 || ' minutes')::interval)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
    [String(minutesAgo)]
  );
}

/** Writes the old poller's checkpoint, as a database from before B55 might still hold it - never read since. */
async function setCheckpoint(value: Date, updatedMinutesAgo: number): Promise<void> {
  await pool.query(
    `INSERT INTO settings (key, value, updated_at)
     VALUES ('ezt_poll_checkpoint', $1, now() - ($2 || ' minutes')::interval)
     ON CONFLICT (key) DO UPDATE
     SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
    [value.toISOString(), String(updatedMinutesAgo)]
  );
}

async function main(): Promise<void> {
  await refuseIfNotEmpty();

  console.log('\nbefore the poller has ever run');
  {
    const health = await getHealth();
    const poller = named(health.checks, 'poller');

    check('the database answers', named(health.checks, 'database')?.status, 'ok');
    check('and reports a round trip', typeof named(health.checks, 'database')?.detail.roundTripMs, 'number');
    check('the poller is degraded', poller?.status, 'degraded');
    check('and says it may never have run', poller?.message?.includes('never'), true);
    check('so the whole report is degraded', health.status, 'degraded');
  }

  // In depth in bucket-groups-live-check; here, that it counts in the report.
  console.log('\nthe buckets\' EZ Texting groups (B21)');
  {
    const groups = named((await getHealth()).checks, 'groups');
    check('degraded while antibiotics has no group', [groups?.status, groups?.message], ['degraded', 'Antibiotics: no EZ Texting group set.']);
    const abx = (await bucketByKey(pool, 'antibiotics'))!;
    await setMainGroup(pool, abx, 'weightloss', { list: async () => [{ id: '8', name: 'weightloss' }] });
    check('ok once it has one', named((await getHealth()).checks, 'groups')?.status, 'ok');
  }

  console.log('\na poller that just ran');
  {
    await setLastRead(0);
    const health = await getHealth();

    check('is healthy', named(health.checks, 'poller')?.status, 'ok');
    check('with no message', named(health.checks, 'poller')?.message, null);
    check('and the report is ok', health.status, 'ok');
  }

  console.log('\nthe signal is when the poll ran, not what it found');
  {
    // The case this whole file exists for: a quiet account. No contact has
    // arrived for a week, but the worker polled a moment ago and is healthy.
    const aWeekAgo = new Date(Date.now() - 7 * 24 * 3600_000);
    await setCheckpoint(aWeekAgo, 60);
    await setLastRead(0);

    const poller = named((await getHealth()).checks, 'poller');
    check('a fresh poll on a quiet account is healthy', poller?.status, 'ok');
    check('the age is measured from the poll', poller?.detail.ageSeconds, 0);
    check('and the old checkpoint is neither read nor shown (B55)', 'checkpointValue' in (poller?.detail ?? {}), false);
  }

  console.log('\na worker that has stopped');
  {
    // Nothing has polled for 15 minutes: the inverse of the case above, and the
    // one that must raise the alarm.
    await setLastRead(15);
    const poller = named((await getHealth()).checks, 'poller');

    check('is degraded', poller?.status, 'degraded');
    check('and says so in seconds', poller?.message?.includes('900s'), true);
    check('the threshold is reported', poller?.detail.staleAfterSeconds, 360);
  }

  console.log('\nthe edges of the stale window');
  {
    await setLastRead(5);
    check('five minutes is still healthy', named((await getHealth()).checks, 'poller')?.status, 'ok');

    await setLastRead(7);
    check('seven minutes is not', named((await getHealth()).checks, 'poller')?.status, 'degraded');

    await setLastRead(0);
  }

  console.log('\nwhen EZ Texting was last read (B06): the row alone (B55)');
  {
    // An old checkpoint written a moment ago says nothing: the row is the signal.
    await setCheckpoint(new Date(), 0);
    await setLastRead(15);
    const stopped = named((await getHealth()).checks, 'poller');
    check('read 15 minutes ago, an old checkpoint fresh: degraded', [stopped?.status, stopped?.message?.includes('900s')], ['degraded', true]);

    await pool.query(`DELETE FROM settings WHERE key = 'ezt_last_read_at'`);
    check('without the row: never polled, whatever the old checkpoint says', [named((await getHealth()).checks, 'poller')?.status, named((await getHealth()).checks, 'poller')?.detail.lastPollAt], ['degraded', null]);
    await setLastRead(0);
  }

  console.log('\nthe last inbound webhook');
  {
    const before = named((await getHealth()).checks, 'webhook');
    check('is null before any reply', before?.detail.lastInboundAt, null);
    // A quiet night is not a broken webhook, so this has no verdict: `info`,
    // not an ok that could never be anything else (2026-09-28).
    check('is information, not a pass or fail', before?.status, 'info');

    const lead = await seedLead(pool, { phone: '+15550000801', firstName: 'Jordan', source: 'API', conversation: null });
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, from_number, received_at)
       VALUES ($1, 'inbound', 'hi', '+15550000801', now() - interval '2 minutes')`,
      [lead.leadId]
    );

    const after = named((await getHealth()).checks, 'webhook');
    check('is found once one arrives', after?.detail.lastInboundAt !== null, true);
    check('with its age', after?.detail.ageSeconds, 120);
  }

  console.log('\nconversations past their expiry');
  {
    const { leadId: id } = await seedLead(pool, {
      phone: '+15550000802',
      firstName: 'Sam',
      source: 'API',
      conversation: { status: 'open', step: 1, expiresAt: { ago: '1 day' } },
    });

    const expiry = named((await getHealth()).checks, 'expiry');
    check('an unswept one is counted', expiry?.detail.conversationsPastExpiry, 1);
    // It said ok regardless until 2026-09-28.
    check('and the sweep is reported as not running', expiry?.status, 'degraded');

    // Just past its expiry is normal between sweeps.
    await pool.query(`UPDATE conversations SET expires_at = now() - interval '2 minutes' WHERE lead_id = $1`, [id]);
    check('two minutes over is still ok', named((await getHealth()).checks, 'expiry')?.status, 'ok');
    await pool.query(`UPDATE conversations SET expires_at = now() - interval '1 day' WHERE lead_id = $1`, [id]);

    // A conversation the sweep has already closed is not counted again.
    await pool.query(`UPDATE conversations SET status = 'expired' WHERE lead_id = $1`, [id]);
    check(
      'a swept one is not',
      named((await getHealth()).checks, 'expiry')?.detail.conversationsPastExpiry,
      0
    );
  }

  console.log('\nsending configuration');
  {
    const sending = named((await getHealth()).checks, 'sending');
    // EZT_SEND_GROUP is set in the command above; without it every send is
    // refused, which otherwise shows up only as failures in the log.
    check('is reported', sending?.detail.sendGroupSet, true);
    check('and is healthy when set and nothing has failed', sending?.status, 'ok');

    // Until 2026-09-28 this checked only the setting, and said ok while EZ
    // Texting refused every text. The newest attempt now decides.
    const { leadId } = await seedLead(pool, { phone: '+15550000803', firstName: 'Ava', source: 'API', conversation: null });
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, ezt_message_id, created_at) VALUES ($1, 'outbound', 'Q1', 'ok-1', now() - interval '10 minutes')`,
      [leadId]
    );
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, delivery_status) VALUES ($1, 'outbound', 'Q2', 'failed')`,
      [leadId]
    );
    const failing = named((await getHealth()).checks, 'sending');
    check('the newest text refused: degraded', failing?.status, 'degraded');
    check('and it counts the day\'s failures', failing?.detail.failedLastDay, 1);

    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, ezt_message_id) VALUES ($1, 'outbound', 'Q2 again', 'ok-2')`,
      [leadId]
    );
    check('a later text going out: ok again', named((await getHealth()).checks, 'sending')?.status, 'ok');
  }

  console.log('\nwhether Seri can take a call to us (F11)');
  {
    const antibiotics = (await bucketByKey(pool, 'antibiotics'))!;
    const can = (over: Partial<Parameters<typeof seriCanTake>[0]> = {}) =>
      seriCanTake({ enabled: true, apiKey: 'sk-test', packs: packKeys, probe: () => ({ ok: true }), pauseMinutes: 15, ...over })(pool, antibiotics);
    // Its Calls switch stops her outgoing calls only (F47): a call that came to her is hers either way.
    await pool.query(`UPDATE buckets SET calls_on = false WHERE id = $1`, [antibiotics]);
    check('its calls switched off: still yes (F47)', await can(), true);
    await pool.query(`UPDATE buckets SET calls_on = true WHERE id = $1`, [antibiotics]);
    check('switched on, with its pack: yes', await can(), true);
    await pool.query(`UPDATE buckets SET knowledge_key = NULL WHERE id = $1`, [antibiotics]);
    check('no pack: no', await can(), false);
    await pool.query(`UPDATE buckets SET knowledge_key = 'antibiotics' WHERE id = $1`, [antibiotics]);
    check('no key: no', await can({ apiKey: '' }), false);
    check('automated calls off: no', await can({ enabled: false }), false);
    check('OpenAI down by the last answer: no', await can({ probe: () => ({ ok: false, err: 'down' }) }), false);
    check('no such bucket: no', await seriCanTake({ enabled: true, apiKey: 'sk-test', packs: packKeys, probe: () => ({ ok: true }), pauseMinutes: 15 })(pool, 999999), false);
    // Three fallbacks of hers in the bucket, the latest just now: held back.
    for (let i = 0; i < 3; i++) {
      const { leadId } = await seedLead(pool, { phone: `+155500088${String(10 + i)}`, firstName: 'Pat', conversation: { start: 'open' } });
      await pool.query(
        `INSERT INTO calls (lead_id, direction, twilio_call_sid, seri_ready_at, ai_started_at, ai_knowledge_key, ai_knowledge_version, ai_ended_with)
         VALUES ($1, 'inbound', $2, now(), now(), 'antibiotics', 'v', 'fallback')`,
        [leadId, `CA-F11-${i}`]
      );
    }
    check('three fallbacks in a row: held back - no', await can(), false);
    await pool.query(`UPDATE buckets SET calls_on = false WHERE id = $1`, [antibiotics]);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
