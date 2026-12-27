/**
 * The automated call in the database - T12, docs/AUTO-CALLS.md, migration 014.
 *
 * A call the server places is a `calls` row with `direction = 'automated'` and
 * no agent. The row is written before Twilio is asked, so no call is ever
 * placed without one. Twilio's id for the call is added when Twilio answers -
 * or, if that answer never came, by the first webhook about the call, since
 * each webhook names the row by its id (`?call=`) in an address Twilio signs.
 *
 * How the call ends is saved by `finishCall` (`db/calls.ts`), as for every
 * call: it already treats an automated call as nobody's work (T4).
 */

import type { PoolClient } from 'pg';
import { NOT_PLACED_LIMIT } from '../core/auto-dial';
import { onVerdict, type CallResult, type MachineVerdict, type VerdictAction } from '../core/call-script';
import { FORM_LINK_LIFETIME, newFormCode } from '../core/list-form';
import type { ListVerdict } from '../core/list-lines';
import type { TryOut } from '../core/list-tries';
import type { Handoff } from '../ai/actions';
import { afterSeri } from '../ai/after';
import { KEY_TURN_PREFIX } from '../ai/relay-messages';
import { activityInsertWithCustomerSql, recordActivity } from './activity';
import { TAKEN_BY_VERDICT_SQL } from './calls';
import { callBucketIdSql, conversationCallsOnSql, conversationPackedSql } from './buckets';
import { bookAiCallback, finishListCustomerCallbacks } from './callbacks';
import { blockNumber, DNC_REASONS } from './dnc';
import { takeCallWithLead, type TakeCallResult } from './claims';
import { listNobodyGotBackSince, nobodyGotBackSince } from './lead-state';
import { stopListCustomer } from './list-dial';
import { settleListTry } from './list-tries';
import { callGrantedSql, grantPermission } from './permissions';
import { pool } from './pool';

/**
 * Why an automated call was not placed:
 *
 * - `not_found` - no such lead;
 * - `blocked` - the number is on the do-not-call list;
 * - `already_called` - the conversation has had its automated call (one per
 *   lead, decided 2026-10-17; one per conversation since B17, a new bucket
 *   counting as a new lead; the database refuses a second,
 *   `calls_one_automated_per_conversation`) - one Twilio placed, or refused for
 *   the lead's number, or `NOT_PLACED_LIMIT` it would not place
 *   (`automatedCallUsedSql`);
 * - `bucket_off` - the conversation's bucket has its calls switched off (B34) -
 *   the one switch for them, Seri's too since B58: switched off since the
 *   dialler looked;
 * - `no_caller` - Seri cannot take the call: not reachable (`seriOn`, B53), or
 *   no knowledge pack for her (B36) - so nobody would answer; every call is hers
 *   since B54, which removed the robot's script; `no_script` until B53;
 * - `not_test_number` - outside production, the number is not one of ours
 *   (`AUTO_CALL_TEST_NUMBERS`).
 *
 * After `blocked`: `no_permission` - the phone holds no permission to be called
 * (F04, docs/PERMISSIONS.md). Every lead from EZ Texting has one, so the dialler,
 * which leaves such a phone out, never meets it.
 */
export type AutoCallRefusal = 'not_found' | 'blocked' | 'no_permission' | 'already_called' | 'bucket_off' | 'no_caller' | 'not_test_number';

/** Why a next-day call is not started (F26): as a lead's call, and `got_back` - someone got back to them since - or `already`. */
export type CallBackRefusal = 'not_found' | 'blocked' | 'no_permission' | 'got_back' | 'already' | 'bucket_off' | 'not_test_number';

export type StartAutoCallResult = { ok: true; callId: number; phone: string } | { ok: false; reason: AutoCallRefusal };

/**
 * Whether the conversation `conversation` (an SQL expression for its id) has had
 * its one automated call: any but those Twilio never placed (`not_placed`), or
 * `NOT_PLACED_LIMIT` of those. The first part is what
 * `calls_one_automated_per_conversation` keeps. Per conversation, not per lead,
 * since B17: a person called in one bucket is called again in the next.
 */
export function automatedCallUsedSql(conversation: string): string {
  return `(EXISTS (SELECT 1 FROM calls uc WHERE uc.conversation_id = ${conversation} AND uc.direction = 'automated'
                AND uc.script_result IS DISTINCT FROM 'not_placed')
        OR (SELECT count(*) FROM calls uc WHERE uc.conversation_id = ${conversation} AND uc.direction = 'automated'
                AND uc.script_result = 'not_placed') >= ${NOT_PLACED_LIMIT})`;
}

/**
 * Checks the lead may be called and writes the call's row, in one
 * transaction. The lead row is locked, so a do-not-call block or a second
 * call cannot land between the check and the insert. `mayRing` is the test
 * numbers outside production (`auto-calls-settings.ts`).
 *
 * The row names `conversationId`, the conversation the call is for (B15): the
 * lead's own - the database refuses another's (`calls_conversation_fk`) - and
 * one automated call each (`calls_one_automated_per_conversation`). Whether it
 * has had its call is asked of that conversation (B17): a call in an earlier
 * one does not stop it. Its bucket's calls switch and Seri's are read here too,
 * under the lock (B34, B35): the dialler looked a moment before, and either may
 * have changed since.
 *
 * A refusal writes no row; its `call.refused` record is the only trace, as
 * for an agent's refused call.
 */
export async function startAutomatedCall(opts: {
  leadId: number;
  conversationId: number;
  mayRing: (phone: string) => boolean;
  /**
   * Seri can be reached - her key and readiness, as the dialler read them; with
   * the bucket's calls on and a pack, she takes the call (B53, B58). Off when not
   * given.
   */
  seriOn?: boolean;
}): Promise<StartAutoCallResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query<{
      phone: string;
      blocked: boolean;
      permitted: boolean;
      called: boolean;
      calls_on: boolean;
      packed: boolean;
    }>(
      `SELECT l.phone,
              EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone = l.phone AND d.released_at IS NULL) AS blocked,
              ${callGrantedSql('l.phone')} AS permitted,
              ${automatedCallUsedSql('$2::int')} AS called,
              ${conversationCallsOnSql('$2::int')} AS calls_on,
              ${conversationPackedSql('$2::int')} AS packed
       FROM leads l
       WHERE l.id = $1
       FOR UPDATE OF l`,
      [opts.leadId, opts.conversationId]
    );

    const lead = rows[0];
    const refusal: AutoCallRefusal | null = !lead
      ? 'not_found'
      : lead.blocked
        ? 'blocked'
        : !lead.permitted
          ? 'no_permission'
          : lead.called
          ? 'already_called'
          : !lead.calls_on
            ? 'bucket_off'
            : !(opts.seriOn && lead.packed)
              ? 'no_caller'
              : !opts.mayRing(lead.phone)
                ? 'not_test_number'
                : null;

    if (refusal) {
      // An unknown lead has no row to point at; its id is kept in the detail.
      await recordActivity(client, {
        action: 'call.refused',
        actorId: null,
        leadId: lead ? opts.leadId : null,
        detail: { reason: refusal, direction: 'automated', ...(lead ? {} : { leadId: opts.leadId }) },
      });
      await client.query('COMMIT');
      return { ok: false, reason: refusal };
    }

    const inserted = await client.query<{ id: number }>(
      `INSERT INTO calls (lead_id, conversation_id, direction, started_at) VALUES ($1, $2, 'automated', now()) RETURNING id`,
      [opts.leadId, opts.conversationId]
    );
    const callId = inserted.rows[0].id;
    await recordActivity(client, {
      action: 'call.started',
      actorId: null,
      leadId: opts.leadId,
      detail: { callId, direction: 'automated' },
    });

    await client.query('COMMIT');
    return { ok: true, callId, phone: lead.phone };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Whether Twilio's call `callSid` is our automated call `callId` - saving the
 * id on the row when the row has none yet. False for a row that is not an
 * automated call, or that is another call's: a webhook naming it is then not
 * acted on. False too for a row with no id that has already been ended -
 * closed because no webhook named it in time (T20, `closeUnplacedCalls`): a
 * webhook arriving after that runs nothing on it.
 */
export async function linkAutomatedCall(callId: number, callSid: string): Promise<boolean> {
  const { rows } = await pool.query(
    `UPDATE calls
     SET twilio_call_sid = $2
     WHERE id = $1 AND direction = 'automated'
       AND (twilio_call_sid = $2 OR (twilio_call_sid IS NULL AND ended_at IS NULL))
     RETURNING id`,
    [callId, callSid]
  );
  return rows.length === 1;
}

/**
 * The row `callId` when it is a call to us Seri could take (`seri_ready_at`, F18)
 * on the Twilio call `callSid` - what `/incoming/seri-after` and `/incoming/seri-back`
 * act on - with whether she has come back on it already (`back`, F10, F21): her
 * comeback is once. Null otherwise. Its CallSid was kept when it came in, so
 * nothing is linked here.
 */
export async function seriCallToUs(callId: number, callSid: string): Promise<{ back: boolean } | null> {
  const { rows } = await pool.query<{ back: boolean }>(
    `SELECT ai_back_at IS NOT NULL AS back FROM calls
     WHERE id = $1 AND twilio_call_sid = $2 AND direction = 'inbound' AND seri_ready_at IS NOT NULL`,
    [callId, callSid]
  );
  return rows[0] ?? null;
}

/**
 * A list customer's 1 nobody took - F22, docs/MISSED-CALLS.md: nobody free at the
 * 1, the ring run out, or the hold over with nobody. Seri's, when she can take a call
 * for their list's bucket now (`seriCanTake`): in one transaction, the call locked -
 * the robot's list call, no result yet, not over, not hers already -
 * `seri_ready_at` set (so the hold is over for it, `onHoldSql`) and `call.to_seri`
 * recorded, `via` how the 1 went unanswered. False otherwise: a lead's call, or she
 * cannot - today's busy line.
 */
export async function handListCallToSeri(
  callId: number,
  seriCanTake: (q: PoolClient, bucketId: number) => Promise<boolean>,
  via: 'press_1' | 'ring' | 'hold'
): Promise<boolean> {
  return inTransaction(async (client) => {
    const { rows } = await client.query<{ list_customer_id: number; bucket: number | null }>(
      `SELECT c.list_customer_id, ${callBucketIdSql('c.id')} AS bucket
       FROM calls c
       WHERE c.id = $1 AND c.direction = 'automated' AND c.list_customer_id IS NOT NULL
         AND c.script_result IS NULL AND c.ended_at IS NULL AND c.ai_started_at IS NULL AND c.seri_ready_at IS NULL
       FOR UPDATE OF c`,
      [callId]
    );
    const call = rows[0];
    if (!call || call.bucket === null || !(await seriCanTake(client, call.bucket))) return false;
    await client.query(`UPDATE calls SET seri_ready_at = now() WHERE id = $1`, [callId]);
    await recordActivity(client, {
      action: 'call.to_seri',
      actorId: null,
      listCustomerId: call.list_customer_id,
      detail: { callId, rang: null, via },
    });
    return true;
  });
}

/**
 * Seri's own call: a lead said yes and nobody took the transfer - F23,
 * docs/MISSED-CALLS.md: the ring run out, the hold over, or nobody to ring at all.
 * She comes back on the line, once, when she can take a call for its bucket now
 * (`seriCanTake`): in one transaction, the call locked - a lead's automated call,
 * her part ended with the transfer, not come back yet, no result, not over -
 * `seri_ready_at` set (so the hold is over for it, `onHoldSql`) and `call.to_seri`
 * recorded, `via: 'transfer'`. Twilio asking again before her comeback starts gets
 * the same answer, recorded once. Her next-day call to a list customer too (F27): it
 * is hers as a lead's is. False otherwise - the robot's list call (F22's), or she
 * cannot: today's busy line.
 */
export async function seriComesBack(callId: number, seriCanTake: (q: PoolClient, bucketId: number) => Promise<boolean>): Promise<boolean> {
  return inTransaction(async (client) => {
    const { rows } = await client.query<{ lead_id: number | null; list_customer_id: number | null; bucket: number | null; handed: boolean }>(
      `SELECT c.lead_id, c.list_customer_id, ${callBucketIdSql('c.id')} AS bucket, c.seri_ready_at IS NOT NULL AS handed
       FROM calls c
       WHERE c.id = $1 AND c.direction = 'automated' AND (c.lead_id IS NOT NULL OR c.call_back_of IS NOT NULL)
         AND c.ai_ended_with = 'transfer_to_agent' AND c.ai_back_at IS NULL
         AND c.script_result IS NULL AND c.ended_at IS NULL
       FOR UPDATE OF c`,
      [callId]
    );
    const call = rows[0];
    if (call?.handed) return true;
    if (!call || call.bucket === null || !(await seriCanTake(client, call.bucket))) return false;
    await client.query(`UPDATE calls SET seri_ready_at = now() WHERE id = $1`, [callId]);
    await recordActivity(client, {
      action: 'call.to_seri',
      actorId: null,
      leadId: call.lead_id,
      listCustomerId: call.list_customer_id,
      detail: { callId, rang: null, via: 'transfer' },
    });
    return true;
  });
}

/**
 * Whom Seri's next-day call `callId` is for, for its voicemail (F28): their first
 * name, their phone, and when the call it returns was made. Null for any other call.
 */
export async function callBackPerson(callId: number): Promise<{ firstName: string | null; phone: string | null; calledAt: Date } | null> {
  const { rows } = await pool.query(
    `SELECT COALESCE(l.first_name, lc.first_name) AS "firstName", COALESCE(l.phone, lc.phone) AS phone, k.created_at AS "calledAt"
     FROM calls c
     JOIN calls k ON k.id = c.call_back_of
     LEFT JOIN leads l ON l.id = c.lead_id
     LEFT JOIN list_customers lc ON lc.id = c.list_customer_id
     WHERE c.id = $1`,
    [callId]
  );
  return rows[0] ?? null;
}

/** Whether the automated call `callId` is Seri's next-day call (F26) - she answers it in `call_back`, not `sales`. */
export async function isCallBack(callId: number): Promise<boolean> {
  const { rows } = await pool.query(`SELECT call_back_of IS NOT NULL AS back FROM calls WHERE id = $1`, [callId]);
  return rows[0]?.back === true;
}

/**
 * Seri's next-day call - F26, docs/AUTO-CALLS.md, "The next-day call": the row for
 * it, checked again under the person's lock, in one transaction. The call it
 * returns (`callId`, from `callBacksDue`) locked, and the lead or list customer it
 * names; refused - `not_found` (no such call, not one she could take), `already`
 * (its next-day call placed), `blocked`, `no_permission` (F04's check),
 * `got_back` (someone got back to them since), `bucket_off` (Seri cannot take a
 * call for its bucket: its calls off, no pack, held back, or her off), or
 * `not_test_number` outside production - each recorded `call.refused` with
 * `callBackOf`. Otherwise the automated row naming the person and `call_back_of`
 * (a lead's: their newest conversation, as every automated call of a lead's names
 * one) and `call.started`. Never a list customer's try (`settleListTry`).
 */
export async function startCallBack(opts: {
  callId: number;
  mayRing: (phone: string) => boolean;
  seriOn: boolean;
  /** Buckets held back for her (B41). */
  held: readonly number[];
}): Promise<{ ok: true; callId: number; phone: string } | { ok: false; reason: CallBackRefusal }> {
  return inTransaction(async (client) => {
    const { rows } = await client.query<{
      lead_id: number | null;
      list_customer_id: number | null;
      phone: string | null;
      conversation_id: number | null;
      already: boolean;
      blocked: boolean;
      permitted: boolean;
      got_back: boolean;
      bucket: number | null;
      calls_on: boolean;
      packed: boolean;
    }>(
      `SELECT c.lead_id, c.list_customer_id, COALESCE(l.phone, lc.phone) AS phone,
              (SELECT cv.id FROM conversations cv WHERE cv.lead_id = c.lead_id ORDER BY cv.created_at DESC, cv.id DESC LIMIT 1) AS conversation_id,
              EXISTS (SELECT 1 FROM calls nd WHERE nd.call_back_of = c.id) AS already,
              EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone = COALESCE(l.phone, lc.phone) AND d.released_at IS NULL) AS blocked,
              ${callGrantedSql('COALESCE(l.phone, lc.phone)')} AS permitted,
              NOT (CASE WHEN c.lead_id IS NOT NULL THEN ${nobodyGotBackSince('c')} ELSE ${listNobodyGotBackSince('c')} END) AS got_back,
              ${callBucketIdSql('c.id')} AS bucket,
              COALESCE((SELECT b.calls_on FROM buckets b WHERE b.id = ${callBucketIdSql('c.id')}), false) AS calls_on,
              COALESCE((SELECT b.knowledge_key IS NOT NULL FROM buckets b WHERE b.id = ${callBucketIdSql('c.id')}), false) AS packed
       FROM calls c
       LEFT JOIN leads l ON l.id = c.lead_id
       LEFT JOIN list_customers lc ON lc.id = c.list_customer_id
       WHERE c.id = $1 AND c.seri_ready_at IS NOT NULL AND c.call_back_of IS NULL
         AND (c.lead_id IS NOT NULL OR c.list_customer_id IS NOT NULL)
       FOR UPDATE OF c`,
      [opts.callId]
    );
    const call = rows[0];
    // The person locked too, as every call to them is decided under their lock.
    if (call?.lead_id) await client.query(`SELECT 1 FROM leads WHERE id = $1 FOR UPDATE`, [call.lead_id]);
    if (call?.list_customer_id) await client.query(`SELECT 1 FROM list_customers WHERE id = $1 FOR UPDATE`, [call.list_customer_id]);
    const refusal: CallBackRefusal | null =
      !call || call.phone === null
        ? 'not_found'
        : call.already
          ? 'already'
          : call.blocked
            ? 'blocked'
            : !call.permitted
              ? 'no_permission'
              : call.got_back
                ? 'got_back'
                : !call.calls_on || !call.packed || !opts.seriOn || (call.bucket !== null && opts.held.includes(call.bucket))
                  ? 'bucket_off'
                  : !opts.mayRing(call.phone)
                    ? 'not_test_number'
                    : null;
    if (refusal) {
      await recordActivity(client, {
        action: 'call.refused',
        actorId: null,
        leadId: call?.lead_id ?? null,
        listCustomerId: call?.list_customer_id ?? null,
        detail: { reason: refusal, direction: 'automated', callBackOf: opts.callId },
      });
      return { ok: false, reason: refusal };
    }
    const inserted = await client.query<{ id: number }>(
      `INSERT INTO calls (lead_id, list_customer_id, conversation_id, direction, call_back_of, started_at)
       VALUES ($1, $2, $3, 'automated', $4, now()) RETURNING id`,
      [call!.lead_id, call!.list_customer_id, call!.lead_id !== null ? call!.conversation_id : null, opts.callId]
    );
    const callId = inserted.rows[0].id;
    await recordActivity(client, {
      action: 'call.started',
      actorId: null,
      leadId: call!.lead_id,
      listCustomerId: call!.list_customer_id,
      detail: { callId, direction: 'automated', callBackOf: opts.callId },
    });
    return { ok: true, callId, phone: call!.phone! };
  });
}

/**
 * Twilio refused to place the call, so it never rang: the row is ended as
 * `failed`, with Twilio's status and error code, and its `call.ended` record
 * written in the same statement. Only once - an ended row is left alone.
 *
 * Refused for the lead's number (`forTheNumber`, `refusedForTheNumber`), it is
 * `unanswered` - the lead's one call, used. Refused for any other reason -
 * our account, its key, too many requests - it is `not_placed`: not the lead's
 * call, so the lead is called once Twilio takes calls again, and the robot
 * pauses meanwhile (`dialRoom`). Its record's `reason` says which:
 * `twilio_refused` or `not_placed`.
 */
export async function failAutomatedCall(
  callId: number,
  twilio: { status: number; code: number | null; forTheNumber: boolean }
): Promise<void> {
  // A list call's try settled with it, in the same transaction (C16).
  await inTransaction(async (client) => {
    await client.query(
    `WITH failed AS (
       UPDATE calls SET outcome = 'failed', duration_sec = 0, ended_at = now(),
                        script_result = CASE WHEN $4 THEN 'unanswered' ELSE 'not_placed' END
       WHERE id = $1 AND direction = 'automated' AND ended_at IS NULL
       RETURNING id, lead_id, list_customer_id
     )
     ${activityInsertWithCustomerSql}
     SELECT NULL::int, 'call.ended', lead_id, NULL::int,
            jsonb_build_object('callId', id, 'direction', 'automated', 'outcome', 'failed',
                               'reason', CASE WHEN $4 THEN 'twilio_refused' ELSE 'not_placed' END,
                               'twilioStatus', $2::int, 'twilioCode', $3::int),
            list_customer_id
     FROM failed`,
    [callId, twilio.status, twilio.code, twilio.forTheNumber]
    );
    await settleListTry(client, callId);
  });
}

/**
 * How Seri's part of the call ended, carried out - A14, docs/AI-AGENT.md
 * section 3: the result saved once, and a stop's block (`saveOutcome`) - she
 * keeps her turns in `call_ai_turns`. `saved` is whether this request saved
 * the result: false for Twilio sending the same request again, so the link is
 * texted once. `takenByVerdict`: Twilio's verdict has handed the call to the
 * voicemail message, or hung up on a fax (T18) - nothing is kept, and nothing
 * should follow from it.
 *
 * `callback`: the call back she booked (A15), saved in the same transaction
 * as `callback_booked` - only by the request that saved it, so the result and
 * the booking never come apart. `callbackId` is the booking, or null.
 *
 * **A call to us Seri could take** (F18) - or a list customer's 1 handed to her
 * (F22) - keeps its result here too, a lead's or a list customer's - `callback_booked`, `hung_up`, `opted_out` and the rest. A list
 * customer's callback is theirs, nobody's (F08); their stop blocks the number and
 * stops their list's calls to them (`stopListCustomer`), as a lead's ends their
 * text questions. A list customer's own automated call keeps nothing here: its
 * results are `listCallResult`'s.
 */
export async function keepCallResult(opts: {
  callId: number;
  result: CallResult | null;
  blockNumber: boolean;
  callback?: { at: Date; note: string; timeZone: string } | null;
}): Promise<{ saved: boolean; leadId: number | null; takenByVerdict: boolean; callbackId: number | null }> {
  const r = await inCallLock(opts.callId, async (client, call) => {
    if (call.phone === null) return { saved: false, callbackId: null };
    if (call.leadId !== null) {
      const lead = { leadId: call.leadId, phone: call.phone };
      const saved = await saveOutcome(client, lead, opts);
      const booked =
        saved && opts.callback
          ? await bookAiCallback(client, { leadId: lead.leadId, callId: opts.callId, ...opts.callback })
          : null;
      return { saved, callbackId: booked?.callbackId ?? null };
    }
    // A list customer's own automated call keeps its result through `listCallResult`
    // (C13); only a call of theirs Seri has - their call to us (F18), their 1 handed
    // to her (F22) - keeps one here.
    if (call.listCustomerId === null || !call.seri) return { saved: false, callbackId: null };
    const customer = { listCustomerId: call.listCustomerId, phone: call.phone };
    const saved = await saveCustomerOutcome(client, customer, opts);
    const booked =
      saved && opts.callback
        ? await bookAiCallback(client, { leadId: null, listCustomerId: customer.listCustomerId, callId: opts.callId, ...opts.callback })
        : null;
    return { saved, callbackId: booked?.callbackId ?? null };
  });
  return {
    saved: r.done?.saved ?? false,
    leadId: r.leadId,
    takenByVerdict: r.takenByVerdict,
    callbackId: r.done?.callbackId ?? null,
  };
}

/**
 * A list customer's call's result and key, kept - C13, for the keys (C15), a
 * machine (C16) and the form's text (C17). In one transaction with the call
 * locked (`inCallLock`): nothing if Twilio's verdict has taken it over - so a
 * voicemail landing at the same moment as a "1" sees the key, or the key sees the
 * voicemail, never both - else the key and when, written once with its
 * `list_call.pressed` (C15), a 2's link made ready (C17), and the result, written
 * once. Nothing for a lead's call, whose results are `keepCallResult`'s.
 */
export async function listCallResult(
  callId: number,
  keep: { result?: CallResult | null; key?: '1' | '2' | null }
): Promise<{ saved: boolean; keySaved: boolean; takenByVerdict: boolean }> {
  const r = await inCallLock(callId, async (client, call) => {
    if (call.listCustomerId === null) return { saved: false, keySaved: false };
    const keySaved = keep.key
      ? (await client.query(`UPDATE calls SET key_pressed = $2, pressed_at = now() WHERE id = $1 AND key_pressed IS NULL`, [callId, keep.key]))
          .rowCount === 1
      : false;
    if (keySaved) {
      await recordActivity(client, { action: 'list_call.pressed', actorId: null, listCustomerId: call.listCustomerId, detail: { callId, key: keep.key } });
    }
    // A 2 asks for the form's text: from it, the customer may be texted (F01) -
    // granted before the text is sent, in the 2's own transaction.
    if (keySaved && keep.key === '2' && call.phone !== null) {
      await grantPermission(client, call.phone, 'pressed_2', { callId });
    }
    // A 2 (C17): the customer's link made ready for its text - their code, given
    // once and kept, and a month from now - and Form sent, a stop or a filled form
    // kept. Only when a text is to go: none yet, or every one refused. A 2 while a
    // text stands - sending, sent or blocked - changes nothing; nothing is sent.
    if (keySaved && keep.key === '2') {
      await client.query(
        `UPDATE list_customers
         SET form_code = COALESCE(form_code, $2), form_expires_at = now() + $3::interval, result = COALESCE(result, 'form_sent')
         WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM list_texts t WHERE t.list_customer_id = $1 AND t.state <> 'failed')`,
        [call.listCustomerId, newFormCode(), FORM_LINK_LIFETIME]
      );
    }
    const saved = keep.result
      ? (await client.query(`UPDATE calls SET script_result = $2 WHERE id = $1 AND script_result IS NULL`, [callId, keep.result])).rowCount === 1
      : false;
    return { saved, keySaved };
  });
  return { saved: r.done?.saved ?? false, keySaved: r.done?.keySaved ?? false, takenByVerdict: r.takenByVerdict };
}

/** A call locked by `inCallLock`: its party - a lead or a list customer (C02) - that party's phone, and which way it went. */
interface LockedCall {
  leadId: number | null;
  listCustomerId: number | null;
  phone: string | null;
  /** `automated` - the robot's or Seri's own; `inbound` - a call to us Seri could take (F18). */
  direction: 'automated' | 'inbound';
  /** Seri could take it: a call to us (F18), or a list customer's 1 handed to her (F22). */
  seri: boolean;
}

/**
 * Runs `work` in one transaction with the automated call `callId` locked - a
 * lead's or a list customer's (C13) - or a call to us Seri could take, while no
 * person has taken it (`seri_ready_at`, F18) - unless it is neither (both ids
 * null), or the voicemail message has taken it (T18): then nothing is done or
 * kept.
 */
async function inCallLock<T>(
  callId: number,
  work: (client: PoolClient, call: LockedCall) => Promise<T>
): Promise<{ done: T | null; leadId: number | null; listCustomerId: number | null; takenByVerdict: boolean }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query<LockedCall & { taken: boolean }>(
      `SELECT c.lead_id AS "leadId", c.list_customer_id AS "listCustomerId", COALESCE(l.phone, lc.phone) AS phone,
              c.direction, c.seri_ready_at IS NOT NULL AS seri, ${TAKEN_BY_VERDICT_SQL} AS taken
       FROM calls c
       LEFT JOIN leads l ON l.id = c.lead_id
       LEFT JOIN list_customers lc ON lc.id = c.list_customer_id
       WHERE c.id = $1
         AND (c.direction = 'automated'
              OR (c.direction = 'inbound' AND c.seri_ready_at IS NOT NULL AND c.outcome IS DISTINCT FROM 'answered'))
       FOR UPDATE OF c`,
      [callId]
    );
    const call = rows[0];
    if (!call) {
      await client.query('ROLLBACK');
      return { done: null, leadId: null, listCustomerId: null, takenByVerdict: false };
    }
    // The call is the voicemail message's now (T18): what Twilio sends after
    // is the greeting, or the page it replaced - never the lead's answer.
    if (call.taken) {
      await client.query('ROLLBACK');
      return { done: null, leadId: call.leadId, listCustomerId: call.listCustomerId, takenByVerdict: true };
    }

    const done = await work(client, call);
    await client.query('COMMIT');
    return { done, leadId: call.leadId, listCustomerId: call.listCustomerId, takenByVerdict: false };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * The call's result, saved only if it has none yet - never overwritten, and
 * safe for Twilio sending the same request twice - and on a stop, the number
 * blocked (`call_opt_out`, with its `dnc.blocked` record) if it is not blocked
 * already, and the lead's open text conversation ended (`suppressed`): the same
 * end state as a STOP text or an agent's DNC (`db/dispositions.ts`), so a later
 * START is never read as an answer to a question nobody is asking. True when
 * the result was saved now.
 *
 * **A stop is the person's, whatever the conversation** (B16): the call was
 * placed for one conversation (`calls.conversation_id`), but "stop calling me"
 * blocks the number and ends every open conversation of the lead's, whichever
 * bucket it is in - as a STOP text does.
 */
async function saveOutcome(
  client: PoolClient,
  call: { leadId: number; phone: string },
  opts: { callId: number; result: CallResult | null; blockNumber: boolean }
): Promise<boolean> {
  let saved = false;
  if (opts.result) {
    const updated = await client.query(`UPDATE calls SET script_result = $2 WHERE id = $1 AND script_result IS NULL`, [
      opts.callId,
      opts.result,
    ]);
    saved = updated.rowCount === 1;
  }
  if (opts.blockNumber) {
    const live = await client.query(`SELECT 1 FROM dnc_list WHERE phone = $1 AND released_at IS NULL`, [call.phone]);
    if (live.rowCount === 0) await blockNumber(client, call.phone, DNC_REASONS.callOptOut);
    await client.query(
      `UPDATE conversations SET status = 'suppressed', updated_at = now() WHERE lead_id = $1 AND status = 'open'`,
      [call.leadId]
    );
  }
  return saved;
}

/**
 * A list customer's call to us's result, saved once, as `saveOutcome` saves a
 * lead's (F18) - and on a stop, the number blocked (`call_opt_out`) if it is not
 * already, and their list's calls to them stopped (`stopListCustomer`, `dnc`): a
 * customer whose 2 wrote Form sent included, as a blocked text stops them. True
 * when the result was saved now.
 */
async function saveCustomerOutcome(
  client: PoolClient,
  call: { listCustomerId: number; phone: string },
  opts: { callId: number; result: CallResult | null; blockNumber: boolean }
): Promise<boolean> {
  const saved = opts.result
    ? (await client.query(`UPDATE calls SET script_result = $2 WHERE id = $1 AND script_result IS NULL`, [opts.callId, opts.result]))
        .rowCount === 1
    : false;
  if (opts.blockNumber) {
    const live = await client.query(`SELECT 1 FROM dnc_list WHERE phone = $1 AND released_at IS NULL`, [call.phone]);
    if (live.rowCount === 0) await blockNumber(client, call.phone, DNC_REASONS.callOptOut);
    await stopListCustomer(client, call.listCustomerId, 'dnc', { formSent: true });
  }
  return saved;
}

/**
 * A call to us Seri could take, ended with nobody's `/incoming/seri-after` to keep
 * her result - the left-open sweep closed it (F18, `closeFromTwilio`): what she
 * had ended with, as the relay recorded it (`recorded`, `recordedHandoff`),
 * carried out as for a caller who hung up (`afterSeri`) - her callback booked at
 * the time she said, a stop blocked - else `hung_up`. Nothing for a call a person
 * took, or one with a result already: `keepCallResult` keeps one once.
 */
export async function settleCallToUs(callId: number, recorded: Handoff | null): Promise<{ saved: boolean; callbackId: number | null }> {
  const next = afterSeri(recorded, true);
  // With the caller gone, she never puts through nor says goodbye.
  if (next.kind !== 'end') return { saved: false, callbackId: null };
  const kept = await keepCallResult({
    callId,
    result: next.result ?? 'hung_up',
    blockNumber: next.blockNumber,
    callback: next.callback ? { at: new Date(next.callback.at), note: next.callback.reason, timeZone: next.callback.timeZone } : null,
  });
  return { saved: kept.saved, callbackId: kept.callbackId };
}

/**
 * The call has ended (`/auto/status`): a call with no result yet is given
 * one - `unanswered` if the lead never picked up, `hung_up` if they did and
 * left before anything was decided. A result already saved is never changed.
 *
 * A list customer's call also settles its customer's try (`settleListTry`, C16),
 * in the same transaction - whichever path ends it: `/auto/status`, the left-open
 * sweep and the hold watcher (`closeFromTwilio`), the lists' own sweep. The try is
 * settled once (`try_settled_at`), so a second path does nothing. Returns the try
 * as settled now, or null - a lead's call, or settled already.
 */
export async function settleAutomatedCall(callId: number): Promise<TryOut | null> {
  return inTransaction(async (client) => {
    // A lead who hung up on hold had said yes and reached nobody: an agent
    // calls them back, as when nobody took the ring (T16).
    await client.query(
      `UPDATE calls
       SET script_result = CASE
         -- Said yes and reached nobody: held, or her transfer taken by nobody - Seri back on the
         -- line with nothing booked, or the lead gone before she came back (F23).
         WHEN held_at IS NOT NULL OR (ai_ended_with = 'transfer_to_agent' AND agent_id IS NULL) THEN 'transfer_missed'
         WHEN outcome IN ('answered', 'voicemail') THEN 'hung_up'
         ELSE 'unanswered'
       END
       WHERE id = $1 AND direction = 'automated' AND script_result IS NULL AND outcome IS NOT NULL`,
      [callId]
    );
    return settleListTry(client, callId);
  });
}

/** Runs `fn` in one transaction on its own connection: committed, or rolled back and thrown. */
async function inTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Acts on Twilio's verdict on who answered the automated call `callId` - T18,
 * AUTO-CALLS.md "Voicemail". Anything the lead said to Seri counts as an
 * answer, and a key pressed as a key (A18) - the beep decides. The call is
 * locked while it decides (`onVerdict`), so a result kept at the same moment
 * (`keepCallResult`) is either seen or waits. A takeover - the message, or hanging up on a fax - saves its
 * result first, `voicemail_left` or `unanswered`, and ends a ring from hold it
 * cuts short (`call_offers`, `failed`); all of it is kept only once `takeOver`
 * says Twilio has taken the call: refused - the call already over - nothing
 * is saved, and the call's end gives it its result as for any other.
 * Null when the row is not a live automated call of ours.
 */
export async function actOnVerdict(
  callId: number,
  verdict: MachineVerdict,
  takeOver: (action: Exclude<VerdictAction, 'carry_on'>, callSid: string) => Promise<boolean>
): Promise<{ action: VerdictAction; tookOver: boolean } | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{
      twilio_call_sid: string | null;
      ended: boolean;
      agent_took: boolean;
      key_pressed: boolean;
      answered: boolean;
    }>(
      `SELECT c.twilio_call_sid,
              c.script_result IS NOT NULL OR c.ended_at IS NOT NULL AS ended,
              c.agent_id IS NOT NULL AS agent_took,
              -- A key pressed while Seri talked (A18), or a list customer's key (C15).
              (EXISTS (SELECT 1 FROM call_ai_turns k WHERE k.call_id = c.id AND k.who = 'lead' AND k.text LIKE ($2 || '%'))
                OR c.key_pressed IS NOT NULL) AS key_pressed,
              -- Anything the lead said to Seri counts as an answer (A18): the beep decides.
              EXISTS (SELECT 1 FROM call_ai_turns t WHERE t.call_id = c.id AND t.who = 'lead') AS answered
       FROM calls c
       WHERE c.id = $1 AND c.direction = 'automated'
       FOR UPDATE`,
      [callId, KEY_TURN_PREFIX]
    );
    const call = rows[0];
    if (!call?.twilio_call_sid) {
      await client.query('ROLLBACK');
      return null;
    }
    const action = onVerdict(verdict, {
      ended: call.ended,
      agentTook: call.agent_took,
      keyPressed: call.key_pressed,
      answered: call.answered,
    });
    if (action === 'carry_on') {
      await client.query('ROLLBACK');
      return { action, tookOver: false };
    }
    await client.query(`UPDATE calls SET script_result = $2 WHERE id = $1 AND script_result IS NULL`, [
      callId,
      action === 'voicemail' ? 'voicemail_left' : 'unanswered',
    ]);
    // A ring from hold cut short by the takeover (T17): over now, so its
    // person is free for another lead at once, not after the stale sweep.
    await client.query(
      `UPDATE call_offers SET ended_at = now(), outcome = 'failed' WHERE call_id = $1 AND ended_at IS NULL`,
      [callId]
    );
    const tookOver = await takeOver(action, call.twilio_call_sid);
    await client.query(tookOver ? 'COMMIT' : 'ROLLBACK');
    return { action, tookOver };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Where Twilio's verdict on the list call `callId` stands (C16, `ListVerdict`), for the wait before its goodbye. */
export async function listCallVerdict(callId: number): Promise<ListVerdict> {
  const { rows } = await pool.query<{ answered_by: string | null; taken: boolean }>(
    `SELECT answered_by, ${TAKEN_BY_VERDICT_SQL} AS taken FROM calls WHERE id = $1 AND direction = 'automated'`,
    [callId]
  );
  const r = rows[0];
  if (!r) return 'none';
  if (r.taken) return 'taken';
  if (r.answered_by === 'machine' || r.answered_by === 'fax') return 'machine';
  return r.answered_by === null ? 'none' : 'person';
}

/**
 * Whether Twilio's verdict has taken the automated call `callId` over - the
 * voicemail message, or a fax hung up on (T18). A request Twilio sends after
 * that is the page the takeover replaced, and changes nothing.
 */
export async function takenByVerdict(callId: number): Promise<boolean> {
  const { rows } = await pool.query<{ taken: boolean }>(
    `SELECT ${TAKEN_BY_VERDICT_SQL} AS taken FROM calls WHERE id = $1 AND direction = 'automated'`,
    [callId]
  );
  return rows[0]?.taken === true;
}

/**
 * A call waiting on hold: it went on hold, has no result yet, and has not
 * ended - T16. A list customer's call too: it holds the robot as a lead's does
 * (C05); who gets the next person free is C13's. Not once Seri has it (F22): her
 * TwiML replaced the hold, so the watcher never offers or rechecks it, and it holds
 * the robot no more. `call` names `calls` in the query: `ON_HOLD_SQL` for `c`.
 */
export function onHoldSql(call: string): string {
  // Handed to Seri - a list customer's hold over (F22): no longer waiting for a person.
  return `(${call}.held_at IS NOT NULL AND ${call}.script_result IS NULL AND ${call}.outcome IS NULL AND ${call}.seri_ready_at IS NULL)`;
}
export const ON_HOLD_SQL = onHoldSql('c');

/**
 * Puts the automated call `callId` on hold - T16, AUTO-CALLS.md "The hold
 * line". The time is kept from the first time, so the safety stop counts from
 * then; `call.held` is recorded with it, in the same statement. True the first
 * time.
 */
export async function holdCall(callId: number): Promise<boolean> {
  const { rows } = await pool.query(
    `WITH held AS (
       UPDATE calls SET held_at = now()
       WHERE id = $1 AND direction = 'automated' AND held_at IS NULL AND script_result IS NULL
       RETURNING id, lead_id, list_customer_id
     )
     ${activityInsertWithCustomerSql}
     SELECT NULL, 'call.held', held.lead_id, NULL, jsonb_build_object('callId', held.id), held.list_customer_id FROM held
     RETURNING id`,
    [callId]
  );
  return rows.length > 0;
}

/**
 * The automated call `callId` on hold: how long it has waited, and its place
 * in line among every call waiting - first on hold, first in line, every lead
 * before any list customer, as the hold line offers them (C13). Null when it is
 * not waiting: never held, taken, given its result, or ended.
 */
export async function holdState(callId: number): Promise<{ waitedSeconds: number; place: number } | null> {
  const { rows } = await pool.query<{ waited: number; place: number }>(
    `SELECT extract(epoch FROM now() - c.held_at)::int AS waited,
            (SELECT count(*) FROM calls o
             WHERE ${onHoldSql('o')} AND (o.lead_id IS NULL, o.held_at, o.id) < (c.lead_id IS NULL, c.held_at, c.id))::int + 1 AS place
     FROM calls c
     WHERE c.id = $1 AND c.direction = 'automated' AND ${ON_HOLD_SQL}`,
    [callId]
  );
  return rows[0] ? { waitedSeconds: rows[0].waited, place: rows[0].place } : null;
}

/**
 * Every call waiting on hold, first in line first - what the hold watcher
 * looks at (T16); `offerLive` when it is ringing someone who came free (T17).
 */
export async function callsOnHold(): Promise<{ callId: number; callSid: string; waitedSeconds: number; offerLive: boolean }[]> {
  const { rows } = await pool.query<{ id: number; twilio_call_sid: string; waited: number; offer_live: boolean }>(
    `SELECT c.id, c.twilio_call_sid, extract(epoch FROM now() - c.held_at)::int AS waited,
            EXISTS (SELECT 1 FROM call_offers o WHERE o.call_id = c.id AND o.ended_at IS NULL) AS offer_live
     FROM calls c
     WHERE c.direction = 'automated' AND c.twilio_call_sid IS NOT NULL AND ${ON_HOLD_SQL}
     ORDER BY c.lead_id IS NULL, c.held_at, c.id`
  );
  return rows.map((r) => ({ callId: r.id, callSid: r.twilio_call_sid, waitedSeconds: r.waited, offerLive: r.offer_live }));
}

/** The lead a transfer puts through: as a ring says who is calling - `ringAgentTwiml`'s same three. */
export interface TransferLead {
  id: number;
  name: string;
  phone: string;
}

/** The list customer a transfer puts through (C13): what the ring and the rep's screen show (C23). */
export interface TransferCustomer {
  id: number;
  firstName: string | null;
  phone: string;
  listId: number;
  listName: string;
}

/**
 * What a transfer needs to know about its automated call - `transferContext`:
 * who is put through, and the agent holding them now, rung first if free (T15b)
 * - never anyone for a list customer, whom no agent holds.
 */
export type TransferContext =
  | { kind: 'lead'; lead: TransferLead; heldBy: number | null }
  | { kind: 'list'; customer: TransferCustomer; heldBy: null };

/**
 * What a transfer needs to know about the automated call `callId` (T15a,
 * T15b), read as the person says yes or presses 1 - a lead's or a list
 * customer's (C13). Null when the row is not an automated call.
 */
export async function transferContext(callId: number): Promise<TransferContext | null> {
  const { rows } = await pool.query<{
    lead_id: number | null;
    first_name: string | null;
    last_name: string | null;
    lead_phone: string | null;
    assigned_to: number | null;
    customer_id: number | null;
    customer_first_name: string | null;
    customer_phone: string | null;
    list_id: number | null;
    list_name: string | null;
  }>(
    `SELECT l.id AS lead_id, l.first_name, l.last_name, l.phone AS lead_phone, l.assigned_to,
            lc.id AS customer_id, lc.first_name AS customer_first_name, lc.phone AS customer_phone,
            cl.id AS list_id, cl.name AS list_name
     FROM calls c
     LEFT JOIN leads l ON l.id = c.lead_id
     LEFT JOIN list_customers lc ON lc.id = c.list_customer_id
     LEFT JOIN call_lists cl ON cl.id = lc.list_id
     WHERE c.id = $1 AND (c.direction = 'automated' OR (c.direction = 'inbound' AND c.seri_ready_at IS NOT NULL))`,
    [callId]
  );
  const row = rows[0];
  if (!row) return null;
  if (row.lead_id !== null && row.lead_phone !== null) {
    return {
      kind: 'lead',
      lead: { id: row.lead_id, name: [row.first_name, row.last_name].filter(Boolean).join(' '), phone: row.lead_phone },
      heldBy: row.assigned_to,
    };
  }
  if (row.customer_id !== null && row.customer_phone !== null && row.list_id !== null && row.list_name !== null) {
    return {
      kind: 'list',
      customer: { id: row.customer_id, firstName: row.customer_first_name, phone: row.customer_phone, listId: row.list_id, listName: row.list_name },
      heldBy: null,
    };
  }
  return null;
}

/** A transfer taken: a lead's, as any call with a lead (`TakeCallResult`), or a list customer's (C13). */
export type TakeTransferResult = TakeCallResult | { ok: true; leadId: null; listCustomerId: number; tookOverFrom: null };

/**
 * Who took the automated call's transfer - null when nobody did. Twilio
 * reports the ring `completed` when someone accepted, even if `takeTransfer`
 * refused them and their leg hung up (review H9, 2026-11-22).
 */
export async function transferTakenBy(callId: number): Promise<number | null> {
  const { rows } = await pool.query<{ agent_id: number | null }>(
    `SELECT agent_id FROM calls WHERE id = $1 AND direction = 'automated'`,
    [callId]
  );
  return rows[0]?.agent_id ?? null;
}

/**
 * `agentId` accepted the transfer of the automated call `callId` - T15a, in
 * one transaction, both rows locked:
 *
 * - the call becomes theirs (`agent_id`) and `transferred`, from which it
 *   counts as a person's work - Working, a missed call returned (T4);
 * - the lead becomes theirs, **taking over from anyone who held it** - unlike
 *   an agent picking a lead up, a lead who said yes goes to whoever answered
 *   (Jeel, 2026-10-15). `lead.picked_up` records it, with the call and who it
 *   was taken from. Already theirs - their own lead, or their browser picked it
 *   up a moment before this request arrived - no new pick-up;
 * - and `call.transferred` records taking the transfer itself, whoever held
 *   the lead: without it, a holder taking their own lead's transfer, or a
 *   browser's pick-up arriving first, would leave no record that a transfer
 *   was taken (found on the first real transfer, 2026-10-20).
 *
 * The same request again changes nothing and records nothing. A call another person has already
 * taken is refused: Twilio connects only the first to accept, so a second is
 * a mistake, not a race to settle.
 */
export async function takeTransfer(callId: number, agentId: number): Promise<TakeTransferResult> {
  const party = await pool.query<{ list_customer_id: number | null }>(
    `SELECT list_customer_id FROM calls WHERE id = $1 AND direction = 'automated'`,
    [callId]
  );
  const listCustomerId = party.rows[0]?.list_customer_id ?? null;
  if (listCustomerId !== null) return takeListTransfer(callId, agentId, listCustomerId);
  return takeCallWithLead(
    agentId,
    'transfer',
    async (client) => {
      const { rows } = await client.query<{ lead_id: number; agent_id: number | null; assigned_to: number | null; over: boolean }>(
        `SELECT c.lead_id, c.agent_id, l.assigned_to,
                (c.ended_at IS NOT NULL OR ${TAKEN_BY_VERDICT_SQL}) AS over
         FROM calls c JOIN leads l ON l.id = c.lead_id
         WHERE c.id = $1 AND c.direction = 'automated'
         FOR UPDATE OF c, l`,
        [callId]
      );
      const call = rows[0];
      // A list customer's call (C02) has no lead: the join leaves it out, and its transfer is refused until C13.
      // Over, or the voicemail message took it while the accept waited on its lock (`actOnVerdict` holds it as it
      // asks Twilio): nobody is on the line to take (review H8, 2026-11-22) - the other order, the accept first, is
      // `onVerdict`'s, which then carries on.
      if (!call || call.over) return null;
      return { id: callId, leadId: call.lead_id, agentId: call.agent_id, assignedTo: call.assigned_to };
    },
    async (client, call, { firstTime, tookOverFrom }) => {
      await client.query(
        `UPDATE calls SET agent_id = $2, script_result = COALESCE(script_result, 'transferred') WHERE id = $1`,
        [callId, agentId]
      );
      // Taken from hold, offered to them (T17): that offer ended, taken.
      await client.query(
        `UPDATE call_offers SET ended_at = now(), outcome = 'taken'
         WHERE call_id = $1 AND agent_id = $2 AND ended_at IS NULL`,
        [callId, agentId]
      );
      if (firstTime) {
        await recordActivity(client, {
          action: 'call.transferred',
          actorId: agentId,
          leadId: call.leadId,
          detail: { callId, ...(tookOverFrom === null ? {} : { tookOverFrom }) },
        });
      }
    }
  );
}

/**
 * A rep accepted a list customer's transfer (C13): the call locked; over, or the
 * voicemail message's, nobody to take; another's, `taken`; an account deactivated
 * while it rang, `inactive`. Else the call becomes theirs and `transferred`, an
 * offer from hold ended `taken`, and - the first time - `call.transferred` naming
 * the list customer. No claim: a list customer is never a lead.
 */
async function takeListTransfer(callId: number, agentId: number, listCustomerId: number): Promise<TakeTransferResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ agent_id: number | null; over: boolean }>(
      `SELECT agent_id, (ended_at IS NOT NULL OR ${TAKEN_BY_VERDICT_SQL}) AS over
       FROM calls WHERE id = $1 AND direction = 'automated' AND list_customer_id = $2
       FOR UPDATE`,
      [callId, listCustomerId]
    );
    const call = rows[0];
    const refuse = async (reason: 'not_found' | 'taken' | 'inactive') => {
      await client.query('ROLLBACK');
      return { ok: false as const, reason };
    };
    if (!call || call.over) return await refuse('not_found');
    if (call.agent_id !== null && call.agent_id !== agentId) return await refuse('taken');
    const active = await client.query(`SELECT 1 FROM users WHERE id = $1 AND is_active`, [agentId]);
    if (active.rowCount === 0) return await refuse('inactive');

    await client.query(`UPDATE calls SET agent_id = $2, script_result = COALESCE(script_result, 'transferred') WHERE id = $1`, [callId, agentId]);
    await client.query(`UPDATE call_offers SET ended_at = now(), outcome = 'taken' WHERE call_id = $1 AND agent_id = $2 AND ended_at IS NULL`, [
      callId,
      agentId,
    ]);
    if (call.agent_id === null) {
      await recordActivity(client, { action: 'call.transferred', actorId: agentId, listCustomerId, detail: { callId } });
      // Got back to: their callback is done (F08).
      await finishListCustomerCallbacks(client, listCustomerId, agentId, 'transfer_taken');
    }
    await client.query('COMMIT');
    return { ok: true, leadId: null, listCustomerId, tookOverFrom: null };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Nobody took the transfer - T15a: the call ends as `transfer_missed`, unless
 * it already has a result. An agent calls the lead back; T22 puts them first.
 */
export async function missTransfer(callId: number): Promise<void> {
  await pool.query(
    `UPDATE calls SET script_result = 'transfer_missed'
     WHERE id = $1 AND direction = 'automated' AND script_result IS NULL`,
    [callId]
  );
}
