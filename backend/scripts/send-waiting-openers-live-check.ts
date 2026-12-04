/**
 * Proves worker/send-waiting-openers.ts against a real Postgres.
 *
 * What mocks cannot show: which leads the query really finds after an outage,
 * that it never takes a lead the retry may still send to, that a lead is never
 * texted twice across runs, that it keeps its pace and stops at the first
 * refusal, and that a lead which changes while it runs is skipped. Getting any
 * of those wrong texts someone twice, texts someone who said stop, or texts a
 * lead an agent is already talking to.
 *
 * EZ Texting is stubbed at the HTTP boundary, not at sendMessage, so the
 * do-not-call check inside sendMessage stays in the path - as in
 * retry-openers-live-check.ts. The clock and the pause are stand-ins, so the
 * check runs in seconds and the pace is measured exactly.
 *
 * It writes rows, so it refuses to run against a database that holds any.
 * Run it with the others: scripts/live-checks.sh send-waiting-openers
 */
import { check, failureCount, verdict } from './check';
import { seedArrival, seedBucket, seedLead } from './seed';
import axios from 'axios';

let sent: string[] = [];
/** The words of each text in `sent`, in the same order. */
let bodies: string[] = [];
let failNext: Error | null = null;
let stubId = 0;

(axios as { post: unknown }).post = async (_url: string, payload: { toNumbers: string[]; message: string }) => {
  if (failNext) {
    const err = failNext;
    failNext = null;
    throw err;
  }
  sent.push(payload.toNumbers[0]);
  bodies.push(payload.message);
  return { data: { id: `stub-${++stubId}` } };
};

import { blockNumber, DNC_REASONS } from '../src/db/dnc';
import { switchTexts } from '../src/db/buckets';
import { pool } from '../src/db/pool';
import { retryFailedOpeners } from '../src/worker/retry-openers';
import { resendWaitingOpeners, type ResendDeps, type ResendReport } from '../src/worker/send-waiting-openers';


const EVERY_MS = 30_000;
const WINDOW = { from: new Date(Date.now() - 72 * 3_600_000), to: new Date(Date.now() + 60_000) };

/** A clock that only moves when the command pauses, and a record of each pause. */
let clock = Date.now();
let slept: number[] = [];
let whileWaiting: (() => Promise<void>) | null = null;
let printed: string[] = [];

const deps: ResendDeps = {
  print: (line) => printed.push(line),
  now: () => clock,
  sleep: async (ms) => {
    slept.push(ms);
    clock += ms;
    if (whileWaiting) {
      const hook = whileWaiting;
      whileWaiting = null;
      await hook();
    }
  },
};

async function resend(opts: { dryRun?: boolean; limit?: number } = {}): Promise<ResendReport> {
  sent = [];
  bodies = [];
  slept = [];
  printed = [];
  return resendWaitingOpeners(
    { ...WINDOW, everyMs: EVERY_MS, limit: opts.limit ?? null, dryRun: opts.dryRun ?? false },
    deps
  );
}

/**
 * A lead whose opener failed, as the block left them: arrived `hoursAgo`, on
 * the flow's first question, with `attempts` failed automated texts, the last
 * one when it arrived.
 */
async function waitingLead(phone: string, hoursAgo: number, attempts: number): Promise<number> {
  const { leadId: id } = await seedLead(pool, {
    phone,
    firstName: 'Jordan',
    source: 'API',
    received: { ago: `${hoursAgo} hours` },
    conversation: { start: 'open' },
  });
  for (let i = 0; i < attempts; i++) {
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, delivery_status, created_at)
       VALUES ($1, 'outbound', 'opener that failed', 'failed', now() - ($2 || ' hours')::interval)`,
      [id, String(hoursAgo)]
    );
  }
  return id;
}

const conversationOf = async (leadId: number) =>
  (await pool.query(`SELECT expires_at, question_sent_at FROM conversations WHERE lead_id = $1`, [leadId])).rows[0];

const ids = (report: ResendReport) => report.waiting.map((lead) => lead.leadId);

async function main(): Promise<void> {
  const { rows: existing } = await pool.query(`SELECT count(*)::int AS n FROM leads`);
  if (existing[0].n > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }

  const { rows: u } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ('agent@x.test', 'x', 'Agent', 'agent') RETURNING id`
  );
  const agent = u[0].id as number;

  // What the block left behind. Oldest first: A, B, C.
  const a = await waitingLead('+15550001001', 40, 5); // given up: attempts used, and too old
  const b = await waitingLead('+15550001002', 30, 1); // given up: too old
  const c = await waitingLead('+15550001003', 20, 5); // given up: attempts used
  const d = await waitingLead('+15550001004', 2, 2); // still the retry's: 2 attempts, 2 hours old

  // Each of these is waiting too, but must not be sent to.
  const replied = await waitingLead('+15550001010', 30, 5);
  await pool.query(
    `INSERT INTO messages (lead_id, direction, body, from_number, received_at) VALUES ($1, 'inbound', 'hi', '+15550001010', now())`,
    [replied]
  );
  const maybeSent = await waitingLead('+15550001011', 30, 5);
  await pool.query(
    `INSERT INTO messages (lead_id, direction, body, delivery_status) VALUES ($1, 'outbound', 'opener', 'sending')`,
    [maybeSent]
  );
  await waitingLead('+15550001012', 30, 5);
  await blockNumber(pool, '+15550001012', DNC_REASONS.smsStop);
  const held = await waitingLead('+15550001013', 30, 5);
  await pool.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [held, agent]);
  const called = await waitingLead('+15550001014', 30, 5);
  await pool.query(
    `INSERT INTO calls (lead_id, direction, outcome, started_at) VALUES ($1, 'inbound', 'missed', now())`,
    [called]
  );
  const closed = await waitingLead('+15550001015', 30, 5);
  await pool.query(`INSERT INTO dispositions (lead_id, agent_id, value) VALUES ($1, $2, 'closed')`, [closed, agent]);
  const noted = await waitingLead('+15550001016', 30, 5);
  await pool.query(`INSERT INTO notes (lead_id, agent_id, body) VALUES ($1, $2, 'left a message')`, [noted, agent]);
  const booked = await waitingLead('+15550001017', 30, 5);
  await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at) VALUES ($1, $2, now())`, [booked, agent]);
  const agentTried = await waitingLead('+15550001018', 30, 5);
  await pool.query(
    `INSERT INTO messages (lead_id, direction, body, delivery_status, sent_by) VALUES ($1, 'outbound', 'hi', 'failed', $2)`,
    [agentTried, agent]
  );
  await waitingLead('+15550001019', 80, 5); // arrived before the window

  const expired = await waitingLead('+15550001020', 50, 5);
  await pool.query(`UPDATE conversations SET status = 'expired' WHERE lead_id = $1`, [expired]);

  const fine = await waitingLead('+15550001021', 30, 1);
  await pool.query(`UPDATE conversations SET expires_at = now() + interval '7 days' WHERE lead_id = $1`, [fine]);
  await pool.query(
    `INSERT INTO messages (lead_id, direction, body, ezt_message_id) VALUES ($1, 'outbound', 'opener', 'real-1')`,
    [fine]
  );

  console.log('\nthe retry and the resend never share a lead');
  {
    // D is two attempts in and its next is due: the retry's to send, not ours.
    const dry = await resend({ dryRun: true });
    check('the resend does not list a lead the retry may still send to', ids(dry).includes(d), false);
    sent = [];
    await retryFailedOpeners();
    check('and the retry sends only that one, none of those given up on', sent, ['15550001004']);
  }

  console.log('\na dry run');
  {
    const report = await resend({ dryRun: true });
    check('lists exactly the leads the retry gave up on, oldest first', ids(report), [a, b, c]);
    check('says why the retry will not send each', report.waiting.map((l) => l.why), ['abandoned', 'tooOld', 'abandoned']);
    check('lists apart the lead that expired without a first text', report.expiredWithoutOpener.map((l) => l.leadId), [expired]);
    check('sends nothing', sent, []);
    check('and says so', printed[printed.length - 1], 'Dry run: nothing was sent.');
    check('the reply windows are still unopened', (await conversationOf(a)).expires_at, null);
  }

  console.log('\nnever a lead a person has worked, replied, blocked or maybe already texted');
  {
    const report = await resend({ dryRun: true });
    for (const [label, leadId] of [
      ['replied', replied],
      ['a text still sending', maybeSent],
      ['picked up', held],
      ['called', called],
      ['closed', closed],
      ['noted', noted],
      ['a callback booked', booked],
      ['an agent tried to text', agentTried],
      ['already sent its opener', fine],
    ] as const) {
      check(`not listed: ${label}`, ids(report).includes(leadId), false);
    }
    check('not listed: a blocked number, nor one from before the window', report.waiting.length, 3);
  }

  console.log('\n--limit 1 sends only the oldest');
  {
    const report = await resend({ limit: 1 });
    check('one text', sent, ['15550001001']);
    check('counted', report.sent, 1);
    check('no pause before the first text', slept, []);
    const conv = await conversationOf(a);
    check('its reply window opens now', conv.expires_at !== null && conv.question_sent_at !== null, true);
    check('and the rest are said to be waiting', printed.some((line) => line.startsWith('2 still waiting')), true);
  }

  console.log('\nrun again: the rest, at the pace, and nothing twice');
  {
    const report = await resend();
    check('the lead already sent to is no longer listed', ids(report), [b, c]);
    check('the other two are sent, oldest first', sent, ['15550001002', '15550001003']);
    check('one pause of --every between them, none before the first', slept, [EVERY_MS]);
    check('nothing is still waiting', printed.some((line) => line.includes('still waiting')), false);

    const again = await resend();
    check('a third run finds nobody', again.waiting.length, 0);
    check('and sends nothing', sent, []);
  }

  console.log('\nit stops at the first refusal, and carries on when run again');
  {
    const p = await waitingLead('+15550001030', 60, 5);
    await waitingLead('+15550001031', 59, 5);
    failNext = new Error('upstream 503');
    const report = await resend();
    check('stopped at the refused lead', report.stoppedAt?.leadId, p);
    check('because it was refused', report.stoppedAt?.reason, 'refused');
    check('the next lead is not tried', sent, []);

    const after = await resend();
    check('run again, both go', sent, ['15550001030', '15550001031']);
    check('and it finishes', after.stoppedAt, null);
  }

  console.log('\nit stops at a text EZ Texting did not answer, and never sends that one again');
  {
    const r = await waitingLead('+15550001040', 58, 5);
    await waitingLead('+15550001041', 57, 5);
    failNext = Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' });
    const report = await resend();
    check('stopped as unconfirmed', [report.stoppedAt?.leadId, report.stoppedAt?.reason], [r, 'unconfirmed']);

    const after = await resend();
    // Its row is still 'sending': it may have reached the lead.
    check('the unconfirmed lead is not listed again', ids(after).includes(r), false);
    check('the next one is sent', sent, ['15550001041']);
  }

  console.log('\na lead that changes while it runs is skipped');
  {
    await waitingLead('+15550001050', 56, 5);
    const u2 = await waitingLead('+15550001051', 55, 5);
    await waitingLead('+15550001052', 54, 5);
    // During the pause after the first text: U replies, and V is blocked.
    whileWaiting = async () => {
      await pool.query(
        `INSERT INTO messages (lead_id, direction, body, from_number, received_at) VALUES ($1, 'inbound', '1', '+15550001051', now())`,
        [u2]
      );
      await blockNumber(pool, '+15550001052', DNC_REASONS.smsStop);
    };
    const report = await resend();
    check('only the first is sent', sent, ['15550001050']);
    check('the other two are skipped', report.skipped, 2);
    // V's turn needed no second pause: U was skipped, not sent.
    check('one pause in all - a skipped lead does not make the next wait', slept, [EVERY_MS]);
  }

  console.log('\none run at a time');
  {
    await waitingLead('+15550001060', 53, 5);
    const other = await pool.connect();
    await other.query(`SELECT pg_advisory_lock(hashtext('send-waiting-openers'))`);
    const report = await resend();
    check('a second run is refused', report.busy, true);
    check('and sends nothing', sent, []);
    await other.query(`SELECT pg_advisory_unlock(hashtext('send-waiting-openers'))`);
    other.release();

    const after = await resend();
    check('once the first is over, it runs', after.sent, 1);
  }

  console.log('\na person back for a second bucket (B14)');
  {
    const { bucketId: second, flowId: flow } = await seedBucket(pool, { key: 'weightloss', name: 'Weight loss', texts: true });
    await pool.query(
      `INSERT INTO flow_questions (flow_id, key, position, body, clarify_body, heading)
       VALUES ($1, 'q1', 10, 'Hi {first_name}, you asked about weight loss. Reply 1 or 2', 'Reply 1 or 2', 'Interest')`,
      [flow]
    );

    /**
     * Antibiotics 40 days ago, answered and worked by an agent then - held, a
     * call, a note, a callback kept, an outcome, a text of theirs. Back for
     * weight loss `hoursAgo`: its first question refused five times then.
     */
    const cameBack = async (phone: string, hoursAgo: number, conversation: Parameters<typeof seedArrival>[2]['conversation'] = { start: 'open' }) => {
      const { leadId } = await seedLead(pool, {
        phone, firstName: 'Jordan', source: 'API', received: { ago: '40 days' },
        conversation: { status: 'completed', step: 1, score: 90, tier: 'HOT', completedAt: { ago: '39 days' } },
      });
      const then = `now() - interval '39 days'`;
      await pool.query(`INSERT INTO messages (lead_id, direction, body, ezt_message_id, created_at) VALUES ($1, 'outbound', 'the opener', $2, now() - interval '40 days')`, [leadId, `real-${phone}`]);
      await pool.query(`INSERT INTO messages (lead_id, direction, body, from_number, received_at, created_at) VALUES ($1, 'inbound', '1', $2, ${then}, ${then})`, [leadId, phone]);
      await pool.query(`INSERT INTO messages (lead_id, direction, body, sent_by, created_at) VALUES ($1, 'outbound', 'hi, it is your agent', $2, ${then})`, [leadId, agent]);
      await pool.query(`INSERT INTO calls (lead_id, agent_id, direction, outcome, started_at, created_at) VALUES ($1, $2, 'outbound', 'answered', ${then}, ${then})`, [leadId, agent]);
      await pool.query(`INSERT INTO notes (lead_id, agent_id, body, created_at) VALUES ($1, $2, 'wants a call back', ${then})`, [leadId, agent]);
      await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at, done_at, created_at) VALUES ($1, $2, ${then}, ${then}, ${then})`, [leadId, agent]);
      await pool.query(`INSERT INTO dispositions (lead_id, agent_id, value, created_at) VALUES ($1, $2, 'callback', ${then})`, [leadId, agent]);
      const { conversationId } = await seedArrival(pool, leadId, { bucket: second, result: 'started', at: { ago: `${hoursAgo} hours` }, source: 'API', conversation });
      for (let i = 0; i < 5; i++) {
        await pool.query(
          `INSERT INTO messages (lead_id, direction, body, delivery_status, created_at) VALUES ($1, 'outbound', 'opener that failed', 'failed', now() - ($2 || ' hours')::interval)`,
          [leadId, String(hoursAgo)]
        );
      }
      return { leadId, conversationId };
    };

    const { leadId: back, conversationId: weightLoss } = await cameBack('+15550001070', 30);
    const { leadId: workedSince } = await cameBack('+15550001071', 29);
    await pool.query(`INSERT INTO notes (lead_id, agent_id, body) VALUES ($1, $2, 'spoke to them')`, [workedSince, agent]);
    const { leadId: expiredSecond } = await cameBack('+15550001072', 45, { status: 'expired', step: 1 });

    // Asked about antibiotics 80 hours ago - before the window - and never sent
    // it; held for weight loss an hour ago, inside it. Their "Received" is the
    // hour-old arrival; the question waiting is antibiotics'.
    const { leadId: heldLater } = await seedLead(pool, {
      phone: '+15550001073', firstName: 'Jordan', source: 'API', received: { ago: '80 hours' }, conversation: { start: 'open' },
    });
    await pool.query(
      `INSERT INTO messages (lead_id, direction, body, delivery_status, created_at) VALUES ($1, 'outbound', 'opener that failed', 'failed', now() - interval '80 hours')`,
      [heldLater]
    );
    await seedArrival(pool, heldLater, { bucket: second, result: 'held', at: { ago: '1 hour' }, source: 'API' });

    // Its bucket's texts switched off (B26): nobody of it listed.
    await switchTexts(pool, second, false);
    check('its bucket\'s texts off: nobody of it listed', ids(await resend({ dryRun: true })), []);
    await switchTexts(pool, second, true);

    const dry = await resend({ dryRun: true });
    check('switched on again, listed: worked, answered and texted in the first bucket, waiting in the second', ids(dry), [back]);
    check('and given up on by the retry for the second\'s own attempts', dry.waiting.map((l) => [l.why, l.attempts]), [['abandoned', 5]]);
    check('not listed: worked since the second began', ids(dry).includes(workedSince), false);
    check('not listed: arrived for its conversation before the window, though held inside it since', ids(dry).includes(heldLater), false);
    check('the second expired before a first text: listed apart', dry.expiredWithoutOpener.map((l) => l.leadId).includes(expiredSecond), true);

    const report = await resend();
    check('sent, the second bucket\'s first question', [report.sent, sent, bodies], [1, ['15550001070'], ['Hi Jordan, you asked about weight loss. Reply 1 or 2']]);
    check('its reply window opens', (await pool.query(`SELECT expires_at IS NOT NULL AS open FROM conversations WHERE id = $1`, [weightLoss])).rows[0].open, true);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
