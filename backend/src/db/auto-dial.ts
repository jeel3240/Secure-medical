/**
 * The robot placing its calls - T20, docs/AUTO-CALLS.md "When a lead is
 * called" and "Traffic": who is called next, how much room there is, and the
 * calls that never reached Twilio. The worker's job is `worker/auto-calls.ts`;
 * each call is placed by `worker/place-auto-call.ts`, as from T12.
 */

import { UNDER_WAY_MINUTES, type DialRoom, type DueCall } from '../core/auto-dial';
import { activityInsertWithCustomerSql, recordActivity } from './activity';
import { automatedCallUsedSql, ON_HOLD_SQL } from './auto-calls';
import { SERI_CALLS_BUCKET_SQL } from './buckets';
import { readCallListsOn, readCallsPerPerson, readHoldMaxSeconds } from './call-script';
import { isNewestConversationSql, sinceConversationSql, workedSinceSql } from './lead-state';
import { withTryLock } from './locks';
import { mayCallSql } from './permissions';
import { pool } from './pool';
import { FREE_SQL } from './presence';


/** Now, as `settings` keeps a time: ISO 8601, UTC. */
const NOW_TEXT = `to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/**
 * The worker starting says whether it places automated calls - T20 review.
 * Kept in `settings.auto_calls_on`. When the worker starts with them on after
 * they were off - or never on - when they were switched on is now
 * (`auto_calls_since`): leads that arrive after it are called first, before
 * those already waiting then (`leadsToCall`). A restart while on changes
 * nothing. The switch-on is recorded - `auto_calls.switched_on`, with the time
 * it replaced - since it overwrites the last one.
 */
export async function recordAutoCallsSwitch(on: boolean): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // One writer at a time, row or no row.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('auto_calls_switch'))`);
    const { rows } = await client.query<{ key: string; value: string }>(
      `SELECT key, value FROM settings WHERE key IN ('auto_calls_on', 'auto_calls_since')`
    );
    const value = (key: string) => rows.find((r) => r.key === key)?.value ?? null;
    if (on && value('auto_calls_on') !== 'true') {
      const { rows: written } = await client.query<{ value: string }>(
        `INSERT INTO settings (key, value) VALUES ('auto_calls_since', ${NOW_TEXT})
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
         RETURNING value`
      );
      await recordActivity(client, {
        action: 'auto_calls.switched_on',
        actorId: null,
        detail: { since: written[0].value, previousSince: value('auto_calls_since') },
      });
    }
    await client.query(
      `INSERT INTO settings (key, value) VALUES ('auto_calls_on', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [on ? 'true' : 'false']
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * When automated calls were last switched on - `settings.auto_calls_since`
 * (`recordAutoCallsSwitch`): leads that arrived after it are called first.
 * Written now if it is missing. A value that is not a time is an error, never
 * a guess - every look fails, and says why, until it is put right.
 */
export async function autoCallsSince(): Promise<Date> {
  await pool.query(`INSERT INTO settings (key, value) VALUES ('auto_calls_since', ${NOW_TEXT}) ON CONFLICT (key) DO NOTHING`);
  const { rows } = await pool.query(`SELECT value FROM settings WHERE key = 'auto_calls_since'`);
  const since = new Date(rows[0].value);
  if (Number.isNaN(since.getTime())) throw new Error(`settings.auto_calls_since is not a time: ${rows[0].value}`);
  return since;
}

/**
 * How long after it was placed a call of the robot's must have been heard of -
 * an end or a verdict - before its silence means Twilio's reports are not
 * reaching us; and how long that silence stops the robot.
 */
export const SILENT_AFTER_MINUTES = 3;
export const SILENT_FOR_MINUTES = 60;

/**
 * How long the robot pauses after Twilio refused one of its calls for our
 * account's reasons, or never confirmed placing it (`not_placed`) - long
 * enough not to try lead after lead into the same refusal, short enough that
 * a brief limit costs little. Then it tries again, one call first.
 */
export const REFUSED_PAUSE_MINUTES = 15;

/**
 * Whether the bucket `b` places automated calls (B34, B53, B54, B58): its calls
 * switched on - the one switch for them, Seri's too since B58 - with a knowledge
 * pack (B36), while she can be reached (`seriOn`, an SQL boolean: her key -
 * `readSeriCallsAnywhere`). Whether OpenAI answers, and the bucket's fallbacks,
 * are `leadsToCall`'s `held` (B41). Everything a call of hers says outside her
 * own words is the bucket's (B50, B53); without a pack she knows nothing of the
 * bucket, so it is not hers to call. Every call is hers since B54, which
 * removed the robot's script.
 */
export function callableBucketSql(seriOn: string): string {
  return `(${seriOn} AND ${SERI_CALLS_BUCKET_SQL})`;
}

/**
 * The flows whose conversations may be called - their bucket's (B34), less the
 * buckets `held` back for Seri (B41: OpenAI down, or that bucket's calls of hers
 * falling back) - read once per look, as a list: a join to flows and buckets for
 * each conversation cost the dialler more in planning than in running
 * (`AUTO-CALLS.md`, "When a lead is called").
 */
const callableFlowsSql = (seriOn: string, held: string) =>
  `ARRAY(SELECT f.id FROM flows f JOIN buckets b ON b.id = f.bucket_id WHERE ${callableBucketSql(seriOn)} AND NOT (b.id = ANY (${held})))`;

/** When the bucket of the conversation `c` last had its calls switched on (B34) - null for never. */
const BUCKET_CALLS_SINCE_SQL = `(SELECT b.calls_since FROM flows f JOIN buckets b ON b.id = f.bucket_id WHERE f.id = c.flow_id)`;

/**
 * Who can take a "yes" now, against the robot's calls still going -
 * `callsToPlace` - and what stops it altogether.
 *
 * - **Per person**: how many calls may go at once for each person free -
 *   `auto_call_calls_per_person`, 5 (T29).
 * - **On hold** counts only a hold younger than the safety stop and two
 *   minutes: no real hold lasts longer, so an older one is a call whose end
 *   never reached us, and must not stop the robot for good (the hold watcher
 *   also ends it from Twilio's record - `api/hold-watch.ts`).
 * - **Silent**: its calls placed between `SILENT_AFTER_MINUTES` and
 *   `SILENT_FOR_MINUTES` ago that have neither ended nor had Twilio's verdict on
 *   who answered - every call has one or the other within a minute and a half,
 *   ringing out included. Twilio's reports are not reaching us - `PUBLIC_URL`
 *   wrong, the api down, or it was switched off without the worker.
 * - **Calls on**: some bucket has its robot calls switched on (B34) - none, and
 *   nothing is placed, by decision rather than by fault.
 * - **Callable**: one of those buckets can be answered - a knowledge pack for
 *   Seri, and she reachable (`seriOn`) - none, and nobody would answer a call.
 *   Each call is held to its own bucket's switch when placed
 *   (`startAutomatedCall`, B34, B58).
 * - **Refused**: a call of its ended `not_placed` in the last
 *   `REFUSED_PAUSE_MINUTES` - Twilio refused it for our account's reasons
 *   (`failAutomatedCall`), or never confirmed it (`closeUnplacedCalls`).
 */
export async function dialRoom(opts: { seriOn: boolean } = { seriOn: false }): Promise<DialRoom> {
  const [holdMaxSeconds, perPerson, listsOn] = await Promise.all([readHoldMaxSeconds(pool), readCallsPerPerson(pool), readCallListsOn(pool)]);
  const { rows } = await pool.query<{
    free: number;
    underway: number;
    on_hold: boolean;
    silent: number;
    calls_on: boolean;
    callable: boolean;
    refused: boolean;
    list_refused: boolean;
    a_list_calling: boolean;
  }>(
    // Under way, on hold and silent count every automated call, list calls included
    // (C05): a list call takes a place in the room and holds it as a lead's does, or
    // the robot would place more than its calls per person free. Under way counts a
    // call to us Seri is on too, while no person has taken it (F18): its "yes" -
    // an agent come free - needs a person as her own calls' do. Refused counts
    // leads' calls only: old numbers are refused more often than new leads', and a
    // list call Twilio refuses must not pause Seri - it pauses list calls (C11).
    `SELECT (SELECT count(*)::int FROM users u WHERE ${FREE_SQL}) AS free,
            (SELECT count(*)::int FROM calls c
             WHERE (c.direction = 'automated' OR (c.direction = 'inbound' AND c.ai_started_at IS NOT NULL))
               AND c.outcome IS NULL AND c.agent_id IS NULL
               AND c.started_at > now() - interval '${UNDER_WAY_MINUTES} minutes') AS underway,
            EXISTS (SELECT 1 FROM calls c WHERE ${ON_HOLD_SQL} AND c.held_at > now() - make_interval(secs => $1)) AS on_hold,
            (SELECT count(*)::int FROM calls c
             WHERE c.direction = 'automated' AND c.twilio_call_sid IS NOT NULL
               AND c.outcome IS NULL AND c.answered_by IS NULL
               AND c.started_at < now() - interval '${SILENT_AFTER_MINUTES} minutes'
               AND c.started_at > now() - interval '${SILENT_FOR_MINUTES} minutes') AS silent,
            EXISTS (SELECT 1 FROM buckets b WHERE b.calls_on) AS calls_on,
            EXISTS (SELECT 1 FROM buckets b WHERE ${callableBucketSql('$2::boolean')}) AS callable,
            EXISTS (SELECT 1 FROM calls c
                    WHERE c.direction = 'automated' AND c.script_result = 'not_placed' AND c.lead_id IS NOT NULL
                      AND c.ended_at > now() - interval '${REFUSED_PAUSE_MINUTES} minutes') AS refused,
            EXISTS (SELECT 1 FROM calls c
                    WHERE c.direction = 'automated' AND c.script_result = 'not_placed' AND c.list_customer_id IS NOT NULL
                      AND c.ended_at > now() - interval '${REFUSED_PAUSE_MINUTES} minutes') AS list_refused,
            EXISTS (SELECT 1 FROM call_lists l WHERE l.state = 'calling') AS a_list_calling`,
    [holdMaxSeconds + 120, opts.seriOn]
  );
  const r = rows[0];
  return {
    free: r.free,
    perPerson,
    underway: r.underway,
    onHold: r.on_hold,
    silent: r.silent,
    callsOn: r.calls_on,
    callable: r.callable,
    refused: r.refused,
    listsCalling: listsOn && r.a_list_calling,
    listRefused: r.list_refused,
  };
}

/**
 * The leads to call now, oldest first - "When a lead is called". Each is
 * called for its newest conversation `c`, the one these rules read, which the
 * call records (B15) - **and the rules are that conversation's** (B17, decision
 * 4: a new bucket counts as a new lead, with its own robot call). A lead is
 * called when:
 *
 * - `c` is still open - not answered, expired or stopped - and its first text
 *   went out at least `waitMinutes` ago (`question_sent_at`);
 * - it has not replied since `c` began - no text from it, and no call from it
 *   either: either is a lead reaching us, and a person's to deal with;
 * - nobody holds it, and nobody has worked it since `c` began
 *   (`workedSinceSql`: a note, a callback, an outcome - Closed among them - an
 *   agent's call or text);
 * - its number is not blocked - the person's, whatever the bucket - and `c` has
 *   not had its robot call - a call Twilio never placed (`not_placed`) is not
 *   one, up to `NOT_PLACED_LIMIT` (`automatedCallUsedSql`);
 * - `c`'s bucket - its flow's - places robot calls: switched on, with Seri on
 *   for it (`callableBucketSql`, B34, B35) - and is not held
 *   back for Seri (`held`, B41).
 *
 * So what happened in an earlier conversation - Closed as sold, a reply, a
 * robot call - never stops a later one's call.
 *
 * Every such lead is called, whenever it arrived - the leads already waiting
 * when automated calls were switched on too (Jeel, 2026-10-29). New leads
 * first - those whose conversation began after `since`, when they were last
 * switched on (`recordAutoCallsSwitch`) - so a new lead's call an hour after its
 * text is not held up by the waiting ones, which fill the room left. New, too,
 * only after its bucket's calls were last switched on (`buckets.calls_since`,
 * the later of the two, B34): a bucket switched on later has its backlog
 * waiting behind the other buckets' new leads, not ahead of them. Within
 * each, fewest calls Twilio never placed for `c` first - so after a pause the
 * robot tries a lead it has not, rather than the same one again - then oldest
 * first, by when the first text went out: a lead whose hour ended outside the
 * calling hours is called at their start, before newer ones; and the waiting
 * lead nearest expiring goes first.
 * `only`, outside production, is the test numbers - the only ones looked at,
 * so a laptop's fake leads are never even tried. `leadId` asks about that one
 * lead alone - again, just before its call (`stillDue`). `now` is a parameter
 * so the live check can stand at any time. Only conversations begun in the last
 * `LOOK_BACK_DAYS` are looked at: one ends long before that (`expiry_days`, 7),
 * so nothing due is missed, and the look stays small.
 *
 * **Read from the open conversations**, not from every lead: each kept when it
 * is its lead's newest (`isNewestConversationSql`) - `newestConversation`'s
 * rule, without finding every lead's newest first. Until B17 the lead's age
 * narrowed the look; the conversation's does now, and only an open one can be
 * due. About 1 ms at 50,000 leads, 5 before (`AUTO-CALLS.md`, "When a lead is
 * called").
 */
export async function leadsToCall(opts: {
  now: Date;
  since: Date;
  waitMinutes: number;
  only: readonly string[] | null;
  limit: number;
  leadId?: number;
  /** Seri can be reached - some bucket's calls on with a pack, and her key: such a bucket may be called. Off when not given. */
  seriOn?: boolean;
  /** Buckets held back for Seri this look, by id (B41, `seriReadiness`) - none of their leads is due. None when not given. */
  held?: readonly number[];
}): Promise<DueCall[]> {
  if (opts.limit <= 0) return [];
  const { rows } = await pool.query<{ id: number; conversation_id: number }>(
    `SELECT l.id, c.id AS conversation_id
     FROM conversations c
     JOIN leads l ON l.id = c.lead_id
     WHERE c.status = 'open'
       AND c.flow_id = ANY (${callableFlowsSql('$7::boolean', '$8::int[]')})
       AND c.created_at > $1::timestamptz - interval '${LOOK_BACK_DAYS} days'
       AND ${isNewestConversationSql('c')}
       AND ($6::int IS NULL OR l.id = $6)
       AND c.question_sent_at <= $1::timestamptz - ($3 || ' minutes')::interval
       AND l.assigned_to IS NULL
       AND NOT ${workedSinceSql('c.created_at')}
       AND NOT EXISTS (SELECT 1 FROM messages m WHERE ${sinceConversationSql('m', 'c')} AND m.direction = 'inbound')
       AND NOT EXISTS (SELECT 1 FROM calls ic WHERE ${sinceConversationSql('ic', 'c')} AND ic.direction = 'inbound')
       AND NOT ${automatedCallUsedSql('c.id')}
       AND ${mayCallSql('l.phone')}
       AND ($4::text[] IS NULL OR l.phone = ANY($4::text[]))
     ORDER BY c.created_at > GREATEST($2::timestamptz, ${BUCKET_CALLS_SINCE_SQL}) DESC,
              (SELECT count(*) FROM calls nc WHERE nc.conversation_id = c.id AND nc.direction = 'automated'
                 AND nc.script_result = 'not_placed'),
              c.question_sent_at, l.id
     LIMIT $5`,
    [opts.now, opts.since, String(opts.waitMinutes), opts.only, opts.limit, opts.leadId ?? null, opts.seriOn ?? false, opts.held ?? []]
  );
  return rows.map((r) => ({ leadId: r.id, conversationId: r.conversation_id }));
}

/** How far back `leadsToCall` looks, by when a conversation began - far longer than one stays open. */
export const LOOK_BACK_DAYS = 30;

/**
 * Whether the lead `leadId` is still due, asked just before its call (T20
 * review): the calls of one look go out one after another, each waiting on
 * Twilio, and meanwhile a lead may reply, ring us, be picked up or worked - or
 * come back for a new bucket, whose conversation is then the one due.
 * The same rules as `leadsToCall`, for that lead alone: its call, with the
 * conversation it is for now, or null when it is no longer due.
 */
export async function stillDue(opts: {
  leadId: number;
  now: Date;
  since: Date;
  waitMinutes: number;
  only: readonly string[] | null;
  seriOn?: boolean;
  held?: readonly number[];
}): Promise<DueCall | null> {
  return (await leadsToCall({ ...opts, limit: 1 }))[0] ?? null;
}

/**
 * Closes the robot's calls whose placing Twilio never confirmed - T12 left the
 * row when Twilio's answer did not come, in case the call went out anyway -
 * once no webhook has named it in `UNDER_WAY_MINUTES`. Most likely it never
 * went out; if it did, our webhooks were not being heard either, so its
 * record says only that: `no_webhook`. Ended as `failed`, `not_placed` - not
 * the lead's call, which comes when Twilio answers again, and the robot
 * pauses meanwhile (`dialRoom`) - with its `call.ended` record, so it is not
 * "under way" for ever; and a webhook that names it after this is not taken
 * for it (`linkAutomatedCall`). Returns how many.
 */
export async function closeUnplacedCalls(): Promise<number> {
  const { rowCount } = await pool.query(
    `WITH closed AS (
       UPDATE calls SET outcome = 'failed', duration_sec = 0, ended_at = now(), script_result = 'not_placed'
       WHERE direction = 'automated' AND twilio_call_sid IS NULL AND ended_at IS NULL
         AND started_at < now() - interval '${UNDER_WAY_MINUTES} minutes'
       RETURNING id, lead_id, list_customer_id
     )
     ${activityInsertWithCustomerSql}
     SELECT NULL::int, 'call.ended', lead_id, NULL::int,
            jsonb_build_object('callId', id, 'direction', 'automated', 'outcome', 'failed', 'reason', 'no_webhook'),
            list_customer_id
     FROM closed`
  );
  return rowCount ?? 0;
}

/** The advisory lock that keeps the robot to one look at a time, whatever runs it. */
const DIAL_LOCK = 'auto_dial';

/**
 * Runs `look` holding the dial lock, or not at all - null - when another worker
 * holds it: two looks at once would each see the same room and the same leads.
 * (The same conversation is never called twice regardless - `startAutomatedCall`
 * locks its lead, and the database allows one automated call per conversation.)
 */
export async function withDialLock<T>(look: () => Promise<T>): Promise<T | null> {
  return withTryLock(DIAL_LOCK, look);
}
