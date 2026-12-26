/**
 * Starting a list customer's call - C12, docs/CALL-LISTS.md, rules 3 and 4: the
 * DNC list and the leads checked again under the customer's lock right before
 * every call, one call under way per customer and per phone.
 *
 * The lead's call has its own (`startAutomatedCall`, `db/auto-calls.ts`); this is
 * the list customer's, on the same `calls` table (C02). Nothing rings here: the
 * worker asks Twilio after (`placeListCall`, `worker/place-auto-call.ts`). And a
 * rep's call to one from their page (`startCustomerCall`, E11), which the voice
 * webhook dials.
 */
import type { CustomerCallRefusal } from '../core/calls';
import type { ListLines } from '../core/list-lines';
import { recordActivity } from './activity';
import { readListWords } from './call-lists';
import { readListCallTries } from './call-script';
import { LIST_DUE_PARTS, stopListCustomer } from './list-dial';
import { pool } from './pool';
import { finishListCustomerCallbacks } from './callbacks';

/**
 * Why a list call was not started, in the order they are asked:
 *
 * - `not_found` - no such customer;
 * - `list_not_calling` - their list paused, done or cancelled since the pick;
 * - `blocked` - their phone now on the DNC list: stopped, `stopped_dnc`;
 * - `no_permission` - their phone holds no permission to be called (F04,
 *   docs/PERMISSIONS.md) - every uploaded customer with a phone has one;
 * - `lead` - their phone now a lead's: stopped, `stopped_lead`;
 * - `not_due` - set aside, with a result, out of tries, or due later;
 * - `under_way` - a call already under way to them or to their phone;
 * - `not_test_number` - outside production, not one of our test numbers.
 */
export type ListCallRefusal = 'not_found' | 'list_not_calling' | 'blocked' | 'no_permission' | 'lead' | 'not_due' | 'under_way' | 'not_test_number';

export type StartListCallResult = { ok: true; callId: number; phone: string } | { ok: false; reason: ListCallRefusal };

/**
 * Starts the call for list customer `listCustomerId` - one transaction, their row
 * locked and their list's read `FOR SHARE`, so a pause waits for the start or the
 * start sees the pause. A refusal is `call.refused`, naming the customer; a DNC
 * number or a lead's stops them (`stopListCustomer`). Otherwise the `calls` row
 * - automated, the customer's - and `call.started`, together.
 */
export async function startListCall(listCustomerId: number, mayRing: (phone: string) => boolean): Promise<StartListCallResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const max = await readListCallTries(client);
    // The locks first, then the checks in a statement of their own: a statement
    // that waited for a lock still reads the rest from the snapshot it began with,
    // so a call another start committed meanwhile would be missed - and its
    // insert refused by `calls_one_list_call_under_way` - were they one statement.
    await client.query(
      `SELECT 1 FROM list_customers lc JOIN call_lists l ON l.id = lc.list_id WHERE lc.id = $1 FOR UPDATE OF lc FOR SHARE OF l`,
      [listCustomerId]
    );
    const { rows } = await client.query<{
      phone: string | null;
      state: string;
      blocked: boolean;
      permitted: boolean;
      lead: boolean;
      waiting: boolean;
      under_way: boolean;
    }>(
      `SELECT lc.phone, l.state,
              ${LIST_DUE_PARTS.blocked} AS blocked,
              ${LIST_DUE_PARTS.permitted} AS permitted,
              ${LIST_DUE_PARTS.lead} AS lead,
              ${LIST_DUE_PARTS.waiting('$2')} AS waiting,
              ${LIST_DUE_PARTS.underWay} AS under_way
       FROM list_customers lc JOIN call_lists l ON l.id = lc.list_id
       WHERE lc.id = $1`,
      [listCustomerId, max]
    );
    const c = rows[0];
    const refusal: ListCallRefusal | null = !c
      ? 'not_found'
      : c.state !== 'calling'
        ? 'list_not_calling'
        : c.blocked
          ? 'blocked'
          : c.phone !== null && !c.permitted
            ? 'no_permission'
            : c.lead
            ? 'lead'
            : !c.waiting || c.phone === null
              ? 'not_due'
              : c.under_way
                ? 'under_way'
                : !mayRing(c.phone)
                  ? 'not_test_number'
                  : null;

    if (refusal) {
      if (refusal === 'blocked') await stopListCustomer(client, listCustomerId, 'dnc');
      if (refusal === 'lead') await stopListCustomer(client, listCustomerId, 'lead');
      // An unknown customer has no row to point at; their id is kept in the detail.
      await recordActivity(client, {
        action: 'call.refused',
        actorId: null,
        listCustomerId: c ? listCustomerId : null,
        detail: { reason: refusal, direction: 'automated', ...(c ? {} : { listCustomerId }) },
      });
      await client.query('COMMIT');
      return { ok: false, reason: refusal };
    }

    const callId: number = (
      await client.query(`INSERT INTO calls (list_customer_id, direction, started_at) VALUES ($1, 'automated', now()) RETURNING id`, [listCustomerId])
    ).rows[0].id;
    await recordActivity(client, { action: 'call.started', actorId: null, listCustomerId, detail: { callId, direction: 'automated' } });
    await client.query('COMMIT');
    return { ok: true, callId, phone: c!.phone! };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export type StartCustomerCallResult = { ok: true; phone: string } | { ok: false; reason: CustomerCallRefusal };

/**
 * A rep's call to list customer `listCustomerId` from their page (E11,
 * docs/PAY-PER-CALL.md) - the voice webhook's, as `startCall` is a lead's. One
 * transaction, the customer's row locked first and the checks in a statement of
 * their own, as `startListCall` does, so the robot's start and this one wait for
 * each other and never both call.
 *
 * Refused - `call.refused` naming the customer - when they are not found, have no
 * phone, the phone is on the DNC list or is a lead's now (the lead's to call, from
 * its page - CALL-LISTS.md, rule 3), a call to them or to their phone is under
 * way (the robot's, theirs to us, or another rep's), or the rep's account is not
 * active. A list customer is held by nobody: anyone signed in may call one.
 * Otherwise an outbound `calls` row naming the customer and the rep, and
 * `call.started` naming the customer. Never a try: tries are the robot's (053).
 *
 * Twilio asking again carries the same CallSid: that call is the one under way,
 * so it connects again and records nothing more.
 */
export async function startCustomerCall(opts: { callSid: string; listCustomerId: number; agentId: number }): Promise<StartCustomerCallResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT 1 FROM list_customers lc WHERE lc.id = $1 FOR UPDATE OF lc`, [opts.listCustomerId]);
    const { rows } = await client.query<{ phone: string | null; blocked: boolean; lead: boolean; under_way: boolean; asked_before: boolean; active: boolean }>(
      `SELECT lc.phone,
              ${LIST_DUE_PARTS.blocked} AS blocked,
              ${LIST_DUE_PARTS.lead} AS lead,
              ${LIST_DUE_PARTS.underWay} AS under_way,
              EXISTS (SELECT 1 FROM calls rc WHERE rc.twilio_call_sid = $2 AND rc.list_customer_id = lc.id AND rc.agent_id = $3
                                               AND rc.direction = 'outbound') AS asked_before,
              EXISTS (SELECT 1 FROM users u WHERE u.id = $3 AND u.is_active) AS active
       FROM list_customers lc
       WHERE lc.id = $1`,
      [opts.listCustomerId, opts.callSid, opts.agentId]
    );
    const c = rows[0];
    if (c?.asked_before && c.phone) {
      await client.query('COMMIT');
      return { ok: true, phone: c.phone };
    }
    const refusal: CustomerCallRefusal | null = !c
      ? 'not_found'
      : !c.active
        ? 'not_active'
        : c.phone === null
          ? 'no_phone'
          : c.blocked
            ? 'blocked'
            : c.lead
              ? 'lead'
              : c.under_way
                ? 'under_way'
                : null;

    if (refusal) {
      // A refused call leaves no `calls` row, so the log is its only record. An unknown customer has no row to
      // point at; their id is kept in the detail.
      await recordActivity(client, {
        action: 'call.refused',
        actorId: opts.agentId,
        listCustomerId: c ? opts.listCustomerId : null,
        detail: { reason: refusal, direction: 'outbound', callSid: opts.callSid, ...(c ? {} : { listCustomerId: opts.listCustomerId }) },
      });
      await client.query('COMMIT');
      return { ok: false, reason: refusal };
    }

    const callId: number = (
      await client.query(
        `INSERT INTO calls (list_customer_id, agent_id, twilio_call_sid, started_at, direction)
         VALUES ($1, $2, $3, now(), 'outbound') RETURNING id`,
        [opts.listCustomerId, opts.agentId, opts.callSid]
      )
    ).rows[0].id;
    await recordActivity(client, {
      action: 'call.started',
      actorId: opts.agentId,
      listCustomerId: opts.listCustomerId,
      detail: { callId, callSid: opts.callSid, direction: 'outbound' },
    });
    // Got back to: their callback is done (F08).
    await finishListCustomerCallbacks(client, opts.listCustomerId, opts.agentId, 'called_back');
    await client.query('COMMIT');
    return { ok: true, phone: c!.phone! };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** What a list call says to its customer: its list's lines and caller, and the customer's own values to fill them with. */
export interface ListCallSpeech {
  listCustomerId: number;
  lines: ListLines;
  callerName: string;
  firstName: string | null;
  product: string | null;
  /** This call is the customer's last try: a machine hears the last voicemail line (C16). */
  lastTry: boolean;
}

/** The words the list call `callId` says (C15) - null when it is not a list customer's call. */
export async function listCallSpeech(callId: number): Promise<ListCallSpeech | null> {
  const { rows } = await pool.query<{ list_customer_id: number; list_id: number; first_name: string | null; product: string | null; tries: number }>(
    `SELECT lc.id AS list_customer_id, lc.list_id, lc.first_name, lc.product, lc.tries
     FROM calls c JOIN list_customers lc ON lc.id = c.list_customer_id
     WHERE c.id = $1 AND c.direction = 'automated'`,
    [callId]
  );
  const row = rows[0];
  if (!row) return null;
  const [words, max] = await Promise.all([readListWords(pool, row.list_id), readListCallTries(pool)]);
  if (!words) return null;
  return {
    listCustomerId: row.list_customer_id,
    lines: words.lines,
    callerName: words.callerName,
    firstName: row.first_name,
    product: row.product,
    // Its tries are settled at the call's end, so this call is try number tries + 1.
    lastTry: row.tries + 1 >= max,
  };
}
