/**
 * The permissions list - F01, docs/PERMISSIONS.md; the table is migration 057,
 * docs/SCHEMA.md, `contact_permissions`.
 *
 * Add-only: a grant is written once, by the event that gives it, in that event's
 * transaction - an arrival (`recordArrival`), an upload (`createList`), a 2
 * (`listCallResult`) - and never changed; the database refuses it. No activity
 * row of its own: the event's own record covers it (docs/AUDIT.md).
 */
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
