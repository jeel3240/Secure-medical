/**
 * The dashboard: every signed-in person's view of how the team is doing -
 * docs/DASHBOARD.md. The client asked for it; Jeel approved the mockup, 2026-12-12.
 *
 * Read-only, and derived on every read, as Overview is (`ADMIN.md`): nothing is
 * stored as a running total. Its periods, its "sold" and its "Leads in" are
 * Overview's own (`sinceSql`, `soldSql`, `receivedSinceSql`), so the two
 * screens cannot disagree on a number they both show.
 *
 * **Agents see each other's numbers** - Jeel, 2026-12-12: it helps everyone see
 * who is doing well. What they see of each other is three counts - sold,
 * talked to, calls made. Overview's activity feed, which names leads and what
 * was done to them, stays a superadmin's (`AUTH.md`).
 */

import { rankAgents, seriSummary, type AgentNumbers, type SeriSummary } from '../core/dashboard';
import { sinceSql, soldSql, type OverviewPeriod } from './admin-overview';
import { RECEIVED_SQL, receivedSinceSql } from './lead-state';
import { pool } from './pool';
import { queueByBucket, type QueueBucketNow } from './queue';
import { startOfTomorrowSql } from './sql';

export type DashboardPeriod = OverviewPeriod;

/** When a call happened: Twilio asked us how to connect it, or, for an automated one, its row was written. */
const CALL_AT = (k: string) => `COALESCE(${k}.started_at, ${k}.created_at)`;

/**
 * A call where a person spoke to the lead: answered, with a person on it - one they placed, took, or took over from Seri.
 * Every read of it counts distinct leads, so a rep's talk with a list customer - no lead - is never counted (C05).
 */
const TALKED = (k: string) => `${k}.agent_id IS NOT NULL AND ${k}.outcome = 'answered'`;

export interface Dashboard {
  period: DashboardPeriod;
  /** When the period starts - today's midnight in the viewer's zone, or 7 or 30 days ago. */
  since: string;
  /** The whole team's numbers. */
  team: {
    /** Leads received in the period - Overview's Leads in. */
    leadsIn: number;
    /** Calls agents placed from the browser, answered or not. */
    callsMade: number;
    /** Different leads a person spoke to on a call. */
    talkedTo: number;
    /** Leads closed as sold - Overview's Sold. */
    sold: number;
    /** Open callbacks due by the end of today, overdue ones and Seri's not yet taken included. */
    callbacksDue: number;
    /** Of those, the ones whose time has passed. */
    callbacksOverdue: number;
  };
  /** The viewer's own numbers, whoever they are - on the leaderboard or not. */
  me: {
    /** Different leads they picked up (`lead.picked_up`). */
    pickedUp: number;
    callsMade: number;
    talkedTo: number;
    sold: number;
    callbacksDue: number;
    callbacksOverdue: number;
  };
  /** Best first (`rankAgents`): every active agent, and a superadmin only once they called, spoke to or sold. */
  agents: AgentNumbers[];
  /** What happened to the leads received in the period - each step a share of them. */
  funnel: { leadsIn: number; replied: number; finished: number; talkedTo: number; sold: number };
  /** What happened to the leads the viewer picked up in the period. */
  myFunnel: { pickedUp: number; called: number; talkedTo: number; sold: number };
  /** Leads received and sold per day, oldest first, today last: 7 days, or 30 for the 30-day period. */
  days: { day: string; leadsIn: number; sold: number }[];
  /** The queue right now, per bucket - whatever the period. */
  queue: QueueBucketNow[];
  seri: SeriSummary;
}

interface Viewer {
  id: number;
}

/**
 * The dashboard for one viewer. `timeZone` is the browser's, as on Overview:
 * "today", the callbacks due today and the days of the chart are the viewer's.
 */
export async function getDashboard(viewer: Viewer, period: DashboardPeriod, timeZone = 'UTC'): Promise<Dashboard> {
  const since = sinceSql(period, timeZone);
  const tomorrow = startOfTomorrowSql(timeZone);
  const received = receivedSinceSql(since);
  const days = period === '30d' ? 30 : 7;

  const [teamRows, meRows, agentRows, dayRows, queue, seriRows] = await Promise.all([
    // The team's totals, and the period's leads followed through: each step is
    // a share of the leads that arrived in the period, so the bars only narrow.
    pool.query(`
      SELECT
        f.leads_in, f.replied, f.finished, f.talked, f.sold AS funnel_sold,
        (SELECT count(*)::int FROM calls k WHERE k.direction = 'outbound' AND ${CALL_AT('k')} >= ${since}) AS calls_made,
        (SELECT count(DISTINCT k.lead_id)::int FROM calls k WHERE ${TALKED('k')} AND ${CALL_AT('k')} >= ${since}) AS talked_to,
        (SELECT count(DISTINCT d.lead_id)::int FROM dispositions d WHERE d.created_at >= ${since} AND ${soldSql('d')}) AS sold,
        -- A lead's callbacks: a list customer's (F08) is the Queue page's Missed calls card's.
        (SELECT count(*)::int FROM callbacks cb WHERE cb.done_at IS NULL AND cb.scheduled_at < ${tomorrow} AND cb.lead_id IS NOT NULL) AS callbacks_due,
        (SELECT count(*)::int FROM callbacks cb WHERE cb.done_at IS NULL AND cb.scheduled_at < now() AND cb.lead_id IS NOT NULL) AS callbacks_overdue,
        ${since} AS since
      FROM (
        SELECT
          count(*)::int AS leads_in,
          count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM messages m
            WHERE m.lead_id = r.id AND m.direction = 'inbound' AND COALESCE(m.received_at, m.created_at) >= ${since}
          ))::int AS replied,
          count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM conversations c WHERE c.lead_id = r.id AND c.completed_at >= ${since}
          ))::int AS finished,
          count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM calls k WHERE k.lead_id = r.id AND ${TALKED('k')} AND ${CALL_AT('k')} >= ${since}
          ))::int AS talked,
          count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM dispositions d WHERE d.lead_id = r.id AND d.created_at >= ${since} AND ${soldSql('d')}
          ))::int AS sold
        FROM (SELECT l.id FROM leads l WHERE ${received}) r
      ) f
    `),

    // The viewer's own: their totals, and the leads they picked up followed through.
    pool.query(
      `
      SELECT
        p.picked_up, p.called, p.talked, p.sold AS funnel_sold,
        (SELECT count(*)::int FROM calls k WHERE k.agent_id = $1 AND k.direction = 'outbound' AND ${CALL_AT('k')} >= ${since}) AS calls_made,
        (SELECT count(DISTINCT k.lead_id)::int FROM calls k WHERE k.agent_id = $1 AND ${TALKED('k')} AND ${CALL_AT('k')} >= ${since}) AS talked_to,
        (SELECT count(DISTINCT d.lead_id)::int FROM dispositions d WHERE d.agent_id = $1 AND d.created_at >= ${since} AND ${soldSql('d')}) AS sold,
        (SELECT count(*)::int FROM callbacks cb WHERE cb.agent_id = $1 AND cb.done_at IS NULL AND cb.scheduled_at < ${tomorrow}) AS callbacks_due,
        (SELECT count(*)::int FROM callbacks cb WHERE cb.agent_id = $1 AND cb.done_at IS NULL AND cb.scheduled_at < now()) AS callbacks_overdue
      FROM (
        SELECT
          count(*)::int AS picked_up,
          count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM calls k
            WHERE k.lead_id = p.lead_id AND k.agent_id = $1 AND k.direction = 'outbound' AND ${CALL_AT('k')} >= ${since}
          ))::int AS called,
          count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM calls k
            WHERE k.lead_id = p.lead_id AND k.agent_id = $1 AND ${TALKED('k')} AND ${CALL_AT('k')} >= ${since}
          ))::int AS talked,
          count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM dispositions d
            WHERE d.lead_id = p.lead_id AND d.agent_id = $1 AND d.created_at >= ${since} AND ${soldSql('d')}
          ))::int AS sold
        FROM (
          SELECT DISTINCT a.lead_id FROM activity_log a
          WHERE a.action = 'lead.picked_up' AND a.actor_id = $1 AND a.at >= ${since} AND a.lead_id IS NOT NULL
        ) p
      ) p
    `,
      [viewer.id]
    ),

    // Each active person's three numbers.
    pool.query(`
      SELECT u.id, u.name, u.role,
             (SELECT count(*)::int FROM calls k
              WHERE k.agent_id = u.id AND k.direction = 'outbound' AND ${CALL_AT('k')} >= ${since}) AS calls_made,
             (SELECT count(DISTINCT k.lead_id)::int FROM calls k
              WHERE k.agent_id = u.id AND ${TALKED('k')} AND ${CALL_AT('k')} >= ${since}) AS talked_to,
             (SELECT count(DISTINCT d.lead_id)::int FROM dispositions d
              WHERE d.agent_id = u.id AND d.created_at >= ${since} AND ${soldSql('d')}) AS sold
      FROM users u
      WHERE u.is_active
    `),

    // Leads in and sold per day, on the viewer's calendar: the last 7 days, or
    // 30, today last. Days with nothing are listed with zeros.
    pool.query(
      `
      WITH span AS (
        SELECT ((date_trunc('day', now() AT TIME ZONE $1) - ($2::int - 1) * interval '1 day') AT TIME ZONE $1) AS start
      ),
      came AS (
        SELECT to_char(${RECEIVED_SQL} AT TIME ZONE $1, 'YYYY-MM-DD') AS day, count(*)::int AS n
        FROM leads l
        WHERE ${receivedSinceSql('(SELECT start FROM span)')}
        GROUP BY 1
      ),
      won AS (
        SELECT to_char(d.created_at AT TIME ZONE $1, 'YYYY-MM-DD') AS day, count(DISTINCT d.lead_id)::int AS n
        FROM dispositions d
        WHERE d.created_at >= (SELECT start FROM span) AND ${soldSql('d')}
        GROUP BY 1
      )
      SELECT to_char(g.day, 'YYYY-MM-DD') AS day,
             COALESCE(came.n, 0) AS leads_in,
             COALESCE(won.n, 0) AS sold
      FROM generate_series(
             (now() AT TIME ZONE $1)::date - ($2::int - 1),
             (now() AT TIME ZONE $1)::date,
             interval '1 day'
           ) AS g(day)
      LEFT JOIN came ON came.day = to_char(g.day, 'YYYY-MM-DD')
      LEFT JOIN won ON won.day = to_char(g.day, 'YYYY-MM-DD')
      ORDER BY g.day
    `,
      [timeZone, days]
    ),

    queueByBucket(),

    // Seri's calls that ended in the period, by how they ended. A call Twilio
    // never placed did not reach the lead, and is left out (`seriSummary`); so is
    // a list customer's call, never hers (C05, CALL-LISTS.md rule 2).
    pool.query(`
      SELECT k.script_result, count(*)::int AS n
      FROM calls k
      WHERE k.direction = 'automated' AND k.lead_id IS NOT NULL AND k.script_result IS NOT NULL AND ${CALL_AT('k')} >= ${since}
      GROUP BY k.script_result
    `),
  ]);

  const t = teamRows.rows[0];
  const m = meRows.rows[0];

  const agents = rankAgents(
    agentRows.rows
      // A superadmin is listed only once they have worked a lead in the period:
      // an account that only runs the system would sit at the bottom with zeros.
      .filter((r) => r.role === 'agent' || r.calls_made > 0 || r.talked_to > 0 || r.sold > 0)
      .map((r) => ({ agentId: r.id, name: r.name, sold: r.sold, talkedTo: r.talked_to, callsMade: r.calls_made }))
  );

  return {
    period,
    since: new Date(t.since).toISOString(),
    team: {
      leadsIn: t.leads_in,
      callsMade: t.calls_made,
      talkedTo: t.talked_to,
      sold: t.sold,
      callbacksDue: t.callbacks_due,
      callbacksOverdue: t.callbacks_overdue,
    },
    me: {
      pickedUp: m.picked_up,
      callsMade: m.calls_made,
      talkedTo: m.talked_to,
      sold: m.sold,
      callbacksDue: m.callbacks_due,
      callbacksOverdue: m.callbacks_overdue,
    },
    agents,
    funnel: { leadsIn: t.leads_in, replied: t.replied, finished: t.finished, talkedTo: t.talked, sold: t.funnel_sold },
    myFunnel: { pickedUp: m.picked_up, called: m.called, talkedTo: m.talked, sold: m.funnel_sold },
    days: dayRows.rows.map((r) => ({ day: r.day, leadsIn: r.leads_in, sold: r.sold })),
    queue,
    seri: seriSummary(Object.fromEntries(seriRows.rows.map((r) => [r.script_result, r.n]))),
  };
}
