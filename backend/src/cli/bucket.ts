/**
 * Switches a bucket's robot calls on or off - B34, docs/AUTO-CALLS.md "When a
 * lead is called", docs/BUCKETS.md.
 *
 *   docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api npm run bucket -- calls antibiotics off
 *   (locally: docker compose exec api npm run dev:bucket -- calls antibiotics off)
 *
 * The dialler reads the switch at every look, and again as each call is placed,
 * so the next call follows it with no restart; a call already going goes on.
 * Each change is one row in the activity log (`bucket.switched`). Switched on,
 * the bucket's leads already waiting are called after every bucket's new ones;
 * a bucket with no robot script is called only through Seri (`noScriptNote`).
 * Production's database is never edited by hand (WORKFLOW.md): this command is
 * the way the switch changes until Admin has one (B32).
 *
 * Exits 0 when it switched, or found it already so; 1 for a wrong argument or
 * no such bucket - the buckets there are are listed.
 */
import '../config';
import { noScriptNote, parseBucketArgs, USAGE } from '../core/bucket-args';
import { readAutoCalls } from '../auto-calls-settings';
import { listBuckets, switchCalls, type BucketSwitches } from '../db/buckets';
import { pool } from '../db/pool';

const state = (b: BucketSwitches) => `${b.key} (calls ${b.callsOn ? 'on' : 'off'}${b.scripted ? '' : ', no robot script'})`;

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
    const note = noScriptNote(bucket);
    if (note) console.log(note);
  } else {
    console.log(`${bucket.name}: robot calls are now off (they were on). None of its leads is called; a call already going goes on.`);
  }
  if (!readAutoCalls(process.env).on) {
    console.log('Automated calls are off here (AUTO_CALLS), so no call is placed either way.');
  }
  return 0;
}

main()
  .then((code) => pool.end().then(() => process.exit(code)))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    pool.end().finally(() => process.exit(1));
  });
