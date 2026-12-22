/**
 * Calls: starting one, and recording how it ended - Phase 4, TWILIO.md.
 *
 * A call is one row in `calls`, keyed by Twilio's CallSid for the agent's
 * browser leg. It is written when Twilio asks our voice webhook how to connect
 * the call, and finished when Twilio reports that the lead's leg ended. Both
 * writes are idempotent, because Twilio retries a webhook that does not answer
 * in time.
 *
 * Every row also makes its lead Working (db/lead-state.ts) and counts as the
 * agent's activity on Admin > Overview; nothing here needs to know that.
 */

import type { PoolClient } from 'pg';
import { log } from '../lib/log';
import { activityInsertWithCustomerSql, recordActivity } from './activity';
import { recordArrival } from './arrivals';
import { leadBucketIdSql } from './buckets';
import { finishMissedCallCallbacks } from './callbacks';
import { takeCallWithLead, type TakeCallResult } from './claims';
import { startConversation } from './flows';
import { pool } from './pool';
import { freePeople } from './presence';
import { lockOrSaveLead } from './take-in';
import type { AnsweredBy, CallOutcome, CallRefusal } from '../core/calls';
import { MAX_RUNG_AT_ONCE } from '../core/call-script';
import { callerCanBeLead, PAY_PER_CALL_SOURCE } from '../core/pay-per-call';

/**
 * An automated call Twilio's verdict took over - T18, AUTO-CALLS.md
 * "Voicemail": the voicemail message left, or a fax hung up on (the only
 * `unanswered` call a fax picked up). Only such a call is saved as
 * `voicemail` for a machine's verdict: one the call ignored - a person Twilio
 * got wrong - stays `answered`. Bare column names, for any query on `calls`.
 */
export const TAKEN_BY_VERDICT_SQL = `(script_result = 'voicemail_left' OR (script_result = 'unanswered' AND answered_by = 'fax'))`;

export type StartCallResult = { ok: true; phone: string } | { ok: false; reason: CallRefusal };

/**
 * Checks the call may be placed and records it, in one transaction.
 *
 * The rules are the ones every other write on a lead follows: the agent must
 * be active and hold the lead (AGENT-WORKSPACE.md, "Rules"), and the number
 * must not be on the do-not-call list - a DNC blocks calls as well as texts
 * (AGENT-WORKSPACE.md, "Blocking a number"). The lead row is locked so a release or a DNC cannot land
 * between the check and the insert.
 *
 * A retry from Twilio carries the same CallSid: the row already exists, the
 * insert does nothing, and the call is connected again rather than refused.
 */
export async function startCall(opts: {
  callSid: string;
  leadId: number;
  agentId: number;
}): Promise<StartCallResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query<{ phone: string; holds: boolean; blocked: boolean }>(
      `SELECT l.phone,
              EXISTS (SELECT 1 FROM users u WHERE u.id = $2 AND u.is_active AND l.assigned_to = u.id) AS holds,
              EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone = l.phone AND d.released_at IS NULL) AS blocked
       FROM leads l
       WHERE l.id = $1
       FOR UPDATE OF l`,
      [opts.leadId, opts.agentId]
    );

    const lead = rows[0];
    const refusal: CallRefusal | null = !lead ? 'not_found' : !lead.holds ? 'not_holder' : lead.blocked ? 'blocked' : null;
    if (refusal) {
      // A refused call leaves no `calls` row, so the log is its only record.
      // Committed, not rolled back: nothing else was written in this
      // transaction. An unknown lead has no row to point at; its id is kept in
      // the detail instead.
      await recordActivity(client, {
        action: 'call.refused',
        actorId: opts.agentId,
        leadId: lead ? opts.leadId : null,
        detail: { reason: refusal, callSid: opts.callSid, ...(lead ? {} : { leadId: opts.leadId }) },
      });
      await client.query('COMMIT');
      return { ok: false, reason: refusal };
    }

    const inserted = await client.query(
      `INSERT INTO calls (lead_id, agent_id, twilio_call_sid, started_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (twilio_call_sid) DO NOTHING
       RETURNING id`,
      [opts.leadId, opts.agentId, opts.callSid]
    );
    // Only the first request starts the call; a retry from Twilio records nothing more.
    if (inserted.rowCount === 1) {
      await recordActivity(client, {
        action: 'call.started',
        actorId: opts.agentId,
        leadId: opts.leadId,
        detail: { callId: inserted.rows[0].id, callSid: opts.callSid },
      });
      // Calling the lead is returning their missed call, whoever's callback it was.
      await finishMissedCallCallbacks(client, opts.leadId, opts.agentId, 'called_back');
    }

    await client.query('COMMIT');
    return { ok: true, phone: lead.phone };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export interface FinishedCall {
  /** False when no unfinished call has that CallSid - another app's call, or a repeat report. */
  recorded: boolean;
  /** The lead whose incoming call this report turned into a missed call. Null otherwise. */
  missedLeadId: number | null;
}

/**
 * Records how the call ended. Only the first report counts: a retried or late
 * callback cannot overwrite an outcome already saved.
 *
 * An incoming call that was not answered is saved as `missed`, whatever Twilio
 * called it - no answer, declined, the agent not signed in, the lead hanging
 * up first. `missedLeadId` tells the caller that this report is the one that
 * made it a missed call, so the lead is texted once and only once.
 *
 * **A missed call becomes a callback for the agent it rang** - Jeel,
 * 2026-10-01 - due now, so it is at the top of their My Callbacks. The queue's
 * Missed call tag says a lead needs calling; this says whose job it is. Not
 * booked when the lead already has one open (three missed calls are one call
 * to return), when the agent has since been deactivated, or when the number
 * is on the do-not-call list, which a call back would be refused for anyway.
 *
 * **And an incoming call that is answered finishes that callback**: the lead
 * rang again and got through, so there is nothing left to return.
 *
 * All of it is one statement, so the call, its callback and their records
 * are written together or not at all.
 */
export async function finishCall(opts: {
  callSid: string;
  outcome: CallOutcome;
  durationSec: number;
}): Promise<FinishedCall> {
  // Twilio reported it, so there is no actor; the agent on the call is the
  // subject. A list customer's call (C02) has no lead - and, never inbound, is
  // never `missed`, so it books no callback and sends no text.
  const { rows } = await pool.query<{ lead_id: number | null; missed: boolean }>(
    `WITH ended AS (
       UPDATE calls
       SET outcome = CASE
             WHEN direction = 'inbound' AND $2 <> 'answered' THEN 'missed'
             -- Picked up, but by a machine: the verdict got here first. An
             -- automated call only when the verdict took it over (T18).
             WHEN $2 = 'answered' AND answered_by IN ('machine', 'fax')
                  AND (direction <> 'automated' OR ${TAKEN_BY_VERDICT_SQL}) THEN 'voicemail'
             ELSE $2
           END,
           duration_sec = $3,
           ended_at = now()
       WHERE twilio_call_sid = $1 AND ended_at IS NULL
       RETURNING id, lead_id, list_customer_id, agent_id, direction, outcome
     ),
     booked AS (
       INSERT INTO callbacks (lead_id, agent_id, scheduled_at, reason)
       SELECT e.lead_id, e.agent_id, now(), 'missed_call'
       FROM ended e
       JOIN leads l ON l.id = e.lead_id
       JOIN users u ON u.id = e.agent_id AND u.is_active
       WHERE e.outcome = 'missed'
         AND NOT EXISTS (
           SELECT 1 FROM callbacks cb
           WHERE cb.lead_id = e.lead_id AND cb.done_at IS NULL AND cb.reason = 'missed_call'
         )
         AND NOT EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone = l.phone AND d.released_at IS NULL)
       RETURNING id, lead_id, agent_id, scheduled_at
     ),
     returned AS (
       UPDATE callbacks cb SET done_at = now()
       FROM ended e
       WHERE e.direction = 'inbound' AND e.outcome = 'answered'
         AND cb.lead_id = e.lead_id AND cb.done_at IS NULL AND cb.reason = 'missed_call'
       RETURNING cb.id, cb.lead_id, cb.agent_id, cb.scheduled_at, e.agent_id AS answered_by
     ),
     logged AS (
       ${activityInsertWithCustomerSql}
       SELECT NULL::int, CASE WHEN outcome = 'missed' THEN 'call.missed' ELSE 'call.ended' END, lead_id, agent_id,
              jsonb_build_object('callId', id, 'callSid', $1::text, 'direction', direction,
                                 'outcome', outcome, 'durationSec', $3::int),
              list_customer_id
       FROM ended
       UNION ALL
       SELECT NULL::int, 'callback.booked', lead_id, agent_id,
              jsonb_build_object('callbackId', id, 'scheduledAt', scheduled_at, 'because', 'missed_call'), NULL::int
       FROM booked
       UNION ALL
       SELECT answered_by, 'callback.done', lead_id, agent_id,
              jsonb_build_object('callbackId', id, 'scheduledAt', scheduled_at, 'because', 'answered'), NULL::int
       FROM returned
     )
     SELECT lead_id, outcome = 'missed' AS missed FROM ended`,
    [opts.callSid, opts.outcome, opts.durationSec]
  );
  const ended = rows[0];
  return { recorded: Boolean(ended), missedLeadId: ended?.missed ? ended.lead_id : null };
}

/**
 * Records who picked up a call we placed - a person or a machine - and, when it
 * was a machine, saves an agent's call as `voicemail` rather than `answered`.
 * An agent's call or an automated one (T4); an automated call is `voicemail`
 * only when the verdict took it over (T18, `TAKEN_BY_VERDICT_SQL`), which
 * `finishCall` reads at its end - a verdict after the end is never acted on.
 *
 * The verdict and the end of the call arrive in either order: detection takes
 * a few seconds, and a short call can be over before it reports. So this
 * corrects an agent's `answered` call that has already ended, and `finishCall`
 * reads the verdict for one that has not. Only the first verdict counts.
 *
 * Changing `answered` to `voicemail` overwrites what the row said, so the
 * record keeps both - docs/AUDIT.md. One statement: the row and its record
 * are written together.
 */
export async function recordAnsweredBy(opts: { callSid: string; answeredBy: AnsweredBy }): Promise<boolean> {
  const { rowCount } = await pool.query(
    `WITH prev AS (
       SELECT id, outcome, direction FROM calls
       WHERE twilio_call_sid = $1 AND direction IN ('outbound', 'automated') AND answered_by IS NULL
       FOR UPDATE
     ),
     verdict AS (
       UPDATE calls c
       SET answered_by = $2,
           outcome = CASE
             WHEN prev.outcome = 'answered' AND $2 IN ('machine', 'fax') AND prev.direction = 'outbound' THEN 'voicemail'
             ELSE c.outcome
           END
       FROM prev
       WHERE c.id = prev.id
       RETURNING c.id, c.lead_id, c.list_customer_id, c.agent_id, c.outcome, prev.outcome AS outcome_was
     ),
     logged AS (
       ${activityInsertWithCustomerSql}
       SELECT NULL::int, 'call.answered_by', lead_id, agent_id,
              jsonb_strip_nulls(jsonb_build_object(
                'callId', id, 'callSid', $1::text, 'answeredBy', $2::text,
                'outcome', outcome,
                'outcomeWas', CASE WHEN outcome IS DISTINCT FROM outcome_was THEN outcome_was END
              )),
              list_customer_id
       FROM verdict
     )
     SELECT 1 FROM verdict`,
    [opts.callSid, opts.answeredBy]
  );
  return rowCount === 1;
}

export type IncomingCall =
  /** Ring this agent's browser. */
  | { kind: 'ring'; agentId: number; lead: { id: number; name: string; phone: string } }
  /**
   * Ring everyone free together - a lead nobody holds or has called (T19,
   * with automated calls on). The call is nobody's until one of them takes it
   * (`takeIncomingCall`).
   */
  | { kind: 'group'; agentIds: number[]; lead: { id: number; name: string; phone: string } }
  /**
   * A lead we hold, but no agent to ring. Already saved as missed. `firstReport`
   * is false on a retried webhook, so the lead is not texted twice.
   */
  | { kind: 'missed'; leadId: number; firstReport: boolean }
  /** Nobody we know. Nothing to ring and no lead to record it against. */
  | { kind: 'unknown' };

/**
 * A lead is calling our number: decides whose browser rings, and records the
 * call - Jeel, 2026-10-01.
 *
 * **Whose.** The agent holding the lead; failing that, the agent who last
 * called them, since theirs is the call being returned. Only an active agent
 * counts, switch or not. With neither, and `ringFree` - automated calls on
 * (T19, AUTO-CALL-TRANSFER.md "A lead calling back") - everyone free rings together
 * (`FREE_SQL`, at most ten): a lead returning the robot's voicemail has no
 * agent yet. With nobody to ring, the call is saved as missed straight away,
 * so the lead is texted and shows in the queue.
 *
 * A number we hold no lead for is `unknown`. `calls` needs a lead, so that call
 * is kept only in the activity log, by its phone number.
 *
 * **A pay-per-call number** (E01, PAY-PER-CALL.md): `payPerCallKey` is the key of
 * the bucket whose number was dialled. Its record names the bucket; a key with no
 * bucket is logged and treated as the main number. A caller we hold no lead for
 * is made one there (E04) - the lead, a `called_in` conversation and its arrival
 * - and goes on as a lead nobody owns: everyone free, or missed at once. A caller
 * who hides their number stays unknown (`callerCanBeLead`).
 *
 * Idempotent like `startCall`: a retried webhook finds the row and keeps what
 * was decided the first time - see below.
 */
export async function startIncomingCall(opts: {
  callSid: string;
  fromPhone: string;
  ringFree?: boolean;
  /** The bucket key of the pay-per-call number dialled, if it was one (E01). */
  payPerCallKey?: string;
}): Promise<IncomingCall> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const payPerCall = opts.payPerCallKey ? await payPerCallBucket(client, opts.payPerCallKey, opts.callSid) : null;
    // What the call's record says of the number dialled - nothing for the main number.
    const dialled = payPerCall ? { payPerCall: payPerCall.key } : {};

    const findLead = () => client.query<{
      id: number;
      first_name: string | null;
      last_name: string | null;
      phone: string;
      agent_id: number | null;
    }>(
      `SELECT l.id, l.first_name, l.last_name, l.phone,
              COALESCE(
                (SELECT u.id FROM users u WHERE u.id = l.assigned_to AND u.is_active),
                (SELECT c.agent_id FROM calls c
                 JOIN users u ON u.id = c.agent_id AND u.is_active
                 -- An automated call counts once a person took it (T4).
                 WHERE c.lead_id = l.id AND c.direction IN ('outbound', 'automated')
                 ORDER BY c.id DESC LIMIT 1)
              ) AS agent_id
       FROM leads l
       WHERE l.phone = $1
       FOR UPDATE OF l`,
      [opts.fromPhone]
    );
    let lead = (await findLead()).rows[0];

    // E04: a stranger on a pay-per-call number is made a lead in its bucket, in
    // this transaction - never texted the questions (a `called_in` conversation),
    // its arrival moved at once. Another take of the same phone a moment ago - the
    // poller's, or a second call - is waited for, and theirs is the lead.
    let newLead = false;
    if (!lead && payPerCall && callerCanBeLead(opts.fromPhone)) {
      const saved = await lockOrSaveLead(client, { phone: opts.fromPhone, firstName: null, lastName: null, email: null });
      if (saved.newPerson) {
        const conversationId = await startConversation(client, saved.leadId, 'called_in', payPerCall.id);
        await recordArrival(client, {
          leadId: saved.leadId,
          bucketId: payPerCall.id,
          eztAddedAt: null,
          source: PAY_PER_CALL_SOURCE,
          result: 'started',
          conversationId,
          moved: true,
        });
        newLead = true;
      }
      lead = (await findLead()).rows[0];
    }

    if (!lead) {
      await recordActivity(client, {
        action: 'call.incoming',
        actorId: null,
        detail: { callSid: opts.callSid, phone: opts.fromPhone, known: false, ...dialled },
      });
      await client.query('COMMIT');
      return { kind: 'unknown' };
    }
    const who = { id: lead.id, name: [lead.first_name, lead.last_name].filter(Boolean).join(' '), phone: lead.phone };
    // The same free people a transfer rings, the first ten by account (review Q4).
    const everyoneFree = async () => (await freePeople(client)).slice(0, MAX_RUNG_AT_ONCE);

    // Twilio asking again about the same call: what was decided the first
    // time holds - a call that is over stays over, one agent's ring rings them
    // again, and a ring to everyone free rings whoever is free now. Nobody
    // free now, that call is missed at once, and only then texted.
    const { rows: before } = await client.query<{ id: number; agent_id: number | null; ended: boolean }>(
      `SELECT id, agent_id, ended_at IS NOT NULL AS ended FROM calls WHERE twilio_call_sid = $1 AND direction = 'inbound'`,
      [opts.callSid]
    );
    if (before[0]) {
      const call = before[0];
      let again: IncomingCall;
      if (call.ended) again = { kind: 'missed', leadId: lead.id, firstReport: false };
      else if (call.agent_id !== null) again = { kind: 'ring', agentId: call.agent_id, lead: who };
      else {
        const free = await everyoneFree();
        if (free.length > 0) again = { kind: 'group', agentIds: free, lead: who };
        else {
          await client.query(`UPDATE calls SET outcome = 'missed', duration_sec = 0, ended_at = now() WHERE id = $1`, [call.id]);
          await recordActivity(client, {
            action: 'call.missed',
            actorId: null,
            leadId: lead.id,
            detail: { callId: call.id, callSid: opts.callSid, because: 'no_agent' },
          });
          again = { kind: 'missed', leadId: lead.id, firstReport: true };
        }
      }
      await client.query('COMMIT');
      return again;
    }

    // Nobody's own: everyone free, when automated calls are on (T19).
    const free = lead.agent_id === null && opts.ringFree ? await everyoneFree() : [];

    // With nobody to ring it is over before it starts: saved as missed now.
    const nobody = lead.agent_id === null && free.length === 0;
    const inserted = await client.query(
      `INSERT INTO calls (lead_id, agent_id, twilio_call_sid, started_at, direction, outcome, duration_sec, ended_at)
       VALUES ($1, $2, $3, now(), 'inbound',
               CASE WHEN $4::boolean THEN 'missed' END,
               CASE WHEN $4::boolean THEN 0 END,
               CASE WHEN $4::boolean THEN now() END)
       ON CONFLICT (twilio_call_sid) DO NOTHING
       RETURNING id`,
      [lead.id, lead.agent_id, opts.callSid, nobody]
    );
    if (inserted.rowCount === 1) {
      await recordActivity(client, {
        action: nobody ? 'call.missed' : 'call.incoming',
        actorId: null,
        leadId: lead.id,
        subjectUserId: lead.agent_id,
        detail: {
          callId: inserted.rows[0].id,
          callSid: opts.callSid,
          ...(nobody ? { because: 'no_agent' } : {}),
          ...(free.length > 0 ? { ring: 'group', rung: free.length } : {}),
          ...dialled,
          ...(newLead ? { newLead: true } : {}),
        },
      });
    }

    await client.query('COMMIT');

    if (nobody) {
      return { kind: 'missed', leadId: lead.id, firstReport: inserted.rowCount === 1 };
    }
    if (lead.agent_id === null) return { kind: 'group', agentIds: free, lead: who };
    return { kind: 'ring', agentId: lead.agent_id, lead: who };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * The bucket a pay-per-call number belongs to, by its key - or null, logged, when
 * `TWILIO_PAY_PER_CALL_NUMBERS` names a key no bucket has: the call is then
 * treated as one to the main number, never refused (E01).
 */
async function payPerCallBucket(q: PoolClient, key: string, callSid: string): Promise<{ id: number; key: string } | null> {
  const { rows } = await q.query<{ id: number }>(`SELECT id FROM buckets WHERE key = $1`, [key]);
  if (rows[0]) return { id: rows[0].id, key };
  log.error('call.pay_per_call_unknown_bucket', { callSid, bucket: key });
  return null;
}

export type TakeIncomingResult = TakeCallResult;

/**
 * Calls Twilio placed that are still open `olderThanMinutes` after they
 * started - any direction, a list customer's too (C05): their end never reached us, or they are still
 * going (`api/left-open.ts`, review H4). The oldest first, a look's worth.
 */
export async function callsLeftOpen(olderThanMinutes: number): Promise<{ callId: number; callSid: string }[]> {
  const { rows } = await pool.query<{ callId: number; callSid: string }>(
    `SELECT id AS "callId", twilio_call_sid AS "callSid" FROM calls
     WHERE twilio_call_sid IS NOT NULL AND ended_at IS NULL
       AND started_at < now() - make_interval(mins => $1)
     ORDER BY id
     LIMIT 50`,
    [olderThanMinutes]
  );
  return rows;
}

/**
 * The line a lead hears when nobody answered their call: their bucket's
 * (`buckets.missed_call_speech`, B33) - the lead's newest conversation's. The
 * lead is `leadId`, or the lead of the call `callSid` when not known. Null for no
 * lead - a number we hold no lead for leaves no call row - or a lead with no
 * conversation: the caller hears the neutral line (`NEUTRAL_MISSED_CALL_SPEECH`).
 */
export async function missedCallSpeech(who: { leadId?: number | null; callSid?: string }): Promise<string | null> {
  const { rows } = await pool.query<{ speech: string }>(
    `SELECT b.missed_call_speech AS speech FROM buckets b
     WHERE b.id = ${leadBucketIdSql('COALESCE($1::int, (SELECT k.lead_id FROM calls k WHERE k.twilio_call_sid = $2 LIMIT 1))')}`,
    [who.leadId ?? null, who.callSid ?? null]
  );
  return rows[0]?.speech ?? null;
}

/**
 * Who took a lead's call - null when nobody did. Twilio reports a ring to
 * everyone free `completed` when someone accepted, even if that accept was
 * refused (`takeIncomingCall`) and their leg hung up (review H9, 2026-11-22).
 */
export async function incomingTakenBy(callSid: string): Promise<number | null> {
  const { rows } = await pool.query<{ agent_id: number | null }>(`SELECT agent_id FROM calls WHERE twilio_call_sid = $1`, [callSid]);
  return rows[0]?.agent_id ?? null;
}

/**
 * A person accepted a lead's call that rang everyone free (T19): the call
 * becomes theirs - `agent_id`, so they are on a call - with its `call.taken`
 * record, and so does the lead, taken over from anyone who held it, with its
 * `lead.picked_up` (`via: 'call_back'`) - in one transaction, as a transfer
 * taken (`takeTransfer`). Their browser picks the lead up too as it accepts,
 * and that can get here first; but in two accepts at once it can be the
 * other person's, so the lead follows the call. The first to accept only:
 * Twilio connects one person, and a second request - someone else's, or an
 * account deactivated meanwhile - is refused, and that leg is hung up. The
 * same person again changes nothing. `callSid` is the lead's call - our row's.
 */
export async function takeIncomingCall(callSid: string, agentId: number): Promise<TakeIncomingResult> {
  return takeCallWithLead(
    agentId,
    'call_back',
    async (client) => {
      const { rows } = await client.query<{ id: number; lead_id: number; agent_id: number | null; assigned_to: number | null }>(
        `SELECT c.id, c.lead_id, c.agent_id, l.assigned_to
         FROM calls c JOIN leads l ON l.id = c.lead_id
         WHERE c.twilio_call_sid = $1 AND c.direction = 'inbound' AND c.ended_at IS NULL
         FOR UPDATE OF c, l`,
        [callSid]
      );
      const call = rows[0];
      return call ? { id: call.id, leadId: call.lead_id, agentId: call.agent_id, assignedTo: call.assigned_to } : null;
    },
    async (client, call, { firstTime, tookOverFrom }) => {
      if (!firstTime) return;
      await client.query(`UPDATE calls SET agent_id = $2 WHERE id = $1`, [call.id, agentId]);
      await recordActivity(client, {
        action: 'call.taken',
        actorId: agentId,
        leadId: call.leadId,
        detail: { callId: call.id, callSid, ...(tookOverFrom === null ? {} : { tookOverFrom }) },
      });
    }
  );
}
