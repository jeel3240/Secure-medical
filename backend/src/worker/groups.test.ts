/**
 * What the worker logs of its look at the buckets' groups (B21): each change
 * once, and no name. The fill from EZT_GROUP and its lines went in B55.
 */
import type { GroupsLook } from '../db/bucket-groups';
import { groupsLogLines } from './groups';

const QUIET: GroupsLook = { listed: true, changes: [] };
const SINCE = new Date('2026-12-03T10:00:00Z');

describe('groupsLogLines', () => {
  it('logs nothing for a look that found nothing', () => {
    expect(groupsLogLines(QUIET)).toEqual([]);
    expect(groupsLogLines({ ...QUIET, listed: false })).toEqual([]);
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
    expect(groupsLogLines(look)).toEqual([
      { level: 'warn', event: 'bucket.group_renamed', fields: { bucketId: 1, which: 'main', groupId: '10' } },
      { level: 'error', event: 'bucket.group_missing', fields: { bucketId: 1, which: 'in_app', groupId: '11' } },
      { level: 'info', event: 'bucket.group_found', fields: { bucketId: 2, which: 'main', groupId: '20' } },
    ]);
  });
});
