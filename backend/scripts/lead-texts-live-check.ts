/**
 * Proves db/lead-texts.ts against a real Postgres - the text after a missed
 * call, and the link a lead said yes to on the automated call (T14,
 * docs/AUTO-CALLS.md).
 *
 * What a mock cannot show: that the link's words are the call's own bucket's
 * (B18, B50), whatever its old robot script holds, and the missed-call text the
 * lead's bucket's (B33), as the lead reads them; that
 * each lands on the lead's thread as a sent message; that a blocked number gets
 * neither and leaves no row; and that missing words send nothing.
 *
 * EZ Texting is stubbed at the HTTP boundary, not at sendMessage: replacing
 * sendMessage would remove the do-not-call check inside it, and this would then
 * "prove" a guard it had just deleted.
 *
 * It writes rows, so it refuses to run against a database that holds leads.
 * Run it with the others: scripts/live-checks.sh lead-texts
 */
import { check, failureCount, verdict } from './check';
import { callsOnFor, startRobotCall } from './robot-call';
import { seedArrival, seedBucket, seedLead } from './seed';
import axios from 'axios';

let sent: { to: string[]; body: string }[] = [];
let stubId = 0;
(axios as { post: unknown }).post = async (_url: string, payload: { toNumbers: string[]; message: string }) => {
  sent.push({ to: payload.toNumbers, body: payload.message });
  return { data: { id: `stub-${++stubId}` } };
};

import { blockNumber, DNC_REASONS } from '../src/db/dnc';
import { sendCallLinkText, sendMissedCallText } from '../src/db/lead-texts';
import { missedCallSpeech } from '../src/db/calls';
import { pool } from '../src/db/pool';


async function refuseIfNotEmpty(): Promise<void> {
  const { rows } = await pool.query(`SELECT count(*)::int AS leads FROM leads`);
  if (rows[0].leads > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }
}

async function makeLead(phone: string, firstName: string | null): Promise<number> {
  return (await seedLead(pool, { phone, firstName, conversation: null })).leadId;
}

/** A lead the robot called - in antibiotics, or the bucket given - and the call: the link is that call's. */
async function calledLead(phone: string, firstName: string, bucket?: number): Promise<{ leadId: number; callId: number }> {
  const { leadId } = await seedLead(pool, { phone, firstName, bucket, conversation: { status: 'open', step: 10 } });
  const started = await startRobotCall(leadId);
  if (!started.ok) throw new Error(`the robot's call was refused: ${started.reason}`);
  return { leadId, callId: started.callId };
}

/** The lead's texts, as their thread holds them. */
async function thread(leadId: number) {
  const { rows } = await pool.query(
    `SELECT direction, body, delivery_status, ezt_message_id IS NOT NULL AS has_id FROM messages WHERE lead_id = $1 ORDER BY id`,
    [leadId]
  );
  return rows;
}

async function main(): Promise<void> {
  await refuseIfNotEmpty();
  // Every robot call is Seri's since B54: her switch on for antibiotics, which a fresh database has off (039).
  await callsOnFor(pool);
  // The bucket's since 035 (B50); its old script's own copy is not read.
  const linkText = (await pool.query(`SELECT link_text FROM buckets WHERE key = 'antibiotics'`)).rows[0].link_text as string;
  const missedTemplate = (await pool.query(`SELECT missed_call_text FROM buckets WHERE key = 'antibiotics'`)).rows[0]
    .missed_call_text as string;

  console.log('\nthe link (T14)');
  {
    const { leadId: pat, callId: patCall } = await calledLead('+15550000601', 'Pat');
    sent = [];
    check('sent', await sendCallLinkText(pat, patCall), true);
    check('to the lead, in its bucket\'s own words', sent, [{ to: ['15550000601'], body: linkText }]);
    check('the anti-ez link, and how to stop', [linkText.includes('https://www.edrugstore.com/anti-ez'), /STOP/.test(linkText)], [true, true]);
    // Sent, as every automated text is marked: EZ Texting's id kept, no `sending` or `failed` left.
    check('on the lead\'s thread, as sent', await thread(pat), [
      { direction: 'outbound', body: linkText, delivery_status: null, has_id: true },
    ]);
  }

  console.log('\nthe text after a missed call - its bucket\'s (B33)');
  {
    const { leadId: sam } = await seedLead(pool, { phone: '+15550000602', firstName: 'Sam', conversation: { start: 'open' } });
    sent = [];
    check('sent', await sendMissedCallText(sam), true);
    const expected = missedTemplate.replace(/\{first_name\}/g, 'Sam');
    check('in antibiotics\' words, the name filled in', sent.map((s) => s.body), [expected]);
    check('which are 007\'s, as 012 changed them - copied by 033, word for word',
      missedTemplate, 'eDrugstore: Sorry we missed your call. A team member will call you back shortly.');
    check('on the lead\'s thread', (await thread(sam)).map((m) => m.body), [expected]);
  }

  console.log('\na blocked number gets neither');
  {
    const { leadId: lee, callId: leeCall } = await calledLead('+15550000603', 'Lee');
    await blockNumber(pool, '+15550000603', DNC_REASONS.callOptOut);
    sent = [];
    check('no link', await sendCallLinkText(lee, leeCall), false);
    check('no missed-call text', await sendMissedCallText(lee), false);
    check('nothing reached EZ Texting', sent, []);
    check('and nothing on the thread', await thread(lee), []);
    // No message row: the activity log is the record that each was tried - the system's, no actor (review M41).
    const tried = await pool.query(
      `SELECT actor_id FROM activity_log WHERE lead_id = $1 AND action = 'sms.blocked' ORDER BY id`,
      [lee]
    );
    check('each refused text recorded, by nobody', tried.rows.map((r) => r.actor_id), [null, null]);
  }

  console.log('\nmissing words send nothing');
  {
    const { leadId: kim, callId: kimCall } = await calledLead('+15550000604', 'Kim');
    sent = [];
    // The words are the bucket's, not the script's (B50) - which 040 switched off (B54): a yes to the link is answered.
    check('no active script for the call\'s bucket: the link all the same - its bucket\'s', [await sendCallLinkText(kim, kimCall), sent.map((s) => s.body)], [true, [linkText]]);
    sent = [];

    const noConversation = await makeLead('+15550000607', 'Noa');
    check('a lead with no conversation is in no bucket: no missed-call text', await sendMissedCallText(noConversation), false);
    check('nothing reached EZ Texting', sent, []);

    check('an unknown lead: nothing', await sendCallLinkText(999999, kimCall), false);
  }

  console.log('\nthe link is the call\'s own bucket\'s (B18, B50)');
  {
    const weightloss = await seedBucket(pool, { key: 'weightloss', name: 'Weight loss', pack: true, calls: true });
    const ann = await calledLead('+15550000605', 'Ann');
    const wes = await calledLead('+15550000606', 'Wes', weightloss.bucketId);
    sent = [];
    check('both sent', [await sendCallLinkText(ann.leadId, ann.callId), await sendCallLinkText(wes.leadId, wes.callId)], [true, true]);
    check('each in its own bucket\'s words', sent.map((s) => s.body), [linkText, `Weight loss: ${linkText}`]);
    sent = [];
    check('another lead\'s call: nothing', await sendCallLinkText(ann.leadId, wes.callId), false);
    check('nothing reached EZ Texting', sent, []);
    // The words are the bucket's (B50) - the only copy since B13 dropped the script's.
    await sendCallLinkText(ann.leadId, ann.callId);
    check('the text is the bucket\'s link', sent.map((s) => s.body), [linkText]);
    sent = [];

    // The missed-call text is the lead's bucket's too (B33): Wes is in weight loss.
    sent = [];
    check('a missed call from each: each bucket\'s text', [await sendMissedCallText(ann.leadId), await sendMissedCallText(wes.leadId)], [true, true]);
    check('antibiotics\' for one, weight loss\'s for the other', sent.map((s) => s.body), [
      missedTemplate.replace(/\{first_name\}/g, 'Ann'),
      `Weight loss: ${missedTemplate.replace(/\{first_name\}/g, 'Wes')}`,
    ]);

    // Back for weight loss after antibiotics: the newest conversation's bucket.
    const { leadId: bo } = await seedLead(pool, { phone: '+15550000608', firstName: 'Bo', received: { ago: '9 days' }, conversation: { status: 'expired', step: 10 } });
    await seedArrival(pool, bo, { result: 'started', at: 'now', bucket: weightloss.bucketId, conversation: { status: 'open', step: 10 } });
    sent = [];
    check('back for a new bucket: its text, not the first\'s', [await sendMissedCallText(bo), sent.map((s) => s.body)], [
      true,
      [`Weight loss: ${missedTemplate.replace(/\{first_name\}/g, 'Bo')}`],
    ]);

    // And the line they hear (B33): by the lead, or by their call.
    const line = (await pool.query(`SELECT missed_call_speech FROM buckets WHERE key = 'antibiotics'`)).rows[0].missed_call_speech as string;
    check('the line a lead hears: their bucket\'s', [await missedCallSpeech({ leadId: ann.leadId }), await missedCallSpeech({ leadId: bo })], [
      line,
      `Weight loss: ${line}`,
    ]);
    await pool.query(
      `INSERT INTO calls (lead_id, twilio_call_sid, direction, started_at, outcome, duration_sec, ended_at) VALUES ($1, 'CA-B33-IN', 'inbound', now(), 'no_answer', 0, now())`,
      [bo]
    );
    check('by their call, when the lead is not known yet', await missedCallSpeech({ callSid: 'CA-B33-IN' }), `Weight loss: ${line}`);
    check('none for a call we hold no row for - a number with no lead', await missedCallSpeech({ callSid: 'CA-NOBODY' }), null);
    check('none for a lead in no bucket', await missedCallSpeech({ leadId: (await makeLead('+15550000609', 'Nia')) }), null);
  }

  console.log('\nonly a lead who may be texted is texted (F02)');
  {
    // One from EZ Texting, one who called us (`called_in`, E04): both in antibiotics, both with its words.
    const { leadId: ezra } = await seedLead(pool, { phone: '+15550000611', firstName: 'Ezra', source: 'WebInterface', conversation: { start: 'open' } });
    const { leadId: cara } = await seedLead(pool, { phone: '+15550000612', firstName: 'Cara', source: 'called_in', conversation: { start: 'open' } });
    sent = [];
    check('an SMS lead: the missed-call text sent', await sendMissedCallText(ezra), true);
    check('one who called us: none', await sendMissedCallText(cara), false);
    check('only the SMS lead reached EZ Texting', sent.map((s) => s.to), [['15550000611']]);
    check('and no message row for the one who called us', await thread(cara), []);
    const refused = await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE lead_id = $1 AND action LIKE 'sms.%'`, [cara]);
    check('looked at first: nothing tried, so nothing refused to record', refused.rows[0].n, 0);
  }

  console.log(verdict());
  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
