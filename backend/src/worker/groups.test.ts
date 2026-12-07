/**
 * What the worker logs of its look at the buckets' groups (B21): each change
 * once, a group not filled once until its reason changes, and no name.
 */
import type { GroupsLook } from '../db/bucket-groups';
import { groupsLogLines } from './groups';

const QUIET: GroupsLook = { listed: true, filled: null, notFilled: null, changes: [] };
const SINCE = new Date('2026-12-03T10:00:00Z');

describe('groupsLogLines', () => {
  it('logs nothing for a look that found nothing', () => {
    expect(groupsLogLines(QUIET, null)).toEqual([]);
    expect(groupsLogLines({ ...QUIET, listed: false }, null)).toEqual([]);
  });

  it('logs the main group filled from EZT_GROUP, by id', () => {
    expect(groupsLogLines({ ...QUIET, filled: { bucketId: 1, groupId: '10' } }, null)).toEqual([
      { level: 'info', event: 'bucket.group_set', fields: { bucketId: 1, groupId: '10', which: 'main', via: 'environment' } },
    ]);
  });

  it('logs a group not filled once, and again only when its reason changes', () => {
    const notFound = { ...QUIET, notFilled: { bucketId: 1, why: 'not_found' as const } };
    const line = { level: 'error', event: 'bucket.group_not_filled', fields: { bucketId: 1, why: 'not_found' } };
    expect(groupsLogLines(notFound, null)).toEqual([line]);
    expect(groupsLogLines(notFound, { bucketId: 1, why: 'not_found' })).toEqual([]);
    expect(groupsLogLines({ ...QUIET, notFilled: { bucketId: 1, why: 'held' } }, { bucketId: 1, why: 'not_found' })).toEqual([
      { ...line, fields: { bucketId: 1, why: 'held' } },
    ]);
  });

  it('logs each change by its kind - a rename a warning, a gone group an error - with ids, never a name', () => {
    const look: GroupsLook = {
      ...QUIET,
      changes: [
        { kind: 'renamed', bucketId: 1, which: 'main', groupId: '10', from: 'A', to: 'B' },
        { kind: 'missing', bucketId: 1, which: 'in_app', groupId: '11', name: 'A - In app' },
        { kind: 'found', bucketId: 2, which: 'main', groupId: '20', name: 'C', missingSince: SINCE },
      ],
    };
    expect(groupsLogLines(look, null)).toEqual([
      { level: 'warn', event: 'bucket.group_renamed', fields: { bucketId: 1, which: 'main', groupId: '10' } },
      { level: 'error', event: 'bucket.group_missing', fields: { bucketId: 1, which: 'in_app', groupId: '11' } },
      { level: 'info', event: 'bucket.group_found', fields: { bucketId: 2, which: 'main', groupId: '20' } },
    ]);
  });
});
