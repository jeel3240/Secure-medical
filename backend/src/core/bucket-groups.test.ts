/**
 * A bucket's two EZ Texting groups - the rules (B21). The database's side, and
 * the check against EZ Texting's stand-in, are `scripts/bucket-groups-live-check.ts`.
 */
import {
  GROUP_NAME_MAX,
  groupChanges,
  groupNamed,
  heldElsewhere,
  inAppGroupName,
  MAIN_GROUP_NAME_MAX,
  mainGroupNameRefusal,
  type BucketGroupsHeld,
} from './bucket-groups';

const SINCE = new Date('2026-12-03T10:00:00Z');

describe('the in-app group\'s name (Jeel, 2026-12-03)', () => {
  it('is the main group\'s, " - In app" after it', () => {
    expect(inAppGroupName('Antibiotics')).toBe('Antibiotics - In app');
    expect(inAppGroupName('Antibiotics')).toHaveLength(20);
  });

  it('leaves a main group 16 characters, so the in-app group fits EZ Texting\'s 25', () => {
    expect(GROUP_NAME_MAX).toBe(25);
    expect(MAIN_GROUP_NAME_MAX).toBe(16);
    expect(inAppGroupName('x'.repeat(16))).toHaveLength(25);
  });

  it('refuses a main group over 16 characters, naming both lengths, and takes 16', () => {
    expect(mainGroupNameRefusal('Antibiotics')).toBeNull();
    expect(mainGroupNameRefusal('x'.repeat(16))).toBeNull();
    expect(mainGroupNameRefusal('Weight loss promo')).toBe(
      '"Weight loss promo" is 17 characters, and a bucket\'s main group can be 16 at most: ' +
        'its second group, "Weight loss promo - In app", would be 26, over EZ Texting\'s 25'
    );
  });
});

describe('groupNamed - a group by its exact name', () => {
  const account = [
    { id: '1', name: 'weightloss - sent' },
    { id: '2', name: 'Weightloss' },
    { id: '3', name: 'weightloss' },
  ];

  it('matches the whole name, case and all - never `like`, which reads "weightloss - sent" as weightloss', () => {
    expect(groupNamed(account, 'weightloss')).toEqual({ id: '3', name: 'weightloss' });
    expect(groupNamed(account, 'Weightloss')).toEqual({ id: '2', name: 'Weightloss' });
    expect(groupNamed(account, 'weight')).toBeUndefined();
    expect(groupNamed(account, 'weightloss ')).toBeUndefined();
  });
});

describe('groupChanges - the account\'s groups against the buckets\', by id', () => {
  const bucket = (main: BucketGroupsHeld['main'], inApp: BucketGroupsHeld['inApp'] = null, bucketId = 1): BucketGroupsHeld => ({
    bucketId,
    main,
    inApp,
  });
  const held = (id: string, name: string, missingSince: Date | null = null) => ({ id, name, missingSince });

  it('finds nothing when every group is there under its name, and skips a group not set', () => {
    expect(groupChanges([bucket(held('10', 'Antibiotics')), bucket(null, null, 2)], [{ id: '10', name: 'Antibiotics' }])).toEqual([]);
  });

  it('follows a rename by id', () => {
    expect(groupChanges([bucket(held('10', 'Antibiotics'))], [{ id: '10', name: 'Antibiotics new' }])).toEqual([
      { kind: 'renamed', bucketId: 1, which: 'main', groupId: '10', from: 'Antibiotics', to: 'Antibiotics new' },
    ]);
  });

  it('marks a gone id missing - even when another group now carries its name', () => {
    expect(groupChanges([bucket(held('10', 'Antibiotics'))], [{ id: '99', name: 'Antibiotics' }])).toEqual([
      { kind: 'missing', bucketId: 1, which: 'main', groupId: '10', name: 'Antibiotics' },
    ]);
  });

  it('says nothing again of a group already missing', () => {
    expect(groupChanges([bucket(held('10', 'Antibiotics', SINCE))], [])).toEqual([]);
  });

  it('finds a missing group listed again - and renamed, both', () => {
    expect(groupChanges([bucket(held('10', 'Antibiotics', SINCE))], [{ id: '10', name: 'Antibiotics' }])).toEqual([
      { kind: 'found', bucketId: 1, which: 'main', groupId: '10', name: 'Antibiotics', missingSince: SINCE },
    ]);
    expect(groupChanges([bucket(held('10', 'Antibiotics', SINCE))], [{ id: '10', name: 'Anti' }])).toEqual([
      { kind: 'found', bucketId: 1, which: 'main', groupId: '10', name: 'Anti', missingSince: SINCE },
      { kind: 'renamed', bucketId: 1, which: 'main', groupId: '10', from: 'Antibiotics', to: 'Anti' },
    ]);
  });

  it('looks at the in-app group as at the main, and at every bucket', () => {
    const buckets = [
      bucket(held('10', 'Antibiotics'), held('11', 'Antibiotics - In app')),
      bucket(held('20', 'Weight loss'), null, 2),
    ];
    expect(groupChanges(buckets, [{ id: '10', name: 'Antibiotics' }, { id: '20', name: 'Weight' }])).toEqual([
      { kind: 'missing', bucketId: 1, which: 'in_app', groupId: '11', name: 'Antibiotics - In app' },
      { kind: 'renamed', bucketId: 2, which: 'main', groupId: '20', from: 'Weight loss', to: 'Weight' },
    ]);
  });
});

describe('heldElsewhere - one group, one bucket, one role', () => {
  const buckets: BucketGroupsHeld[] = [
    { bucketId: 1, main: { id: '10', name: 'A', missingSince: null }, inApp: { id: '11', name: 'A - In app', missingSince: null } },
    { bucketId: 2, main: null, inApp: null },
  ];

  it('is nobody for a group no bucket holds, or the bucket\'s own group in the same role', () => {
    expect(heldElsewhere(buckets, '99', 2, 'main')).toBeNull();
    expect(heldElsewhere(buckets, '10', 1, 'main')).toBeNull();
    expect(heldElsewhere(buckets, '11', 1, 'in_app')).toBeNull();
  });

  it('names another bucket holding it, as either group', () => {
    expect(heldElsewhere(buckets, '10', 2, 'main')).toEqual({ bucketId: 1, which: 'main' });
    expect(heldElsewhere(buckets, '11', 2, 'main')).toEqual({ bucketId: 1, which: 'in_app' });
  });

  it('names the same bucket holding it as its other group: a bucket\'s two groups are two', () => {
    expect(heldElsewhere(buckets, '11', 1, 'main')).toEqual({ bucketId: 1, which: 'in_app' });
    expect(heldElsewhere(buckets, '10', 1, 'in_app')).toEqual({ bucketId: 1, which: 'main' });
  });
});
