/**
 * Local testing only: the server calls one lead, as the robot will - T12,
 * docs/AUTO-CALLS.md.
 *
 *   docker compose exec api npm run dev:auto-call -- +16025550123 [--again] [--unblock]
 *
 * The lead must already be in the local database with that number, and the
 * number must be on `AUTO_CALL_TEST_NUMBERS` - checked before anything is
 * written (review M34, 2026-11-22) - and outside production nothing else
 * is ever rung. It needs what the call's webhooks need, read from the same
 * environment as the api answering them: calling set up with a public address
 * Twilio can reach (a tunnel), and `AUTO_CALLS=on`.
 *
 * One automated call per conversation, as in production (B17): a lead already
 * called for its newest conversation is refused. Placed through
 * `worker/place-auto-call.ts`, the dialler's own path.
 *
 * Testing needs more calls than that to one phone (T13), so two flags, both
 * for this local database only and neither touching the production path:
 *
 * - `--again`: when the lead holding the number has had its call - for its
 *   newest conversation, the one a call is for - the number is given to a
 *   fresh test lead, as if the partner had sent it new, and that lead is
 *   called. The old lead keeps all its history under a made-up number,
 *   `+1555` and its id; nothing is deleted.
 * - `--unblock`: lifts the block a "stop" test left on the number, recorded as
 *   released for `dev_test`, so the next test can call it.
 *
 * A lead it calls has a text conversation, as every lead the poller saves
 * has: one with none - the fresh test lead, or one made by hand - is given
 * one, its first question marked as sent. Nothing is texted. The call is for
 * the lead's newest conversation, as the dialler's is (B15).
 *
 * Refuses in production - `NODE_ENV`: the file is not compiled into dist/, but
 * the server's image does hold scripts/.
 */
import { readSeriCallsAnywhere } from '../src/ai/settings';
import { mayRing, readAutoCalls, readAutoCallTestNumbers } from '../src/auto-calls-settings';
import { config } from '../src/config';
import { recordActivity } from '../src/db/activity';
import { onlyBucket } from '../src/db/buckets';
import { releaseNumber, RELEASE_REASONS } from '../src/db/dnc';
import { seedConversation, seedLead } from './seed';
import { pool } from '../src/db/pool';
import { readExpiryDays } from '../src/db/sql';
import { placeAutoCall, type PlaceAutoCallResult } from '../src/worker/place-auto-call';
import { newestConversationId, newestConversationOf } from './robot-call';
import { phoneFromArg } from './dev-phone';

async function main(): Promise<number> {
  if (process.env.NODE_ENV === 'production') {
    console.error('Refusing: this is for local testing, never production.');
    return 1;
  }
  const args = process.argv.slice(2);
  const phone = phoneFromArg(args.find((a) => !a.startsWith('--')));
  const unknown = args.filter((a) => a.startsWith('--') && a !== '--again' && a !== '--unblock');
  if (!phone || unknown.length > 0) {
    console.error('Usage: npm run dev:auto-call -- <phone, e.g. +16025550123> [--again] [--unblock]');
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

  // The number is checked against the test numbers before anything is written: `--unblock` lifts a block and
  // `--again` renames a lead's number, and neither may touch a number that could never be rung (review M34).
  const numbers = readAutoCallTestNumbers(process.env, false);
  if (numbers.invalid > 0) {
    console.warn(`${numbers.invalid} entr${numbers.invalid === 1 ? 'y' : 'ies'} in AUTO_CALL_TEST_NUMBERS not E.164 - ignored.`);
  }
  if (!mayRing(numbers, phone)) {
    console.error('That number is not on AUTO_CALL_TEST_NUMBERS: nothing changed, nothing placed.');
    return 1;
  }

  if (args.includes('--unblock') && (await releaseNumber(pool, phone, RELEASE_REASONS.devTest)) > 0) {
    console.log('The block on the number was lifted (released: dev_test).');
  }
  const leadId = args.includes('--again') ? await freshLeadIfCalled(phone) : await leadFor(phone);
  if (leadId === null) {
    console.error('No lead with that number in this database.');
    return 1;
  }
  if (await giveConversation(leadId)) {
    console.log(`Lead ${leadId} had no text conversation: given one, its first question marked as sent - nothing was texted.`);
  }

  // Given one above if it had none.
  const conversationId = (await newestConversationId(pool, leadId))!;
  // Seri as the dialler reads her: some bucket's calls on with a pack, and her key - the lead's bucket's own switch is read as it is placed (B53, B58).
  const seriOn = await readSeriCallsAnywhere(pool, config.openai.apiKey);
  const result = await placeAutoCall({ leadId, conversationId, settings: config.twilio.settings, numbers, seriOn });
  console.log(`Lead ${leadId}: ${describe(result)}`);
  return result.kind === 'placed' ? 0 : 1;
}

async function leadFor(phone: string): Promise<number | null> {
  const { rows } = await pool.query(`SELECT id FROM leads WHERE phone = $1`, [phone]);
  return rows[0]?.id ?? null;
}

/**
 * Gives the lead `leadId` a text conversation if it has none, as the poller
 * gives every lead it saves, with its first question marked as sent - as the
 * opener marks it once the text goes out (`worker/opener.ts`) - though nothing
 * is texted. So a test lead is what the robot calls: asked by text, no reply,
 * the reply window open. The queue then lists it once someone holds it - it
 * reads each lead's newest conversation, and a lead with none is left out -
 * and the opener retry never takes it for a first question that failed. True
 * when one was given.
 */
async function giveConversation(leadId: number): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`SELECT 1 FROM conversations WHERE lead_id = $1 LIMIT 1`, [leadId]);
    if (rows.length > 0) {
      await client.query('COMMIT');
      return false;
    }
    // In the one bucket's flow, as the poller gives every lead (B08) - with its
    // arrival, as a lead the poller takes in has (B10).
    await seedConversation(client, leadId, { start: 'open' }, await onlyBucket(client));
    const days = await readExpiryDays(client);
    await client.query(
      `UPDATE conversations
       SET expires_at = now() + ($2 || ' days')::interval, question_sent_at = now(), updated_at = now()
       WHERE lead_id = $1 AND status = 'open'`,
      [leadId, String(days)]
    );
    // Recorded with the change (review Q9): this conversation's question was never texted.
    await recordActivity(client, { action: 'dev.test_reset', actorId: null, leadId, detail: { what: 'conversation_given' } });
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * The lead to call for `--again`: the one holding the number, unless its newest
 * conversation has had its automated call (B17) - then a fresh test lead with
 * the same name takes the number, and the old one keeps its history under
 * `+1555` and its id. One transaction, with the old lead locked.
 */
async function freshLeadIfCalled(phone: string): Promise<number | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT l.id, l.first_name, l.last_name,
              EXISTS (SELECT 1 FROM calls k WHERE k.conversation_id = ${newestConversationOf('l.id')} AND k.direction = 'automated') AS called
       FROM leads l WHERE l.phone = $1 FOR UPDATE`,
      [phone]
    );
    const old = rows[0];
    if (!old || !old.called) {
      await client.query('COMMIT');
      return old?.id ?? null;
    }
    const moved = await client.query<{ phone: string }>(
      `UPDATE leads SET phone = '+1555' || lpad(id::text, 7, '0') WHERE id = $1 RETURNING phone`,
      [old.id]
    );
    // Its conversation, and so its arrival, are giveConversation's, next.
    const fresh = await seedLead(client, { phone, firstName: old.first_name, lastName: old.last_name, source: 'dev_test', conversation: null });
    // The number this lead had is kept here - the update above overwrote its only record (review Q9).
    await recordActivity(client, {
      action: 'dev.test_reset',
      actorId: null,
      leadId: old.id,
      detail: { what: 'number_moved', phone, now: moved.rows[0].phone, freshLeadId: fresh.leadId },
    });
    await client.query('COMMIT');
    console.log(`Lead ${old.id} has had its call: the number now belongs to fresh test lead ${fresh.leadId}.`);
    return fresh.leadId;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

function describe(result: PlaceAutoCallResult): string {
  switch (result.kind) {
    case 'placed':
      return `placed, call ${result.callId}: the phone should ring now. How it ends is saved to the call.`;
    case 'refused':
      return `not placed: ${result.reason}.${
        result.reason === 'already_called'
          ? ' Add --again to call a fresh test lead.'
          : result.reason === 'blocked'
            ? ' Add --unblock to lift a test block.'
            : result.reason === 'bucket_off'
              ? " Its bucket's calls are off - the one switch, Seri's too: npm run dev:bucket -- calls <key> on."
              : result.reason === 'no_caller'
                ? ' Seri cannot take it: OPENAI_API_KEY is not set, or its bucket has no knowledge pack.'
                : ''
      }`;
    case 'failed':
      return `Twilio refused the number for call ${result.callId}; it is saved as failed.`;
    case 'notPlaced':
      return `Twilio refused call ${result.callId} for the account's reasons; saved as failed, not the lead's call.`;
    case 'unconfirmed':
      return `Twilio did not answer in time: call ${result.callId} may or may not have gone out.`;
  }
}

// Run as a command only: imported, its two writes are proved on a scratch database (review Q9).
if (require.main === module) {
  main()
    .then((code) => pool.end().then(() => process.exit(code)))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

export { freshLeadIfCalled, giveConversation };
