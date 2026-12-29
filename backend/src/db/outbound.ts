/**
 * Sends an automated text and records it, in an order that can never send the
 * same text twice or mark a delivered one failed.
 *
 * Used by the automated send paths - the poller's opener, the opener retry,
 * the reply flow's next question, and the texts a call leads to: after a
 * missed call, and the link from the automated call (db/lead-texts.ts). Until
 * 2026-09-28 each sent first,
 * wrote the message row after, and treated *any* error as a failed send. So if
 * EZ Texting accepted a text and the database write after it failed, the text
 * was recorded as refused - a red "!" on a text the lead received - and the
 * opener retry, reading that row, sent the opener again. Found in review.
 *
 * The row now comes first:
 *
 *   1. write the message as `sending`. If the database cannot take that,
 *      nothing is sent - the caller's catch sees the error.
 *   2. send. If EZ Texting refuses, the row becomes `failed` (the red "!"), or
 *      is removed for a blocked number, which was never attempted.
 *   3. record EZ Texting's id on the row. If *that* write fails the text has
 *      gone out, so the row is left as `sending`: never retried, never shown as
 *      failed. The failure is logged.
 *
 * **A send that timed out is not a refused one** - 2026-10-06. The request
 * left and no answer came back in time, so the text may have reached the lead.
 * Its row is left as `sending` too, for the same reason as step 3: marked
 * failed, the opener retry would send it again. It is reported as not sent,
 * and as `unconfirmed`, so the caller does not count it as delivered. The
 * first question's caller takes it as sent all the same - its reply window
 * starts, a reply counts, the robot can call (`worker/opener.ts`, review H12,
 * 2026-11-22); the reply flow's sends a person sees (`sendFlowMessage`).
 *
 * An agent's own SMS does not use this: it sends first on purpose, and marks
 * the take-over in the same transaction - `db/agent-sms.ts`.
 */

import { activityInsertSql } from './activity';
import type { Querier } from './sql';
import { errText, log } from '../lib/log';

/**
 * Whether a send was refused because the number is blocked - checked by name
 * rather than `instanceof`, so it holds wherever the EZ Texting client is
 * replaced, as the tests do.
 */
export function isBlocked(err: unknown): boolean {
  return err instanceof Error && (err.name === 'BlockedNumberError' || isUnpermitted(err));
}

/**
 * Whether a send was refused because the number has no permission to be texted
 * (F02) - a kind of blocked: nothing was attempted, and nothing should be tried
 * again. By name, as `isBlocked`.
 */
export function isUnpermitted(err: unknown): boolean {
  return err instanceof Error && err.name === 'NoTextPermissionError';
}

/**
 * The request went out and no answer came back in time - axios's codes for a
 * timeout. Not a connection that could not be made: that one never left.
 */
export function isUnconfirmed(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === 'ECONNABORTED' || code === 'ETIMEDOUT';
}

export type SendResult =
  | { sent: true; eztMessageId: string }
  | { sent: false; blocked: boolean; err: unknown; /** It may have gone out: see above. */ unconfirmed?: boolean };

export async function sendAndRecord(
  q: Querier,
  opts: { leadId: number; body: string; send: () => Promise<{ id: string }> }
): Promise<SendResult> {
  const { rows } = await q.query(
    `INSERT INTO messages (lead_id, direction, body, delivery_status)
     VALUES ($1, 'outbound', $2, 'sending') RETURNING id`,
    [opts.leadId, opts.body]
  );
  const rowId = rows[0]?.id as number;

  let eztMessageId: string;
  try {
    eztMessageId = (await opts.send()).id;
  } catch (err) {
    if (isUnconfirmed(err)) {
      log.warn('sms.unconfirmed', { leadId: opts.leadId, err: errText(err) });
      return { sent: false, blocked: false, err, unconfirmed: true };
    }

    const blocked = isBlocked(err);
    try {
      // Refused for a blocked number: no message row is kept - nothing was attempted - so the activity log is the only
      // record that we tried, as for an agent's own text (`sms.blocked`, no actor: the system; review M41, 2026-11-22).
      if (blocked) {
        // A number with no permission to be texted (F02) says so; a DNC block, as before, nothing.
        await q.query(
          `WITH removed AS (DELETE FROM messages WHERE id = $1 RETURNING lead_id)
           ${activityInsertSql}
           SELECT NULL, 'sms.blocked', lead_id, NULL, $2::jsonb FROM removed`,
          [rowId, JSON.stringify(isUnpermitted(err) ? { because: 'no_text_permission' } : {})]
        );
      } else {
        await q.query(`UPDATE messages SET delivery_status = 'failed' WHERE id = $1`, [rowId]);
      }
    } catch (writeErr) {
      log.error('sms.record_failed', { leadId: opts.leadId, err: errText(writeErr) });
    }
    return { sent: false, blocked, err };
  }

  try {
    await q.query(`UPDATE messages SET ezt_message_id = $2, delivery_status = NULL WHERE id = $1`, [
      rowId,
      eztMessageId,
    ]);
  } catch (err) {
    // It went out. Leaving the row as `sending` keeps it from being retried or
    // shown as refused; only the EZ Texting id is missing.
    log.error('sms.record_failed', { leadId: opts.leadId, sentAnyway: true, err: errText(err) });
  }
  return { sent: true, eztMessageId };
}
