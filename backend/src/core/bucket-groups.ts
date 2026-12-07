/**
 * A bucket's two EZ Texting groups - the rules, with no database and no EZ
 * Texting (B21). docs/BUCKETS.md, "Finding people: two groups per bucket".
 *
 * The partner adds a bucket's leads to its **main group**; the app moves each
 * person it has taken in to its **in-app group**, "<main group> - In app" (Jeel,
 * 2026-12-03), so the main group holds only people not yet taken in (B24). Both
 * are kept by id and name: the poller reads by name, since EZ Texting ignores a
 * group id filter (EZTEXTING-API.md), and the id is what tells a renamed group
 * from a deleted one.
 */

/**
 * The longest group name EZ Texting accepts: a longer one is a 400, "size must
 * be between 1 and 25" (EZTEXTING-API.md, "Groups", 2026-12-02).
 */
export const GROUP_NAME_MAX = 25;

/** What a bucket's in-app group's name is: its main group's, with this after it. */
export const IN_APP_SUFFIX = ' - In app';

/**
 * The longest name a main group can have: its in-app group's name, the suffix
 * added, must still fit EZ Texting's 25 characters - 16.
 */
export const MAIN_GROUP_NAME_MAX = GROUP_NAME_MAX - IN_APP_SUFFIX.length;

/** The in-app group's name for a main group: "Antibiotics" -> "Antibiotics - In app". */
export function inAppGroupName(mainGroupName: string): string {
  return `${mainGroupName}${IN_APP_SUFFIX}`;
}

/**
 * Why a group cannot be a bucket's main group, or null when it can: its in-app
 * group's name would be over EZ Texting's limit, so it could never be made.
 */
export function mainGroupNameRefusal(name: string): string | null {
  if (name.length <= MAIN_GROUP_NAME_MAX) return null;
  return (
    `"${name}" is ${name.length} characters, and a bucket's main group can be ${MAIN_GROUP_NAME_MAX} at most: ` +
    `its second group, "${inAppGroupName(name)}", would be ${inAppGroupName(name).length}, over EZ Texting's ${GROUP_NAME_MAX}`
  );
}

/** A group on the account, as `listGroups` gives it. */
export interface AccountGroup {
  id: string;
  name: string;
}

/** A group a bucket holds: its id and name as last seen, and since when it has been gone. */
export interface HeldGroup {
  id: string;
  name: string;
  /** When the check last found its id gone from the account - null while it is there. */
  missingSince: Date | null;
}

/** Which of a bucket's two groups. */
export type GroupWhich = 'main' | 'in_app';

/** A bucket's two groups, either unset. */
export interface BucketGroupsHeld {
  bucketId: number;
  main: HeldGroup | null;
  inApp: HeldGroup | null;
}

/**
 * What the check finds has changed about one of a bucket's groups since it
 * last looked. A group found again after being gone, under a new name, is
 * `found` and then `renamed`.
 */
export type GroupChange =
  | { kind: 'renamed'; bucketId: number; which: GroupWhich; groupId: string; from: string; to: string }
  | { kind: 'missing'; bucketId: number; which: GroupWhich; groupId: string; name: string }
  | { kind: 'found'; bucketId: number; which: GroupWhich; groupId: string; name: string; missingSince: Date };

/**
 * Every change between the groups the buckets hold and the account's groups,
 * matched by id - never by name, so a renamed group is followed, not lost.
 * `account` must be every group on the account: a group not in it is taken to be
 * gone.
 */
export function groupChanges(buckets: readonly BucketGroupsHeld[], account: readonly AccountGroup[]): GroupChange[] {
  const byId = new Map(account.map((g) => [g.id, g.name]));
  const changes: GroupChange[] = [];
  for (const bucket of buckets) {
    for (const [which, held] of [['main', bucket.main], ['in_app', bucket.inApp]] as const) {
      if (!held) continue;
      const base = { bucketId: bucket.bucketId, which, groupId: held.id };
      const now = byId.get(held.id);
      if (now === undefined) {
        if (held.missingSince === null) changes.push({ kind: 'missing', ...base, name: held.name });
        continue;
      }
      if (held.missingSince !== null) changes.push({ kind: 'found', ...base, name: now, missingSince: held.missingSince });
      if (now !== held.name) changes.push({ kind: 'renamed', ...base, from: held.name, to: now });
    }
  }
  return changes;
}

/** The group with exactly this name - EZ Texting's own names are unique - or undefined. */
export function groupNamed(account: readonly AccountGroup[], name: string): AccountGroup | undefined {
  return account.find((g) => g.name === name);
}

/**
 * Who already holds this group, other than the bucket `bucketId` as its `which`
 * group - another bucket, as either of its two, or the same bucket as its other
 * one. Two buckets reading one group would take each other's people, and a
 * group that is both a bucket's main and its in-app group would have the app
 * move people out of the group it reads them from into the same group. Null when
 * nobody does.
 */
export function heldElsewhere(
  buckets: readonly BucketGroupsHeld[],
  groupId: string,
  bucketId: number,
  which: GroupWhich
): { bucketId: number; which: GroupWhich } | null {
  for (const b of buckets) {
    for (const [as, held] of [['main', b.main], ['in_app', b.inApp]] as const) {
      if (held?.id === groupId && !(b.bucketId === bucketId && as === which)) return { bucketId: b.bucketId, which: as };
    }
  }
  return null;
}
