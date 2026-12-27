/**
 * The Queue page's Missed calls card - E10, docs/QUEUE.md, "Missed calls";
 * docs/PAY-PER-CALL.md, "Who is calling".
 *
 * A call-list customer who rang us back and whom nobody took heard the neutral
 * line - no promise, no text - and is no lead, so the queue's leads never show
 * them (CALL-LISTS.md, rule 2). This lists them above the leads, for everyone -
 * the call rang everyone - until someone gets back to them.
 *
 * **And one whose 1 nobody took** (F22): a list customer who pressed 1 on the robot's
 * call, whom nobody took and whom Seri could not take either - the call ended
 * `transfer_missed` - until someone gets back to them, the same way.
 *
 * **And one with Seri's call back** (F16, `MISSED-CALLS.md`, "On the screen"): a
 * list customer's callback is hers alone, open until someone gets back to them
 * (F08) - "Wants a call · Tue 10 AM" on their row, first once its time has come.
 */
import { CALL_UNDER_WAY_HOURS } from './lead-state';
import { LIST_DUE_PARTS } from './list-dial';
import { pool } from './pool';

/** One list customer on the card: their newest call back nobody took, and how many since anyone got back to them. */
export interface MissedListCall {
  listCustomerId: number;
  firstName: string | null;
  phone: string | null;
  listId: number;
  listName: string;
  /** When they last rang and nobody took it - or, with only a call back, the call it was booked on. */
  calledAt: string;
  /** Their call backs nobody took since anyone got back to them - 1 most often; 0 with only a call back. */
  calls: number;
  /** Seri's call back, open: the time they gave (F16). Null for none. */
  callbackAt: string | null;
  /** Its time has come: the row is first. */
  due: boolean;
}

/** How many the card lists: more than a screen holds, and a missed call is rarely more than a few. */
export const MISSED_LIST_CALLS_LIMIT = 50;

/**
 * Nobody has got back to the list customer of the call `call` since it (SQL, `lc`
 * their row): no later call of theirs a rep placed, none a rep took or is on, and
 * their status not set since - the Missed calls card's rule (below), and Seri's
 * next-day call's (F25, `db/call-backs-due.ts`).
 */
export function listNobodyGotBackSince(call: string): string {
  return `NOT EXISTS (
        SELECT 1 FROM calls rc
        WHERE rc.list_customer_id = ${call}.list_customer_id AND rc.id > ${call}.id
          AND (
            rc.direction = 'outbound'
            OR (
              rc.agent_id IS NOT NULL
              AND (rc.outcome = 'answered' OR (rc.outcome IS NULL AND rc.started_at > now() - interval '${CALL_UNDER_WAY_HOURS} hours'))
            )
          )
      )
      AND (lc.status_at IS NULL OR lc.status_at < ${call}.created_at)`;
}

/**
 * Nobody has got back to the list customer since their call back `mc` was missed:
 *
 * - no later call of theirs a rep placed - from their page (E11), answered or not,
 *   as a lead's missed call is cleared by an agent calling;
 * - none a rep took - a call back answered, or a 1 pressed on the robot's call and
 *   taken - or is on now (`CALL_UNDER_WAY_HOURS`, as for a lead);
 * - their status not set since - SMS, Email or Remove from list, by a rep or the
 *   form: someone has their answer;
 * - their number not on the DNC list: nobody may call it.
 *
 * Read on `calls_list_call_backs_missed` (055) for `mc`, and `calls_list_customer_idx`
 * (048) for the later calls.
 */
export const MISSED_LIST_CALLS_SQL = `
  WITH unmet AS (
    SELECT u.id, u.list_customer_id, u.created_at FROM calls u
    WHERE u.list_customer_id IS NOT NULL AND u.direction = 'inbound' AND u.outcome = 'missed'
    UNION ALL
    -- A 1 nobody took that Seri could not take either (F22), on 063's index.
    SELECT u.id, u.list_customer_id, u.created_at FROM calls u
    WHERE u.list_customer_id IS NOT NULL AND u.direction = 'automated' AND u.key_pressed = '1' AND u.script_result = 'transfer_missed'
  ),
  missed AS (
    SELECT mc.list_customer_id AS id, max(mc.created_at) AS called_at, count(*)::int AS calls
    FROM unmet mc
    JOIN list_customers lc ON lc.id = mc.list_customer_id
    WHERE ${listNobodyGotBackSince('mc')}
    GROUP BY mc.list_customer_id
  ),
  -- Seri's open call back (F16): one per customer (060), on its partial index.
  booked AS (
    SELECT cb.list_customer_id AS id, cb.scheduled_at, k.created_at AS called_at
    FROM callbacks cb JOIN calls k ON k.id = cb.booked_by_call_id
    WHERE cb.list_customer_id IS NOT NULL AND cb.done_at IS NULL
  )
  SELECT lc.id AS "listCustomerId", lc.first_name AS "firstName", lc.phone, l.id AS "listId", l.name AS "listName",
         COALESCE(m.called_at, b.called_at) AS "calledAt", COALESCE(m.calls, 0) AS calls,
         b.scheduled_at AS "callbackAt", COALESCE(b.scheduled_at <= now(), false) AS due
  FROM missed m
  FULL JOIN booked b ON b.id = m.id
  JOIN list_customers lc ON lc.id = COALESCE(m.id, b.id)
  JOIN call_lists l ON l.id = lc.list_id
  WHERE NOT ${LIST_DUE_PARTS.blocked}
  -- A time come first, the longest waiting on top; then the newest call.
  ORDER BY CASE WHEN b.scheduled_at <= now() THEN b.scheduled_at END ASC NULLS LAST,
           COALESCE(m.called_at, b.called_at) DESC, lc.id DESC
  LIMIT $1`;

/** Everyone on the card: a call back whose time has come first, then the newest call. */
export async function missedListCalls(limit = MISSED_LIST_CALLS_LIMIT): Promise<MissedListCall[]> {
  const { rows } = await pool.query<Omit<MissedListCall, 'calledAt' | 'callbackAt'> & { calledAt: Date; callbackAt: Date | null }>(
    MISSED_LIST_CALLS_SQL,
    [limit]
  );
  return rows.map((r) => ({ ...r, calledAt: r.calledAt.toISOString(), callbackAt: r.callbackAt ? r.callbackAt.toISOString() : null }));
}
