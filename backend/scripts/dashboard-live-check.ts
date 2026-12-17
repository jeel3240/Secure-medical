/**
 * Proves the dashboard's read model against a real Postgres: db/dashboard.ts
 * and `queueByBucket` in db/queue.ts - docs/DASHBOARD.md.
 *
 * Every number is SQL - counts over calls, outcomes, callbacks, pick-ups and
 * arrivals, a cohort followed through, a calendar of days - and a mocked pool
 * says nothing about any of it. So one small world is seeded, every number
 * worked out by hand from it, and the read checked against each.
 *
 * It writes rows, so it refuses a database that holds any. Run by
 * `scripts/live-checks.sh dashboard`, which makes a scratch database for it.
 */
import { check, verdict } from './check';
import { seedBucket, seedLead, seedListCallBeside, type ConversationRow } from './seed';
import { pool } from '../src/db/pool';
import { getDashboard } from '../src/db/dashboard';
import { listQueue, queueByBucket } from '../src/db/queue';

async function refuseIfNotEmpty(): Promise<void> {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM leads`);
  if (rows[0].n > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }
}

async function user(name: string, role: 'agent' | 'superadmin' = 'agent', active = true): Promise<number> {
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role, is_active) VALUES ($1, 'x', $2, $3, $4) RETURNING id`,
    [`${name.toLowerCase()}@example.com`, name, role, active]
  );
  return rows[0].id;
}

let phones = 100;

interface LeadSpec {
  /** Days ago it arrived; 0 is now. */
  daysAgo: number;
  status?: ConversationRow['status'];
  score?: number;
  tier?: ConversationRow['tier'];
  /** Days ago it finished the questions; only with `completed`. */
  completedDaysAgo?: number;
  assignedTo?: number;
  bucket?: string;
}

async function lead(spec: LeadSpec): Promise<{ leadId: number; conversationId: number }> {
  const seeded = await seedLead(pool, {
    phone: `+1555555${String(phones++).padStart(4, '0')}`,
    firstName: 'Test',
    source: 'API',
    received: { ago: `${spec.daysAgo} days` },
    bucket: spec.bucket,
    assignedTo: spec.assignedTo ?? null,
    conversation: spec.status
      ? {
          status: spec.status,
          step: 3,
          score: spec.score ?? 0,
          tier: spec.tier ?? null,
          completedAt: spec.status === 'completed' ? { ago: `${spec.completedDaysAgo ?? spec.daysAgo} days` } : null,
        }
      : { start: 'open' },
  });
  return { leadId: seeded.leadId, conversationId: seeded.conversationId! };
}

const ago = (days: number) => `${days} days`;

async function reply(leadId: number, daysAgo: number): Promise<void> {
  await pool.query(
    `INSERT INTO messages (lead_id, direction, body, created_at) VALUES ($1, 'inbound', '1', now() - $2::interval)`,
    [leadId, ago(daysAgo)]
  );
}

async function call(spec: {
  leadId: number;
  agentId: number | null;
  direction: 'outbound' | 'inbound' | 'automated';
  outcome: string;
  daysAgo: number;
  conversationId?: number;
  result?: string;
}): Promise<number> {
  const { rows } = await pool.query(
    `INSERT INTO calls (lead_id, agent_id, direction, outcome, started_at, created_at, conversation_id, script_result)
     VALUES ($1, $2, $3, $4, now() - $5::interval, now() - $5::interval, $6, $7) RETURNING id`,
    [spec.leadId, spec.agentId, spec.direction, spec.outcome, ago(spec.daysAgo), spec.conversationId ?? null, spec.result ?? null]
  );
  return rows[0].id;
}

async function sold(leadId: number, agentId: number, daysAgo: number): Promise<void> {
  await pool.query(
    `INSERT INTO dispositions (lead_id, agent_id, value, reason, created_at) VALUES ($1, $2, 'closed', 'sold', now() - $3::interval)`,
    [leadId, agentId, ago(daysAgo)]
  );
}

async function pickedUp(leadId: number, agentId: number, daysAgo: number): Promise<void> {
  await pool.query(
    `INSERT INTO activity_log (actor_id, action, lead_id, at) VALUES ($1, 'lead.picked_up', $2, now() - $3::interval)`,
    [agentId, leadId, ago(daysAgo)]
  );
}

/** Today's date at `tz`, as the database sees it - what the chart's last day must be. */
async function todayAt(tz: string): Promise<string> {
  return (await pool.query(`SELECT to_char(now() AT TIME ZONE $1, 'YYYY-MM-DD') AS d`, [tz])).rows[0].d;
}

async function main(): Promise<void> {
  await refuseIfNotEmpty();

  const maya = await user('Maya');
  const sam = await user('Sam');
  const boss = await user('Boss', 'superadmin');
  const gone = await user('Gone', 'agent', false);
  // C02: a list customer's call Maya took and talked on today, with no lead and no result yet - talked to counts
  // leads, so it changes no number below. Whether Seri's numbers leave list calls out is C05's.
  await seedListCallBeside(pool, maya, { agentId: maya, outcome: 'answered', scriptResult: undefined, startedAt: 'now' });

  // Today's leads.
  const l1 = await lead({ daysAgo: 0, status: 'completed', score: 80, tier: 'HOT' });
  await reply(l1.leadId, 0);
  await pickedUp(l1.leadId, maya, 0);
  await call({ leadId: l1.leadId, agentId: maya, direction: 'outbound', outcome: 'answered', daysAgo: 0 });
  await sold(l1.leadId, maya, 0);

  const l2 = await lead({ daysAgo: 0, status: 'open' });
  await reply(l2.leadId, 0);
  await pickedUp(l2.leadId, sam, 0);
  await call({ leadId: l2.leadId, agentId: sam, direction: 'outbound', outcome: 'no_answer', daysAgo: 0 });

  // A lead from 40 days ago, sold today, and a call in from it Sam took.
  const l4 = await lead({ daysAgo: 40, status: 'completed', score: 20, tier: 'LOW' });
  await call({ leadId: l4.leadId, agentId: sam, direction: 'inbound', outcome: 'answered', daysAgo: 0 });
  await sold(l4.leadId, sam, 0);

  // Today's, never replied, rang in and Sam took it.
  const l5 = await lead({ daysAgo: 0 });
  await call({ leadId: l5.leadId, agentId: sam, direction: 'inbound', outcome: 'answered', daysAgo: 0 });

  // Seri's calls today, each its own lead and conversation (one call per conversation).
  const l6 = await lead({ daysAgo: 0 });
  await call({ leadId: l6.leadId, agentId: maya, direction: 'automated', outcome: 'answered', daysAgo: 0, conversationId: l6.conversationId, result: 'transferred' });
  const l7 = await lead({ daysAgo: 0 });
  await call({ leadId: l7.leadId, agentId: null, direction: 'automated', outcome: 'voicemail', daysAgo: 0, conversationId: l7.conversationId, result: 'voicemail_left' });
  const l8 = await lead({ daysAgo: 0 });
  await call({ leadId: l8.leadId, agentId: null, direction: 'automated', outcome: 'no_answer', daysAgo: 0, conversationId: l8.conversationId, result: 'unanswered' });
  const l9 = await lead({ daysAgo: 0 });
  const l9call = await call({ leadId: l9.leadId, agentId: null, direction: 'automated', outcome: 'answered', daysAgo: 0, conversationId: l9.conversationId, result: 'callback_booked' });
  const l10 = await lead({ daysAgo: 0 });
  await call({ leadId: l10.leadId, agentId: null, direction: 'automated', outcome: 'failed', daysAgo: 0, conversationId: l10.conversationId, result: 'not_placed' });

  // Three days ago.
  const l3 = await lead({ daysAgo: 3, status: 'completed', score: 50, tier: 'WARM' });
  await reply(l3.leadId, 3);
  await pickedUp(l3.leadId, maya, 3);
  await call({ leadId: l3.leadId, agentId: maya, direction: 'outbound', outcome: 'answered', daysAgo: 3 });
  await sold(l3.leadId, maya, 3);
  const l11 = await lead({ daysAgo: 3 });
  await call({ leadId: l11.leadId, agentId: null, direction: 'automated', outcome: 'answered', daysAgo: 3, conversationId: l11.conversationId, result: 'link_sent' });

  // Ten days ago: one an agent since deactivated sold today, one Maya picked up then.
  const l12 = await lead({ daysAgo: 10, status: 'completed', score: 20, tier: 'LOW' });
  await sold(l12.leadId, gone, 0);
  const l13 = await lead({ daysAgo: 10 });
  await pickedUp(l13.leadId, maya, 10);

  // Callbacks: Maya's overdue, Maya's later today, Maya's in three days, Maya's
  // done, Sam's later today, and one Seri booked nobody has taken, overdue.
  const laterToday = `now() + ((date_trunc('day', now()) + interval '1 day') - now()) / 2`;
  await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at) VALUES ($1, $2, now() - interval '10 minutes')`, [l2.leadId, maya]);
  await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at) VALUES ($1, $2, ${laterToday})`, [l2.leadId, maya]);
  await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at) VALUES ($1, $2, now() + interval '3 days')`, [l2.leadId, maya]);
  await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at, done_at) VALUES ($1, $2, now() - interval '1 hour', now())`, [l2.leadId, maya]);
  await pool.query(`INSERT INTO callbacks (lead_id, agent_id, scheduled_at) VALUES ($1, $2, ${laterToday})`, [l5.leadId, sam]);
  await pool.query(
    `INSERT INTO callbacks (lead_id, scheduled_at, reason, booked_by_call_id, note) VALUES ($1, now() - interval '5 minutes', 'ai_booked', $2, 'Wants a call')`,
    [l9.leadId, l9call]
  );

  console.log('\nToday, as Maya sees it');
  {
    const d = await getDashboard({ id: maya }, 'today', 'UTC');
    check('Leads in: the eight that arrived today', d.team.leadsIn, 8);
    check('Calls made: the two agents placed from the browser', d.team.callsMade, 2);
    check('Talked to: four leads - placed, rang in twice, and a transfer from Seri', d.team.talkedTo, 4);
    check('Sold: three leads, one by an agent since deactivated, one arrived 40 days ago', d.team.sold, 3);
    check('Callbacks due today: four - Seri\'s untaken one included, the done and next week\'s not', [d.team.callbacksDue, d.team.callbacksOverdue], [4, 2]);
    check('the funnel follows only today\'s leads: 8, 2 replied, 1 finished, 3 talked to, 1 sold', d.funnel, { leadsIn: 8, replied: 2, finished: 1, talkedTo: 3, sold: 1 });
    check('Me is Maya: one picked up, one call, two talked to, one sold', [d.me.pickedUp, d.me.callsMade, d.me.talkedTo, d.me.sold], [1, 1, 2, 1]);
    check('her callbacks: two due today, one overdue', [d.me.callbacksDue, d.me.callbacksOverdue], [2, 1]);
    check('her funnel follows the lead she picked up today', d.myFunnel, { pickedUp: 1, called: 1, talkedTo: 1, sold: 1 });
    check('the leaderboard: the active agents, a superadmin with nothing done and the deactivated left out', d.agents.map((a) => a.name), ['Maya', 'Sam']);
    check('each with sold, talked to and calls made', d.agents.map((a) => [a.sold, a.talkedTo, a.callsMade]), [[1, 2, 1], [1, 2, 1]]);
    check('Seri: four calls ended, the one never placed left out; two answered, a voicemail, no answer', [d.seri.made, d.seri.answered, d.seri.voicemail, d.seri.noAnswer], [4, 2, 1, 1]);
    check('what happened when someone answered', d.seri.outcomes, { transferred: 1, transferMissed: 0, callbackBooked: 1, linkSent: 0, notInterested: 0, hungUp: 0 });
    check('the chart: seven days, today last', [d.days.length, d.days[6].day], [7, await todayAt('UTC')]);
    check('today: eight in, three sold', [d.days[6].leadsIn, d.days[6].sold], [8, 3]);
    check('three days ago: two in, one sold', [d.days[3].leadsIn, d.days[3].sold], [2, 1]);
    check('a day with nothing is there, with zeros', [d.days[5].leadsIn, d.days[5].sold], [0, 0]);
  }

  console.log('\nThe last 7 days');
  {
    const d = await getDashboard({ id: maya }, '7d', 'UTC');
    check('ten in, three calls, five talked to, four sold', [d.team.leadsIn, d.team.callsMade, d.team.talkedTo, d.team.sold], [10, 3, 5, 4]);
    check('the funnel', d.funnel, { leadsIn: 10, replied: 3, finished: 2, talkedTo: 4, sold: 2 });
    check('Maya: two picked up, two calls, three talked to, two sold', [d.me.pickedUp, d.me.callsMade, d.me.talkedTo, d.me.sold], [2, 2, 3, 2]);
    check('her funnel', d.myFunnel, { pickedUp: 2, called: 2, talkedTo: 2, sold: 2 });
    check('Maya first now: two sold to Sam\'s one', d.agents.map((a) => a.name), ['Maya', 'Sam']);
    check('Seri: the link sent three days ago counts', [d.seri.made, d.seri.answered, d.seri.outcomes.linkSent], [5, 3, 1]);
    check('the chart is still seven days', d.days.length, 7);
  }

  console.log('\nThe last 30 days');
  {
    const d = await getDashboard({ id: maya }, '30d', 'UTC');
    check('twelve in: the two from ten days ago too, not the one from 40', d.team.leadsIn, 12);
    check('Maya picked up three, called two of them', [d.myFunnel.pickedUp, d.myFunnel.called], [3, 2]);
    check('the chart: thirty days, today last', [d.days.length, d.days[29].day], [30, await todayAt('UTC')]);
    check('ten days ago: two in', d.days[19].leadsIn, 2);
  }

  console.log('\nSam\'s Me, and the viewer\'s calendar');
  {
    const d = await getDashboard({ id: sam }, 'today', 'UTC');
    check('Sam: one picked up, one call, two talked to, one sold', [d.me.pickedUp, d.me.callsMade, d.me.talkedTo, d.me.sold], [1, 1, 2, 1]);
    check('his funnel: the lead he called got no answer', d.myFunnel, { pickedUp: 1, called: 1, talkedTo: 0, sold: 0 });
    check('the team\'s numbers are the same whoever looks', d.team, (await getDashboard({ id: maya }, 'today', 'UTC')).team);
    for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      const far = await getDashboard({ id: sam }, '7d', tz);
      check(`the chart's last day is today in ${tz}`, far.days[6].day, await todayAt(tz));
    }
  }

  console.log('\nA superadmin is listed once they work a lead');
  {
    await call({ leadId: l2.leadId, agentId: boss, direction: 'outbound', outcome: 'no_answer', daysAgo: 0 });
    const d = await getDashboard({ id: boss }, 'today', 'UTC');
    check('Boss, after one call, last with nothing sold', d.agents.map((a) => a.name), ['Maya', 'Sam', 'Boss']);
    check('and their own numbers are theirs', [d.me.callsMade, d.me.sold, d.me.pickedUp], [1, 0, 0]);
  }

  console.log('\nThe queue right now');
  {
    await seedBucket(pool, { key: 'second', name: 'Second' });
    const q1 = await lead({ daysAgo: 2, status: 'completed', score: 80, tier: 'HOT' });
    await lead({ daysAgo: 1, status: 'completed', score: 50, tier: 'WARM', assignedTo: sam });
    const q3 = await lead({ daysAgo: 5, status: 'completed', score: 20, tier: 'LOW', bucket: 'second' });
    const arrived = async (leadId: number) =>
      (await pool.query(`SELECT arrived_at FROM bucket_arrivals WHERE lead_id = $1`, [leadId])).rows[0].arrived_at.toISOString();

    const buckets = await queueByBucket();
    const ab = buckets.find((b) => b.key === 'antibiotics');
    const second = buckets.find((b) => b.key === 'second');
    check('every bucket, in the order they were made', buckets.map((b) => b.key), ['antibiotics', 'second']);
    // The HOT and the held WARM, and the lead with Seri's call back due - no tier.
    check('antibiotics: three queued - one held, one with no tier', ab?.total, 3);
    check('its tiers in their order, every one, zeros kept', ab?.tiers, [{ name: 'HOT', n: 1 }, { name: 'WARM', n: 1 }, { name: 'LOW', n: 0 }]);
    check('waiting longest: the HOT from two days ago - the held one is not waiting', ab?.waitingSince, await arrived(q1.leadId));
    check('the second bucket: its LOW', [second?.total, second?.tiers.find((t) => t.name === 'LOW')?.n], [1, 1]);
    check('and its wait', second?.waitingSince, await arrived(q3.leadId));

    const page = await listQueue();
    check('the same set the queue page counts', buckets.reduce((sum, b) => sum + b.total, 0), page.counts.all);
    check('bucket by bucket', buckets.map((b) => [b.key, b.total]), page.buckets.map((b) => [b.key, b.n]));
    check('and on the dashboard', (await getDashboard({ id: maya }, 'today', 'UTC')).queue, buckets);
  }

  console.log('\nlist calls are not leads\' (C05)');
  {
    const periods = ['today', '7d', '30d'] as const;
    const views = async () => Promise.all(periods.flatMap((p) => [getDashboard({ id: maya }, p, 'UTC'), getDashboard({ id: sam }, p, 'UTC')]));
    const before = await views();
    // Today, every way a list call ends: Maya took one and talked, one nobody took,
    // a machine, no answer, one Twilio never placed.
    await seedListCallBeside(pool, maya, { agentId: maya, outcome: 'answered', scriptResult: 'transferred', startedAt: 'now' });
    await seedListCallBeside(pool, maya, { outcome: 'answered', scriptResult: 'transfer_missed', startedAt: 'now' });
    await seedListCallBeside(pool, maya, { outcome: 'voicemail', scriptResult: 'voicemail_left', startedAt: 'now' });
    await seedListCallBeside(pool, maya, { outcome: 'no_answer', scriptResult: 'unanswered', startedAt: 'now' });
    await seedListCallBeside(pool, maya, { outcome: 'failed', scriptResult: 'not_placed', startedAt: 'now' });
    const after = await views();
    check('the team\'s numbers, each person\'s and the funnel as they were', after.map((d) => [d.team, d.me, d.agents, d.funnel, d.myFunnel]),
      before.map((d) => [d.team, d.me, d.agents, d.funnel, d.myFunnel]));
    check('Seri\'s numbers as they were', after.map((d) => d.seri), before.map((d) => d.seri));
  }

  console.log(verdict());
  await pool.end();
}

main().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});
