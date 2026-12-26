/**
 * Proves migration 057 (F01) over a database in 056's shape: every arrival gives
 * its lead's phone its grants - from EZ Texting call and text, from a call to us
 * call - every list customer with a phone call, every 2 pressed text, each dated
 * by its event; a bad number and a 1 nothing; and every lead, arrival, list
 * customer and call as it was. The pattern: docs/TESTING.md, "Upgrade checks".
 *
 * It migrates the database itself, so it refuses one that has been migrated:
 *
 *   scripts/live-checks.sh permissions-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const id = async (sql: string, values: unknown[] = []): Promise<number> => Number((await pool.query(sql, values)).rows[0].id);

async function main() {
  await refuseUnlessEmpty();

  console.log('to 056');
  check('migrated to 056, and stopped there', migrateTo('056'), 'applied 56 migration(s) up to 056');

  // Written out by plain SQL as the database is at 056.
  const bucket = await id(`SELECT id FROM buckets WHERE key = 'antibiotics'`);
  const flow = await id(`SELECT id FROM flows WHERE bucket_id = $1 AND is_active`, [bucket]);
  const arrive = async (phone: string, source: string | null, arrivedAt: string) => {
    const lead = await id(`INSERT INTO leads (phone, first_name) VALUES ($1, 'Lead') RETURNING id`, [phone]);
    const conversation = await id(`INSERT INTO conversations (lead_id, flow_id, status, score) VALUES ($1, $2, 'completed', 0) RETURNING id`, [lead, flow]);
    return id(
      `INSERT INTO bucket_arrivals (lead_id, bucket_id, source, result, conversation_id, arrived_at, moved_at)
       VALUES ($1, $2, $3, 'started', $4, $5, $5) RETURNING id`,
      [lead, bucket, source, conversation, arrivedAt]
    );
  };
  const fromEzt = await arrive('+15550002001', 'WebInterface', '2026-11-01T10:00:00Z');
  const noSource = await arrive('+15550002002', null, '2026-11-02T10:00:00Z');
  const calledIn = await arrive('+15550002003', 'called_in', '2026-11-03T10:00:00Z');

  const user = await id(`INSERT INTO users (email, password_hash, name, role) VALUES ('up@example.com', 'x', 'Up', 'agent') RETURNING id`);
  const list = await id(
    `INSERT INTO call_lists (name, bucket_id, file_name, caller_name, message, ask_line, form_sent_line, voicemail_line,
                             last_voicemail_line, goodbye_line, form_text, state, created_by, created_at)
     VALUES ('Old', $1, 'old.csv', 'Caller', 'm', 'a', 'f', 'v', 'lv', 'g', 't {link}', 'calling', $2, '2026-11-04T10:00:00Z') RETURNING id`,
    [bucket, user]
  );
  const customer = (row: number, phone: string | null) =>
    id(
      `INSERT INTO list_customers (list_id, row_number, phone_given, phone, set_aside)
       VALUES ($1, $2, $3, $4, CASE WHEN $4::text IS NULL THEN 'bad_number' END) RETURNING id`,
      [list, row, phone ?? 'not a phone', phone]
    );
  const ana = await customer(1, '+15550002004');
  const ben = await customer(2, '+15550002005');
  await customer(3, null);
  const pressed = (who: number, key: '1' | '2', at: string) =>
    id(
      `INSERT INTO calls (list_customer_id, direction, twilio_call_sid, outcome, script_result, key_pressed, pressed_at, started_at, ended_at)
       VALUES ($1, 'automated', $2, 'answered', 'link_sent', $3, $4, $4, $4) RETURNING id`,
      [who, `CA-OLD-${who}-${key}`, key, at]
    );
  const two = await pressed(ana, '2', '2026-11-05T10:00:00Z');
  await pressed(ben, '1', '2026-11-06T10:00:00Z');

  const before = Object.fromEntries(
    await Promise.all(['leads', 'bucket_arrivals', 'list_customers', 'calls'].map(async (t) => [t, await rowsOf(t)] as const))
  );

  console.log('\n057');
  check('applied', migrateTo('057'), 'applied 1 migration(s) up to 057');
  for (const t of Object.keys(before)) check(`every row of ${t} as it was`, asBefore(before[t], await rowsOf(t)), before[t]);

  const grants = (
    await pool.query(
      `SELECT phone, kind, source, arrival_id, list_customer_id, call_id, granted_at FROM contact_permissions ORDER BY phone, kind`
    )
  ).rows.map((r) => [r.phone, r.kind, r.source, Number(r.arrival_id ?? r.list_customer_id ?? r.call_id), (r.granted_at as Date).toISOString()]);
  check('each event its grants, dated by it - and a bad number and a 1 nothing', grants, [
    ['+15550002001', 'call', 'ezt_arrival', fromEzt, '2026-11-01T10:00:00.000Z'],
    ['+15550002001', 'text', 'ezt_arrival', fromEzt, '2026-11-01T10:00:00.000Z'],
    ['+15550002002', 'call', 'ezt_arrival', noSource, '2026-11-02T10:00:00.000Z'],
    ['+15550002002', 'text', 'ezt_arrival', noSource, '2026-11-02T10:00:00.000Z'],
    ['+15550002003', 'call', 'called_us', calledIn, '2026-11-03T10:00:00.000Z'],
    ['+15550002004', 'call', 'list_upload', ana, '2026-11-04T10:00:00.000Z'],
    ['+15550002004', 'text', 'pressed_2', two, '2026-11-05T10:00:00.000Z'],
    ['+15550002005', 'call', 'list_upload', ben, '2026-11-04T10:00:00.000Z'],
  ]);

  console.log('\nthe rest, over the same rows');
  migrateTo();
  check('the grants still there', (await pool.query(`SELECT count(*)::int AS n FROM contact_permissions`)).rows[0].n, 8);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
