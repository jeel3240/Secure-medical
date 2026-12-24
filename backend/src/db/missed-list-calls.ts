/**
 * The Queue page's Missed calls card - E10, docs/QUEUE.md, "Missed calls";
 * docs/PAY-PER-CALL.md, "Who is calling".
 *
 * A call-list customer who rang us back and whom nobody took heard the neutral
 * line - no promise, no text - and is no lead, so the queue's leads never show
 * them (CALL-LISTS.md, rule 2). This lists them above the leads, for everyone -
 * the call rang everyone - until someone gets back to them.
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
  /** When they last rang and nobody took it. */
  calledAt: string;
  /** Their call backs nobody took since anyone got back to them - 1 most often. */
  calls: number;
}

/** How many the card lists: more than a screen holds, and a missed call is rarely more than a few. */
export const MISSED_LIST_CALLS_LIMIT = 50;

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
  SELECT lc.id AS "listCustomerId", lc.first_name AS "firstName", lc.phone, l.id AS "listId", l.name AS "listName",
         max(mc.created_at) AS "calledAt", count(*)::int AS calls
  FROM calls mc
  JOIN list_customers lc ON lc.id = mc.list_customer_id
  JOIN call_lists l ON l.id = lc.list_id
  WHERE mc.list_customer_id IS NOT NULL AND mc.direction = 'inbound' AND mc.outcome = 'missed'
    AND NOT EXISTS (
      SELECT 1 FROM calls rc
      WHERE rc.list_customer_id = mc.list_customer_id AND rc.id > mc.id
        AND (
          rc.direction = 'outbound'
          OR (
            rc.agent_id IS NOT NULL
            AND (rc.outcome = 'answered' OR (rc.outcome IS NULL AND rc.started_at > now() - interval '${CALL_UNDER_WAY_HOURS} hours'))
          )
        )
    )
    AND (lc.status_at IS NULL OR lc.status_at < mc.created_at)
    AND NOT ${LIST_DUE_PARTS.blocked}
  GROUP BY lc.id, l.id
  ORDER BY max(mc.created_at) DESC, lc.id DESC
  LIMIT $1`;

/** Everyone on the card, the newest call first. */
export async function missedListCalls(limit = MISSED_LIST_CALLS_LIMIT): Promise<MissedListCall[]> {
  const { rows } = await pool.query<Omit<MissedListCall, 'calledAt'> & { calledAt: Date }>(MISSED_LIST_CALLS_SQL, [limit]);
  return rows.map((r) => ({ ...r, calledAt: r.calledAt.toISOString() }));
}
