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
import { activityInsertWithCustomerSql, recordActivity } from './activity';
import { recordArrival } from './arrivals';
import { callBucketIdSql, leadBucketIdSql } from './buckets';
import { finishListCustomerCallbacks, finishMissedCallCallbacks } from './callbacks';
import { takeCallWithLead, type TakeCallResult } from './claims';
import { startConversation } from './flows';
import { pool } from './pool';
import { freePeople } from './presence';
import { lockOrSaveLead } from './take-in';
import type { AnsweredBy, CallOutcome, CallRefusal } from '../core/calls';
import { MAX_RUNG_AT_ONCE } from '../core/call-script';
import { readPhone } from '../core/call-list-file';
import { callerCanBeLead, CALLED_IN_SOURCE } from '../core/new-caller';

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
  /** The lead whose incoming call this report turned into a missed call, to text. Null otherwise - and for a call Seri could take (F18). */
  missedLeadId: number | null;
  /**
   * The outcome saved - `missed` for a call to us no person took, `voicemail` for a
   * machine - which is not always what Twilio reported (F35); null when nothing was
   * saved: a repeat report, or another app's call.
   */
  outcome: CallOutcome | null;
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
 * **A call Seri could take** (`seri_ready_at`, F18, docs/MISSED-CALLS.md) is
 * saved `missed` like any call to us no person took, but sends no text and books
 * no missed-call callback: she talked to them, and booked their time herself -
 * or they hung up before she answered, and get her call the next day (F25).
 * `seriPassed`: a ring run out with the caller there, and Seri unable after all
 * (F20) - today's end, the text and the callback. `keepOpenForSeri`: the rung
 * agent's own leg reporting a ring not taken (`/status`) leaves such a call open -
 * its end is `/incoming/after`'s, which may hand it to her (F20).
 *
 * All of it is one statement, so the call, its callback and their records
 * are written together or not at all.
 */
export async function finishCall(opts: {
  callSid: string;
  outcome: CallOutcome;
  durationSec: number;
  keepOpenForSeri?: boolean;
  seriPassed?: boolean;
}): Promise<FinishedCall> {
  // Twilio reported it, so there is no actor; the agent on the call is the
  // subject. A list customer's call (C02) has no lead, so it books no callback
  // and sends no text - their call back missed (E09) included.
  const { rows } = await pool.query<{ lead_id: number | null; missed: boolean; outcome: CallOutcome }>(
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
         AND NOT ($4::boolean AND direction = 'inbound' AND seri_ready_at IS NOT NULL AND $2 <> 'answered')
       RETURNING id, lead_id, list_customer_id, agent_id, direction, outcome, seri_ready_at IS NOT NULL AND NOT $5::boolean AS seri
     ),
     booked AS (
       INSERT INTO callbacks (lead_id, agent_id, scheduled_at, reason)
       SELECT e.lead_id, e.agent_id, now(), 'missed_call'
       FROM ended e
       JOIN leads l ON l.id = e.lead_id
       JOIN users u ON u.id = e.agent_id AND u.is_active
       WHERE e.outcome = 'missed' AND NOT e.seri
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
     SELECT lead_id, outcome = 'missed' AND NOT seri AS missed, outcome FROM ended`,
    [opts.callSid, opts.outcome, opts.durationSec, opts.keepOpenForSeri === true, opts.seriPassed === true]
  );
  const ended = rows[0];
  return { recorded: Boolean(ended), missedLeadId: ended?.missed ? ended.lead_id : null, outcome: ended?.outcome ?? null };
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
  /**
   * A call-list customer calling back (E09): everyone free rings. The call is
   * theirs - a `calls` row naming the customer - never a lead's; the first to
   * accept takes it (`takeIncomingCall`).
   */
  | { kind: 'list'; agentIds: number[]; callId: number; customer: { id: number; firstName: string | null; listName: string } }
  /** A call-list customer calling back with nobody to ring: saved as missed. Never texted - a list customer gets no text but the form's. */
  | { kind: 'list_missed'; listCustomerId: number }
  /**
   * Nobody to ring, and Seri can take it (F19, docs/MISSED-CALLS.md): the call left
   * open, marked hers (`seri_ready_at`) - a lead's, a new caller's, or a list
   * customer's - for `/incoming` to hand her. Its end is hers (`/incoming/seri-after`, F18).
   */
  | { kind: 'seri'; callId: number; leadId: number | null; listCustomerId: number | null }
  /** Nobody we know. Nothing to ring and no lead to record it against. */
  | { kind: 'unknown' };

/**
 * A lead is calling our number: decides whose browser rings, and records the
 * call - Jeel, 2026-10-01.
 *
 * **Whose.** The agent holding the lead; failing that, the agent who last
 * called them, since theirs is the call being returned. Only an active agent
 * counts - and, with automated calls on, only while their "Taking calls" switch
 * is on (F06): switched off, they are not rung alone; the call rings everyone
 * free, and whoever accepts takes the lead from them. With neither, and
 * `ringFree` - automated calls on
 * (T19, AUTO-CALL-TRANSFER.md "A lead calling back") - everyone free rings together
 * (`FREE_SQL`, at most ten): a lead returning the robot's voicemail has no
 * agent yet. With nobody to ring, the call is saved as missed straight away,
 * so the lead is texted and shows in the queue.
 *
 * **Nobody to ring, Seri answers** (F19, docs/MISSED-CALLS.md) when she can take a
 * call for its bucket now - `seriCanTake`, asked in this transaction: automated
 * calls on, the bucket's calls on with a pack, her health. The bucket is the lead's
 * newest conversation's (a new caller's, the first bucket's, made just now); a list
 * customer's, their list's. The call is left open, `seri_ready_at` set - `seri`;
 * she cannot, or the lead has no bucket: missed at once, as before.
 *
 * A number we hold no lead for is `unknown`. `calls` needs a lead, so that call
 * is kept only in the activity log, by its phone number.
 *
 * **A caller who is no one we know is made a lead** (E04, E08; PAY-PER-CALL.md):
 * not a lead, not a call-list customer, and a number we could call back
 * (`callerCanBeLead`). In the first bucket - antibiotics, the only one there is -
 * in this transaction: the lead, a `called_in` conversation and its arrival.
 * Then on as a lead nobody owns: everyone free, or missed at once.
 *
 * **A call-list customer calling back** (E09) rings everyone free as theirs - the
 * newest list's, if their number is in several (`listCustomerCalling`) - and
 * stays a list customer. A hidden number is `unknown`.
 *
 * Idempotent like `startCall`: a retried webhook finds the row and keeps what
 * was decided the first time - see below.
 */
export async function startIncomingCall(opts: {
  callSid: string;
  fromPhone: string;
  ringFree?: boolean;
  /** Whether Seri can take a call for a bucket now (F11) - absent: never. */
  seriCanTake?: (q: PoolClient, bucketId: number) => Promise<boolean>;
}): Promise<IncomingCall> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const seriTakes = async (bucketId: number | null): Promise<boolean> =>
      bucketId !== null && opts.seriCanTake !== undefined && (await opts.seriCanTake(client, bucketId));

    const findLead = () => client.query<{
      id: number;
      first_name: string | null;
      last_name: string | null;
      phone: string;
      agent_id: number | null;
      owner_off: number | null;
    }>(
      `SELECT l.id, l.first_name, l.last_name, l.phone,
              -- With automated calls on, their own agent rings alone only while
              -- taking calls (F06): switched off, the call rings everyone free,
              -- and the record says whose switch was off. With them off there
              -- is no switch to look at, and their own agent rings as before.
              CASE WHEN NOT $2::boolean OR own.taking_calls THEN own.id END AS agent_id,
              CASE WHEN $2::boolean AND NOT own.taking_calls THEN own.id END AS owner_off
       FROM leads l
       LEFT JOIN users own ON own.id = COALESCE(
                (SELECT u.id FROM users u WHERE u.id = l.assigned_to AND u.is_active),
                (SELECT c.agent_id FROM calls c
                 JOIN users u ON u.id = c.agent_id AND u.is_active
                 -- An automated call counts once a person took it (T4).
                 WHERE c.lead_id = l.id AND c.direction IN ('outbound', 'automated')
                 ORDER BY c.id DESC LIMIT 1)
              )
       WHERE l.phone = $1
       FOR UPDATE OF l`,
      [opts.fromPhone, opts.ringFree === true]
    );
    let lead = (await findLead()).rows[0];

    // E04, E08: someone we do not know is made a lead, in this transaction -
    // never texted the questions (a `called_in` conversation), its arrival moved
    // at once. Another take of the same phone a moment ago - the poller's, or a
    // second call - is waited for, and theirs is the lead.
    let newLead = false;
    const newCaller = !lead && callerCanBeLead(opts.fromPhone) ? await newCallerBucket(client, opts.fromPhone) : null;
    if (newCaller) {
      const saved = await lockOrSaveLead(client, { phone: opts.fromPhone, firstName: null, lastName: null, email: null });
      if (saved.newPerson) {
        const conversationId = await startConversation(client, saved.leadId, 'called_in', newCaller);
        await recordArrival(client, {
          leadId: saved.leadId,
          bucketId: newCaller,
          eztAddedAt: null,
          source: CALLED_IN_SOURCE,
          result: 'started',
          conversationId,
          moved: true,
        });
        newLead = true;
      }
      lead = (await findLead()).rows[0];
    }

    if (!lead) {
      const customer = await listCustomerCalling(client, opts.fromPhone);
      if (customer) {
        const listCall = await startListCallBack(client, customer, { ...opts, seriTakes });
        await client.query('COMMIT');
        return listCall;
      }
      // Nobody we know and a number we cannot call back - a hidden one (F24): Seri,
      // when she can take a call for the first bucket - the call written naming
      // nobody, hers; she asks for the number. Otherwise kept in the log alone.
      const firstBucket: number | null = (await client.query(`SELECT id FROM buckets ORDER BY id LIMIT 1`)).rows[0]?.id ?? null;
      const { rows: before } = await client.query<{ id: number; ended: boolean }>(
        `SELECT id, ended_at IS NOT NULL AS ended FROM calls WHERE twilio_call_sid = $1 AND direction = 'inbound'`,
        [opts.callSid]
      );
      if (before[0]) {
        // Twilio asking again: hers still, unless it is over.
        await client.query('COMMIT');
        return before[0].ended ? { kind: 'unknown' } : { kind: 'seri', callId: before[0].id, leadId: null, listCustomerId: null };
      }
      if (await seriTakes(firstBucket)) {
        const { rows } = await client.query<{ id: number }>(
          `INSERT INTO calls (twilio_call_sid, started_at, direction, seri_ready_at) VALUES ($1, now(), 'inbound', now()) RETURNING id`,
          [opts.callSid]
        );
        await recordActivity(client, {
          action: 'call.incoming',
          actorId: null,
          detail: { callId: rows[0].id, callSid: opts.callSid, phone: opts.fromPhone, known: false, to: 'seri' },
        });
        await client.query('COMMIT');
        return { kind: 'seri', callId: rows[0].id, leadId: null, listCustomerId: null };
      }
      await recordActivity(client, {
        action: 'call.incoming',
        actorId: null,
        detail: { callSid: opts.callSid, phone: opts.fromPhone, known: false },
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
    const { rows: before } = await client.query<{ id: number; agent_id: number | null; ended: boolean; seri: boolean }>(
      `SELECT id, agent_id, ended_at IS NOT NULL AS ended, seri_ready_at IS NOT NULL AS seri
       FROM calls WHERE twilio_call_sid = $1 AND direction = 'inbound'`,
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
        // Nobody free still, and hers the first time (F19): hers again.
        else if (call.seri) again = { kind: 'seri', callId: call.id, leadId: lead.id, listCustomerId: null };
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

    // Whether Seri could take it, for the lead's bucket: marked so as it comes in
    // (F19, F20). With nobody to ring it is hers now - left open; she cannot, and
    // it is over before it starts, saved as missed now. Rung, it is hers if the
    // ring runs out with nobody (`handToSeriAfterRing`).
    const nobody = lead.agent_id === null && free.length === 0;
    const seriReady = await seriTakes((await client.query(`SELECT ${leadBucketIdSql('$1::int')} AS id`, [lead.id])).rows[0].id);
    const toSeri = nobody && seriReady;
    const missedNow = nobody && !toSeri;
    const inserted = await client.query(
      `INSERT INTO calls (lead_id, agent_id, twilio_call_sid, started_at, direction, outcome, duration_sec, ended_at, seri_ready_at)
       VALUES ($1, $2, $3, now(), 'inbound',
               CASE WHEN $4::boolean THEN 'missed' END,
               CASE WHEN $4::boolean THEN 0 END,
               CASE WHEN $4::boolean THEN now() END,
               CASE WHEN $5::boolean THEN now() END)
       ON CONFLICT (twilio_call_sid) DO NOTHING
       RETURNING id`,
      [lead.id, lead.agent_id, opts.callSid, missedNow, seriReady]
    );
    if (inserted.rowCount === 1) {
      await recordActivity(client, {
        action: missedNow ? 'call.missed' : 'call.incoming',
        actorId: null,
        leadId: lead.id,
        subjectUserId: lead.agent_id,
        detail: {
          callId: inserted.rows[0].id,
          callSid: opts.callSid,
          ...(missedNow ? { because: 'no_agent' } : {}),
          ...(toSeri ? { to: 'seri' } : {}),
          ...(seriReady && !nobody ? { seriReady: true } : {}),
          ...(free.length > 0 ? { ring: 'group', rung: free.length } : {}),
          ...(lead.owner_off !== null ? { ownerOff: lead.owner_off } : {}),
          ...(newLead ? { newLead: true } : {}),
        },
      });
    }

    await client.query('COMMIT');

    if (toSeri) {
      // Another request for the same call a moment ago wrote it: its row.
      const callId: number =
        inserted.rows[0]?.id ??
        (await pool.query(`SELECT id FROM calls WHERE twilio_call_sid = $1 AND direction = 'inbound'`, [opts.callSid])).rows[0].id;
      return { kind: 'seri', callId, leadId: lead.id, listCustomerId: null };
    }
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
 * A call to us that names nobody - a hidden number - and the number Seri read back
 * and they confirmed (F24, docs/PAY-PER-CALL.md, "Who is calling"). In the caller's
 * transaction (`saveHeard`): a US number we could call back (`readPhone`,
 * `callerCanBeLead`) names the call's caller - a lead with that number; else a
 * list customer's, the newest list's, when no call of theirs is under way; else a
 * lead made with it, as a new caller is (`lockOrSaveLead`, a `called_in`
 * conversation in the first bucket and its arrival - a call permission, no text,
 * F01) - and `call.caller_named` records it. Null for any other number, or a call
 * that names someone already: the number stays in what she heard alone.
 */
export async function nameHiddenCaller(
  q: PoolClient,
  callId: number,
  number: string
): Promise<'lead' | 'new_lead' | 'list_customer' | null> {
  const phone = readPhone(number);
  if (phone === null || !callerCanBeLead(phone)) return null;
  const { rows: calls } = await q.query(
    `SELECT id FROM calls
     WHERE id = $1 AND direction = 'inbound' AND lead_id IS NULL AND list_customer_id IS NULL AND seri_ready_at IS NOT NULL
     FOR UPDATE`,
    [callId]
  );
  if (!calls[0]) return null;
  let leadId: number | null = (await q.query(`SELECT id FROM leads WHERE phone = $1 FOR UPDATE`, [phone])).rows[0]?.id ?? null;
  let listCustomerId: number | null = null;
  let newLead = false;
  if (leadId === null) {
    const customer = await listCustomerCalling(q, phone);
    if (customer) {
      const busy = await q.query(`SELECT 1 FROM calls WHERE list_customer_id = $1 AND outcome IS NULL`, [customer.id]);
      if (busy.rows.length > 0) return null;
      listCustomerId = customer.id;
    } else {
      const bucket = await newCallerBucket(q, phone);
      if (bucket === null) return null;
      const saved = await lockOrSaveLead(q, { phone, firstName: null, lastName: null, email: null });
      if (saved.newPerson) {
        const conversationId = await startConversation(q, saved.leadId, 'called_in', bucket);
        await recordArrival(q, { leadId: saved.leadId, bucketId: bucket, eztAddedAt: null, source: CALLED_IN_SOURCE, result: 'started', conversationId, moved: true });
        newLead = true;
      }
      leadId = saved.leadId;
    }
  }
  await q.query(`UPDATE calls SET lead_id = $2, list_customer_id = $3 WHERE id = $1`, [callId, leadId, listCustomerId]);
  await recordActivity(q, {
    action: 'call.caller_named',
    actorId: null,
    leadId,
    listCustomerId,
    detail: { callId, phone, ...(newLead ? { newLead: true } : {}) },
  });
  return newLead ? 'new_lead' : leadId !== null ? 'lead' : 'list_customer';
}

/** A call-list customer by their number - the newest list's (E09) - locked to this transaction, with their list's bucket (F19). */
async function listCustomerCalling(
  q: PoolClient,
  phone: string
): Promise<{ id: number; firstName: string | null; listName: string; bucketId: number } | null> {
  const { rows } = await q.query<{ id: number; first_name: string | null; list_name: string; bucket_id: number }>(
    `SELECT lc.id, lc.first_name, cl.name AS list_name, cl.bucket_id
     FROM list_customers lc JOIN call_lists cl ON cl.id = lc.list_id
     WHERE lc.phone = $1
     ORDER BY lc.list_id DESC, lc.id DESC
     LIMIT 1
     FOR UPDATE OF lc`,
    [phone]
  );
  return rows[0] ? { id: rows[0].id, firstName: rows[0].first_name, listName: rows[0].list_name, bucketId: rows[0].bucket_id } : null;
}

/**
 * A call-list customer calling back - E09, PAY-PER-CALL.md "Who is calling". In
 * the caller's transaction: an inbound `calls` row naming the customer and its
 * record, then everyone free - or, with nobody free, missed at once. Twilio
 * asking again keeps the first decision, as for a lead. The robot's call to them
 * still under way - one call at a time (`calls_one_list_call_under_way`) - leaves
 * this one the goodbye. Never a lead, never texted, and never a try: tries are
 * the robot's (053). Nobody free and Seri able for their list's bucket (F19): the
 * call left open, hers.
 */
async function startListCallBack(
  client: PoolClient,
  found: { id: number; firstName: string | null; listName: string; bucketId: number },
  opts: { callSid: string; fromPhone: string; ringFree?: boolean; seriTakes: (bucketId: number | null) => Promise<boolean> }
): Promise<IncomingCall> {
  const customer = { id: found.id, firstName: found.firstName, listName: found.listName };
  const everyoneFree = async () => (await freePeople(client)).slice(0, MAX_RUNG_AT_ONCE);
  const missedNow = async (callId: number): Promise<IncomingCall> => {
    await recordActivity(client, {
      action: 'call.missed',
      actorId: null,
      listCustomerId: customer.id,
      detail: { callId, callSid: opts.callSid, because: 'no_agent' },
    });
    return { kind: 'list_missed', listCustomerId: customer.id };
  };

  const { rows: before } = await client.query<{ id: number; ended: boolean; seri: boolean }>(
    `SELECT id, ended_at IS NOT NULL AS ended, seri_ready_at IS NOT NULL AS seri FROM calls WHERE twilio_call_sid = $1 AND direction = 'inbound'`,
    [opts.callSid]
  );
  if (before[0]) {
    if (before[0].ended) return { kind: 'list_missed', listCustomerId: customer.id };
    const free = await everyoneFree();
    if (free.length > 0) return { kind: 'list', agentIds: free, callId: before[0].id, customer };
    if (before[0].seri) return { kind: 'seri', callId: before[0].id, leadId: null, listCustomerId: customer.id };
    await client.query(`UPDATE calls SET outcome = 'missed', duration_sec = 0, ended_at = now() WHERE id = $1`, [before[0].id]);
    return missedNow(before[0].id);
  }

  const busy = await client.query(`SELECT 1 FROM calls WHERE list_customer_id = $1 AND outcome IS NULL`, [customer.id]);
  if (busy.rows.length > 0) {
    await recordActivity(client, {
      action: 'call.incoming',
      actorId: null,
      listCustomerId: customer.id,
      detail: { callSid: opts.callSid, known: false, because: 'list_call_under_way' },
    });
    return { kind: 'unknown' };
  }

  const free = opts.ringFree ? await everyoneFree() : [];
  const nobody = free.length === 0;
  // Marked hers if she could take it, as a lead's call is (F19, F20).
  const seriReady = await opts.seriTakes(found.bucketId);
  const toSeri = nobody && seriReady;
  const { rows } = await client.query<{ id: number }>(
    `INSERT INTO calls (list_customer_id, agent_id, twilio_call_sid, started_at, direction, outcome, duration_sec, ended_at, seri_ready_at)
     VALUES ($1, NULL, $2, now(), 'inbound',
             CASE WHEN $3::boolean THEN 'missed' END,
             CASE WHEN $3::boolean THEN 0 END,
             CASE WHEN $3::boolean THEN now() END,
             CASE WHEN $4::boolean THEN now() END)
     RETURNING id`,
    [customer.id, opts.callSid, nobody && !toSeri, seriReady]
  );
  const callId = rows[0].id;
  if (toSeri) {
    await recordActivity(client, {
      action: 'call.incoming',
      actorId: null,
      listCustomerId: customer.id,
      detail: { callId, callSid: opts.callSid, to: 'seri' },
    });
    return { kind: 'seri', callId, leadId: null, listCustomerId: customer.id };
  }
  if (nobody) return missedNow(callId);
  await recordActivity(client, {
    action: 'call.incoming',
    actorId: null,
    listCustomerId: customer.id,
    detail: { callId, callSid: opts.callSid, ring: 'group', rung: free.length, ...(seriReady ? { seriReady: true } : {}) },
  });
  return { kind: 'list', agentIds: free, callId, customer };
}

/**
 * The bucket a new caller is made a lead in (E08) - the first, antibiotics, the
 * only one there is - or null when `phone` is a call-list customer's: they are
 * not a lead (CALL-LISTS.md, rule 1); their call back is rung as theirs (E09).
 */
async function newCallerBucket(q: PoolClient, phone: string): Promise<number | null> {
  const { rows } = await q.query<{ bucket: number | null; listed: boolean }>(
    `SELECT (SELECT id FROM buckets ORDER BY id LIMIT 1) AS bucket,
            EXISTS (SELECT 1 FROM list_customers WHERE phone = $1) AS listed`,
    [phone]
  );
  return rows[0].listed ? null : rows[0].bucket;
}

export type TakeIncomingResult =
  | TakeCallResult
  /** A call-list customer's call back (E09): theirs, with no lead to take. */
  | { ok: true; listCustomerId: number; tookOverFrom: null };

/**
 * A person accepted a call-list customer's call back that rang everyone free (E09):
 * the call becomes theirs - `agent_id`, so they are on a call - with its
 * `call.taken` record naming the customer, in one transaction. There is no lead to
 * take: the customer is the call's (CALL-LISTS.md, rule 1). The first to accept
 * only, and an account still active; the same person again changes nothing. Null
 * when the call is no list customer's - a lead's, for `takeCallWithLead`.
 */
async function takeListCallBack(callSid: string, agentId: number): Promise<TakeIncomingResult | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: number; list_customer_id: number; agent_id: number | null }>(
      `SELECT id, list_customer_id, agent_id FROM calls
       WHERE twilio_call_sid = $1 AND direction = 'inbound' AND list_customer_id IS NOT NULL AND ended_at IS NULL
       FOR UPDATE`,
      [callSid]
    );
    const call = rows[0];
    if (!call) {
      await client.query('ROLLBACK');
      return null;
    }
    const active = await client.query(`SELECT 1 FROM users WHERE id = $1 AND is_active`, [agentId]);
    let result: TakeIncomingResult;
    if (active.rows.length === 0) result = { ok: false, reason: 'inactive' };
    else if (call.agent_id !== null && call.agent_id !== agentId) result = { ok: false, reason: 'taken' };
    else {
      if (call.agent_id === null) {
        await client.query(`UPDATE calls SET agent_id = $2 WHERE id = $1`, [call.id, agentId]);
        await recordActivity(client, {
          action: 'call.taken',
          actorId: agentId,
          listCustomerId: call.list_customer_id,
          detail: { callId: call.id, callSid },
        });
        // Got back to: their callback is done (F08).
        await finishListCustomerCallbacks(client, call.list_customer_id, agentId, 'answered');
      }
      result = { ok: true, listCustomerId: call.list_customer_id, tookOverFrom: null };
    }
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * A call to us rung with nobody picking up, the caller still there - F20,
 * docs/MISSED-CALLS.md: Seri's, when it was marked hers as it came in
 * (`seri_ready_at`) and she can take a call for its bucket now (`seriCanTake`,
 * asked again - minutes may have passed). In one transaction, the call locked: the
 * agent it rang alone let go of it - `agent_id` cleared, so they are free again
 * (`ON_A_CALL_SQL`) - and `call.to_seri` naming whom it rang (`rang`; null for a
 * ring to everyone free). Twilio asking again about a call handed already gets the
 * same hand-over, recorded once. Null when it is not hers: never marked, hers and
 * started or over, or she cannot now - its end then is today's (`finishCall`,
 * `seriPassed`).
 */
export async function handToSeriAfterRing(
  callSid: string,
  seriCanTake: (q: PoolClient, bucketId: number) => Promise<boolean>
): Promise<{ callId: number; rang: number | null } | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{
      id: number;
      agent_id: number | null;
      lead_id: number | null;
      list_customer_id: number | null;
      bucket: number | null;
      handed: { rang: number | null } | null;
    }>(
      `SELECT c.id, c.agent_id, c.lead_id, c.list_customer_id, ${callBucketIdSql('c.id')} AS bucket,
              (SELECT jsonb_build_object('rang', (a.detail->>'rang')::int) FROM activity_log a
               WHERE a.action = 'call.to_seri' AND a.detail->>'callId' = c.id::text LIMIT 1) AS handed
       FROM calls c
       WHERE c.twilio_call_sid = $1 AND c.direction = 'inbound' AND c.ended_at IS NULL
         AND c.seri_ready_at IS NOT NULL AND c.ai_started_at IS NULL
       FOR UPDATE OF c`,
      [callSid]
    );
    const call = rows[0];
    if (call?.handed) {
      await client.query('ROLLBACK');
      return { callId: call.id, rang: call.handed.rang };
    }
    if (!call || call.bucket === null || !(await seriCanTake(client, call.bucket))) {
      await client.query('ROLLBACK');
      return null;
    }
    await client.query(`UPDATE calls SET agent_id = NULL WHERE id = $1`, [call.id]);
    await recordActivity(client, {
      action: 'call.to_seri',
      actorId: null,
      leadId: call.lead_id,
      listCustomerId: call.list_customer_id,
      subjectUserId: call.agent_id,
      detail: { callId: call.id, callSid, rang: call.agent_id },
    });
    await client.query('COMMIT');
    return { callId: call.id, rang: call.agent_id };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Calls Twilio placed that are still open `olderThanMinutes` after they
 * started - any direction, a list customer's too (C05): their end never reached us, or they are still
 * going (`api/left-open.ts`, review H4). The oldest first, a look's worth.
 */
export async function callsLeftOpen(
  olderThanMinutes: number,
  /** A call to us sooner (E12): its ring is long over by then - `INCOMING_LEFT_OPEN_MINUTES`. */
  incomingOlderThanMinutes = olderThanMinutes
): Promise<{ callId: number; callSid: string; direction: string; agentId: number | null }[]> {
  const { rows } = await pool.query<{ callId: number; callSid: string; direction: string; agentId: number | null }>(
    `SELECT id AS "callId", twilio_call_sid AS "callSid", direction, agent_id AS "agentId" FROM calls
     WHERE twilio_call_sid IS NOT NULL AND ended_at IS NULL
       AND started_at < now() - make_interval(mins => CASE WHEN direction = 'inbound' THEN $2::int ELSE $1::int END)
     ORDER BY id
     LIMIT 50`,
    [olderThanMinutes, incomingOlderThanMinutes]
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
/**
 * A call to us, by Twilio's id: its row and the agent on it - the one it rang
 * alone, or the one who took a ring to everyone. Null when we hold no row for it.
 * F06 reads it to switch off an agent who let the ring run out.
 */
export async function incomingCallOf(callSid: string): Promise<{ callId: number; agentId: number | null } | null> {
  const { rows } = await pool.query<{ id: number; agent_id: number | null }>(
    `SELECT id, agent_id FROM calls WHERE twilio_call_sid = $1 AND direction = 'inbound'`,
    [callSid]
  );
  return rows[0] ? { callId: rows[0].id, agentId: rows[0].agent_id } : null;
}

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
  const listCall = await takeListCallBack(callSid, agentId);
  if (listCall) return listCall;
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
