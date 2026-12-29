/**
 * Whether an answered automated call goes to Seri, and what she opens with -
 * A13, docs/AI-AGENT.md section 2.
 *
 * `/auto/answer` asks this when the lead picks up. On - for her own call to a
 * lead, the call's bucket's calls on, the one switch for them (B34, B58); for her
 * next-day call (F48) and a call that came to her with nobody to take it - a call
 * to us, a list customer's 1, her comeback - never the switch (F47) - and a key to
 * reach OpenAI with (settings.ts) - the call is connected to her relay
 * (`seriTwiml`, integrations/twilio.ts), and Twilio says her greeting the
 * moment it connects, with no wait on OpenAI. Every call is hers (B54): null
 * here is a call she cannot take - a goodbye, and a person calls them back.
 * Read on every call, so switching the bucket's calls on or off changes the
 * next call and no call already going.
 *
 * She takes only a call whose bucket has a knowledge pack (B40): without one
 * she knows nothing of its brand or offer - the dialler never calls such a
 * bucket (`callableBucketSql`).
 */

import { callCallsOnSql, callPackKeySql } from '../db/buckets';
import type { Db } from '../db/flows';
import { dayWords } from '../core/call-back-day';
import { leadTimeZone } from './callback-time';
import { greetingFor } from './instructions';
import { pack, packKeys } from './knowledge';
import type { SeriMode } from './relay-messages';
import { onWithKey } from './settings';

/**
 * Her greeting for this call - "Hi, is this John?", or "Hi there!" with no
 * name - when the call goes to her; null when she cannot take it. The relay
 * builds the same greeting from the same name, as her first turn. The greeting
 * holds nothing of a campaign, so it is the same for every pack.
 */
export async function seriGreeting(q: Db, callId: number, apiKey: string, opts: { mode?: SeriMode; back?: boolean } = {}): Promise<string | null> {
  const { rows } = await q.query(
    `SELECT COALESCE(l.first_name, lc.first_name) AS "firstName", ${callPackKeySql('c.id')} AS "packKey", ${callCallsOnSql('c.id')} AS "callsOn",
            c.lead_id IS NULL AND c.list_customer_id IS NULL AS "numberNeeded", c.direction = 'automated' AS ours,
            COALESCE(l.phone, lc.phone) AS phone,
            (SELECT k.created_at FROM calls k WHERE k.id = c.call_back_of) AS "calledAt"
     FROM calls c LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN list_customers lc ON lc.id = c.list_customer_id
     WHERE c.id = $1 AND (c.lead_id IS NOT NULL OR c.list_customer_id IS NOT NULL OR c.direction = 'inbound')`,
    [callId]
  );
  const call = rows[0];
  // Her own call to a lead, with its bucket's calls switched off since: not hers. A call that came to her with
  // nobody to take it (F47), and her next-day call to whoever hung up on her (F48), are hers whatever the switch:
  // it stops her calls to its leads only. No key: not hers.
  const mode = opts.mode ?? 'sales';
  const toItsLeads = mode === 'sales' && !opts.back;
  if (!call || !onWithKey(toItsLeads ? call.callsOn : true, apiKey)) return null;
  // No pack: not hers. A key the build lacks too - the api refuses to start on one (B36), so that is a fault.
  if (!packKeys().includes(call.packKey)) return null;
  // A call to us has its own (F14): the brand, and the intake's first question.
  // A call naming nobody - a hidden number (F24): the number asked first. The next-day call (F27): the day they called, in their zone.
  // A call we placed (F31) - a list customer's 1 nobody took - never "Thanks for calling".
  const calledDay = call.calledAt ? dayWords(call.calledAt, new Date(), leadTimeZone(call.phone ?? '').zone) : null;
  return greetingFor(
    mode,
    pack(call.packKey).campaign.brand,
    { firstName: call.firstName, numberNeeded: call.numberNeeded, calledDay, ours: call.ours === true },
    opts.back
  );
}
