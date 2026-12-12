/**
 * Proves migration 028 (B09) over a database in 027's shape: every lead with a
 * conversation gets one arrival - in its first conversation's bucket, `started`
 * or `blocked` by that conversation, its source and createdAt from the lead -
 * dated with the lead's "Received" as read today; a lead with no conversation
 * gets none, and nothing already in the database changes. The pattern:
 * docs/TESTING.md, "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh arrivals-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

/**
 * A lead's "Received" as 027's code read it - `RECEIVED_SQL` (db/lead-state.ts)
 * then. Written out, not imported: B11 moves it to arrivals, which a database at
 * 027 does not have.
 */
const RECEIVED_AT_027 = `COALESCE(l.ezt_added_at, l.created_at)`;

const id = async (sql: string, values: unknown[] = []): Promise<number> =>
  (await pool.query<{ id: number }>(sql, values)).rows[0].id;

async function main() {
  await refuseUnlessEmpty();

  console.log('to 027');
  check('migrated to 027, and stopped there', migrateTo('027'), 'applied 27 migration(s) up to 027');

  // 027's shape, by hand: a lead holds its source and createdAt; nothing says it arrived.
  const flowId = (key: string) => id(`SELECT id FROM flows WHERE key = $1`, [key]);
  const antibiotics = await flowId('antibiotics');
  const wellness = await flowId('wellness');
  const lead = (phone: string, first: string, source: string | null, eztAddedAt: string | null, createdAt = "now() - interval '3 days'") =>
    id(
      `INSERT INTO leads (phone, first_name, source, ezt_added_at, created_at) VALUES ($1, $2, $3, $4::timestamptz, ${createdAt}) RETURNING id`,
      [phone, first, source, eztAddedAt]
    );
  const conversation = (leadId: number, flow: number, status: string, createdAt: string) =>
    id(`INSERT INTO conversations (lead_id, flow_id, status, score, created_at) VALUES ($1, $2, $3, 0, ${createdAt}) RETURNING id`, [
      leadId,
      flow,
      status,
    ]);

  // Taken in by the poller: its contact's createdAt, a minute before the row.
  const polled = await lead('+15555550131', 'Ada', 'WebInterface', '2026-11-20T10:00:00Z', `'2026-11-20T10:01:00Z'`);
  const polledConversation = await conversation(polled, antibiotics, 'completed', `'2026-11-20T10:01:00Z'`);
  // From before ezt_added_at was kept, with no source: "Received" is created_at.
  const old = await lead('+15555550132', 'Ben', null, null, `'2026-09-12T09:00:00Z'`);
  const oldConversation = await conversation(old, wellness, 'expired', `'2026-09-12T09:00:00Z'`);
  // Arrived on do-not-call: a suppressed conversation, never asked.
  const blocked = await lead('+15555550133', 'Cy', 'API', '2026-11-21T08:00:00Z');
  const blockedConversation = await conversation(blocked, antibiotics, 'suppressed', `'2026-11-21T08:00:30Z'`);
  // Asked again (dev:ask-again): two conversations; the arrival is the first's.
  const twice = await lead('+15555550134', 'Dee', 'WebInterface', '2026-11-01T12:00:00Z');
  const twiceFirst = await conversation(twice, wellness, 'expired', `'2026-11-01T12:00:10Z'`);
  await conversation(twice, antibiotics, 'open', `'2026-11-25T12:00:00Z'`);
  // Two conversations started in the same instant: the lower id is the first.
  const sameInstant = await lead('+15555550135', 'Eve', 'API', '2026-11-02T12:00:00Z');
  const sameInstantFirst = await conversation(sameInstant, antibiotics, 'suppressed', `'2026-11-02T12:00:10Z'`);
  await conversation(sameInstant, antibiotics, 'completed', `'2026-11-02T12:00:10Z'`);
  // Made by a script, with no conversation: no arrival.
  const loose = await lead('+15555550136', 'Fay', 'API', null);

  const received = async () =>
    Object.fromEntries(
      (await pool.query(`SELECT l.id, ${RECEIVED_AT_027} AS received FROM leads l ORDER BY l.id`)).rows.map((r) => [r.id, r.received.toISOString()])
    );
  const before = {
    received: await received(),
    leads: await rowsOf('leads'),
    conversations: await rowsOf('conversations'),
    buckets: await rowsOf('buckets'),
  };

  console.log('\n028');
  check('028 applied', migrateTo('028'), 'applied 1 migration(s) up to 028');

  const arrivals = (
    await pool.query(
      `SELECT a.lead_id, b.key AS bucket, a.arrived_at, a.ezt_added_at, a.source, a.result, a.conversation_id, a.moved_at
       FROM bucket_arrivals a JOIN buckets b ON b.id = a.bucket_id ORDER BY a.lead_id, a.id`
    )
  ).rows.map((a) => ({ ...a, arrived_at: a.arrived_at.toISOString(), ezt_added_at: a.ezt_added_at?.toISOString() ?? null }));
  const arrival = (leadId: number, source: string | null, eztAddedAt: string | null, result: string, conversationId: number) => ({
    lead_id: leadId,
    bucket: 'antibiotics',
    arrived_at: before.received[leadId],
    ezt_added_at: eztAddedAt,
    source,
    result,
    conversation_id: conversationId,
    moved_at: null,
  });
  check('one arrival for each lead with a conversation - its first, in its bucket - and none for the lead without', arrivals, [
    arrival(polled, 'WebInterface', '2026-11-20T10:00:00.000Z', 'started', polledConversation),
    arrival(old, null, null, 'started', oldConversation),
    arrival(blocked, 'API', '2026-11-21T08:00:00.000Z', 'blocked', blockedConversation),
    arrival(twice, 'WebInterface', '2026-11-01T12:00:00.000Z', 'started', twiceFirst),
    arrival(sameInstant, 'API', '2026-11-02T12:00:00.000Z', 'blocked', sameInstantFirst),
  ]);
  check(
    'each dated with the lead\'s "Received" as read today: the contact\'s createdAt, else when the row was made',
    [before.received[polled], before.received[old]],
    ['2026-11-20T10:00:00.000Z', '2026-09-12T09:00:00.000Z']
  );
  check('the lead with no conversation has none', arrivals.filter((a) => a.lead_id === loose), []);
  check('"Received", by the same rule, reads the same after', await received(), before.received);
  check('no lead is touched', await rowsOf('leads'), before.leads);
  check('no conversation is touched', await rowsOf('conversations'), before.conversations);
  check('no bucket is touched', await rowsOf('buckets'), before.buckets);

  console.log('\nthe rest, over the same rows');
  // To 044: these rows hold a lead with a source and no conversation, which production never had and 045 (B13)
  // rightly refuses to drop - 045 proves itself in remove-moved-upgrade-check.
  migrateTo('044');
  check('every arrival still there', (await pool.query(`SELECT count(*)::int AS n FROM bucket_arrivals`)).rows[0].n, 5);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
