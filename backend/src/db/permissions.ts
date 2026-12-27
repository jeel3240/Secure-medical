/**
 * The permissions list - F01, docs/PERMISSIONS.md; the table is migration 057,
 * docs/SCHEMA.md, `contact_permissions`.
 *
 * Add-only: a grant is written once, by the event that gives it, in that event's
 * transaction - an arrival (`recordArrival`), an upload (`createList`), a 2
 * (`listCallResult`) - and never changed; the database refuses it. No activity
 * row of its own: the event's own record covers it (docs/AUDIT.md).
 */
import type { ActivityAction } from '../core/activity';
import { CALLED_IN_SOURCE } from '../core/new-caller';
import { type Grant, type PermissionKind, type PermissionSource, SOURCE_GRANTS } from '../core/permissions';
import type { Db } from './flows';

/** The event a grant names - the check `contact_permissions_names_its_event`. */
export type GrantEvent = { arrivalId: number } | { listCustomerId: number } | { callId: number };

/**
 * Writes the grants a source gives a phone, for one event, in the caller's
 * transaction. Granting the same event twice writes nothing more.
 */
export async function grantPermission(q: Db, phone: string, source: PermissionSource, event: GrantEvent): Promise<void> {
  const arrivalId = 'arrivalId' in event ? event.arrivalId : null;
  const listCustomerId = 'listCustomerId' in event ? event.listCustomerId : null;
  const callId = 'callId' in event ? event.callId : null;
  await q.query(
    `INSERT INTO contact_permissions (phone, kind, source, arrival_id, list_customer_id, call_id)
     SELECT $1, k.kind, $2, $3, $4, $5 FROM unnest($6::text[]) AS k(kind)
     ON CONFLICT DO NOTHING`,
    [phone, source, arrivalId, listCustomerId, callId, SOURCE_GRANTS[source]]
  );
}

/** A phone's grants, oldest first. */
export async function permissionsOf(q: Db, phone: string): Promise<(Grant & { source: PermissionSource; grantedAt: Date })[]> {
  const { rows } = await q.query(`SELECT kind, source, granted_at FROM contact_permissions WHERE phone = $1 ORDER BY granted_at, id`, [phone]);
  return (rows as { kind: PermissionKind; source: PermissionSource; granted_at: Date }[]).map((r) => ({
    kind: r.kind,
    source: r.source,
    grantedAt: r.granted_at,
  }));
}

/**
 * `mayText` and `mayCall` (core/permissions.ts) in SQL, for a query that holds the
 * phone as `phoneExpr` - a parameter or a column qualified by its table's alias
 * (`l.phone`), never text from outside. A bare `phone` would be read inside the
 * subquery as the grant's own phone, and match every grant. A grant of the kind,
 * and the number not on the DNC list. The live check proves each gives the pure
 * rule's answer.
 */
const maySql = (kind: PermissionKind) => (phoneExpr: string): string =>
  `(${grantedSql(kind)(phoneExpr)}
    AND NOT EXISTS (SELECT 1 FROM dnc_list cpd WHERE cpd.phone = ${phoneExpr} AND cpd.released_at IS NULL))`;

/**
 * Whether the phone was granted the kind at all, the DNC list aside - for a sender
 * that leaves a blocked number to `sendMessage`, which refuses and records it.
 */
const grantedSql = (kind: PermissionKind) => (phoneExpr: string): string =>
  `EXISTS (SELECT 1 FROM contact_permissions cp WHERE cp.phone = ${phoneExpr} AND cp.kind = '${kind}')`;

/** Whether the phone was ever granted a text, the DNC list aside, in SQL. */
export const textGrantedSql = grantedSql('text');

/** Whether the phone was ever granted a call, the DNC list aside, in SQL - for a lock that refuses a blocked number first. */
export const callGrantedSql = grantedSql('call');

/** Whether the phone may be texted, in SQL. */
export const mayTextSql = maySql('text');

/** Whether the phone may be called by the app, in SQL. */
export const mayCallSql = maySql('call');

const CAUGHT_UP: ActivityAction = 'permission.caught_up';

/**
 * Each source's grants an event should have written and did not - F30,
 * docs/PERMISSIONS.md, "Caught up". Every event writes its own, in its own
 * transaction; the code from before F01 wrote none. So an arrival, an upload or a 2
 * the old code took in during a deploy - between `migrate`, 057's fill already run,
 * and `up`, the new code not yet running - would have none for good: a lead from EZ
 * Texting never texted again, nobody ever called. The worker writes them at the top
 * of every cycle (`worker/index.ts`), by 057's rules - `arrivalGrants`'s and
 * `SOURCE_GRANTS` - each dated by its event and naming it, a grant already there
 * left alone. Each event caught up is one `permission.caught_up` row, written in the
 * statement that writes its grants. Outside a deploy it writes nothing: a writer that
 * forgot a grant shows here (`permission.caught_up` in the logs).
 */
const GRANTS_MISSING_SQL = {
  arrivals: `
    WITH granted AS (
      INSERT INTO contact_permissions (phone, kind, source, arrival_id, granted_at)
      SELECT l.phone, k.kind, CASE WHEN a.source = $1 THEN 'called_us' ELSE 'ezt_arrival' END, a.id, a.arrived_at
      FROM bucket_arrivals a
      JOIN leads l ON l.id = a.lead_id
      CROSS JOIN LATERAL unnest(CASE WHEN a.source = $1 THEN $2::text[] ELSE $3::text[] END) AS k(kind)
      WHERE NOT EXISTS (SELECT 1 FROM contact_permissions p WHERE p.arrival_id = a.id AND p.kind = k.kind)
      ORDER BY a.id, k.kind
      ON CONFLICT DO NOTHING
      RETURNING arrival_id, phone, kind, source
    ), recorded AS (
      INSERT INTO activity_log (actor_id, action, lead_id, detail)
      SELECT NULL, $4, a.lead_id,
             jsonb_build_object('arrivalId', g.arrival_id, 'phone', min(g.phone), 'source', min(g.source), 'kinds', jsonb_agg(g.kind ORDER BY g.kind))
      FROM granted g JOIN bucket_arrivals a ON a.id = g.arrival_id
      GROUP BY g.arrival_id, a.lead_id
      RETURNING 1
    )
    SELECT count(*)::int AS n FROM recorded`,
  listCustomers: `
    WITH granted AS (
      INSERT INTO contact_permissions (phone, kind, source, list_customer_id, granted_at)
      SELECT c.phone, k.kind, 'list_upload', c.id, l.created_at
      FROM list_customers c
      JOIN call_lists l ON l.id = c.list_id
      CROSS JOIN unnest($1::text[]) AS k(kind)
      WHERE c.phone IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM contact_permissions p WHERE p.list_customer_id = c.id AND p.kind = k.kind)
      ORDER BY c.id
      ON CONFLICT DO NOTHING
      RETURNING list_customer_id, phone, kind
    ), recorded AS (
      INSERT INTO activity_log (actor_id, action, list_customer_id, detail)
      SELECT NULL, $2, g.list_customer_id,
             jsonb_build_object('phone', min(g.phone), 'source', 'list_upload', 'kinds', jsonb_agg(g.kind ORDER BY g.kind))
      FROM granted g
      GROUP BY g.list_customer_id
      RETURNING 1
    )
    SELECT count(*)::int AS n FROM recorded`,
  pressed2: `
    WITH granted AS (
      INSERT INTO contact_permissions (phone, kind, source, call_id, granted_at)
      SELECT c.phone, k.kind, 'pressed_2', x.id, COALESCE(x.pressed_at, x.started_at)
      FROM calls x
      JOIN list_customers c ON c.id = x.list_customer_id
      CROSS JOIN unnest($1::text[]) AS k(kind)
      WHERE x.key_pressed = '2' AND c.phone IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM contact_permissions p WHERE p.call_id = x.id AND p.kind = k.kind)
      ORDER BY x.id
      ON CONFLICT DO NOTHING
      RETURNING call_id, phone, kind
    ), recorded AS (
      INSERT INTO activity_log (actor_id, action, list_customer_id, detail)
      SELECT NULL, $2, x.list_customer_id,
             jsonb_build_object('callId', g.call_id, 'phone', min(g.phone), 'source', 'pressed_2', 'kinds', jsonb_agg(g.kind ORDER BY g.kind))
      FROM granted g JOIN calls x ON x.id = g.call_id
      GROUP BY g.call_id, x.list_customer_id
      RETURNING 1
    )
    SELECT count(*)::int AS n FROM recorded`,
};

/** How many events of each source `grantMissing` caught up. */
export interface GrantsCaughtUp {
  arrivals: number;
  listCustomers: number;
  pressed2: number;
}

/** Writes every grant an event should have written and did not (`GRANTS_MISSING_SQL`); how many events, by source. */
export async function grantMissing(q: Db): Promise<GrantsCaughtUp> {
  const count = async (sql: string, params: unknown[]) => Number((await q.query(sql, params)).rows[0].n);
  return {
    arrivals: await count(GRANTS_MISSING_SQL.arrivals, [CALLED_IN_SOURCE, SOURCE_GRANTS.called_us, SOURCE_GRANTS.ezt_arrival, CAUGHT_UP]),
    listCustomers: await count(GRANTS_MISSING_SQL.listCustomers, [SOURCE_GRANTS.list_upload, CAUGHT_UP]),
    pressed2: await count(GRANTS_MISSING_SQL.pressed2, [SOURCE_GRANTS.pressed_2, CAUGHT_UP]),
  };
}
