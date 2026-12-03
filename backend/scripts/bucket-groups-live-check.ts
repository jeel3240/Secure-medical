/**
 * Proves a bucket's EZ Texting groups against a real Postgres - B21,
 * `db/bucket-groups.ts`, migration 041. EZ Texting is a stand-in: each call
 * passes the account's groups as the check sets them, and counts the groups it
 * is asked to create. Nothing reaches the real account.
 *
 * What it proves: 041's rules; antibiotics' main group filled from `EZT_GROUP`
 * once, by exact name, and not again; the command's group and its refusals; the
 * in-app group held, found or created - created once; a rename followed, a gone
 * group marked and found again, two groups swapping names followed together;
 * the health check; and that a look that fails changes nothing.
 *
 * It writes rows, so it refuses to run against a database that holds any:
 *
 *   docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE bucket_groups_check'
 *   DATABASE_URL=postgres://app:app@localhost:5433/bucket_groups_check node scripts/migrate.js
 *   DATABASE_URL=postgres://app:app@localhost:5433/bucket_groups_check JWT_SECRET=x \
 *     EZT_USERNAME=x EZT_PASSWORD=x EZT_GROUP=x npx ts-node --transpile-only scripts/bucket-groups-live-check.ts
 */
import { check, failureCount, refusedBy, rolledBack, verdict } from './check';
import { bucketInsertSql } from './seed';
import { pool } from '../src/db/pool';
import { bucketByKey } from '../src/db/buckets';
import { checkBucketGroups, ensureInAppGroup, readBucketGroups, setMainGroup, type CreateGroup } from '../src/db/bucket-groups';
import { getHealth, type HealthCheck } from '../src/db/health';
import type { AccountGroup } from '../src/core/bucket-groups';

async function refuseIfNotEmpty(): Promise<void> {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM leads`);
  if (rows[0].n > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }
}

/** The stand-in account's groups, changed as the check goes. */
let account: AccountGroup[] = [
  { id: '7', name: 'weightloss - sent' },
  { id: '8', name: 'weightloss' },
  { id: '9', name: 'Weight loss' },
  { id: '10', name: 'Weight loss promo' },
];
const list = async () => account.map((g) => ({ ...g }));
let made = 0;
const create: CreateGroup = async (name) => {
  made += 1;
  const id = `n${made}`;
  account.push({ id, name });
  return id;
};

/** One bucket's groups as stored: `[id, name, missing?]` for each, or null. */
async function groupsOf(bucketId: number) {
  const b = (await readBucketGroups(pool)).find((x) => x.bucketId === bucketId)!;
  const one = (g: typeof b.main) => (g ? [g.id, g.name, g.missingSince !== null] : null);
  return { main: one(b.main), inApp: one(b.inApp) };
}

/** The activity rows for `action` since `after`, their detail without `missingSince`'s time. */
async function recorded(action: string, after: number): Promise<{ actor: number | null; detail: Record<string, unknown> }[]> {
  const { rows } = await pool.query(`SELECT actor_id, detail FROM activity_log WHERE action = $1 AND id > $2 ORDER BY id`, [action, after]);
  return rows.map((r) => {
    const { missingSince, ...detail } = r.detail;
    return { actor: r.actor_id, detail: missingSince === undefined ? detail : { ...detail, missingSince: typeof missingSince } };
  });
}
async function lastActivity(): Promise<number> {
  return (await pool.query(`SELECT COALESCE(max(id), 0)::int AS id FROM activity_log`)).rows[0].id;
}

const groupsCheck = async (): Promise<HealthCheck | undefined> => (await getHealth()).checks.find((c) => c.name === 'groups');

async function main(): Promise<void> {
  await refuseIfNotEmpty();
  const abx = (await bucketByKey(pool, 'antibiotics'))!;

  console.log('\n041: a group\'s rules');
  await rolledBack(pool, async (tried) => {
    check('a group id with no name is refused', await tried(`UPDATE buckets SET ezt_group_id = '1' WHERE id = $1`, [abx]), 'buckets_ezt_group_whole');
    check('...and an in-app group\'s', await tried(`UPDATE buckets SET ezt_in_app_group_name = 'x' WHERE id = $1`, [abx]), 'buckets_ezt_in_app_group_whole');
    check('missing, with no group held, is refused', await tried(`UPDATE buckets SET ezt_group_missing_since = now() WHERE id = $1`, [abx]), 'buckets_ezt_group_missing_held');
    check('...and for the in-app group', await tried(`UPDATE buckets SET ezt_in_app_group_missing_since = now() WHERE id = $1`, [abx]), 'buckets_ezt_in_app_group_missing_held');
    check('one group as both of a bucket\'s is refused', await tried(
      `UPDATE buckets SET ezt_group_id = '1', ezt_group_name = 'a', ezt_in_app_group_id = '1', ezt_in_app_group_name = 'b' WHERE id = $1`, [abx]), 'buckets_ezt_groups_differ');
    check('a name over 25 characters is refused', await tried(`UPDATE buckets SET ezt_group_id = '1', ezt_group_name = $2 WHERE id = $1`, [abx, 'x'.repeat(26)]), 'buckets_ezt_group_name_length');
    check('25 is taken - a main group renamed longer than 16 on the account is still followed', await tried(`UPDATE buckets SET ezt_group_id = '1', ezt_group_name = $2 WHERE id = $1`, [abx, 'x'.repeat(25)]), 'allowed');
    await tried(bucketInsertSql('other', 'Other'));
    check('two buckets with one group id are refused', await tried(`UPDATE buckets SET ezt_group_id = '1', ezt_group_name = 'y' WHERE key = 'other'`), 'buckets_ezt_group_id_unique');
    check('...and one in-app group id', await tried(
      `UPDATE buckets SET ezt_in_app_group_id = '2', ezt_in_app_group_name = 'p' WHERE id = $1`, [abx]), 'allowed');
    check('...refused for the second', await tried(`UPDATE buckets SET ezt_in_app_group_id = '2', ezt_in_app_group_name = 'q' WHERE key = 'other'`), 'buckets_ezt_in_app_group_id_unique');
  });
  check('one name on two groups is allowed - a gone group keeps the name a new one may take', await refusedBy(() =>
    rolledBack(pool, async (_tried, client) => {
      await client.query(bucketInsertSql('other', 'Other'));
      await client.query(`UPDATE buckets SET ezt_group_id = '1', ezt_group_name = 'same', ezt_group_missing_since = now() WHERE id = $1`, [abx]);
      await client.query(`UPDATE buckets SET ezt_group_id = '2', ezt_group_name = 'same' WHERE key = 'other'`);
    })
  ), 'allowed');

  console.log('\nhealth, before any group is set');
  {
    const groups = await groupsCheck();
    check('degraded: antibiotics has no group', [groups?.status, groups?.message], ['degraded', 'Antibiotics: no EZ Texting group set.']);
    check('its detail: no group of either kind', groups?.detail.buckets, [
      { bucketId: abx, group: null, groupMissingSince: null, inAppGroup: null, inAppGroupMissingSince: null },
    ]);
  }

  console.log('\nthe worker\'s look, with nothing to fill or check');
  {
    let asked = 0;
    const look = await checkBucketGroups(pool, { envGroup: undefined, list: async () => (asked++, list()) });
    check('no EZT_GROUP and no group held: EZ Texting not asked', [look.listed, asked], [false, 0]);
  }

  console.log('\nantibiotics\' main group from EZT_GROUP');
  {
    const before = await lastActivity();
    const absent = await checkBucketGroups(pool, { envGroup: 'Antibiotics', list });
    check('a name not on the account: not filled, and why', [absent.listed, absent.filled, absent.notFilled], [true, null, { bucketId: abx, why: 'not_found' }]);
    check('"weight" is not "weightloss" - never `like`', (await checkBucketGroups(pool, { envGroup: 'weight', list })).notFilled?.why, 'not_found');
    check('a name over 16 characters: not filled', (await checkBucketGroups(pool, { envGroup: 'Weight loss promo', list })).notFilled?.why, 'too_long');

    const other = (await pool.query(`${bucketInsertSql('other', 'Other')} RETURNING id`)).rows[0].id as number;
    check('another bucket given "weightloss" by the command', (await setMainGroup(pool, other, 'weightloss', { list })).result, 'set');
    check('then antibiotics is not filled with it', (await checkBucketGroups(pool, { envGroup: 'weightloss', list })).notFilled?.why, 'held');
    check('still empty, nothing recorded for it', [(await groupsOf(abx)).main, (await recorded('bucket.group_set', before)).filter((r) => r.detail.bucketId === abx)], [null, []]);

    check('the other bucket moved to "Weight loss"', await setMainGroup(pool, other, 'Weight loss', { list }), {
      result: 'set', group: { id: '9', name: 'Weight loss' }, from: { id: '8', name: 'weightloss' },
    });
    const mark = await lastActivity();
    const filled = await checkBucketGroups(pool, { envGroup: 'weightloss', list });
    check('now filled, by id', [filled.filled, filled.notFilled, filled.changes], [{ bucketId: abx, groupId: '8' }, null, []]);
    check('stored', (await groupsOf(abx)).main, ['8', 'weightloss', false]);
    check('recorded: no actor, via the environment, from nothing', await recorded('bucket.group_set', mark), [
      { actor: null, detail: { bucketId: abx, which: 'main', groupId: '8', groupName: 'weightloss', from: null, via: 'environment' } },
    ]);

    const again = await lastActivity();
    const second = await checkBucketGroups(pool, { envGroup: 'Weight loss', list });
    check('once only: a later look - EZT_GROUP changed even - leaves it as it is', [second.filled, second.notFilled, (await groupsOf(abx)).main], [null, null, ['8', 'weightloss', false]]);
    check('...and records nothing', (await lastActivity()) - again, 0);

    const groups = await groupsCheck();
    check('health: ok once every bucket has its group, no in-app group made yet', [groups?.status, groups?.message], ['ok', null]);
  }

  console.log('\nthe command\'s refusals');
  {
    const before = await lastActivity();
    check('a name not on the account', await setMainGroup(pool, abx, 'nope', { list }), {
      result: 'refused', why: 'not_found', message: 'No group named exactly "nope" on the EZ Texting account',
    });
    check('a name over 16 characters', (await setMainGroup(pool, abx, 'Weight loss promo', { list })).result, 'refused');
    check('a group another bucket holds, naming it', await setMainGroup(pool, abx, 'Weight loss', { list }), {
      result: 'refused', why: 'held', message: '"Weight loss" is already the main group of other',
    });
    check('the group it holds: unchanged', (await setMainGroup(pool, abx, 'weightloss', { list })).result, 'unchanged');
    check('no such bucket', (await setMainGroup(pool, 9999, 'weightloss', { list })).result, 'no_bucket');
    check('none of these wrote or recorded anything', [(await groupsOf(abx)).main, (await lastActivity()) - before], [['8', 'weightloss', false], 0]);
  }

  console.log('\nthe in-app group: created once, then held');
  {
    const before = await lastActivity();
    const first = await ensureInAppGroup(pool, abx, { list, create });
    check('created, "<main group> - In app"', [first, made], [{ group: { id: 'n1', name: 'weightloss - In app' }, how: 'created' }, 1]);
    check('stored', (await groupsOf(abx)).inApp, ['n1', 'weightloss - In app', false]);
    check('recorded: created, no actor', await recorded('bucket.in_app_group_created', before), [
      { actor: null, detail: { bucketId: abx, groupId: 'n1', groupName: 'weightloss - In app', from: null } },
    ]);
    let asked = 0;
    const second = await ensureInAppGroup(pool, abx, { list: async () => (asked++, list()), create });
    check('again: held - EZ Texting not asked, nothing created', [second.how, asked, made], ['held', 0, 1]);

    const other = (await bucketByKey(pool, 'other'))!;
    account.push({ id: '11', name: 'Weight loss - In app' });
    const mark = await lastActivity();
    check('one already on the account under its name: found, nothing created', [await ensureInAppGroup(pool, other, { list, create }), made], [
      { group: { id: '11', name: 'Weight loss - In app' }, how: 'found' }, 1,
    ]);
    check('recorded: set, via found', await recorded('bucket.group_set', mark), [
      { actor: null, detail: { bucketId: other, which: 'in_app', groupId: '11', groupName: 'Weight loss - In app', from: null, via: 'found' } },
    ]);
  }

  console.log('\na rename followed, by id');
  {
    const before = await lastActivity();
    account = account.map((g) => (g.id === '8' ? { ...g, name: 'Antibiotics' } : g));
    const look = await checkBucketGroups(pool, { envGroup: 'weightloss', list });
    check('found', look.changes, [{ kind: 'renamed', bucketId: abx, which: 'main', groupId: '8', from: 'weightloss', to: 'Antibiotics' }]);
    check('the new name stored, the in-app group as it was', await groupsOf(abx), { main: ['8', 'Antibiotics', false], inApp: ['n1', 'weightloss - In app', false] });
    check('recorded, from and to', await recorded('bucket.group_renamed', before), [
      { actor: null, detail: { bucketId: abx, which: 'main', groupId: '8', from: 'weightloss', to: 'Antibiotics' } },
    ]);
    check('a second look: nothing more', (await checkBucketGroups(pool, { envGroup: 'weightloss', list })).changes, []);
  }

  console.log('\ntwo groups swapping names: followed together, in one transaction');
  {
    account = account.map((g) => (g.id === '8' ? { ...g, name: 'Weight loss' } : g.id === '9' ? { ...g, name: 'Antibiotics' } : g));
    const look = await checkBucketGroups(pool, { envGroup: 'weightloss', list });
    check('both renames', look.changes.map((c) => c.kind === 'renamed' && [c.groupId, c.to]), [['8', 'Weight loss'], ['9', 'Antibiotics']]);
    check('both stored', [(await groupsOf(abx)).main, (await groupsOf((await bucketByKey(pool, 'other'))!)).main], [
      ['8', 'Weight loss', false], ['9', 'Antibiotics', false],
    ]);
    account = account.map((g) => (g.id === '8' ? { ...g, name: 'Antibiotics' } : g.id === '9' ? { ...g, name: 'Weight loss' } : g));
    await checkBucketGroups(pool, { envGroup: 'weightloss', list });
  }

  console.log('\na gone group: marked, shown, found again');
  {
    const before = await lastActivity();
    const keep = account;
    account = account.filter((g) => g.id !== 'n1');
    const look = await checkBucketGroups(pool, { envGroup: 'weightloss', list });
    check('marked missing', look.changes, [{ kind: 'missing', bucketId: abx, which: 'in_app', groupId: 'n1', name: 'weightloss - In app' }]);
    check('stored, the group kept', (await groupsOf(abx)).inApp, ['n1', 'weightloss - In app', true]);
    check('recorded', await recorded('bucket.group_missing', before), [
      { actor: null, detail: { bucketId: abx, which: 'in_app', groupId: 'n1', groupName: 'weightloss - In app' } },
    ]);
    const groups = await groupsCheck();
    check('health: degraded, naming it', [groups?.status, groups?.message], ['degraded', 'Antibiotics: its group "weightloss - In app" is gone from EZ Texting.']);
    check('a second look: not marked again', (await checkBucketGroups(pool, { envGroup: 'weightloss', list })).changes, []);

    account = keep;
    const mark = await lastActivity();
    check('listed again: found', (await checkBucketGroups(pool, { envGroup: 'weightloss', list })).changes.map((c) => c.kind), ['found']);
    check('unmarked', (await groupsOf(abx)).inApp, ['n1', 'weightloss - In app', false]);
    check('recorded, with when it went', await recorded('bucket.group_found', mark), [
      { actor: null, detail: { bucketId: abx, which: 'in_app', groupId: 'n1', groupName: 'weightloss - In app', missingSince: 'string' } },
    ]);
    check('health: ok again', (await groupsCheck())?.status, 'ok');
  }

  console.log('\na gone in-app group replaced; a gone main group stops it');
  {
    account = account.filter((g) => g.id !== 'n1');
    await checkBucketGroups(pool, { envGroup: 'weightloss', list });
    const before = await lastActivity();
    const replaced = await ensureInAppGroup(pool, abx, { list, create });
    check('a new one created, under the main group\'s name now', [replaced, made], [{ group: { id: 'n2', name: 'Antibiotics - In app' }, how: 'created' }, 2]);
    check('recorded, with the gone one it replaced', (await recorded('bucket.in_app_group_created', before)).map((r) => r.detail.from), [
      { id: 'n1', name: 'weightloss - In app' },
    ]);

    account = account.filter((g) => g.id !== '8' && g.id !== 'n2');
    await checkBucketGroups(pool, { envGroup: 'weightloss', list });
    const groups = await groupsCheck();
    check('health: both gone, both named', groups?.message, 'Antibiotics: its group "Antibiotics" is gone from EZ Texting. Antibiotics: its group "Antibiotics - In app" is gone from EZ Texting.');
    check('no in-app group made with the main group gone', await ensureInAppGroup(pool, abx, { list, create }).catch((e) => e.why), 'main_group_missing');
    check('nothing created', made, 2);
    account.push({ id: '12', name: 'Antibiotics' });
    check('the command sets a new main group', (await setMainGroup(pool, abx, 'Antibiotics', { list })).result, 'set');
    check('stored, not missing', (await groupsOf(abx)).main, ['12', 'Antibiotics', false]);
  }

  console.log('\na look that fails changes nothing');
  {
    const before = await lastActivity();
    const groups = JSON.stringify(await readBucketGroups(pool));
    const failed = await checkBucketGroups(pool, { envGroup: 'weightloss', list: async () => { throw new Error('EZ Texting down'); } }).catch((e) => e.message);
    check('EZ Texting failing: thrown for the worker to log', failed, 'EZ Texting down');
    check('...nothing written or recorded', [JSON.stringify(await readBucketGroups(pool)) === groups, (await lastActivity()) - before], [true, 0]);
  }
}

main()
  .then(() => {
    console.log(verdict());
    return pool.end().then(() => process.exit(failureCount() === 0 ? 0 : 1));
  })
  .catch((err) => {
    console.error(err);
    pool.end().finally(() => process.exit(1));
  });
