/**
 * What the worker logs of its look at the buckets' EZ Texting groups - B21,
 * `checkBucketGroups` (db/bucket-groups.ts). Each change once, as it is made;
 * antibiotics' main group not filled from `EZT_GROUP` once when that starts, and
 * again only when the reason changes - not every half minute. No group's name:
 * the log carries ids (LOGGING.md, "Redaction"), the activity log the names.
 */
import type { GroupsLook } from '../db/bucket-groups';

export interface GroupsLogLine {
  level: 'info' | 'warn' | 'error';
  event: string;
  fields: Record<string, unknown>;
}

/**
 * The lines one look logs, given what the look before it found not filled -
 * null when it was filled, or nothing was to be. A renamed group is a warning:
 * followed, but someone changed the account. A gone group and a group not
 * filled are errors: until a group is set, nobody is taken in for that bucket
 * (B24).
 */
export function groupsLogLines(look: GroupsLook, before: GroupsLook['notFilled']): GroupsLogLine[] {
  const lines: GroupsLogLine[] = [];
  if (look.filled) {
    lines.push({ level: 'info', event: 'bucket.group_set', fields: { ...look.filled, which: 'main', via: 'environment' } });
  }
  const nf = look.notFilled;
  if (nf && (before?.bucketId !== nf.bucketId || before.why !== nf.why)) {
    lines.push({ level: 'error', event: 'bucket.group_not_filled', fields: { bucketId: nf.bucketId, why: nf.why } });
  }
  for (const c of look.changes) {
    const fields = { bucketId: c.bucketId, which: c.which, groupId: c.groupId };
    if (c.kind === 'renamed') lines.push({ level: 'warn', event: 'bucket.group_renamed', fields });
    else if (c.kind === 'missing') lines.push({ level: 'error', event: 'bucket.group_missing', fields });
    else lines.push({ level: 'info', event: 'bucket.group_found', fields });
  }
  return lines;
}
