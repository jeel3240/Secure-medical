/**
 * A bucket's settings on the server: its robot calls on or off - B34,
 * docs/AUTO-CALLS.md "When a lead is called" - and its EZ Texting main group -
 * B21, docs/BUCKETS.md "How to add a bucket".
 *
 *   docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api npm run bucket -- calls antibiotics off
 *   docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api npm run bucket -- group weightloss "Weight loss"
 *   (locally: docker compose exec api npm run dev:bucket -- ...)
 *
 * **The group** is looked up on the EZ Texting account by its exact name - one
 * request - and kept by id and name (`setMainGroup`, db/bucket-groups.ts):
 * refused for a name over 16 characters (its in-app group, " - In app" after
 * it, would be over EZ Texting's 25), a name not on the account, or a group
 * another bucket holds. Recorded `bucket.group_set`. The worker reads it from its
 * next cycle. Antibiotics' is filled from `EZT_GROUP` by the worker by itself
 * where that is set - production's server, until B55; everywhere else, and for
 * every other bucket, this command sets it.
 *
 * The dialler reads the switch at every look, and again as each call is placed,
 * so the next call follows it with no restart; a call already going goes on.
 * Each change is one row in the activity log (`bucket.switched`). Switched on,
 * the bucket's leads already waiting are called after every bucket's new ones;
 * every call is Seri's, so with her off nobody is called (`seriNote`).
 * Production's database is never edited by hand (WORKFLOW.md): this command is
 * the way the switch changes until Admin has one (B32).
 *
 * Exits 0 when it switched or set, or found it already so; 1 for a wrong
 * argument, no such bucket - the buckets there are are listed - or a group
 * refused.
 */
import '../config';
import { parseBucketArgs, seriNote, USAGE } from '../core/bucket-args';
import { readAutoCalls } from '../auto-calls-settings';
import { setMainGroup } from '../db/bucket-groups';
import { listBuckets, switchCalls, type BucketSwitches } from '../db/buckets';
import { pool } from '../db/pool';

const state = (b: BucketSwitches) => `${b.key} (calls ${b.callsOn ? 'on' : 'off'})`;

async function main(): Promise<number> {
  const command = parseBucketArgs(process.argv.slice(2));
  if (!command) {
    console.error(USAGE);
    return 1;
  }
  const buckets = await listBuckets(pool);
  const bucket = buckets.find((b) => b.key === command.key);
  if (!bucket) {
    console.error(`No bucket "${command.key}". Nothing was changed. The buckets: ${buckets.map(state).join(', ')}.`);
    return 1;
  }

  if (command.which === 'group') return setGroup(bucket, command.groupName);

  const to = command.on ? 'on' : 'off';
  const result = await switchCalls(pool, bucket.id, command.on);
  if (!result) {
    console.error(`The bucket "${bucket.key}" is gone. Nothing was changed.`);
    return 1;
  }
  if (!result.changed) {
    console.log(`${bucket.name}: robot calls are already ${to}. Nothing was changed.`);
  } else if (command.on) {
    console.log(`${bucket.name}: robot calls are now on (they were off). Its leads already waiting are called after every bucket's new leads.`);
    console.log(seriNote(bucket));
  } else {
    console.log(`${bucket.name}: robot calls are now off (they were on). None of its leads is called; a call already going goes on.`);
  }
  if (!readAutoCalls(process.env).on) {
    console.log('Automated calls are off here (AUTO_CALLS), so no call is placed either way.');
  }
  return 0;
}

/** `group <key> "<name>"`: the bucket's main group set from the account, by exact name. */
async function setGroup(bucket: BucketSwitches, groupName: string): Promise<number> {
  const result = await setMainGroup(pool, bucket.id, groupName);
  if (result.result === 'no_bucket') {
    console.error(`The bucket "${bucket.key}" is gone. Nothing was changed.`);
    return 1;
  }
  if (result.result === 'refused') {
    console.error(`${bucket.name}: ${result.message}. Nothing was changed.`);
    return 1;
  }
  const { group } = result;
  if (result.result === 'unchanged') {
    console.log(`${bucket.name}: its EZ Texting group is already "${group.name}". Nothing was changed.`);
    return 0;
  }
  const was = result.from ? `"${result.from.name}" (id ${result.from.id})` : 'none';
  console.log(`${bucket.name}: its EZ Texting group is now "${group.name}" (id ${group.id}) - it was ${was}.`);
  return 0;
}

main()
  .then((code) => pool.end().then(() => process.exit(code)))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    pool.end().finally(() => process.exit(1));
  });
