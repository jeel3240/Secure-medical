/**
 * The `bucket` command's arguments - `cli/bucket.ts`, docs/BUCKETS.md: a bucket's
 * switches, changed on the server. Only its robot calls so far (B34); its texts
 * follow (B26).
 */

export const USAGE = 'Usage: npm run bucket -- calls <bucket key> on|off';

export type BucketCommand = { which: 'calls'; key: string; on: boolean };

/**
 * `calls <key> on|off`, or null for anything else - the usage is printed. The
 * key is taken in lower case, as the buckets' keys are written; whether there
 * is such a bucket is the database's to say.
 */
export function parseBucketArgs(args: readonly string[]): BucketCommand | null {
  if (args.length !== 3 || args[0] !== 'calls') return null;
  const key = args[1].trim().toLowerCase();
  const to = args[2];
  if (key === '' || (to !== 'on' && to !== 'off')) return null;
  return { which: 'calls', key, on: to === 'on' };
}

/** What the command needs to know of a bucket to say who takes its calls. */
export interface CallsTaker {
  key: string;
  /** A robot script active in it. */
  scripted: boolean;
  /** Seri's switch for it (B35). */
  aiAgentOn: boolean;
  /** A knowledge pack named (B36). */
  packed: boolean;
}

/**
 * What the command adds when it switches on the calls of a bucket with no robot
 * script: since B53 such a bucket is called only through Seri - her switch on for
 * it, and a pack (`callableBucketSql`, db/auto-dial.ts) - so with her off, none of
 * its leads is called. Null for a bucket with a script. Her key is not looked at:
 * without it she is off whatever the switch says (`AI-AGENT.md`, section 7).
 */
export function noScriptNote(bucket: CallsTaker): string | null {
  if (bucket.scripted) return null;
  if (bucket.aiAgentOn && bucket.packed) return "It has no robot script: its calls are Seri's, and her switch is on for it.";
  return `It has no robot script, so none of its leads is called until Seri is switched on for it: npm run ai-agent -- ${bucket.key} on.`;
}
