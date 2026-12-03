/**
 * A bucket's two EZ Texting groups in the database - B21, docs/BUCKETS.md,
 * "Finding people: two groups per bucket"; the columns are migration 041's. The
 * rules are `core/bucket-groups.ts`.
 *
 * - **The main group**, where the partner adds the bucket's leads: antibiotics'
 *   filled in by the worker from `EZT_GROUP`, by itself, once
 *   (`checkBucketGroups`); any bucket's set by `npm run bucket -- group`
 *   (`setMainGroup`).
 * - **The in-app group**, "<main group> - In app", where the app moves each
 *   person it has taken in (B24): found on the account by that name, or created,
 *   once (`ensureInAppGroup`) - first by the switch-over (B25).
 * - **Every cycle, the worker looks** (`checkBucketGroups`): one `listGroups`,
 *   and each group a bucket holds matched by id - a renamed group followed, a
 *   gone one marked missing, which health shows and B24's read will skip.
 *
 * Every change is recorded in the activity log in its own transaction
 * (`bucket.group_set`, `bucket.in_app_group_created`, `bucket.group_renamed`,
 * `bucket.group_missing`, `bucket.group_found` - AUDIT.md). The buckets' rows
 * are locked while one is written, so the worker and the command take turns.
 *
 * EZ Texting is passed in (`list`, `create`) so the live checks can stand in for
 * it; the defaults are the real client.
 */
import type { Pool, PoolClient } from 'pg';
import {
  groupChanges,
  groupNamed,
  heldElsewhere,
  inAppGroupName,
  mainGroupNameRefusal,
  type AccountGroup,
  type BucketGroupsHeld,
  type GroupChange,
  type GroupWhich,
  type HeldGroup,
} from '../core/bucket-groups';
import { createGroup, listGroups } from '../integrations/ezt-client';
import { recordActivity } from './activity';
import type { Db } from './flows';

/** Every group on the account - `listGroups`, or a check's stand-in. */
export type ListGroups = () => Promise<AccountGroup[]>;
/** Creates a group and returns its id - `createGroup`, or a check's stand-in. */
export type CreateGroup = (name: string, note?: string) => Promise<string>;

/** A bucket with its two groups, as the check and the commands read it. */
export interface BucketGroups extends BucketGroupsHeld {
  key: string;
  name: string;
}

const COLUMNS = `id, key, name, ezt_group_id, ezt_group_name, ezt_group_missing_since,
                 ezt_in_app_group_id, ezt_in_app_group_name, ezt_in_app_group_missing_since`;

interface BucketGroupsRow {
  id: number;
  key: string;
  name: string;
  ezt_group_id: string | null;
  ezt_group_name: string | null;
  ezt_group_missing_since: Date | null;
  ezt_in_app_group_id: string | null;
  ezt_in_app_group_name: string | null;
  ezt_in_app_group_missing_since: Date | null;
}

const heldGroup = (id: string | null, name: string | null, missingSince: Date | null): HeldGroup | null =>
  id === null || name === null ? null : { id, name, missingSince };

function toBucketGroups(r: BucketGroupsRow): BucketGroups {
  return {
    bucketId: r.id,
    key: r.key,
    name: r.name,
    main: heldGroup(r.ezt_group_id, r.ezt_group_name, r.ezt_group_missing_since),
    inApp: heldGroup(r.ezt_in_app_group_id, r.ezt_in_app_group_name, r.ezt_in_app_group_missing_since),
  };
}

/** Every bucket with its two groups, oldest first. */
export async function readBucketGroups(q: Db): Promise<BucketGroups[]> {
  const { rows } = await q.query(`SELECT ${COLUMNS} FROM buckets ORDER BY id`);
  return rows.map(toBucketGroups);
}

/** The same, every row locked for the rest of the caller's transaction. */
async function lockBucketGroups(client: PoolClient): Promise<BucketGroups[]> {
  const { rows } = await client.query<BucketGroupsRow>(`SELECT ${COLUMNS} FROM buckets ORDER BY id FOR UPDATE`);
  return rows.map(toBucketGroups);
}

/** Runs `work` in a transaction on its own connection. */
async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const COLUMN: Record<GroupWhich, string> = { main: 'ezt_group', in_app: 'ezt_in_app_group' };

/** How a group came to be set: the worker from `EZT_GROUP`, the command, or found on the account by name. */
export type GroupSetVia = 'environment' | 'command' | 'found';

/**
 * Sets one of a bucket's groups - its id and name, no longer missing - and
 * records it: `bucket.group_set`, or `bucket.in_app_group_created` for a group
 * the app has just made. On the caller's transaction, the rows locked.
 */
async function writeGroup(
  client: PoolClient,
  bucket: BucketGroups,
  which: GroupWhich,
  group: AccountGroup,
  how: GroupSetVia | 'created'
): Promise<void> {
  const col = COLUMN[which];
  await client.query(
    `UPDATE buckets SET ${col}_id = $2, ${col}_name = $3, ${col}_missing_since = NULL WHERE id = $1`,
    [bucket.bucketId, group.id, group.name]
  );
  const was = which === 'main' ? bucket.main : bucket.inApp;
  const from = was ? { id: was.id, name: was.name } : null;
  await recordActivity(
    client,
    how === 'created'
      ? {
          action: 'bucket.in_app_group_created',
          actorId: null,
          detail: { bucketId: bucket.bucketId, groupId: group.id, groupName: group.name, from },
        }
      : {
          action: 'bucket.group_set',
          actorId: null,
          detail: { bucketId: bucket.bucketId, which, groupId: group.id, groupName: group.name, from, via: how },
        }
  );
}

/** Writes one change the check found, and records it. On the caller's transaction. */
async function writeChange(client: PoolClient, change: GroupChange): Promise<void> {
  const col = COLUMN[change.which];
  const base = { bucketId: change.bucketId, which: change.which, groupId: change.groupId };
  if (change.kind === 'renamed') {
    await client.query(`UPDATE buckets SET ${col}_name = $2 WHERE id = $1`, [change.bucketId, change.to]);
    await recordActivity(client, {
      action: 'bucket.group_renamed',
      actorId: null,
      detail: { ...base, from: change.from, to: change.to },
    });
  } else if (change.kind === 'missing') {
    await client.query(`UPDATE buckets SET ${col}_missing_since = now() WHERE id = $1`, [change.bucketId]);
    await recordActivity(client, {
      action: 'bucket.group_missing',
      actorId: null,
      detail: { ...base, groupName: change.name },
    });
  } else {
    await client.query(`UPDATE buckets SET ${col}_missing_since = NULL WHERE id = $1`, [change.bucketId]);
    await recordActivity(client, {
      action: 'bucket.group_found',
      actorId: null,
      detail: { ...base, groupName: change.name, missingSince: change.missingSince },
    });
  }
}

/** The bucket whose main group the worker fills from `EZT_GROUP` - the only bucket there was before B21. */
export const ENV_GROUP_BUCKET = 'antibiotics';

/** Why antibiotics' main group was not filled from `EZT_GROUP`. */
export type NotFilled = 'not_found' | 'too_long' | 'held';

/** What one look at the groups found and did. */
export interface GroupsLook {
  /** Whether EZ Texting was asked - not when no bucket holds a group and none is to be filled. */
  listed: boolean;
  /** Antibiotics' main group, filled from `EZT_GROUP` on this look. */
  filled: { bucketId: number; groupId: string } | null;
  /**
   * Why antibiotics' main group, still empty, was not filled from `EZT_GROUP`:
   * no group of exactly that name on the account, a name too long to have an
   * in-app group, or a group another bucket holds. Tried again on the next look.
   */
  notFilled: { bucketId: number; why: NotFilled } | null;
  /** Every rename followed, group gone and group back, written and recorded. */
  changes: GroupChange[];
}

/**
 * The worker's look at the buckets' groups, at the start of every cycle - B21.
 *
 * 1. **Antibiotics' main group, while it is empty**, is filled from `envGroup`
 *    (`EZT_GROUP`): the group of exactly that name - never `like` - recorded
 *    `bucket.group_set`, `via: 'environment'`. Once filled, `EZT_GROUP` is not
 *    read here again: a later change is made with the command.
 * 2. **Every group a bucket holds is matched by id** against the account's
 *    (`groupChanges`): a new name followed (`bucket.group_renamed`), an id gone
 *    marked missing (`bucket.group_missing`), one listed again unmarked
 *    (`bucket.group_found`).
 *
 * One `listGroups` - all pages - and none at all when no bucket holds a group and
 * none is to be filled. All of it in one transaction, the buckets' rows locked:
 * a failure, EZ Texting's or the database's, changes nothing, and is thrown for
 * the worker to log; the next cycle looks again.
 */
export async function checkBucketGroups(
  pool: Pool,
  opts: { envGroup: string | undefined; list?: ListGroups }
): Promise<GroupsLook> {
  const list = opts.list ?? listGroups;
  const envGroup = opts.envGroup?.trim() || null;
  const look: GroupsLook = { listed: false, filled: null, notFilled: null, changes: [] };

  const toFill = (buckets: BucketGroups[]) =>
    envGroup === null ? undefined : buckets.find((b) => b.key === ENV_GROUP_BUCKET && b.main === null);
  const before = await readBucketGroups(pool);
  if (!toFill(before) && !before.some((b) => b.main || b.inApp)) return look;

  const account = await list();
  look.listed = true;

  return inTransaction(pool, async (client) => {
    const buckets = await lockBucketGroups(client);

    const bucket = toFill(buckets);
    if (bucket && envGroup !== null) {
      const group = groupNamed(account, envGroup);
      let why: NotFilled | null = null;
      if (!group) why = 'not_found';
      else if (mainGroupNameRefusal(group.name)) why = 'too_long';
      else if (heldElsewhere(buckets, group.id, bucket.bucketId, 'main')) why = 'held';
      if (group && why === null) {
        await writeGroup(client, bucket, 'main', group, 'environment');
        bucket.main = { id: group.id, name: group.name, missingSince: null };
        look.filled = { bucketId: bucket.bucketId, groupId: group.id };
      } else {
        look.notFilled = { bucketId: bucket.bucketId, why: why ?? 'not_found' };
      }
    }

    look.changes = groupChanges(buckets, account);
    for (const change of look.changes) await writeChange(client, change);
    return look;
  });
}

/** What setting a bucket's main group did. */
export type MainGroupSet =
  | { result: 'set'; group: AccountGroup; from: { id: string; name: string } | null }
  /** It already held that group, by that name: nothing written, nothing recorded. */
  | { result: 'unchanged'; group: AccountGroup }
  | { result: 'refused'; why: 'too_long' | 'not_found' | 'held'; message: string }
  | { result: 'no_bucket' };

/**
 * Sets a bucket's main group by its name on the account - `npm run bucket --
 * group <key> "<group name>"` (B21), for any bucket on any environment: dev and
 * production read different groups, and a migration cannot know them. The name
 * is matched exactly, the id read from the account; recorded `bucket.group_set`,
 * `via: 'command'`, with the group it replaced.
 *
 * Refused - nothing written - for a name over 16 characters (its in-app group
 * could never be made), a name not on the account, or a group another bucket
 * holds, or this bucket as its in-app group. No request to EZ Texting for the
 * first.
 */
export async function setMainGroup(
  pool: Pool,
  bucketId: number,
  name: string,
  opts: { list?: ListGroups } = {}
): Promise<MainGroupSet> {
  const tooLong = mainGroupNameRefusal(name);
  if (tooLong) return { result: 'refused', why: 'too_long', message: tooLong };

  const account = await (opts.list ?? listGroups)();
  const group = groupNamed(account, name);
  if (!group) {
    const near = account.filter((g) => g.name.toLowerCase() === name.toLowerCase()).map((g) => `"${g.name}"`);
    return {
      result: 'refused',
      why: 'not_found',
      message: `No group named exactly "${name}" on the EZ Texting account${near.length ? ` - there is ${near.join(', ')}` : ''}`,
    };
  }

  return inTransaction(pool, async (client): Promise<MainGroupSet> => {
    const buckets = await lockBucketGroups(client);
    const bucket = buckets.find((b) => b.bucketId === bucketId);
    if (!bucket) return { result: 'no_bucket' };
    const holder = heldElsewhere(buckets, group.id, bucketId, 'main');
    if (holder) {
      const by = buckets.find((b) => b.bucketId === holder.bucketId);
      return {
        result: 'refused',
        why: 'held',
        message: `"${group.name}" is already ${holder.which === 'main' ? 'the main' : 'the in-app'} group of ${by?.key ?? `bucket ${holder.bucketId}`}`,
      };
    }
    const was = bucket.main;
    if (was && was.id === group.id && was.name === group.name && was.missingSince === null) {
      return { result: 'unchanged', group };
    }
    await writeGroup(client, bucket, 'main', group, 'command');
    return { result: 'set', group, from: was ? { id: was.id, name: was.name } : null };
  });
}

/** Why a bucket's in-app group cannot be found or made. */
export class InAppGroupRefused extends Error {
  constructor(
    readonly why: 'no_bucket' | 'no_main_group' | 'main_group_missing' | 'too_long' | 'held',
    message: string
  ) {
    super(message);
    this.name = 'InAppGroupRefused';
  }
}

/** The note the app gives the in-app group it creates - kept with the group, for anyone looking at the account. */
export function inAppGroupNote(mainGroupName: string): string {
  return `The app moves people here from "${mainGroupName}" once it has them. Please do not delete.`;
}

/** A bucket's in-app group, and how it came to be: held already, found on the account by name, or created now. */
export interface InAppGroup {
  group: AccountGroup;
  how: 'held' | 'found' | 'created';
}

/**
 * The bucket's in-app group, "<main group> - In app" (Jeel, 2026-12-03) - B21.
 * The one it holds, while it is on the account; else the group of exactly that
 * name, found (`bucket.group_set`, `via: 'found'`); else created with a note
 * (`bucket.in_app_group_created`) - once: a second call finds it held. A gone
 * group is replaced, the record keeping the one it was.
 *
 * Called by the switch-over (B25), the first time the app writes to the client's
 * groups, and by the read before it moves anyone (B24) - never on a schedule of
 * its own.
 *
 * Refused (`InAppGroupRefused`) for no such bucket, a bucket with no main group
 * or a gone one - there is nothing to name it after - a main group name over 16
 * characters, or a group of that name another bucket holds. EZ Texting is asked
 * before the rows are locked: its 30 seconds never hold them.
 */
export async function ensureInAppGroup(
  pool: Pool,
  bucketId: number,
  opts: { list?: ListGroups; create?: CreateGroup } = {}
): Promise<InAppGroup> {
  const bucket = (await readBucketGroups(pool)).find((b) => b.bucketId === bucketId);
  if (!bucket) throw new InAppGroupRefused('no_bucket', `No bucket ${bucketId}`);
  if (bucket.inApp && bucket.inApp.missingSince === null) {
    return { group: { id: bucket.inApp.id, name: bucket.inApp.name }, how: 'held' };
  }
  if (!bucket.main) throw new InAppGroupRefused('no_main_group', `${bucket.key} has no main group to name its in-app group after`);
  if (bucket.main.missingSince !== null) {
    throw new InAppGroupRefused('main_group_missing', `${bucket.key}'s main group, "${bucket.main.name}", is gone from the account`);
  }
  const tooLong = mainGroupNameRefusal(bucket.main.name);
  if (tooLong) throw new InAppGroupRefused('too_long', tooLong);

  const name = inAppGroupName(bucket.main.name);
  const found = groupNamed(await (opts.list ?? listGroups)(), name);
  const group: AccountGroup = found ?? { id: await (opts.create ?? createGroup)(name, inAppGroupNote(bucket.main.name)), name };
  const how = found ? 'found' : 'created';

  return inTransaction(pool, async (client): Promise<InAppGroup> => {
    const buckets = await lockBucketGroups(client);
    const now = buckets.find((b) => b.bucketId === bucketId);
    if (!now) throw new InAppGroupRefused('no_bucket', `No bucket ${bucketId}`);
    // Set meanwhile, by another caller: that one stands.
    if (now.inApp && now.inApp.missingSince === null) {
      return { group: { id: now.inApp.id, name: now.inApp.name }, how: 'held' };
    }
    const holder = heldElsewhere(buckets, group.id, bucketId, 'in_app');
    if (holder) {
      const by = buckets.find((b) => b.bucketId === holder.bucketId);
      throw new InAppGroupRefused(
        'held',
        `"${name}" is already ${holder.which === 'main' ? 'the main' : 'the in-app'} group of ${by?.key ?? `bucket ${holder.bucketId}`}`
      );
    }
    await writeGroup(client, now, 'in_app', group, how);
    return { group, how };
  });
}
