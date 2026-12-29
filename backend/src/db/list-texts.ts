/**
 * The form's text - C17, docs/CALL-LISTS.md, "The form". A list customer who
 * presses 2 is texted their own link: the only text a list customer ever gets
 * (rule 1). Their code and its month were written with the key
 * (`listCallResult`, `db/auto-calls.ts`); this sends the text, after Twilio has
 * its answer, so a call is never kept waiting on EZ Texting.
 *
 * The order is `sendAndRecord`'s (`db/outbound.ts`), on `list_texts` - the text
 * cannot go in `messages`, whose every row is a lead's:
 *
 *   1. the row first, `sending`, the words filled. A text already standing for
 *      the customer - sending, sent or blocked - is found by the insert
 *      (`list_texts_one_live_per_customer`), and nothing is sent: a second 2. A
 *      refused one stands aside, so a 2 after it sends a new text.
 *   2. EZ Texting, which checks the DNC list itself (`sendMessage`).
 *   3. its answer kept:
 *      - sent: `sent`, EZ Texting's id, and `list_customer.form_sent`;
 *      - no answer in time (`isUnconfirmed`): left `sending` - it may have gone -
 *        and counted as sent, `list_customer.form_sent` saying it is unconfirmed;
 *      - a blocked number (`isBlocked`): `blocked`, and the customer stopped
 *        `stopped_dnc`;
 *      - refused: `failed`, and the customer due again the next calling day, the
 *        try counted - `list_customer.form_failed`. Before the call settles, the
 *        settle reads the refusal (`afterTry`'s `textFailed`); after, the try is
 *        redone here (`afterFailedText`) - the same end either way.
 *
 * Never throws: the call's 2 is kept already. Nothing logged holds the words,
 * which hold the link.
 */

import type { PoolClient } from 'pg';
import { formLink } from '../core/list-form';
import { fillLine } from '../core/list-lines';
import { afterFailedText } from '../core/list-tries';
import { errText, log } from '../lib/log';
import { recordActivity } from './activity';
import { readListWords } from './call-lists';
import { readCallHours, readListCallTries } from './call-script';
import { inTransaction, stopListCustomer } from './list-dial';
import { isBlocked, isUnconfirmed, isUnpermitted } from './outbound';
import { pool } from './pool';

/** How a text is sent - EZ Texting's `sendMessage`; a stand-in in the checks. */
export type FormTextSend = (toPhones: string[], message: string) => Promise<{ id: string }>;

/** What became of a 2's text. `not_sent`: none was asked for - a text stands already, or nothing to send. */
export type FormTextOutcome = 'sent' | 'unconfirmed' | 'blocked' | 'failed' | 'not_sent';

/** EZ Texting's own send - loaded when first used, as `db/lead-texts.ts` loads it. */
const eztSend: FormTextSend = (toPhones, message) => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ezt = require('../integrations/ezt-client') as typeof import('../integrations/ezt-client');
  return ezt.sendMessage(toPhones, message);
};

/**
 * Texts the customer whose 2 the list call `callId` kept their form's link, at
 * `formBase` (`formAddress`), and keeps what became of it - see above.
 */
export async function sendFormText(callId: number, opts: { formBase: string; send?: FormTextSend }): Promise<FormTextOutcome> {
  let text: { id: number; listCustomerId: number; phone: string; body: string };
  try {
    const found = await writeFormText(callId, opts.formBase);
    if (found.kind === 'not_sent') {
      log.info('list_text.not_sent', { callId, listCustomerId: found.listCustomerId, reason: found.reason });
      return 'not_sent';
    }
    text = found;
  } catch (err) {
    // Nothing was sent: the row could not be written.
    log.error('list_text.failed', { callId, sent: false, err: errText(err) });
    return 'not_sent';
  }

  let eztMessageId: string;
  try {
    eztMessageId = (await (opts.send ?? eztSend)([text.phone], text.body)).id;
  } catch (err) {
    if (isUnconfirmed(err)) {
      await kept(text, () =>
        recordActivity(pool, {
          action: 'list_customer.form_sent',
          actorId: null,
          listCustomerId: text.listCustomerId,
          detail: { callId, textId: text.id, confirmed: false },
        })
      );
      log.warn('list_text.unconfirmed', { callId, listCustomerId: text.listCustomerId, textId: text.id, err: errText(err) });
      return 'unconfirmed';
    }
    // A 2 grants the customer's text before it is sent (F01), so a number with no
    // permission means something went wrong: kept as any refused text, below -
    // never taken for a DNC stop.
    if (isBlocked(err) && !isUnpermitted(err)) {
      await kept(text, () =>
        inTransaction(async (q) => {
          await q.query(`UPDATE list_texts SET state = 'blocked' WHERE id = $1`, [text.id]);
          await stopListCustomer(q, text.listCustomerId, 'dnc', { formSent: true });
        })
      );
      log.info('list_text.blocked', { callId, listCustomerId: text.listCustomerId, textId: text.id });
      return 'blocked';
    }
    await kept(text, () => failFormText(callId, text.id));
    log.warn('list_text.failed', { callId, listCustomerId: text.listCustomerId, textId: text.id, err: errText(err) });
    return 'failed';
  }

  await kept(text, () =>
    inTransaction(async (q) => {
      await q.query(`UPDATE list_texts SET state = 'sent', ezt_message_id = $2 WHERE id = $1`, [text.id, eztMessageId]);
      await recordActivity(q, {
        action: 'list_customer.form_sent',
        actorId: null,
        listCustomerId: text.listCustomerId,
        detail: { callId, textId: text.id, eztMessageId, confirmed: true },
      });
    })
  );
  log.info('list_text.sent', { callId, listCustomerId: text.listCustomerId, textId: text.id, eztMessageId });
  return 'sent';
}

/**
 * Step 1: the text's row, `sending`, with its words - the list's form text, its
 * `{link}` the customer's (`formLink`). Not written while one stands.
 */
async function writeFormText(
  callId: number,
  formBase: string
): Promise<
  | { kind: 'text'; id: number; listCustomerId: number; phone: string; body: string }
  | { kind: 'not_sent'; listCustomerId: number | null; reason: 'no_link' | 'no_list' | 'already' }
> {
  const { rows } = await pool.query<{ list_customer_id: number; list_id: number; phone: string | null; form_code: string | null }>(
    `SELECT lc.id AS list_customer_id, lc.list_id, lc.phone, lc.form_code
     FROM calls c JOIN list_customers lc ON lc.id = c.list_customer_id
     WHERE c.id = $1 AND c.direction = 'automated' AND c.key_pressed = '2'`,
    [callId]
  );
  const customer = rows[0];
  if (!customer?.phone || !customer.form_code) return { kind: 'not_sent', listCustomerId: customer?.list_customer_id ?? null, reason: 'no_link' };
  const words = await readListWords(pool, customer.list_id);
  if (!words) return { kind: 'not_sent', listCustomerId: customer.list_customer_id, reason: 'no_list' };
  // The form text holds `{link}` and nothing else (`checkLines`): no name, no product.
  const body = fillLine(words.lines.formText, {
    callerName: words.callerName,
    firstName: null,
    product: null,
    nextCall: '',
    link: formLink(formBase, customer.form_code),
  });
  const inserted = await pool.query<{ id: number }>(
    `INSERT INTO list_texts (list_customer_id, body) VALUES ($1, $2)
     ON CONFLICT (list_customer_id) WHERE state <> 'failed' DO NOTHING
     RETURNING id`,
    [customer.list_customer_id, body]
  );
  const id = inserted.rows[0]?.id;
  if (id === undefined) return { kind: 'not_sent', listCustomerId: customer.list_customer_id, reason: 'already' };
  return { kind: 'text', id, listCustomerId: customer.list_customer_id, phone: customer.phone, body };
}

/**
 * A refused text, kept: `failed`, and the customer whose 2 wrote Form sent due
 * again. The call and the customer are locked first, as the settle locks them
 * (`settleListTry`): settled already, the try is redone (`afterFailedText`) -
 * the next calling day from it, or `not_reached` after the last; not yet, Form
 * sent is taken back and the settle, reading the refusal, does the rest. A stop
 * or a filled form is kept. `list_customer.form_failed` records it.
 */
async function failFormText(callId: number, textId: number): Promise<void> {
  await inTransaction(async (q: PoolClient) => {
    const { rows } = await q.query<{ list_customer_id: number; list_id: number; settled: boolean; tried_at: Date; tries: number; result: string | null }>(
      `SELECT lc.id AS list_customer_id, lc.list_id, c.try_settled_at IS NOT NULL AS settled,
              COALESCE(c.started_at, c.created_at) AS tried_at, lc.tries, lc.result
       FROM calls c JOIN list_customers lc ON lc.id = c.list_customer_id
       WHERE c.id = $1
       FOR UPDATE OF c, lc`,
      [callId]
    );
    await q.query(`UPDATE list_texts SET state = 'failed' WHERE id = $1`, [textId]);
    const call = rows[0];
    if (!call || call.result !== 'form_sent') return;
    let after: { result: string | null; nextTryAt: Date | null } = { result: null, nextTryAt: null };
    if (call.settled) {
      const [max, hours] = await Promise.all([readListCallTries(q), readCallHours(q)]);
      after = afterFailedText({ tries: call.tries, max, triedAt: call.tried_at, hours });
      await q.query(`UPDATE list_customers SET result = $2, next_try_at = $3 WHERE id = $1`, [call.list_customer_id, after.result, after.nextTryAt]);
    } else {
      await q.query(`UPDATE list_customers SET result = NULL WHERE id = $1`, [call.list_customer_id]);
    }
    await recordActivity(q, {
      action: 'list_customer.form_failed',
      actorId: null,
      listCustomerId: call.list_customer_id,
      detail: {
        listId: call.list_id,
        callId,
        textId,
        settled: call.settled,
        result: after.result,
        nextTryAt: after.nextTryAt?.toISOString() ?? null,
      },
    });
  });
}

/**
 * Keeps a text's answer with `write`. A write that fails is logged and nothing
 * more: the text was sent, or refused, already - the row stays `sending`, never
 * sent again (`list_texts_one_live_per_customer`).
 */
async function kept(text: { id: number; listCustomerId: number }, write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch (err) {
    log.error('list_text.record_failed', { listCustomerId: text.listCustomerId, textId: text.id, err: errText(err) });
  }
}
