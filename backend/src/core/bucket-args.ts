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
