/**
 * Switches Seri, the AI agent, on or off for a bucket - docs/AI-AGENT.md,
 * section 7; one switch per bucket since B35.
 *
 *   docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api npm run ai-agent -- antibiotics on
 *   (locally: docker compose exec api npm run dev:ai-agent -- antibiotics on)
 *
 * The switch is read on every call, so the bucket's next call follows it with no
 * restart, and a call already with Seri goes on. Each change is one row in the
 * activity log. `on` is refused without OPENAI_API_KEY, or for a bucket with no
 * knowledge pack, and nothing is written. This command and the Seri card on Admin
 * > Configuration (`api/admin/config.ts`) are the ways the switch changes:
 * production's database is never edited by hand (WORKFLOW.md).
 *
 * Exits 0 when it switched, or found it already so; 1 for a wrong argument, a
 * refusal or no such bucket - the buckets there are are listed.
 */
import { config } from '../config';
import { parseSwitchArgs, switchAiAgent, switchRefusal } from '../ai/settings';
import { readAutoCalls } from '../auto-calls-settings';
import { listBuckets, type BucketSwitches } from '../db/buckets';
import { pool } from '../db/pool';

const state = (b: BucketSwitches) => `${b.key} (Seri ${b.aiAgentOn ? 'on' : 'off'}${b.packed ? '' : ', no knowledge pack'})`;

async function main(): Promise<number> {
  const command = parseSwitchArgs(process.argv.slice(2));
  if (!command) {
    console.error('Usage: npm run ai-agent -- <bucket key> on|off');
    return 1;
  }
  const buckets = await listBuckets(pool);
  const bucket = buckets.find((b) => b.key === command.key);
  if (!bucket) {
    console.error(`No bucket "${command.key}". Nothing was changed. The buckets: ${buckets.map(state).join(', ')}.`);
    return 1;
  }
  const { to } = command;
  const refusal = switchRefusal(to, config.openai.apiKey, bucket.packed);
  if (refusal === 'no_key') {
    console.error('Refused: OPENAI_API_KEY is not set. Put it in .env and recreate the api and the worker first. Nothing was changed.');
    return 1;
  }
  if (refusal === 'no_pack') {
    console.error(`Refused: ${bucket.name} has no knowledge pack, so Seri cannot take its calls (docs/AI-KNOWLEDGE.md). Nothing was changed.`);
    return 1;
  }

  const result = await switchAiAgent(pool, bucket.id, to);
  if (!result) {
    console.error(`The bucket "${bucket.key}" is gone. Nothing was changed.`);
    return 1;
  }
  if (!result.changed) {
    console.log(`${bucket.name}: Seri is already ${to}. Nothing was changed.`);
  } else if (to === 'on') {
    console.log(`${bucket.name}: Seri is now on (she was off). Its next automated call goes to her.`);
  } else if (bucket.scripted) {
    console.log(`${bucket.name}: Seri is now off (she was on). Its next automated call uses the script.`);
  } else {
    console.log(`${bucket.name}: Seri is now off (she was on). It has no robot script, so none of its leads is called until she is on again.`);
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
