/**
 * Local testing only: Seri's next-day call to one phone, now - F29's walk,
 * docs/MISSED-CALLS.md, "The next-day call".
 *
 *   docker compose exec api npm run dev:call-back -- +16025550123
 *
 * The dialler places a next-day call from the next calling day (F25, F26); a walk
 * on a real phone cannot wait a day, so this stands in for the clock and nothing
 * else. The phone's call due one is read as the dialler reads it - every rule but
 * the time (`callBacksDue`) - and placed through `worker/place-auto-call.ts`, the
 * dialler's own path, with every rule asked again as it is locked
 * (`startCallBack`). Nothing is written beside it: the call it makes is the one the
 * dialler would have made, still one per missed call - a second walk needs a new
 * missed call.
 *
 * The number must be on `AUTO_CALL_TEST_NUMBERS`, and it needs what the call's
 * webhooks need: calling set up with a public address Twilio can reach (a tunnel),
 * and `AUTO_CALLS=on`. Seri's health is not asked first (B41): the walk is run with
 * her up. Placed the same day as the missed call, she says the day by name ("on
 * Sunday"): "yesterday" is the next day's word (`dayWords`).
 *
 * Refuses in production - `NODE_ENV`: the file is not compiled into dist/, but the
 * server's image does hold scripts/.
 */
import { readSeriTakesAnywhere } from '../src/ai/settings';
import { mayRing, readAutoCalls, readAutoCallTestNumbers } from '../src/auto-calls-settings';
import { config } from '../src/config';
import { callBacksDue } from '../src/db/call-backs-due';
import { pool } from '../src/db/pool';
import { placeCallBack, type PlaceCallBackResult } from '../src/worker/place-auto-call';
import { phoneFromArg } from './dev-phone';

/** Far enough on that any due time has come: the next calling day is at most two weeks on (`nextDayCallFrom`). */
const PAST_ANY_DUE_TIME_MS = 15 * 86_400_000;

async function main(): Promise<number> {
  if (process.env.NODE_ENV === 'production') {
    console.error('Refusing: this is for local testing, never production.');
    return 1;
  }
  const args = process.argv.slice(2);
  const phone = phoneFromArg(args[0]);
  if (!phone || args.length !== 1) {
    console.error('Usage: npm run dev:call-back -- <phone, e.g. +16025550123>');
    return 1;
  }
  if (config.twilio.status !== 'on') {
    console.error('Calling is not set up: the Twilio settings and PUBLIC_URL (a tunnel) are needed. docs/TWILIO.md.');
    return 1;
  }
  if (!readAutoCalls(process.env).on) {
    console.error('AUTO_CALLS is not "on": the call\'s webhooks would not answer. docs/AUTO-CALLS.md.');
    return 1;
  }
  const numbers = readAutoCallTestNumbers(process.env, false);
  if (!mayRing(numbers, phone)) {
    console.error('That number is not on AUTO_CALL_TEST_NUMBERS: nothing placed.');
    return 1;
  }

  const [due] = await callBacksDue(1, new Date(Date.now() + PAST_ANY_DUE_TIME_MS), { only: [phone] });
  if (!due) {
    console.error(
      'Nobody with that number is due a next-day call: it needs a call Seri could take, ended with no time given, ' +
        'nobody got back to them since, and none placed for that call yet. docs/MISSED-CALLS.md, "The next-day call".'
    );
    return 1;
  }
  // A pack and her key, whatever any calls switch - as the worker asks (F48).
  const seriOn = await readSeriTakesAnywhere(pool, config.openai.apiKey);
  const result = await placeCallBack({ callId: due.callId, settings: config.twilio.settings, numbers, seriOn, held: [] });
  console.log(`The call back of call ${due.callId}: ${describe(result)}`);
  return result.kind === 'placed' ? 0 : 1;
}

function describe(result: PlaceCallBackResult): string {
  switch (result.kind) {
    case 'placed':
      return `placed, call ${result.callId}: the phone should ring now. How it ends is saved to the call.`;
    case 'refused':
      return `not placed: ${result.reason}.${
        result.reason === 'bucket_off' ? " Its bucket's calls are off, or it has no pack: npm run dev:bucket -- calls <key> on." : ''
      }`;
    case 'failed':
      return `Twilio refused the number for call ${result.callId}; it is saved as failed.`;
    case 'notPlaced':
      return `Twilio refused call ${result.callId} for the account's reasons; saved as failed.`;
    case 'unconfirmed':
      return `Twilio did not answer for call ${result.callId}: it may have gone out - the left-open sweep settles it.`;
  }
}

if (require.main === module) {
  main()
    .then((code) => pool.end().then(() => process.exit(code)))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
