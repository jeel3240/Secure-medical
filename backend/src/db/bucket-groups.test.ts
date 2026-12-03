/**
 * A bucket's groups with EZ Texting and the database replaced (B21): what is
 * under test is which of EZ Texting's calls are made, and when - the name
 * matched exactly, a group created only when none is held or found, nothing
 * asked of EZ Texting for a name it could never take. The SQL itself is proved
 * against Postgres by `scripts/bucket-groups-live-check.ts`.
 */
import type { Pool } from 'pg';
import { checkBucketGroups, ensureInAppGroup, InAppGroupRefused, setMainGroup } from './bucket-groups';

// The real client is never reached: every call below passes its own `list` and `create`.
jest.mock('../integrations/ezt-client', () => ({
  listGroups: () => Promise.reject(new Error('the real listGroups was called')),
  createGroup: () => Promise.reject(new Error('the real createGroup was called')),
}));

interface Row {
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

const antibiotics = (over: Partial<Row> = {}): Row => ({
  id: 1,
  key: 'antibiotics',
  name: 'Antibiotics',
  ezt_group_id: null,
  ezt_group_name: null,
  ezt_group_missing_since: null,
  ezt_in_app_group_id: null,
  ezt_in_app_group_name: null,
  ezt_in_app_group_missing_since: null,
  ...over,
});

/** A pool over these rows: every statement kept, the buckets read back as given. */
function fakePool(rows: Row[]) {
  const sql: string[] = [];
  const run = async (text: string) => {
    sql.push(text.replace(/\s+/g, ' ').trim());
    return { rows: /FROM buckets/.test(text) ? rows : [], rowCount: 0 };
  };
  const pool = { query: jest.fn(run), connect: jest.fn(async () => ({ query: jest.fn(run), release: jest.fn() })) };
  return { pool: pool as unknown as Pool, sql, connect: pool.connect };
}

const ACCOUNT = [
  { id: '7', name: 'weightloss - sent' },
  { id: '8', name: 'weightloss' },
  { id: '9', name: 'Antibiotics' },
];

describe('setMainGroup - the bucket command\'s group (B21)', () => {
  it('asks EZ Texting nothing for a name over 16 characters, and writes nothing', async () => {
    const { pool, connect } = fakePool([antibiotics()]);
    const list = jest.fn(async () => ACCOUNT);
    expect(await setMainGroup(pool, 1, 'Weight loss promo', { list })).toMatchObject({ result: 'refused', why: 'too_long' });
    expect(list).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('refuses a name not on the account exactly - "weight" is not "weightloss" - writing nothing, and names a near one', async () => {
    const { pool, connect } = fakePool([antibiotics()]);
    expect(await setMainGroup(pool, 1, 'weight', { list: async () => ACCOUNT })).toEqual({
      result: 'refused',
      why: 'not_found',
      message: 'No group named exactly "weight" on the EZ Texting account',
    });
    expect(await setMainGroup(pool, 1, 'WeightLoss', { list: async () => ACCOUNT })).toMatchObject({
      message: 'No group named exactly "WeightLoss" on the EZ Texting account - there is "weightloss"',
    });
    expect(connect).not.toHaveBeenCalled();
  });

  it('sets the group of exactly that name, by its id, and records it', async () => {
    const { pool, sql } = fakePool([antibiotics()]);
    expect(await setMainGroup(pool, 1, 'weightloss', { list: async () => ACCOUNT })).toEqual({
      result: 'set',
      group: { id: '8', name: 'weightloss' },
      from: null,
    });
    expect(sql.some((s) => s.startsWith('UPDATE buckets SET ezt_group_id = $2'))).toBe(true);
    expect(sql.some((s) => s.startsWith('INSERT INTO activity_log'))).toBe(true);
  });
});

describe('ensureInAppGroup - "<main group> - In app" (B21)', () => {
  it('asks EZ Texting nothing when the bucket holds it already', async () => {
    const { pool, connect } = fakePool([
      antibiotics({ ezt_group_id: '9', ezt_group_name: 'Antibiotics', ezt_in_app_group_id: '12', ezt_in_app_group_name: 'Antibiotics - In app' }),
    ]);
    const list = jest.fn(async () => ACCOUNT);
    const create = jest.fn(async () => 'new');
    expect(await ensureInAppGroup(pool, 1, { list, create })).toEqual({ group: { id: '12', name: 'Antibiotics - In app' }, how: 'held' });
    expect(list).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('finds it on the account by its exact name, creating nothing', async () => {
    const { pool } = fakePool([antibiotics({ ezt_group_id: '9', ezt_group_name: 'Antibiotics' })]);
    const create = jest.fn(async () => 'new');
    const account = [...ACCOUNT, { id: '12', name: 'Antibiotics - In app' }];
    expect(await ensureInAppGroup(pool, 1, { list: async () => account, create })).toEqual({
      group: { id: '12', name: 'Antibiotics - In app' },
      how: 'found',
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('creates it only when it is neither held nor found - "Antibiotics - in app" is another name - with its note', async () => {
    const { pool } = fakePool([antibiotics({ ezt_group_id: '9', ezt_group_name: 'Antibiotics' })]);
    const create = jest.fn(async () => '13');
    const account = [...ACCOUNT, { id: '12', name: 'Antibiotics - in app' }];
    expect(await ensureInAppGroup(pool, 1, { list: async () => account, create })).toEqual({
      group: { id: '13', name: 'Antibiotics - In app' },
      how: 'created',
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      'Antibiotics - In app',
      'The app moves people here from "Antibiotics" once it has them. Please do not delete.'
    );
  });

  it('refuses, asking EZ Texting nothing, with no main group, a gone one, or one too long to name it after', async () => {
    const list = jest.fn(async () => ACCOUNT);
    const create = jest.fn(async () => 'new');
    const refused = async (row: Row) => {
      const err = await ensureInAppGroup(fakePool([row]).pool, 1, { list, create }).catch((e) => e);
      expect(err).toBeInstanceOf(InAppGroupRefused);
      return (err as InAppGroupRefused).why;
    };
    expect(await refused(antibiotics())).toBe('no_main_group');
    expect(await refused(antibiotics({ ezt_group_id: '9', ezt_group_name: 'Antibiotics', ezt_group_missing_since: new Date() }))).toBe(
      'main_group_missing'
    );
    expect(await refused(antibiotics({ ezt_group_id: '9', ezt_group_name: 'Antibiotics longer' }))).toBe('too_long');
    expect(list).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

describe('checkBucketGroups - the worker\'s look (B21)', () => {
  it('asks EZ Texting nothing when no bucket holds a group and none is to be filled', async () => {
    const list = jest.fn(async () => ACCOUNT);
    const { pool, connect } = fakePool([antibiotics(), { ...antibiotics(), id: 2, key: 'other', name: 'Other' }]);
    expect(await checkBucketGroups(pool, { envGroup: undefined, list })).toEqual({ listed: false, filled: null, notFilled: null, changes: [] });
    expect(list).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('fills antibiotics\' main group from EZT_GROUP by its exact name - "weightloss", not "weightloss - sent"', async () => {
    const { pool } = fakePool([antibiotics()]);
    expect(await checkBucketGroups(pool, { envGroup: 'weightloss', list: async () => ACCOUNT })).toEqual({
      listed: true,
      filled: { bucketId: 1, groupId: '8' },
      notFilled: null,
      changes: [],
    });
  });

  it('leaves it empty, saying why, for a name not on the account exactly', async () => {
    const { pool } = fakePool([antibiotics()]);
    expect(await checkBucketGroups(pool, { envGroup: 'weight', list: async () => ACCOUNT })).toMatchObject({
      filled: null,
      notFilled: { bucketId: 1, why: 'not_found' },
    });
  });
});
