/**
 * The `bucket` command's arguments - `cli/bucket.ts`, docs/BUCKETS.md: a bucket's
 * settings, changed on the server. Its texts (B26), its calls (B34; Seri's, B58) and its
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

/** What the command and the website need to know of a bucket to say who takes its calls. */
export interface CallsTaker {
  /** A knowledge pack named (B36) - without one Seri knows nothing of the bucket. */
  packed: boolean;
}

/**
 * Why a bucket's calls must not be switched on - with no key to reach OpenAI, or
 * no knowledge pack: every call is Seri's (B54), and either sends its calls
 * nowhere. Off always works: calls can always be stopped. Refused alike by the
 * command (`cli/bucket.ts`) and the website (`api/admin/config.ts`), as Seri's
 * own switch was refused (B35) - one switch since B58, so what was her refusal is
 * the calls'.
 */
export function callsRefusal(on: boolean, keySet: boolean, bucket: CallsTaker): 'no_key' | 'no_pack' | null {
  if (!on) return null;
  if (!keySet) return 'no_key';
  return bucket.packed ? null : 'no_pack';
}

/** What the command and the website say of a refusal (`callsRefusal`), for the bucket named `name`. */
export function callsRefusalText(refusal: 'no_key' | 'no_pack', name: string): string {
  return refusal === 'no_key'
    ? `OPENAI_API_KEY is not set on the server, so Seri cannot take the ${name} calls.`
    : `${name} has no knowledge pack: its calls are Seri's, and she cannot take them without one.`;
}
