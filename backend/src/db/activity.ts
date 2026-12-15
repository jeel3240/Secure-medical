/**
 * Writing the activity log - docs/AUDIT.md.
 *
 * `recordActivity` takes the connection it should write on, so a caller inside
 * a transaction passes its client and the record commits with the action - or
 * not at all. A record written separately could say something happened that
 * was rolled back, or miss something that was not.
 *
 * Imports nothing that loads the pool or config, so it is safe to import at
 * module scope anywhere, the way db/dnc.ts is.
 */

import type { ActivityEntry } from '../core/activity';

/** A pool or a transaction's client: anything that runs a query. */
export interface ActivityWriter {
  query: (sql: string, values?: unknown[]) => Promise<unknown>;
}

export async function recordActivity(q: ActivityWriter, entry: ActivityEntry): Promise<void> {
  await q.query(
    `INSERT INTO activity_log (actor_id, action, lead_id, subject_user_id, detail, list_customer_id)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
    [
      entry.actorId,
      entry.action,
      entry.leadId ?? null,
      entry.subjectUserId ?? null,
      JSON.stringify(entry.detail ?? {}),
      entry.listCustomerId ?? null,
    ]
  );
}

/**
 * The same insert as a SQL fragment, for a statement that must stay a single
 * statement - claiming a lead is one UPDATE precisely so two agents cannot both
 * win, and its record has to ride in that statement rather than follow it.
 *
 *   WITH done AS (UPDATE ... RETURNING ...),
 *        logged AS (${activityInsertSql} SELECT $2, 'lead.picked_up', $1, NULL, jsonb_build_object(...) FROM done)
 *
 * Its five columns are written by position across the code, so it stays as it
 * is: a record about a lead alone. A record copied from a `calls` row - whose
 * party is a lead or a list customer (C02) - uses `activityInsertWithCustomerSql`,
 * so a list call's record names its customer.
 */
export const activityInsertSql = `INSERT INTO activity_log (actor_id, action, lead_id, subject_user_id, detail)`;

/**
 * `activityInsertSql` with a sixth column, `list_customer_id`, last - for a record
 * whose row may be a list customer's: one copied from a `calls` row (C04), whose
 * `lead_id` is empty on a list call.
 *
 *   ${activityInsertWithCustomerSql} SELECT NULL::int, 'call.ended', lead_id, agent_id, jsonb_build_object(...), list_customer_id FROM ended
 */
export const activityInsertWithCustomerSql = `INSERT INTO activity_log (actor_id, action, lead_id, subject_user_id, detail, list_customer_id)`;

/** Keeps the raw request a webhook received, before anything is decided about it. */
export async function archiveWebhook(
  q: ActivityWriter,
  event: { source: 'eztexting' | 'twilio'; path: string; payload: unknown }
): Promise<void> {
  await q.query(`INSERT INTO webhook_events (source, path, payload) VALUES ($1, $2, $3::json)`, [
    event.source,
    event.path,
    JSON.stringify(event.payload ?? {}),
  ]);
}
