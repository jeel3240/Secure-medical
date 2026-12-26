/**
 * The automated texts a lead gets because of a call - each sent and recorded
 * like every automated text (`db/outbound.ts`), so it is on the lead's thread
 * and cannot go out twice. A number on the do-not-call list gets nothing -
 * `sendMessage` refuses it, as it does every other text - and that is not an
 * error: they asked not to be texted. Nor does a lead with no permission to be
 * texted - one who called us (F02, docs/PERMISSIONS.md): looked at first, nothing
 * sent and no message row.
 *
 * - **The text after a missed call** - Jeel, 2026-10-01; TWILIO.md, "Incoming
 *   calls". "Our team member is not available right now and will call you
 *   back." They heard the same on the phone; the text is what is still there
 *   an hour later. Its words are the lead's bucket's, `buckets.missed_call_text`
 *   (B33) - none for a lead with no conversation, and so no bucket.
 * - **The link** - T14, AUTO-CALLS.md: a lead who said yes to it on the
 *   automated call. Its words are that call's bucket's, `buckets.link_text`
 *   (B18, B50) - the link the SMS flow already sends.
 *
 * Never throw. The call has already been recorded; a text that could not be
 * sent must not turn Twilio's request into a failure it retries.
 */

import { renderMessage } from '../core/messages';
import { errText, log } from '../lib/log';
import { leadBucketIdSql } from './buckets';
import { sendAndRecord } from './outbound';
import { textGrantedSql } from './permissions';
import { pool } from './pool';

/**
 * Sends `template` to the lead - `{first_name}` filled in, as every automated
 * text - and records it. `key` names the text in the logs. True when sent.
 */
async function sendLeadText(leadId: number, key: string, template: string | null): Promise<boolean> {
  try {
    if (!template) {
      log.error('sms.no_template', { leadId, key });
      return false;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ezt = require('../integrations/ezt-client') as typeof import('../integrations/ezt-client');

    const { rows } = await pool.query<{ phone: string; first_name: string | null; text_granted: boolean }>(
      `SELECT l.phone, l.first_name, ${textGrantedSql('l.phone')} AS text_granted FROM leads l WHERE l.id = $1`,
      [leadId]
    );
    const lead = rows[0];
    if (!lead) return false;
    // A lead who may not be texted - one who called us (F02, docs/PERMISSIONS.md):
    // nothing sent, no message row. A blocked number is left to `sendMessage`,
    // which refuses and records it.
    if (!lead.text_granted) {
      log.info('sms.no_permission', { leadId, key });
      return false;
    }

    const { text } = renderMessage(template, lead.first_name);
    const result = await sendAndRecord(pool, { leadId, body: text, send: () => ezt.sendMessage([lead.phone], text) });
    if (!result.sent) {
      log.warn('sms.failed', { leadId, key, blocked: result.blocked, err: errText(result.err) });
      return false;
    }
    log.info('sms.sent', { leadId, key, eztMessageId: result.eztMessageId });
    return true;
  } catch (err) {
    log.error('sms.failed', { leadId, key, err: errText(err) });
    return false;
  }
}

/** The text after a missed call - the lead's bucket's (B33). */
export async function sendMissedCallText(leadId: number): Promise<boolean> {
  return sendWords(
    leadId,
    'message_missed_call',
    `SELECT b.missed_call_text AS words FROM buckets b WHERE b.id = ${leadBucketIdSql('$1::int')}`,
    [leadId]
  );
}

/**
 * The link the lead `leadId` said yes to on the robot's call `callId` - that
 * call's bucket's `link_text` (B18, B50): its conversation's, never another's.
 * None when the call is not the lead's - a list customer's call never is (C05).
 */
export async function sendCallLinkText(leadId: number, callId: number): Promise<boolean> {
  return sendWords(
    leadId,
    'call_link_text',
    `SELECT b.link_text AS words
     FROM calls k
     JOIN conversations v ON v.id = k.conversation_id
     JOIN flows f ON f.id = v.flow_id
     JOIN buckets b ON b.id = f.bucket_id
     WHERE k.id = $1 AND k.lead_id = $2 AND k.direction = 'automated'`,
    [callId, leadId]
  );
}

/** Reads a text's words with `sql`, then sends them. Missing words are `sms.no_template`. */
async function sendWords(leadId: number, key: string, sql: string, values: unknown[] = []): Promise<boolean> {
  try {
    const { rows } = await pool.query<{ words: string }>(sql, values);
    return sendLeadText(leadId, key, rows[0]?.words ?? null);
  } catch (err) {
    log.error('sms.failed', { leadId, key, err: errText(err) });
    return false;
  }
}
