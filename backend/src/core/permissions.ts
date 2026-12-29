/**
 * Who may be texted or called - F01, docs/PERMISSIONS.md.
 *
 * Jeel, 2026-12-26: every phone the app holds has its permissions - `call`,
 * `text` - each with where it came from. A lead from EZ Texting may be called and
 * texted; a customer on an uploaded list called; a list customer who pressed 2
 * texted; someone who called us called. The client decided that only leads from
 * EZ Texting are texted. The DNC list says no to both, whatever was granted.
 *
 * Pure: what each event grants, and what a phone's grants allow.
 */
import { CALLED_IN_SOURCE } from './new-caller';

/** What a grant allows - the check `contact_permissions_kind_known`. */
export const PERMISSION_KINDS = ['call', 'text'] as const;
export type PermissionKind = (typeof PERMISSION_KINDS)[number];

/** Where a grant came from - the check `contact_permissions_source_known`. */
export const PERMISSION_SOURCES = ['ezt_arrival', 'list_upload', 'pressed_2', 'called_us'] as const;
export type PermissionSource = (typeof PERMISSION_SOURCES)[number];

/** One grant, as far as the rule needs it. */
export interface Grant {
  kind: PermissionKind;
}

/**
 * What each source grants - the check `contact_permissions_source_gives_kind`:
 * EZ Texting both, an upload and a call to us a call, a 2 a text.
 */
export const SOURCE_GRANTS: Readonly<Record<PermissionSource, readonly PermissionKind[]>> = {
  ezt_arrival: ['call', 'text'],
  list_upload: ['call'],
  pressed_2: ['text'],
  called_us: ['call'],
};

/**
 * The grants an arrival writes, by its source: one a call made (`called_in`,
 * E04) is someone who called us; any other came from EZ Texting - its source is
 * the contact's, `null` included.
 */
export function arrivalGrants(arrivalSource: string | null): { source: PermissionSource; kinds: readonly PermissionKind[] } {
  const source: PermissionSource = arrivalSource === CALLED_IN_SOURCE ? 'called_us' : 'ezt_arrival';
  return { source, kinds: SOURCE_GRANTS[source] };
}

const allows = (kind: PermissionKind) => (grants: readonly Grant[], onDnc: boolean): boolean =>
  !onDnc && grants.some((g) => g.kind === kind);

/** Whether a phone with these grants may be texted: a text grant, and not on the DNC list. */
export const mayText = allows('text');

/** Whether a phone with these grants may be called by the app: a call grant, and not on the DNC list. */
export const mayCall = allows('call');
