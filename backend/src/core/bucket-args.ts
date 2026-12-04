/**
 * The `bucket` command's arguments - `cli/bucket.ts`, docs/BUCKETS.md: a bucket's
 * settings, changed on the server. Its texts (B26), its robot calls (B34) and its
 * EZ Texting main group (B21).
 */

export const USAGE = [
  'Usage: npm run bucket -- texts <bucket key> on|off',
  '       npm run bucket -- calls <bucket key> on|off',
  '       npm run bucket -- group <bucket key> "<EZ Texting group name>"',
].join('\n');

export type BucketCommand =
  | { which: 'texts' | 'calls'; key: string; on: boolean }
  | { which: 'group'; key: string; groupName: string };

/**
 * `texts <key> on|off`, `calls <key> on|off` or `group <key> "<group name>"`, or null for anything
 * else - the usage is printed. The key is taken in lower case, as the buckets'
 * keys are written; the group's name as given, its ends trimmed - a name of
 * several words is one argument, in quotes. Whether there is such a bucket, or
 * such a group, is the database's and the account's to say.
 */
export function parseBucketArgs(args: readonly string[]): BucketCommand | null {
  if (args.length !== 3) return null;
  const key = args[1].trim().toLowerCase();
  if (key === '') return null;
  if (args[0] === 'group') {
    const groupName = args[2].trim();
    return groupName === '' ? null : { which: 'group', key, groupName };
  }
  const [which, , to] = args;
  if ((which !== 'texts' && which !== 'calls') || (to !== 'on' && to !== 'off')) return null;
  return { which, key, on: to === 'on' };
}

/** What the command needs to know of a bucket to say who takes its calls. */
export interface CallsTaker {
  key: string;
  /** Seri's switch for it (B35). */
  aiAgentOn: boolean;
  /** A knowledge pack named (B36). */
  packed: boolean;
}

/**
 * What the command adds when it switches a bucket's calls on: every call is
 * Seri's (B53, B54) - her switch on for it, and a pack (`callableBucketSql`,
 * db/auto-dial.ts) - so with her off, none of its leads is called. Her key is
 * not looked at: without it she is off whatever the switch says (`AI-AGENT.md`,
 * section 7).
 */
export function seriNote(bucket: CallsTaker): string {
  if (bucket.aiAgentOn && bucket.packed) return "Its calls are Seri's, and her switch is on for it.";
  return `None of its leads is called until Seri is switched on for it: npm run ai-agent -- ${bucket.key} on.`;
}
