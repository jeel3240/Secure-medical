/**
 * Proves migration 059 (F07) over a database in 058's shape: every call keeps
 * every column; afterwards Seri's columns are taken by a call to us and a list
 * customer's call, never an agent's own; a call to us takes a result only once
 * marked one Seri could take; her comeback only after her first part ended, its
 * ending only after it began, from the known list. The pattern: docs/TESTING.md,
 * "Upgrade checks".
 *
 *   scripts/live-checks.sh seri-any-call-upgrade-check
 */
import { check, failureCount, verdict } from './check';
import { asBefore, migrateTo, refuseUnlessEmpty, rowsOf } from './upgrade';
import { pool } from '../src/db/pool';

const id = async (sql: string, values: unknown[] = []): Promise<number> => Number((await pool.query(sql, values)).rows[0].id);

/** The constraint a refused update names, or 'accepted'. */
const tried = (sql: string, values: unknown[]) =>
  pool
    .query(sql, values)
    .then(() => 'accepted')
    .catch((err: { constraint?: string }) => err.constraint ?? 'refused');

const SERI = `ai_started_at = now(), ai_knowledge_key = 'antibiotics', ai_knowledge_version = 'v1'`;

async function main() {
  await refuseUnlessEmpty();

  console.log('to 058');
  check('migrated to 058, and stopped there', migrateTo('058'), 'applied 58 migration(s) up to 058');

  const bucket = await id(`SELECT id FROM buckets WHERE key = 'antibiotics'`);
  const flow = await id(`SELECT id FROM flows WHERE bucket_id = $1 AND is_active`, [bucket]);
  const lead = await id(`INSERT INTO leads (phone, first_name) VALUES ('+15550003001', 'Lead') RETURNING id`);
  const conversation = await id(`INSERT INTO conversations (lead_id, flow_id, status, score) VALUES ($1, $2, 'open', 0) RETURNING id`, [lead, flow]);
  const agent = await id(`INSERT INTO users (email, password_hash, name, role) VALUES ('a@example.com', 'x', 'A', 'agent') RETURNING id`);
  const robot = await id(
    `INSERT INTO calls (lead_id, conversation_id, direction, twilio_call_sid, ${SERI.replace(/ = [^,]+/g, '')})
     VALUES ($1, $2, 'automated', 'CA-OLD-AUTO', now(), 'antibiotics', 'v1') RETURNING id`,
    [lead, conversation]
  );
  const toUs = await id(`INSERT INTO calls (lead_id, direction, twilio_call_sid, outcome) VALUES ($1, 'inbound', 'CA-OLD-IN', 'missed') RETURNING id`, [lead]);
  const own = await id(`INSERT INTO calls (lead_id, agent_id, direction, twilio_call_sid) VALUES ($1, $2, 'outbound', 'CA-OLD-OUT') RETURNING id`, [lead, agent]);
  const user = agent;
  const list = await id(
    `INSERT INTO call_lists (name, bucket_id, file_name, caller_name, message, ask_line, form_sent_line, voicemail_line,
                             last_voicemail_line, goodbye_line, form_text, state, created_by)
     VALUES ('L', $1, 'l.csv', 'C', 'm', 'a', 'f', 'v', 'lv', 'g', 't {link}', 'calling', $2) RETURNING id`,
    [bucket, user]
  );
  const customer = await id(`INSERT INTO list_customers (list_id, row_number, phone_given, phone) VALUES ($1, 1, '+15550003002', '+15550003002') RETURNING id`, [list]);
  const listCall = await id(`INSERT INTO calls (list_customer_id, direction, twilio_call_sid) VALUES ($1, 'automated', 'CA-OLD-LIST') RETURNING id`, [customer]);
  check('before: Seri refused on a call to us', await tried(`UPDATE calls SET ${SERI} WHERE id = $1`, [toUs]), 'calls_ai_is_automated');
  check('before: and on a list customer\'s call', await tried(`UPDATE calls SET ${SERI} WHERE id = $1`, [listCall]), 'calls_list_call_not_seri');
  const before = await rowsOf('calls');

  console.log('\n059');
  check('applied', migrateTo('059'), 'applied 1 migration(s) up to 059');
  check('every call as it was', asBefore(before, await rowsOf('calls')), before);

  check('Seri on a call to us', await tried(`UPDATE calls SET ${SERI} WHERE id = $1`, [toUs]), 'accepted');
  check('Seri on a list customer\'s call', await tried(`UPDATE calls SET ${SERI} WHERE id = $1`, [listCall]), 'accepted');
  check('never on an agent\'s own call', await tried(`UPDATE calls SET ${SERI} WHERE id = $1`, [own]), 'calls_ai_on_automated_or_inbound');

  check('a result on a call to us not marked Seri\'s: refused', await tried(`UPDATE calls SET script_result = 'hung_up' WHERE id = $1`, [toUs]), 'calls_script_result_automated_or_seri');
  check('marked one Seri could take: accepted', await tried(`UPDATE calls SET seri_ready_at = now(), script_result = 'hung_up' WHERE id = $1`, [toUs]), 'accepted');
  check('never marked on an agent\'s own call', await tried(`UPDATE calls SET seri_ready_at = now() WHERE id = $1`, [own]), 'calls_seri_ready_not_outbound');

  check('a comeback before her first part ended: refused', await tried(`UPDATE calls SET ai_back_at = now() WHERE id = $1`, [robot]), 'calls_ai_back_after_first');
  check('its ending before it began: refused', await tried(`UPDATE calls SET ai_back_ended_with = 'book_callback' WHERE id = $1`, [robot]), 'calls_ai_back_ended_after_back');
  check(
    'after her first part ended: accepted, and its ending',
    await tried(`UPDATE calls SET ai_ended_with = 'transfer_to_agent', ai_back_at = now(), ai_back_ended_with = 'book_callback' WHERE id = $1`, [robot]),
    'accepted'
  );
  check('an ending nobody knows: refused', await tried(`UPDATE calls SET ai_back_ended_with = 'hang_up' WHERE id = $1`, [robot]), 'calls_ai_back_ended_with_known');

  console.log('\nthe rest, over the same rows');
  migrateTo();
  check('the calls still there', (await rowsOf('calls')).length, before.length);

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
