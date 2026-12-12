/**
 * What the worker logs of its look at the buckets' EZ Texting groups - B21,
 * `checkBucketGroups` (db/bucket-groups.ts). Each change once, as it is made. No
 * group's name: the log carries ids (LOGGING.md, "Redaction"), the activity log
 * the names. The fill from `EZT_GROUP` and its two lines, `bucket.group_set` with
 * `via: 'environment'` and `bucket.group_not_filled`, went in B55.
 */
import type { GroupsLook } from '../db/bucket-groups';

export interface GroupsLogLine {
  level: 'info' | 'warn' | 'error';
  event: string;
  fields: Record<string, unknown>;
}

/**
 * The lines one look logs. A renamed group is a warning: followed, but someone
 * changed the account. A gone group is an error: until a group is set again,
 * nobody is taken in for that bucket (B24).
 */
export function groupsLogLines(look: GroupsLook): GroupsLogLine[] {
  const lines: GroupsLogLine[] = [];
  for (const c of look.changes) {
    const fields = { bucketId: c.bucketId, which: c.which, groupId: c.groupId };
    if (c.kind === 'renamed') lines.push({ level: 'warn', event: 'bucket.group_renamed', fields });
    else if (c.kind === 'missing') lines.push({ level: 'error', event: 'bucket.group_missing', fields });
    else lines.push({ level: 'info', event: 'bucket.group_found', fields });
  }
  return lines;
}
