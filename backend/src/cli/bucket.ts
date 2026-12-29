/**
 * A bucket's settings on the server: its texts on or off - B26, docs/BUCKETS.md
 * "Switching a bucket on" - its calls on or off, Seri's since B58 - B34, docs/AUTO-CALLS.md
 * "When a lead is called" - and its EZ Texting main group - B21,
 * docs/ADD-A-BUCKET.md.
 *
 *   docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api npm run bucket -- texts weightloss on
 *   docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api npm run bucket -- calls antibiotics off
 *   docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api npm run bucket -- group weightloss "Weight loss"
 *   (locally: docker compose exec api npm run dev:bucket -- ...)
 *
 * **The group** is looked up on the EZ Texting account by its exact name - one
 * request - and kept by id and name (`setMainGroup`, db/bucket-groups.ts):
 * refused for a name over 16 characters (its in-app group, " - In app" after
 * it, would be over EZ Texting's 25), a name not on the account, or a group
 * another bucket holds. Recorded `bucket.group_set`. The worker reads it from its
 * next cycle. Every bucket's is set by this command - antibiotics' was filled by
 * the worker from `EZT_GROUP`, once, on production, until B55.
 *
 * **Texts**: the poller reads the switch every cycle - off, it leaves the
 * bucket's group alone, and the first-question retry and the resend its
 * conversations; switched on, the next cycle takes in and texts everyone waiting
 * in its group, however long ago they arrived. A conversation already going goes
 * on. Each change is one row in the activity log (`bucket.switched`).
 *
 * **Calls**: the dialler reads the switch at every look, and again as each call is placed,
 * so the next call follows it with no restart; a call already going goes on.
 * Each change is one row in the activity log (`bucket.switched`). Switched on,
 * the bucket's leads already waiting are called after every bucket's new ones.
 * It is the one switch for its calls, Seri's too since B58: every call is hers,
 * so on, she calls its leads. Off stops those calls only: she still answers calls
 * to us (F47) and calls back whoever hung up on her (F48). On is refused without OPENAI_API_KEY or for a
 * bucket with no knowledge pack - it could call nobody - as the website refuses
 * it, and as Seri's own command did (`callsRefusal`); off always works.
 * Production's database is never edited by hand (WORKFLOW.md): the switches
 * change by this command or Admin > Configuration's Texts and Calls cards (B32,
 * `api/admin/config.ts`) - the same `switchTexts` and `switchCalls`.
 *
 * Exits 0 when it switched or set, or found it already so; 1 for a wrong
 * argument, no such bucket - the buckets there are are listed - calls on
 * refused, or a group refused.
 */
import { config } from '../config';
import { callsRefusal, callsRefusalText, parseBucketArgs, USAGE } from '../core/bucket-args';
import { readAutoCalls } from '../auto-calls-settings';
import { readBucketGroups, setMainGroup } from '../db/bucket-groups';
import { listBuckets, switchCalls, switchTexts, type BucketSwitches } from '../db/buckets';
import { pool } from '../db/pool';

const state = (b: BucketSwitches) => `${b.key} (texts ${b.textsOn ? 'on' : 'off'}, calls ${b.callsOn ? 'on' : 'off'})`;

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
  if (command.which === 'texts') return setTexts(bucket, command.on);

  const refusal = callsRefusal(command.on, config.openai.apiKey.trim() !== '', bucket);
  if (refusal) {
    console.error(`${callsRefusalText(refusal, bucket.name)} Nothing was changed.`);
    return 1;
  }
  const to = command.on ? 'on' : 'off';
  const result = await switchCalls(pool, bucket.id, command.on);
  if (!result) {
    console.error(`The bucket "${bucket.key}" is gone. Nothing was changed.`);
    return 1;
  }
  if (!result.changed) {
    console.log(`${bucket.name}: calls are already ${to}. Nothing was changed.`);
  } else if (command.on) {
    console.log(`${bucket.name}: calls are now on (they were off) - Seri calls its leads. Those already waiting are called after every bucket's new leads.`);
  } else {
    console.log(`${bucket.name}: calls are now off (they were on). None of its leads is called; a call already going goes on. Seri still answers calls to us and calls back whoever hung up on her.`);
  }
  if (!readAutoCalls(process.env).on) {
    console.log('Automated calls are off here (AUTO_CALLS), so no call is placed either way.');
  }
  return 0;
}

/** `texts <key> on|off`: the bucket's texts switched (B26). */
async function setTexts(bucket: BucketSwitches, on: boolean): Promise<number> {
  const to = on ? 'on' : 'off';
  const result = await switchTexts(pool, bucket.id, on);
  if (!result) {
    console.error(`The bucket "${bucket.key}" is gone. Nothing was changed.`);
    return 1;
  }
  if (!result.changed) {
    console.log(`${bucket.name}: texts are already ${to}. Nothing was changed.`);
  } else if (on) {
    console.log(`${bucket.name}: texts are now on (they were off). From the worker's next cycle, everyone waiting in its EZ Texting group is taken in and sent its first question.`);
    const groups = (await readBucketGroups(pool)).find((b) => b.bucketId === bucket.id);
    if (!groups?.main) {
      console.log(`Its EZ Texting group is not set, so nobody is read until it is: npm run bucket -- group ${bucket.key} "<group name>".`);
    }
  } else {
    console.log(`${bucket.name}: texts are now off (they were on). Nobody new is taken in and no first question is retried or resent; people wait in its EZ Texting group. A conversation already going goes on.`);
  }
  if (!config.ezt.sendGroup) {
    console.log('Sending is off on this server (EZT_SEND_GROUP), so no text goes out either way.');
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
