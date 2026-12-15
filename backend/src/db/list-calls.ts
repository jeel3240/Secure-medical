/**
 * Starting a list customer's call - C12, docs/CALL-LISTS.md, rules 3 and 4: the
 * DNC list and the leads checked again under the customer's lock right before
 * every call, one call under way per customer and per phone.
 *
 * The lead's call has its own (`startAutomatedCall`, `db/auto-calls.ts`); this is
 * the list customer's, on the same `calls` table (C02). Nothing rings here: the
 * worker asks Twilio after (`placeListCall`, `worker/place-auto-call.ts`).
 */
import { recordActivity } from './activity';
import { readListCallTries } from './call-script';
import { LIST_DUE_PARTS, stopListCustomer } from './list-dial';
import { pool } from './pool';

/**
 * Why a list call was not started, in the order they are asked:
 *
 * - `not_found` - no such customer;
 * - `list_not_calling` - their list paused, done or cancelled since the pick;
 * - `blocked` - their phone now on the DNC list: stopped, `stopped_dnc`;
 * - `lead` - their phone now a lead's: stopped, `stopped_lead`;
 * - `not_due` - set aside, with a result, out of tries, or due later;
 * - `under_way` - a call already under way to them or to their phone;
 * - `not_test_number` - outside production, not one of our test numbers.
 */
export type ListCallRefusal = 'not_found' | 'list_not_calling' | 'blocked' | 'lead' | 'not_due' | 'under_way' | 'not_test_number';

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
      lead: boolean;
      waiting: boolean;
      under_way: boolean;
    }>(
      `SELECT lc.phone, l.state,
              ${LIST_DUE_PARTS.blocked} AS blocked,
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
