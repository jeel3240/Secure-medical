/**
 * Twilio's webhooks for browser calling - Phase 4, TWILIO.md.
 *
 *   POST /api/webhooks/twilio/voice           how to connect a call the browser started - a lead's, or a list customer's (E11)
 *   POST /api/webhooks/twilio/status          how a call ended - outgoing or incoming
 *   POST /api/webhooks/twilio/answered-by     who picked up a call we placed: a person or a machine
 *   POST /api/webhooks/twilio/recording       a call's recording is ready, for its transcript
 *   POST /api/webhooks/twilio/notice          the recording notice a lead we called hears first
 *   POST /api/webhooks/twilio/incoming        a lead is calling our number
 *   POST /api/webhooks/twilio/incoming/after  ringing the agent is over: what to say
 *   POST /api/webhooks/twilio/incoming/claim  a person accepted a lead's call that rang everyone free (T19)
 *   POST /api/webhooks/twilio/incoming/seri-after  Seri's part of a call to us is over (F18), `?call=<id>`
 *   POST /api/webhooks/twilio/incoming/seri-back   her transfer's ring on a call to us is over (F21), `?call=<id>`
 *
 * And the automated call's, T12 on (AUTO-CALLS.md) - each naming the call's
 * row, `?call=<id>`, in the address Twilio signs:
 *
 *   POST /api/webhooks/twilio/auto/answer     the lead picked up: Seri (A13)
 *   POST /api/webhooks/twilio/auto/status     how the call ended
 *   POST /api/webhooks/twilio/auto/amd        who picked up: a person or a machine - a machine's voicemail (T18)
 *   POST /api/webhooks/twilio/auto/claim      a person accepted the transfer (T15a)
 *   POST /api/webhooks/twilio/auto/after      the transfer's ringing is over (T15a)
 *   POST /api/webhooks/twilio/auto/hold       a lead waiting on hold: their place, the music (T16)
 *   POST /api/webhooks/twilio/auto/offer      a lead on hold ringing the person who came free (T17)
 *   POST /api/webhooks/twilio/auto/ai-after   Seri's part is over: her action carried out (A14)
 *
 * Unauthenticated, like the EZ Texting webhook, but unlike it Twilio signs
 * every request (X-Twilio-Signature), so anything unsigned or mis-signed is
 * refused before it reaches the database. With calling not set up, every
 * route answers 404, as if they did not exist - and the automated call's do
 * too while automated calls are off (`AUTO_CALLS`).
 *
 * Twilio posts form-encoded fields, not JSON, so this router parses its own
 * bodies.
 */

import express, { type NextFunction, type Request, type Response, Router } from 'express';
import { fallbackHandoff, fromHandoff, type Handoff } from '../ai/actions';
import { afterSeri, DROPPED_CALLBACK_NOTE, NOBODY_TOOK_GOODBYE, NO_SCRIPT_GOODBYE, sessionStatus, TRANSFER_MISSED_NOTE } from '../ai/after';
import type { SeriMode } from '../ai/relay-messages';
import { leadTimeZone } from '../ai/callback-time';
import { cleanFirstName } from '../ai/instructions';
import { dayWords } from '../core/call-back-day';
import { checkCallbackTime } from '../ai/callback-time';
import {
  callBackVoicemailBody,
  holdGoesOn,
  machineVerdict,
  MAX_RUNG_AT_ONCE,
  placeLine,
  planAfterHolder,
  planNobodyTook,
  planTransfer,
  rangOut,
  type CallLines,
  type TransferAction,
  type TransferPlan,
} from '../core/call-script';
import {
  agentIdFromIdentity,
  answeredByFor,
  CUSTOMER_REFUSAL_SPEECH,
  NEUTRAL_MISSED_CALL_SPEECH,
  outcomeForStatus,
  REFUSAL_SPEECH,
  talkSeconds,
} from '../core/calls';
import { afterSilence, fillLine, LIST_CONNECTING_LINE, nextCallWords, type ListAsking } from '../core/list-lines';
import {
  dialTwiml,
  emptyTwiml,
  endTwiml,
  hangupTwiml,
  holdTrack,
  holdTrackIndex,
  holdTwiml,
  INCOMING_SERI_AFTER_PATH,
  INCOMING_SERI_BACK_PATH,
  isFromTwilio,
  listCallTwiml,
  listWaitTwiml,
  missedCallTwiml,
  recordingNoticeTwiml,
  refusalTwiml,
  ringAgentTwiml,
  ringEveryoneTwiml,
  ringListCallBackTwiml,
  seriTwiml,
  transferTwiml,
  voicemailTwiml,
  type RingParty,
} from '../integrations/twilio';
import { errText, log } from '../lib/log';
import { formAddress } from '../twilio-settings';
import type { AppDeps } from './deps';
import { asyncHandler } from './http';

/**
 * Loaded inside the handlers: db/calls pulls in the pool, which pulls in
 * config, which exits the process when an env var is missing - that would kill
 * the route tests, which build the app without a full environment.
 */
function db() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../db/calls') as typeof import('../db/calls');
}

/** A rep's call to a list customer (E11) - `db/list-calls`, loaded lazily, as above. */
function customerCalls() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../db/list-calls') as typeof import('../db/list-calls');
}

/** The raw archive's writer and the pool it writes on - loaded lazily, as above. */
function archive() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { pool } = require('../db/pool') as typeof import('../db/pool');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { archiveWebhook } = require('../db/activity') as typeof import('../db/activity');
  return { pool, archiveWebhook };
}

function recordings() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../db/transcripts') as typeof import('../db/transcripts');
}

/** The texts a call leads to - after a missed call, and the link (T14). Loaded lazily, as above. */
function leadTexts() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../db/lead-texts') as typeof import('../db/lead-texts');
}

/** Who rang, and switching off one who let it ring out (F06) - loaded lazily, as above. */
function ringing() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const presence = require('../db/presence') as typeof import('../db/presence');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const twilioCalls = require('../integrations/twilio-calls') as typeof import('../integrations/twilio-calls');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { pool } = require('../db/pool') as typeof import('../db/pool');
  return {
    incomingRings: twilioCalls.incomingRings,
    switchOff: (agentId: number, callId: number) => presence.switchOffAfterMissedRing(pool, agentId, callId, 'missed_ring'),
  };
}

/** The automated call's row, its lines and settings, and Seri - loaded lazily, as above. */
function autoCalls() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const rows = require('../db/auto-calls') as typeof import('../db/auto-calls');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const callDb = require('../db/call-script') as typeof import('../db/call-script');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const presence = require('../db/presence') as typeof import('../db/presence');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { pool } = require('../db/pool') as typeof import('../db/pool');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const twilioCalls = require('../integrations/twilio-calls') as typeof import('../integrations/twilio-calls');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const offers = require('../db/hold-offers') as typeof import('../db/hold-offers');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const seri = require('../ai/answer') as typeof import('../ai/answer');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const relayStore = require('../ai/relay-store') as typeof import('../ai/relay-store');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const listCalls = require('../db/list-calls') as typeof import('../db/list-calls');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const listTexts = require('../db/list-texts') as typeof import('../db/list-texts');
  return {
    seriGreeting: (callId: number, apiKey: string, opts?: { mode?: SeriMode; back?: boolean }) => seri.seriGreeting(pool, callId, apiKey, opts),
    recordedHandoff: (callId: number) => relayStore.recordedHandoff(pool, callId),
    endAiCall: (callId: number, handoff: Handoff) => relayStore.endAiCall(pool, callId, handoff),
    linkAutomatedCall: rows.linkAutomatedCall,
    seriCallToUs: rows.seriCallToUs,
    handListCallToSeri: rows.handListCallToSeri,
    seriComesBack: rows.seriComesBack,
    isCallBack: rows.isCallBack,
    callBackPerson: rows.callBackPerson,
    keepCallResult: rows.keepCallResult,
    listCallResult: rows.listCallResult,
    listCallSpeech: listCalls.listCallSpeech,
    sendFormText: (callId: number, formBase: string) => listTexts.sendFormText(callId, { formBase }),
    actOnVerdict: rows.actOnVerdict,
    takenByVerdict: rows.takenByVerdict,
    listCallVerdict: rows.listCallVerdict,
    replaceCall: twilioCalls.replaceCall,
    settleAutomatedCall: rows.settleAutomatedCall,
    transferContext: rows.transferContext,
    takeTransfer: rows.takeTransfer,
    transferTakenBy: rows.transferTakenBy,
    missTransfer: rows.missTransfer,
    freePeople: () => presence.freePeople(pool),
    switchOffAfterMissedRing: (agentId: number, callId: number) =>
      presence.switchOffAfterMissedRing(pool, agentId, callId),
    someoneOnOrJustOffCall: (exceptCallId: number) => presence.someoneOnOrJustOffCall(pool, exceptCallId),
    holdCall: rows.holdCall,
    holdState: rows.holdState,
    readHoldMaxSeconds: () => callDb.readHoldMaxSeconds(pool),
    someoneComing: offers.someoneComing,
    liveOffer: offers.liveOffer,
    endOffer: offers.endOffer,
    readOfferRingSeconds: () => callDb.readOfferRingSeconds(pool),
    transferRings: twilioCalls.transferRings,
    loadLines: (callId: number) => callDb.loadCallLines(pool, callId),
    readRingSeconds: () => callDb.readRingSeconds(pool),
    readCallHours: () => callDb.readCallHours(pool),
  };
}

/** A "yes" planned against who is free (`planYes`), with who the ring shows. */
interface PlannedYes {
  plan: TransferPlan;
  party: RingParty;
}

const field = (body: Record<string, unknown>, key: string): string =>
  typeof body[key] === 'string' ? (body[key] as string) : '';

/** A positive whole number from a webhook's address - the call's row - or null. */
function autoCallId(raw: unknown): number | null {
  return typeof raw === 'string' && /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : null;
}

/** Who a transfer rang together, from its end's address (`rung=16,21`) - none when it is not that. */
function rungFrom(raw: unknown): number[] {
  if (typeof raw !== 'string' || !/^[1-9]\d{0,9}(,[1-9]\d{0,9}){0,9}$/.test(raw)) return [];
  return raw.split(',').map(Number);
}

/**
 * How each person's ring ended, by agent - only this server's browsers, and
 * for someone rung more than once on the call, their latest ring.
 */
function latestRingByAgent(
  rings: readonly { to: string; status: string; startedAt: Date | null }[],
  prefix: string
): Map<number, string> {
  const latest = new Map<number, { status: string; at: number }>();
  for (const ring of rings) {
    const agentId = agentIdFromIdentity(ring.to, prefix);
    const at = ring.startedAt?.getTime() ?? 0;
    if (agentId !== null && (latest.get(agentId)?.at ?? -1) < at) latest.set(agentId, { status: ring.status, at });
  }
  return new Map([...latest].map(([agentId, ring]) => [agentId, ring.status]));
}

export function twilioWebhooksRouter(deps: AppDeps): Router {
  const router = Router();
  router.use(express.urlencoded({ extended: false, limit: '20kb' }));

  router.use((req: Request, res: Response, next: NextFunction) => {
    // The automated call's, ringing everyone free for a lead calling back (T19),
    // and Seri's part of a call to us (F18) exist only with automated calls on.
    const autoOnly =
      req.path.startsWith('/auto/') || ['/incoming/claim', '/incoming/seri-after', '/incoming/seri-back'].includes(req.path);
    if (!deps.twilio || (autoOnly && !deps.autoCalls)) {
      res.status(404).json({ error: 'not_found', message: 'No such endpoint.' });
      return;
    }
    const signed = isFromTwilio(deps.twilio, {
      signature: req.header('X-Twilio-Signature'),
      path: req.originalUrl,
      params: req.body ?? {},
    });
    if (!signed) {
      // 403, not 404: Twilio itself never gets this, and a misconfigured
      // PUBLIC_URL - the likeliest cause - should be obvious in the logs.
      log.warn('twilio.webhook_rejected', { reason: 'bad_signature', path: req.path });
      res.status(403).json({ error: 'forbidden', message: 'Request is not signed by Twilio.' });
      return;
    }

    // Kept as it arrived, once it is known to be Twilio's - AUDIT.md. Not
    // allowed to stop the call: if the archive write fails the handler still
    // runs, and the failure is logged.
    archive()
      .archiveWebhook(archive().pool, { source: 'twilio', path: req.originalUrl, payload: req.body ?? {} })
      .catch((err: unknown) => log.error('twilio.archive_failed', { path: req.path, err: errText(err) }))
      .finally(next);
  });

  router.post(
    '/voice',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const settings = deps.twilio!;
      const callSid = field(body, 'CallSid');
      const agentId = agentIdFromIdentity(body.From, settings.identityPrefix);
      const leadId = Number(field(body, 'leadId'));
      // A list customer's page calls with their id in place of a lead's (E11).
      const listCustomerId = Number(field(body, 'listCustomerId'));
      const isId = (n: number) => Number.isInteger(n) && n >= 1;

      res.type('text/xml');

      if (callSid && agentId !== null && !isId(leadId) && isId(listCustomerId)) {
        let placed: Awaited<ReturnType<ReturnType<typeof customerCalls>['startCustomerCall']>>;
        try {
          placed = await customerCalls().startCustomerCall({ callSid, listCustomerId, agentId });
        } catch (err) {
          log.error('call.failed_to_start', { agentId, listCustomerId, callSid, err: errText(err) });
          res.send(refusalTwiml(REFUSAL_SPEECH.bad_request));
          return;
        }
        if (!placed.ok) {
          log.warn('call.refused', { reason: placed.reason, agentId, listCustomerId, callSid });
          res.send(refusalTwiml(CUSTOMER_REFUSAL_SPEECH[placed.reason]));
          return;
        }
        log.info('call.started', { agentId, listCustomerId, callSid });
        res.send(dialTwiml(settings, placed.phone, callSid));
        return;
      }

      if (!callSid || agentId === null || !isId(leadId)) {
        log.warn('call.refused', { reason: 'bad_request', agentId, leadId: field(body, 'leadId') });
        res.send(refusalTwiml(REFUSAL_SPEECH.bad_request));
        return;
      }

      let result: Awaited<ReturnType<ReturnType<typeof db>['startCall']>>;
      try {
        result = await db().startCall({ callSid, leadId, agentId });
      } catch (err) {
        // The agent is listening: a sentence they understand, not Twilio's
        // "application error". Nothing was recorded, so a retry is clean.
        log.error('call.failed_to_start', { agentId, leadId, callSid, err: errText(err) });
        res.send(refusalTwiml(REFUSAL_SPEECH.bad_request));
        return;
      }
      if (!result.ok) {
        log.warn('call.refused', { reason: result.reason, agentId, leadId, callSid });
        res.send(refusalTwiml(REFUSAL_SPEECH[result.reason]));
        return;
      }

      log.info('call.started', { agentId, leadId, callSid });
      res.send(dialTwiml(settings, result.phone, callSid));
    })
  );

  /**
   * Saves how a call ended and, when that made it a missed call, texts the
   * lead that we will call back. Safe to call for every report of the same
   * call: only the first is recorded, and only that one sends the text.
   */
  /**
   * The words a caller nobody answered hears (B33): their lead's bucket's line, by
   * the lead or by the call - or the neutral one for a number we hold no lead for,
   * and when it cannot be read: the caller is listening, and hears something
   * rather than Twilio's "application error".
   */
  const missedLine = async (who: { leadId?: number | null; callSid?: string }): Promise<string> => {
    try {
      return (await db().missedCallSpeech(who)) ?? NEUTRAL_MISSED_CALL_SPEECH;
    } catch (err) {
      log.error('call.missed_line_failed', { leadId: who.leadId ?? null, callSid: who.callSid ?? null, err: errText(err) });
      return NEUTRAL_MISSED_CALL_SPEECH;
    }
  };

  /**
   * Records how the call ended. Returns the lead to text the missed-call text, for
   * the caller to send once Twilio has its answer (`textAfterAnswer`, F05) - never
   * before, so the caller never waits on EZ Texting.
   */
  const recordEnd = async (
    callSid: string,
    status: unknown,
    duration: unknown,
    seri: { keepOpenForSeri?: boolean; seriPassed?: boolean } = {}
  ): Promise<number | null> => {
    const outcome = outcomeForStatus(status);
    if (!callSid || !outcome) return null;
    const durationSec = talkSeconds(outcome, duration);
    const { recorded, missedLeadId, outcome: saved } = await db().finishCall({ callSid, outcome, durationSec, ...seri });
    // What was saved, and what Twilio reported beside it (F35): on the walk the line said `no_answer` and `answered`
    // for calls saved `missed` and `voicemail`.
    log.info('call.finished', { callSid, outcome: saved, reported: outcome, durationSec, recorded, missed: missedLeadId !== null });
    return missedLeadId;
  };

  /**
   * The missed-call text, sent after Twilio has its answer (F05): the caller hears
   * the line at once, whatever EZ Texting takes. Its failure is logged, never
   * thrown into the finished response.
   */
  const textAfterAnswer = async (leadId: number | null): Promise<void> => {
    if (leadId === null) return;
    try {
      await leadTexts().sendMissedCallText(leadId);
    } catch (err) {
      log.error('call.missed_text_failed', { leadId, err: errText(err) });
    }
  };

  router.post(
    '/status',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      // The callback is on the far leg - the lead's for a call we placed, the
      // agent's browser for one we received; our row is keyed by the first
      // leg, which Twilio sends as the parent. (A ring to everyone free, T19,
      // has none: its end is `/incoming/after`'s.) A ring not taken on a call to us
      // Seri could take is left open for `/incoming/after` to hand her (F20).
      const missedLeadId = await recordEnd(
        field(body, 'ParentCallSid'),
        body.CallStatus,
        body.CallDuration,
        deps.seriCanTake ? { keepOpenForSeri: true } : {}
      );

      // Always 204: there is nothing for Twilio to retry, even for a status we
      // do not record.
      res.sendStatus(204);
      await textAfterAnswer(missedLeadId);
    })
  );

  // Twilio's verdict on who picked up: a person, or the lead's voicemail. The
  // call it is about is named in the URL we gave Twilio, because this report
  // is made on the lead's leg and our row is keyed by the browser's.
  router.post(
    '/answered-by',
    asyncHandler(async (req, res) => {
      const callSid = typeof req.query.call === 'string' ? req.query.call : '';
      const answeredBy = answeredByFor(((req.body ?? {}) as Record<string, unknown>).AnsweredBy);

      if (callSid && answeredBy) {
        const recorded = await db().recordAnsweredBy({ callSid, answeredBy });
        log.info('call.answered_by', { callSid, answeredBy, recorded });
      }
      // 204 whatever happened: there is nothing here for Twilio to retry.
      res.sendStatus(204);
    })
  );

  // What a lead we called hears once they pick up, before the agent is
  // connected: that the call may be recorded. Twilio asks for it only on a
  // recorded call - the `<Number>` names this address only then.
  router.post('/notice', (_req, res) => {
    res.type('text/xml').send(recordingNoticeTwiml());
  });

  // A call's recording is ready. Kept, and its transcript put in line for the
  // worker - which talks to Twilio's transcription service, so this answers
  // at once. TWILIO.md, "Recordings and transcripts".
  router.post(
    '/recording',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const callSid = typeof req.query.call === 'string' ? req.query.call : '';
      const recordingSid = field(body, 'RecordingSid');

      if (callSid && recordingSid && field(body, 'RecordingStatus') === 'completed') {
        const durationSec = Math.max(0, Math.round(Number(field(body, 'RecordingDuration')) || 0));
        const channels = Math.max(1, Math.round(Number(field(body, 'RecordingChannels')) || 1));
        const saved = await recordings().saveRecording({ callSid, recordingSid, durationSec, channels });
        log.info('call.recorded', { callSid, recordingSid, durationSec, saved });
      }
      res.sendStatus(204);
    })
  );

  router.post(
    '/incoming',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const callSid = field(body, 'CallSid');
      const fromPhone = field(body, 'From');
      res.type('text/xml');

      // Whatever goes wrong, the lead hears that we will call back rather than
      // Twilio's "application error".
      let incoming: Awaited<ReturnType<ReturnType<typeof db>['startIncomingCall']>>;
      try {
        // With automated calls on, a lead nobody holds or has called rings
        // everyone free (T19) - a lead returning the robot's voicemail.
        // Nobody to ring, Seri answers when she can take it (F19).
        incoming = await db().startIncomingCall({ callSid, fromPhone, ringFree: deps.autoCalls, seriCanTake: deps.seriCanTake });
      } catch (err) {
        log.error('call.incoming_failed', { callSid, err: errText(err) });
        res.send(missedCallTwiml(NEUTRAL_MISSED_CALL_SPEECH));
        return;
      }

      // Nobody to ring them, and Seri can take it (F19): straight to her, taking their details.
      if (incoming.kind === 'seri') {
        log.info('call.incoming', {
          callSid,
          callId: incoming.callId,
          ...(incoming.leadId !== null ? { leadId: incoming.leadId } : { listCustomerId: incoming.listCustomerId }),
          to: 'seri',
        });
        res.send(await seriAnswersTwiml(incoming.callId, callSid));
        return;
      }
      if (incoming.kind === 'ring') {
        log.info('call.incoming', { callSid, leadId: incoming.lead.id, agentId: incoming.agentId });
        res.send(ringAgentTwiml(deps.twilio!, incoming.agentId, incoming.lead, callSid));
        return;
      }
      // A call-list customer calling back (E09): everyone free, as theirs.
      if (incoming.kind === 'list') {
        log.info('call.incoming', { callSid, listCustomerId: incoming.customer.id, ring: 'group', rung: incoming.agentIds.length });
        res.send(ringListCallBackTwiml(deps.twilio!, incoming.agentIds, incoming.customer, incoming.callId, callSid));
        return;
      }
      // Nobody to ring them: the neutral line - no promise, no text (a list customer gets none but the form's).
      if (incoming.kind === 'list_missed') {
        log.info('call.incoming', { callSid, listCustomerId: incoming.listCustomerId, missed: true });
        res.send(missedCallTwiml(NEUTRAL_MISSED_CALL_SPEECH));
        return;
      }
      if (incoming.kind === 'group') {
        log.info('call.incoming', { callSid, leadId: incoming.lead.id, ring: 'group', rung: incoming.agentIds.length });
        res.send(ringEveryoneTwiml(deps.twilio!, incoming.agentIds, incoming.lead, callSid));
        return;
      }

      log.info('call.incoming', { callSid, missed: true, known: incoming.kind === 'missed' });
      res.send(missedCallTwiml(incoming.kind === 'missed' ? await missedLine({ leadId: incoming.leadId }) : NEUTRAL_MISSED_CALL_SPEECH));
      // The line first, the text after (F05).
      if (incoming.kind === 'missed' && incoming.firstReport) await textAfterAnswer(incoming.leadId);
    })
  );

  // Twilio comes here when ringing the agent ends. If they talked, there is
  // nothing to add, and /status saves the call with its length. Otherwise the
  // lead is still on the line and hears that we will call back.
  //
  // The missed call is recorded here as well as by /status. /status fires on
  // the agent's leg whoever ended it, but an agent whose browser is closed may
  // have no leg to report on; this is asked however the ring ended - the lead
  // hanging up while it rang included (2026-10-17). Whichever arrives first
  // records it.
  //
  // A ring to everyone free (`ring=group`, T19) is ended here and only here -
  // no browser reports its own end (`ringEveryoneTwiml`): taken and over, with
  // the call's length, or not taken, a missed call. Twilio asks this however it
  // ends, the lead hanging up included.
  /**
   * After Twilio has its answer (F06): an agent who let a call to us ring its whole
   * time is switched off, `missed_ring` - as for a transfer rung out. Only a ring
   * that ran out (`no-answer`): not one taken, declined, or that the caller hung up
   * on. A ring to one agent names them on the call; a ring to everyone is asked of
   * Twilio, each agent by their ring (`rangOut`). Never throws.
   */
  const switchOffRungOut = async (
    callSid: string,
    dialStatus: string,
    group: boolean,
    hungUp: boolean,
    /** Who the call rang, read before Seri took it and let them go (F20). */
    known?: { callId: number; agentId: number | null }
  ): Promise<void> => {
    if (dialStatus !== 'no-answer' || !deps.twilio) return;
    try {
      const call = known ?? (await db().incomingCallOf(callSid));
      if (!call) return;
      let rung: number[] = call.agentId === null ? [] : [call.agentId];
      let byAgent: Map<number, string> | null = null;
      if (group) {
        const rings = await ringing().incomingRings(deps.twilio, callSid);
        if (rings === null) {
          log.warn('call.rings_unread', { callId: call.callId });
          return;
        }
        byAgent = latestRingByAgent(rings, deps.twilio.identityPrefix);
        rung = [...byAgent.keys()];
      }
      for (const agentId of rangOut({ dialStatus, hungUp, rung, rings: byAgent })) {
        const switchedOff = await ringing().switchOff(agentId, call.callId);
        log.info('call.ring_missed', { callId: call.callId, agentId, switchedOff });
      }
    } catch (err) {
      log.error('call.switch_off_failed', { callSid, err: errText(err) });
    }
  };

  router.post(
    '/incoming/after',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      let status = field(body, 'DialCallStatus');
      /** As Twilio said it: the switch-off reads this, never the "not taken" below. */
      const dialStatus = status;
      res.type('text/xml');

      if (status === 'completed' || status === 'answered') {
        if (req.query.ring !== 'group') {
          res.send(emptyTwiml());
          return;
        }
        // A ring to everyone free is `completed` once someone accepted - even when that accept was refused and their
        // leg hung up (`/incoming/claim`): taken only if the call is someone's (review H9, 2026-11-22). The
        // database failing to say: taken, as before - the lead may be talking to them.
        const callSid = field(body, 'CallSid');
        const taken = await db()
          .incomingTakenBy(callSid)
          .then((agentId) => agentId !== null)
          .catch(() => true);
        if (taken) {
          try {
            await recordEnd(callSid, 'completed', body.DialCallDuration);
          } catch (err) {
            log.error('call.end_not_recorded', { callSid, err: errText(err) });
          }
          res.send(emptyTwiml());
          return;
        }
        log.warn('call.ring_not_taken', { callSid, dialStatus: status });
        status = 'no-answer';
      }
      const callSid = field(body, 'CallSid');
      // The caller still there when it ran out: Twilio says the call is over when they hung up.
      const hungUp = field(body, 'CallStatus') === 'completed';
      const group = req.query.ring === 'group';

      // Nobody took it, the caller still there: Seri's, when she can take it now (F20) -
      // the agent it rang let go, recorded; switched off after, as below, by who it rang.
      let triedSeri = false;
      if (!hungUp && deps.seriCanTake) {
        triedSeri = true;
        let handed: { callId: number; rang: number | null } | null = null;
        try {
          handed = await db().handToSeriAfterRing(callSid, deps.seriCanTake);
        } catch (err) {
          log.error('call.seri_hand_over_failed', { callSid, err: errText(err) });
        }
        if (handed) {
          log.info('call.to_seri', { callId: handed.callId, rang: handed.rang });
          res.send(await seriAnswersTwiml(handed.callId, callSid));
          await switchOffRungOut(callSid, dialStatus, group, false, { callId: handed.callId, agentId: handed.rang });
          return;
        }
      }

      let missedLeadId: number | null = null;
      try {
        // Seri unable after all, the caller there: today's end - the text and the callback (F20).
        missedLeadId = await recordEnd(callSid, status, 0, triedSeri ? { seriPassed: true } : {});
      } catch (err) {
        // The lead is listening: they still hear the message.
        log.error('call.missed_not_recorded', { callSid, err: errText(err) });
      }
      res.send(missedCallTwiml(await missedLine({ callSid })));
      // The line first, the text after (F05), and anyone who let it ring out switched off (F06).
      await textAfterAnswer(missedLeadId);
      await switchOffRungOut(callSid, dialStatus, group, hungUp);
    })
  );

  // A person accepted a lead's call that rang everyone free (T19) - Twilio
  // runs this on their leg, before they are connected. The call becomes theirs
  // (`takeIncomingCall`); someone else's accept that got here first, or an
  // account deactivated meanwhile, and this leg is hung up. Anything wrong
  // after they accepted still connects them - the lead is waiting.
  router.post(
    '/incoming/claim',
    asyncHandler(async (req, res) => {
      res.type('text/xml');
      const body = (req.body ?? {}) as Record<string, unknown>;
      const parentSid = field(body, 'ParentCallSid');
      const agentId = agentIdFromIdentity(body.To, deps.twilio!.identityPrefix);
      if (!parentSid || agentId === null) {
        // Whether Twilio's `To` was one of our browser names - never its value, which can be a phone number (review H3).
        log.warn('call.unknown_take', { parentSid, toBrowser: String(body.To ?? '').startsWith('client:') });
        res.send(hangupTwiml());
        return;
      }
      try {
        const taken = await db().takeIncomingCall(parentSid, agentId);
        if (!taken.ok) {
          log.warn('call.take_refused', { callSid: parentSid, agentId, reason: taken.reason });
          res.send(hangupTwiml());
          return;
        }
        log.info('call.taken', {
          callSid: parentSid,
          agentId,
          ...('listCustomerId' in taken ? { listCustomerId: taken.listCustomerId } : { leadId: taken.leadId }),
          tookOverFrom: taken.tookOverFrom,
        });
      } catch (err) {
        log.error('call.take_failed', { callSid: parentSid, agentId, err: errText(err) });
      }
      res.send(emptyTwiml());
    })
  );

  /**
   * The automated call's row for a webhook about it, linked to Twilio's id for
   * the call - saved now if Twilio's answer to placing it never reached us.
   * Null when the request names no row of ours, or another call's: then it is
   * not acted on.
   */
  const automatedCall = async (req: Request): Promise<{ callId: number; callSid: string } | null> => {
    const callId = autoCallId(req.query.call);
    const callSid = field((req.body ?? {}) as Record<string, unknown>, 'CallSid');
    if (callId === null || !callSid) return null;
    return (await autoCalls().linkAutomatedCall(callId, callSid)) ? { callId, callSid } : null;
  };

  /**
   * A lead on hold ringing the person their offer names - T17: that browser
   * alone, for the offer's ring time, shown as a transfer of the lead's "yes".
   * Nothing said first: the music stops and it rings. Null when the call is
   * not ours to ring.
   */
  const offerTwiml = async (
    call: { callId: number; callSid: string },
    offer: { offerId: number; agentId: number },
    lines: CallLines
  ): Promise<string | null> => {
    const ac = autoCalls();
    const [context, ringSeconds] = await Promise.all([ac.transferContext(call.callId), ac.readOfferRingSeconds()]);
    // A lead, or a list customer who pressed 1 (C14).
    if (!context) return null;
    return transferTwiml(deps.twilio!, {
      callId: call.callId,
      callSid: call.callSid,
      lines,
      say: [],
      notice: false,
      agentIds: [offer.agentId],
      holderFirst: false,
      offerId: offer.offerId,
      party: context,
      ringSeconds,
    });
  };

  /** Back on hold: straight on to `/auto/hold`, which says the place and decides again. */
  const backOnHold = (callId: number, lines: CallLines) =>
    holdTwiml(deps.twilio!, { callId, lines, say: [], track: null });

  /**
   * A "yes" to put through, planned against who is free right now - the
   * lead's own agent alone first, if they are (T15a, T15b); nobody free, on
   * hold for someone on a call (T16), or the busy line - Seri's transfer
   * (`/auto/ai-after`, A14). Its result, if it ends now, is kept by the caller
   * before `yesTwiml`.
   */
  const planYes = async (callId: number, lines: CallLines, transfer: TransferAction): Promise<PlannedYes> => {
    const ac = autoCalls();
    const [context, free, onCall] = await Promise.all([
      ac.transferContext(callId),
      ac.freePeople(),
      ac.someoneOnOrJustOffCall(callId),
    ]);
    // Seri's "yes" is a lead's call; a list customer's 1 is planned the same way (C15).
    if (!context) throw new Error('the automated call has no row');
    return { plan: planTransfer(lines, transfer, { free, holder: context.heldBy, onCall }), party: context };
  };

  /**
   * What Twilio is told for a planned "yes", once its result is kept: the
   * people rung, after the recording notice; on hold - marked so now, with the
   * notice too, since whoever takes them from hold is recorded (T17); or the
   * busy line.
   */
  const yesTwiml = async (call: { callId: number; callSid: string }, lines: CallLines, yes: PlannedYes): Promise<string> => {
    const { plan } = yes;
    if (plan.kind === 'ring') return ringTwiml(call, lines, plan, { party: yes.party, notice: true });
    if (plan.kind === 'hold') return holdNowTwiml(call.callId, lines, plan, true);
    log.info('auto_call.transfer_missed', { callId: call.callId, reason: 'nobody_free' });
    return endTwiml(lines, plan);
  };

  /**
   * A list customer's call's words, filled for them (C15): its list's lines - the
   * caller's name, their first name and product, the next call's day - and its
   * bucket's voice; the voicemail is the last one on their last try (C16). Null
   * when it is not a list call, or has no lines. `known`: the call's lines, when
   * read already.
   */
  const listSaid = async (callId: number, known?: CallLines) => {
    const ac = autoCalls();
    const [speech, lines, hours] = await Promise.all([ac.listCallSpeech(callId), known ?? ac.loadLines(callId), ac.readCallHours()]);
    if (!speech || !lines) return null;
    const nextCall = nextCallWords(new Date(), hours);
    const fill = (line: string) =>
      fillLine(line, { callerName: speech.callerName, firstName: speech.firstName, product: speech.product, nextCall, link: '' });
    return {
      lines,
      message: fill(speech.lines.message),
      ask: fill(speech.lines.ask),
      goodbye: fill(speech.lines.goodbye),
      formSent: fill(speech.lines.formSent),
      // Left on a machine (C16): on the customer's last try, the one that promises no other call.
      voicemail: fill(speech.lastTry ? speech.lines.lastVoicemail : speech.lines.voicemail),
    };
  };

  /**
   * A list customer's 1 nobody took (F22) - nobody free at the 1, the ring run out,
   * the hold over: Seri's, when she can take a call for their list's bucket - her
   * TwiML in `intake`, her end at `/auto/ai-after` as on her own calls. Null when
   * she cannot - automated calls without her, a lead's call, her greeting not to be
   * had - for today's busy line, `transfer_missed`, and the Missed calls card.
   */
  const listToSeriTwiml = async (callId: number, via: 'press_1' | 'ring' | 'hold'): Promise<string | null> => {
    if (!deps.seriCanTake) return null;
    try {
      const ac = autoCalls();
      if (!(await ac.handListCallToSeri(callId, deps.seriCanTake, via))) return null;
      const greeting = await ac.seriGreeting(callId, deps.openAiKey ?? '', { mode: 'intake' });
      if (greeting === null) {
        log.warn('auto_call.seri_unavailable', { callId });
        return null;
      }
      log.info('auto_call.list_to_seri', { callId, via });
      return seriTwiml(deps.twilio!, { callId, greeting, mode: 'intake' });
    } catch (err) {
      log.error('auto_call.list_to_seri_failed', { callId, err: errText(err) });
      return null;
    }
  };

  /**
   * Her own call's yes nobody took (F23) - the ring run out, the hold over, nobody to
   * ring: she comes back on the line, once, when she can take it - her comeback in
   * `intake` ("Sorry, nobody could pick up just now"), her end at `/auto/ai-after`.
   * Null when she cannot, or for a list customer's call (F22's), for today's busy line.
   */
  const comebackTwiml = async (callId: number): Promise<string | null> => {
    if (!deps.seriCanTake) return null;
    try {
      const ac = autoCalls();
      if (!(await ac.seriComesBack(callId, deps.seriCanTake))) return null;
      const greeting = await ac.seriGreeting(callId, deps.openAiKey ?? '', { mode: 'intake', back: true });
      if (greeting === null) {
        log.warn('auto_call.seri_unavailable', { callId });
        return null;
      }
      log.info('auto_call.seri_back', { callId });
      return seriTwiml(deps.twilio!, { callId, greeting, mode: 'intake', back: true });
    } catch (err) {
      log.error('auto_call.seri_back_failed', { callId, err: errText(err) });
      return null;
    }
  };

  /** Nobody took a yes: a list customer's 1 to Seri (F22), or Seri back on her own call (F23) - null for the busy line. */
  const nobodyTookYes = async (callId: number, via: 'press_1' | 'ring' | 'hold'): Promise<string | null> =>
    (await listToSeriTwiml(callId, via)) ?? (via === 'press_1' ? null : await comebackTwiml(callId));

  /**
   * A list customer's 1 put through (C15, made for C14's transfer): "Connecting
   * you now", then as Seri's "yes" - everyone free rung, nobody holding them; on
   * hold for someone on a call; or, nobody at all, to Seri (F22) - else the busy
   * line, kept `transfer_missed`.
   */
  const planListYes = async (call: { callId: number; callSid: string }, lines: CallLines): Promise<string> => {
    const ac = autoCalls();
    const [context, free, onCall] = await Promise.all([
      ac.transferContext(call.callId),
      ac.freePeople(),
      ac.someoneOnOrJustOffCall(call.callId),
    ]);
    if (!context) return hangupTwiml();
    const plan = planTransfer(lines, { kind: 'transfer', say: [LIST_CONNECTING_LINE] }, { free, holder: null, onCall });
    if (plan.kind === 'end') {
      const seri = await listToSeriTwiml(call.callId, 'press_1');
      if (seri) return seri;
      await ac.listCallResult(call.callId, { result: 'transfer_missed' });
    }
    return yesTwiml(call, lines, { plan, party: context });
  };

  /**
   * The people a planned transfer rings: from a "yes" (`yesTwiml`), after the
   * recording notice, and again from `/auto/after` when the lead's own agent
   * let it ring out - the notice already said. One copy since review Q4,
   * 2026-11-23.
   */
  const ringTwiml = async (
    call: { callId: number; callSid: string },
    lines: CallLines,
    plan: Extract<TransferPlan, { kind: 'ring' }>,
    opts: { party: RingParty; notice: boolean }
  ): Promise<string> => {
    log.info('auto_call.transfer', { callId: call.callId, rung: plan.agentIds.length, holderFirst: plan.holderFirst });
    return transferTwiml(deps.twilio!, {
      callId: call.callId,
      callSid: call.callSid,
      lines,
      say: plan.say,
      notice: opts.notice,
      agentIds: plan.agentIds,
      holderFirst: plan.holderFirst,
      party: opts.party,
      ringSeconds: await autoCalls().readRingSeconds(),
    });
  };

  /** The lead put on hold for someone on a call (T16) - marked so now; the notice as for `ringTwiml`. */
  const holdNowTwiml = async (
    callId: number,
    lines: CallLines,
    plan: Extract<TransferPlan, { kind: 'hold' }>,
    notice: boolean
  ): Promise<string> => {
    await autoCalls().holdCall(callId);
    log.info('auto_call.hold', { callId });
    return holdTwiml(deps.twilio!, { callId, lines, say: plan.say, track: null, notice });
  };

  /**
   * Seri cannot take the call, or failed during it (B51, B54): a person calls
   * them instead. Booked first, whatever becomes of the goodbye - the lead must
   * not be lost - due now, open to everyone, so they are first in the queue
   * (A16); then the goodbye, in the bucket's voice, and the call ends.
   */
  const goodbyeTwiml = async (
    callId: number,
    path: string,
    goodbye: { say: string[]; note: string },
    because: 'seri_failed' | 'seri_unavailable'
  ): Promise<string> => {
    const ac = autoCalls();
    const hours = await ac.readCallHours();
    const kept = await ac.keepCallResult({
      callId,
      result: 'callback_booked',
      blockNumber: false,
      callback: { at: new Date(), note: goodbye.note, timeZone: hours.timeZone },
    });
    if (kept.takenByVerdict) {
      log.info('auto_call.after_takeover', { callId, path });
      return hangupTwiml();
    }
    if (kept.callbackId !== null) log.info('auto_call.callback_booked', { callId, callbackId: kept.callbackId, because });
    const lines = await ac.loadLines(callId);
    if (!lines) {
      log.error('auto_call.no_lines', { callId });
      return hangupTwiml();
    }
    return endTwiml(lines, { kind: 'end', say: goodbye.say, result: 'callback_booked' });
  };

  // The lead picked up: connected to Seri (A13, AI-AGENT.md section 2) - every
  // call is hers (B54). She cannot take it - its bucket's calls switched off
  // since the call was placed (B58), her key gone, the bucket's pack unknown: the goodbye, and
  // a person calls them back, as when she fails (B51). Anything wrong and the
  // call simply ends - the lead is never left listening to Twilio's
  // "application error".
  router.post(
    '/auto/answer',
    asyncHandler(async (req, res) => {
      res.type('text/xml');
      try {
        const call = await automatedCall(req);
        if (!call) {
          log.warn('auto_call.unknown_call', { path: req.path, callId: req.query.call });
          res.send(hangupTwiml());
          return;
        }
        // Her next-day call (F26) is hers in `call_back`; every other, her own sales call.
        const mode: SeriMode = (await autoCalls().isCallBack(call.callId)) ? 'call_back' : 'sales';
        const greeting = await autoCalls().seriGreeting(call.callId, deps.openAiKey ?? '', { mode });
        if (greeting !== null) {
          log.info('auto_call.answered', { callId: call.callId, callSid: call.callSid, to: 'seri', ...(mode === 'call_back' ? { mode } : {}) });
          res.send(seriTwiml(deps.twilio!, { callId: call.callId, greeting, mode }));
          return;
        }
        log.warn('auto_call.seri_unavailable', { callId: call.callId, callSid: call.callSid });
        res.send(
          await goodbyeTwiml(call.callId, req.path, { say: [NO_SCRIPT_GOODBYE], note: DROPPED_CALLBACK_NOTE }, 'seri_unavailable')
        );
      } catch (err) {
        log.error('auto_call.answer_failed', { callId: req.query.call, err: errText(err) });
        res.send(hangupTwiml());
      }
    })
  );

  /**
   * A call back Seri booked, checked once more against the agents' hours (A15)
   * - the relay checked it before she could take the action (`toHandoff`), so
   * a refusal here is a bug, to be logged once it is booked; it is booked all
   * the same, since the lead was told someone would call then.
   */
  const checkedCallback = async (booked: Extract<Handoff, { action: 'book_callback' }>) => {
    const at = new Date(booked.at);
    const check = checkCallbackTime(at, booked.timeZone, await autoCalls().readCallHours(), new Date());
    return { callback: { at, note: booked.reason, timeZone: booked.timeZone }, refused: check.ok ? null : check.why };
  };

  /**
   * `/auto/ai-after`'s answer to Twilio. `textLink` is told the lead to text
   * the link to - once, for the request that saved `link_sent` - so it goes
   * after Twilio has its answer (T14).
   */
  const afterSeriTwiml = async (req: Request, textLink: (link: { leadId: number; callId: number }) => void): Promise<string> => {
    const call = await automatedCall(req);
    if (!call) {
      log.warn('auto_call.unknown_call', { path: req.path, callId: req.query.call });
      return hangupTwiml();
    }
    const ac = autoCalls();
    // The voicemail message took the call while she talked (T18): the end of
    // her session is the page it replaced. Nothing follows from it.
    if (await ac.takenByVerdict(call.callId)) {
      log.info('auto_call.after_takeover', { callId: call.callId, path: req.path });
      return hangupTwiml();
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const status = sessionStatus(field(body, 'SessionStatus'));
    const hungUp = status === 'completed' || field(body, 'CallStatus') === 'completed';
    // Ended by us: the action in `HandoffData`. Otherwise Twilio sends none,
    // and the relay's own record says what she had ended with, if anything;
    // failed with nothing recorded, a fallback: the goodbye.
    const recorded = status === 'ended' ? null : await ac.recordedHandoff(call.callId);
    const handoff: Handoff | null =
      status === 'ended'
        ? fromHandoff(field(body, 'HandoffData'))
        : status === 'failed'
          ? (recorded ?? fallbackHandoff('twilio_failed'))
          : recorded;
    // Recorded once, by whichever comes first - the relay, or this when the
    // relay never could: Twilio's side failing (A12). A17 counts fallbacks.
    if (handoff && status !== 'completed') await ac.endAiCall(call.callId, handoff);

    const next = afterSeri(handoff, hungUp);
    log.info('auto_call.ai_after', {
      callId: call.callId,
      status,
      action: handoff?.action ?? null,
      hungUp,
      ...(status === 'failed' ? { errorCode: field(body, 'ErrorCode') || null } : {}),
      ...(handoff?.action === 'fallback' ? { why: handoff.why } : {}),
    });

    if (next.kind === 'end') {
      const booking = next.callback && (await checkedCallback(next.callback));
      const { saved, leadId, takenByVerdict, callbackId } = await ac.keepCallResult({
        callId: call.callId,
        result: next.result,
        blockNumber: next.blockNumber,
        callback: booking ? booking.callback : null,
      });
      if (takenByVerdict) log.info('auto_call.after_takeover', { callId: call.callId, path: req.path });
      else if (next.sendLink && saved && leadId !== null) textLink({ leadId, callId: call.callId });
      if (callbackId !== null) {
        log.info('auto_call.callback_booked', { callId: call.callId, callbackId });
        if (booking?.refused) log.error('auto_call.callback_time_refused', { callId: call.callId, callbackId, why: booking.refused });
      }
      return hangupTwiml();
    }

    if (next.kind === 'goodbye') return goodbyeTwiml(call.callId, req.path, next, 'seri_failed');

    // Her "Great, connecting you now." is said: the recording notice, then the
    // transfer, in the bucket's lines (B53).
    const lines = await ac.loadLines(call.callId);
    if (!lines) {
      log.error('auto_call.no_lines', { callId: call.callId });
      return hangupTwiml();
    }
    const yes = await planYes(call.callId, lines, { kind: 'transfer', say: [] });
    // Nobody to ring and nobody coming by now: she comes back at once (F23).
    if (yes.plan.kind === 'end') {
      const back = await comebackTwiml(call.callId);
      if (back) return back;
    }
    const kept = await ac.keepCallResult({
      callId: call.callId,
      result: yes.plan.kind === 'end' ? yes.plan.result : null,
      blockNumber: false,
    });
    if (kept.takenByVerdict) {
      log.info('auto_call.after_takeover', { callId: call.callId, path: req.path });
      return hangupTwiml();
    }
    return yesTwiml(call, lines, yes);
  };

  // Seri's part of the call is over - A14, AI-AGENT.md section 3. Her action
  // carried out: a transfer put through, the link texted, a stop blocked, a
  // goodbye's result saved - and nothing said that she has said; or, when she
  // failed, a goodbye and a call back (`afterSeri`, B51). The lead hung up: what she had already
  // ended with is still carried out where it needs no one on the line.
  router.post(
    '/auto/ai-after',
    asyncHandler(async (req, res) => {
      res.type('text/xml');
      let reply = hangupTwiml();
      /** The lead to text the link to, once Twilio has its answer. */
      // Set in the callback, which the compiler cannot follow: typed, not narrowed to null.
      let linkFor = null as { leadId: number; callId: number } | null;
      try {
        reply = await afterSeriTwiml(req, (link) => (linkFor = link));
      } catch (err) {
        log.error('auto_call.ai_after_failed', { callId: req.query.call, err: errText(err) });
        reply = hangupTwiml();
      }
      res.send(reply);
      // Never throws: a text that could not be sent is logged, and the result
      // is already saved as `link_sent`.
      if (linkFor !== null) await leadTexts().sendCallLinkText(linkFor.leadId, linkFor.callId);
    })
  );

  /** A call to us Seri could take, ended: `missed`, no person having taken it - never texted (F18). */
  const endCallToUs = async (callSid: string): Promise<void> => {
    try {
      await recordEnd(callSid, 'no-answer', 0);
    } catch (err) {
      log.error('call.end_not_recorded', { callSid, err: errText(err) });
    }
  };

  /**
   * Seri cannot carry on with a caller on a call to us (F18, F19): a person calls
   * them, booked first - due now, nobody's, so they are first in the queue - then
   * the goodbye, and the call ends `missed`.
   */
  const seriFailedTwiml = async (callId: number, callSid: string): Promise<string> => {
    const ac = autoCalls();
    const hours = await ac.readCallHours();
    const kept = await ac.keepCallResult({
      callId,
      result: 'callback_booked',
      blockNumber: false,
      callback: { at: new Date(), note: DROPPED_CALLBACK_NOTE, timeZone: hours.timeZone },
    });
    if (kept.callbackId !== null) log.info('call.seri_callback_booked', { callId, callbackId: kept.callbackId, because: 'seri_failed' });
    await endCallToUs(callSid);
    return missedCallTwiml(NO_SCRIPT_GOODBYE);
  };

  /**
   * Her transfer on a call to us (F21, docs/MISSED-CALLS.md, step 7): the lead's
   * own agent alone if they are free, else everyone free (at most ten) - a list
   * customer, everyone free - rung through `/incoming/claim`, so whoever accepts
   * takes the call (`takeIncomingCall`); the ring's end goes to `/incoming/seri-back`.
   * Nobody free by now: as nobody taking it (`nobodyTookTwiml`).
   */
  const seriTransferTwiml = async (callId: number, callSid: string): Promise<string> => {
    const ac = autoCalls();
    const [context, free] = await Promise.all([ac.transferContext(callId), ac.freePeople()]);
    if (!context) return hangupTwiml();
    const holder = context.heldBy !== null && free.includes(context.heldBy) ? context.heldBy : null;
    const agentIds = holder !== null ? [holder] : free.slice(0, MAX_RUNG_AT_ONCE);
    if (agentIds.length === 0) return nobodyTookTwiml(callId, callSid, false);
    log.info('call.seri_transfer', { callId, rung: agentIds.length, holderFirst: holder !== null });
    const after = `${INCOMING_SERI_BACK_PATH}?call=${callId}`;
    return context.kind === 'lead'
      ? ringEveryoneTwiml(deps.twilio!, agentIds, context.lead, callSid, after)
      : ringListCallBackTwiml(
          deps.twilio!,
          agentIds,
          { id: context.customer.id, firstName: context.customer.firstName, listName: context.customer.listName },
          callId,
          callSid,
          after
        );
  };

  /**
   * Nobody took her transfer on a call to us (F21): she comes back on the call - her
   * comeback (F10), once: "Sorry, nobody could pick up just now", and on with the
   * details. Come back once already (`back`), or not to be had: a goodbye, and a
   * person calls them back, due now - `transfer_missed`, booked first.
   */
  const nobodyTookTwiml = async (callId: number, callSid: string, back: boolean): Promise<string> => {
    const ac = autoCalls();
    if (!back) {
      try {
        const greeting = await ac.seriGreeting(callId, deps.openAiKey ?? '', { mode: 'intake', back: true });
        if (greeting !== null) {
          log.info('call.seri_back', { callId });
          return seriTwiml(deps.twilio!, { callId, greeting, mode: 'intake', back: true, actionPath: INCOMING_SERI_AFTER_PATH });
        }
      } catch (err) {
        log.error('call.seri_back_failed', { callId, err: errText(err) });
      }
    }
    const hours = await ac.readCallHours();
    const kept = await ac.keepCallResult({
      callId,
      result: 'transfer_missed',
      blockNumber: false,
      callback: { at: new Date(), note: TRANSFER_MISSED_NOTE, timeZone: hours.timeZone },
    });
    if (kept.callbackId !== null) log.info('call.seri_callback_booked', { callId, callbackId: kept.callbackId, because: 'transfer_missed' });
    await endCallToUs(callSid);
    return missedCallTwiml(NOBODY_TOOK_GOODBYE);
  };

  /**
   * A call to us handed to Seri (F19): her TwiML in `intake`, her part's end at
   * `/incoming/seri-after` (F18), greeted for a call to us - the brand, and her
   * first question (F14). Her greeting not to be had - the bucket's calls switched
   * off, or its pack gone, since the call came in - is her failing: a goodbye, and
   * a callback due now (`seriFailedTwiml`). Anything wrong, the same.
   */
  const seriAnswersTwiml = async (callId: number, callSid: string): Promise<string> => {
    try {
      const greeting = await autoCalls().seriGreeting(callId, deps.openAiKey ?? '', { mode: 'intake' });
      if (greeting !== null) return seriTwiml(deps.twilio!, { callId, greeting, mode: 'intake', actionPath: INCOMING_SERI_AFTER_PATH });
      log.warn('call.seri_unavailable', { callId });
    } catch (err) {
      log.error('call.seri_answer_failed', { callId, err: errText(err) });
    }
    try {
      return await seriFailedTwiml(callId, callSid);
    } catch (err) {
      log.error('call.seri_answer_failed', { callId, err: errText(err) });
      return missedCallTwiml(NO_SCRIPT_GOODBYE);
    }
  };

  /**
   * `/incoming/seri-after`'s answer to Twilio (F18): Seri's part of a call to us
   * is over - she ended it, or the caller hung up. As `afterSeriTwiml` for her own
   * calls, with no verdict to wait on - nobody answered a call they made - and the
   * call ended here, as nothing else reports its end: saved `missed` - no person
   * took it - with no text and no missed-call callback (`finishCall`). Her result
   * kept first (`keepCallResult`): her callback, a stop, `hung_up` when she ended
   * with nothing. When she failed, a goodbye and a callback due now. A transfer
   * rings someone (`seriTransferTwiml`, F21). `textLink` as for her own calls.
   */
  const seriAfterTwiml = async (req: Request, textLink: (link: { leadId: number; callId: number }) => void): Promise<string> => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const callId = autoCallId(req.query.call);
    const callSid = field(body, 'CallSid');
    const ac = autoCalls();
    if (callId === null || !callSid || !(await ac.seriCallToUs(callId, callSid))) {
      log.warn('call.unknown_seri_call', { path: req.path, callId: req.query.call });
      return hangupTwiml();
    }

    const status = sessionStatus(field(body, 'SessionStatus'));
    const hungUp = status === 'completed' || field(body, 'CallStatus') === 'completed';
    const recorded = status === 'ended' ? null : await ac.recordedHandoff(callId);
    const handoff: Handoff | null =
      status === 'ended'
        ? fromHandoff(field(body, 'HandoffData'))
        : status === 'failed'
          ? (recorded ?? fallbackHandoff('twilio_failed'))
          : recorded;
    if (handoff && status !== 'completed') await ac.endAiCall(callId, handoff);

    const next = afterSeri(handoff, hungUp);
    log.info('call.seri_after', {
      callId,
      status,
      action: handoff?.action ?? null,
      hungUp,
      ...(status === 'failed' ? { errorCode: field(body, 'ErrorCode') || null } : {}),
      ...(handoff?.action === 'fallback' ? { why: handoff.why } : {}),
    });


    // A yes to a person (F21): rung through the claim, the ring's end back to her.
    if (next.kind === 'transfer') return seriTransferTwiml(callId, callSid);
    // She failed while they listen.
    if (next.kind === 'goodbye') return seriFailedTwiml(callId, callSid);

    const booking = next.callback && (await checkedCallback(next.callback));
    const { saved, leadId, callbackId } = await ac.keepCallResult({
      callId,
      result: next.result ?? 'hung_up',
      blockNumber: next.blockNumber,
      callback: booking ? booking.callback : null,
    });
    if (callbackId !== null) {
      log.info('call.seri_callback_booked', { callId, callbackId });
      if (booking?.refused) log.error('auto_call.callback_time_refused', { callId, callbackId, why: booking.refused });
    }
    await endCallToUs(callSid);
    if (next.sendLink && saved && leadId !== null) textLink({ leadId, callId });
    return hangupTwiml();
  };

  // Her transfer's ring on a call to us is over - F21: taken and over - the call
  // ended answered, `transferred`; nobody took it - back to her, or the goodbye; the
  // caller gone as it rang - `transfer_missed`, ended. Whoever let it ring out is
  // switched off after the answer, as for any ring to everyone (F06).
  router.post(
    '/incoming/seri-back',
    asyncHandler(async (req, res) => {
      res.type('text/xml');
      const body = (req.body ?? {}) as Record<string, unknown>;
      const callId = autoCallId(req.query.call);
      const callSid = field(body, 'CallSid');
      const dialStatus = field(body, 'DialCallStatus');
      const hungUp = field(body, 'CallStatus') === 'completed';
      let reply = hangupTwiml();
      try {
        const ac = autoCalls();
        const call = callId !== null && callSid ? await ac.seriCallToUs(callId, callSid) : null;
        if (!call || callId === null) {
          log.warn('call.unknown_seri_call', { path: req.path, callId: req.query.call });
          res.send(reply);
          return;
        }
        const taken = (dialStatus === 'completed' || dialStatus === 'answered') && (await db().incomingTakenBy(callSid)) !== null;
        if (taken) {
          await ac.keepCallResult({ callId, result: 'transferred', blockNumber: false });
          await recordEnd(callSid, 'completed', body.DialCallDuration);
          log.info('call.seri_transferred', { callId });
          res.send(emptyTwiml());
          return;
        }
        if (hungUp) {
          await ac.keepCallResult({ callId, result: 'transfer_missed', blockNumber: false });
          await endCallToUs(callSid);
        } else {
          reply = await nobodyTookTwiml(callId, callSid, call.back);
        }
      } catch (err) {
        log.error('call.seri_back_failed', { callId: req.query.call, err: errText(err) });
      }
      res.send(reply);
      await switchOffRungOut(callSid, dialStatus, true, hungUp);
    })
  );

  // Seri's part of a call to us is over - F18, docs/MISSED-CALLS.md: her
  // `<Connect>`'s action, however the session ended. Her result kept and the call
  // ended; a goodbye when she failed. Anything wrong and the call simply ends.
  router.post(
    '/incoming/seri-after',
    asyncHandler(async (req, res) => {
      res.type('text/xml');
      let reply = hangupTwiml();
      // Set in the callback, which the compiler cannot follow: typed, not narrowed to null.
      let linkFor = null as { leadId: number; callId: number } | null;
      try {
        reply = await seriAfterTwiml(req, (link) => (linkFor = link));
      } catch (err) {
        log.error('call.seri_after_failed', { callId: req.query.call, err: errText(err) });
        reply = hangupTwiml();
      }
      res.send(reply);
      if (linkFor !== null) await leadTexts().sendCallLinkText(linkFor.leadId, linkFor.callId);
    })
  );

  // How the call ended: saved as every call's end is (`finishCall`), on the
  // row this address names - and a call with no result yet is given one:
  // unanswered, or hung up (T13).
  router.post(
    '/auto/status',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const call = await automatedCall(req);
      if (call) {
        await recordEnd(call.callSid, body.CallStatus, body.CallDuration);
        await autoCalls().settleAutomatedCall(call.callId);
      } else {
        log.warn('auto_call.unknown_call', { path: req.path, callId: req.query.call });
      }
      res.sendStatus(204);
    })
  );

  // Who picked up: kept on the row, as for an agent's call - then acted on
  // (T18, `onVerdict`): a machine gets the voicemail message, a fax is hung up
  // on, and a person - or a "machine" Twilio got wrong - carries on. Twilio
  // waits for nothing here, so it has its answer first. Only the first verdict
  // is acted on: a repeated request changes nothing. A list customer's call
  // leaves its list's voicemail, filled for them (C16); its 1 is a key pressed,
  // so a verdict after it carries on.
  router.post(
    '/auto/amd',
    asyncHandler(async (req, res) => {
      const raw = ((req.body ?? {}) as Record<string, unknown>).AnsweredBy;
      const answeredBy = answeredByFor(raw);
      const call = await automatedCall(req);
      res.sendStatus(204);
      if (!call || !answeredBy) return;
      try {
        const recorded = await db().recordAnsweredBy({ callSid: call.callSid, answeredBy });
        log.info('call.answered_by', { callSid: call.callSid, answeredBy, recorded });
        const verdict = machineVerdict(raw);
        if (!recorded || !verdict || verdict === 'person') return;
        const ac = autoCalls();
        // The bucket's message, in its voice (B50, B53) - or the list's, for a list call (C16).
        const lines = await ac.loadLines(call.callId);
        if (!lines) {
          log.error('auto_call.no_lines', { callId: call.callId });
          return;
        }
        // Seri's next-day call (F28): its own message - their name, the day they called, no offer -
        // decided first, so a list customer's does not leave the list's line.
        const back = await ac.callBackPerson(call.callId);
        const said = back ? null : await listSaid(call.callId, lines);
        const message = back
          ? {
              voice: lines.voice,
              voicemailBody: callBackVoicemailBody(lines.callBackVoicemailBody, {
                firstName: cleanFirstName(back.firstName),
                calledDay: dayWords(new Date(back.calledAt), new Date(), leadTimeZone(back.phone ?? '').zone),
              }),
            }
          : said
            ? { voice: lines.voice, voicemailBody: said.voicemail }
            : lines;
        const acted = await ac.actOnVerdict(call.callId, verdict, (action, callSid) =>
          ac.replaceCall(deps.twilio!, callSid, action === 'voicemail' ? voicemailTwiml(deps.twilio!, message) : hangupTwiml())
        );
        if (acted) log.info('auto_call.verdict', { callId: call.callId, verdict, action: acted.action, tookOver: acted.tookOver });
      } catch (err) {
        log.error('auto_call.verdict_failed', { callId: call.callId, err: errText(err) });
      }
    })
  );

  // A person accepted the transfer - Twilio runs this on their leg, before
  // they are connected (T15a). The lead becomes theirs (`takeTransfer`). The
  // leg is the person's: the automated call is its parent, and the person is
  // who it rang (`To`, our signed browser name). Anything wrong after they
  // accepted still connects them - the lead is waiting for a person.
  router.post(
    '/auto/claim',
    asyncHandler(async (req, res) => {
      res.type('text/xml');
      const body = (req.body ?? {}) as Record<string, unknown>;
      const callId = autoCallId(req.query.call);
      const parentSid = field(body, 'ParentCallSid');
      const agentId = agentIdFromIdentity(body.To, deps.twilio!.identityPrefix);
      if (callId === null || !parentSid || agentId === null) {
        log.warn('auto_call.unknown_call', { path: req.path, callId: req.query.call });
        res.send(hangupTwiml());
        return;
      }
      try {
        const ac = autoCalls();
        const taken = (await ac.linkAutomatedCall(callId, parentSid))
          ? await ac.takeTransfer(callId, agentId)
          : ({ ok: false, reason: 'not_found' } as const);
        if (!taken.ok) {
          log.warn('auto_call.transfer_refused', { callId, agentId, reason: taken.reason });
          res.send(hangupTwiml());
          return;
        }
        log.info('auto_call.transferred', {
          callId,
          agentId,
          leadId: taken.leadId,
          tookOverFrom: taken.tookOverFrom,
          ...('listCustomerId' in taken ? { listCustomerId: taken.listCustomerId } : {}),
        });
      } catch (err) {
        log.error('auto_call.claim_failed', { callId, agentId, err: errText(err) });
      }
      res.send(emptyTwiml());
    })
  );

  // The transfer's ringing is over. Someone took it and they talked: nothing
  // more to say. The lead's own agent, rung alone first, let it ring out:
  // everyone else free is rung now (T15b). Otherwise nobody took it - or the
  // lead hung up while it rang: `transfer_missed`, so an agent calls them
  // back, and the busy line if they are still there (T15a). Whoever let it
  // ring out has their switch turned off, once Twilio has its answer (T15c).
  router.post(
    '/auto/after',
    asyncHandler(async (req, res) => {
      res.type('text/xml');
      const body = (req.body ?? {}) as Record<string, unknown>;
      const status = field(body, 'DialCallStatus');
      if (status === 'completed' || status === 'answered') {
        // `completed` once someone accepted - even when `/auto/claim` refused them and their leg hung up: taken only if
        // the call is someone's (review H9, 2026-11-22). Not taken, it ends as any ring nobody took; the database
        // failing to say, taken, as before.
        const callId = autoCallId(req.query.call);
        const taken = callId === null ? true : await autoCalls().transferTakenBy(callId).then((agentId) => agentId !== null, () => true);
        if (taken) {
          res.send(emptyTwiml());
          return;
        }
        log.warn('auto_call.ring_not_taken', { callId, dialStatus: status });
      }
      /** Who was rung, and the call - to switch off whoever let it ring out, once Twilio has its answer. */
      let missed: { callId: number; callSid: string; rung: number[]; hungUp: boolean } | null = null;
      let seriReply: string | null = null;
      let reply = hangupTwiml();
      try {
        const call = await automatedCall(req);
        if (!call) {
          log.warn('auto_call.unknown_call', { path: req.path, callId: req.query.call });
          res.send(reply);
          return;
        }
        const ac = autoCalls();
        // The voicemail message took the call while it rang (T18): the ring
        // was cut short by it, not let run out - nobody is switched off, and
        // nothing more is said.
        if (await ac.takenByVerdict(call.callId)) {
          log.info('auto_call.after_takeover', { callId: call.callId, path: req.path, dialStatus: status });
          res.send(reply);
          return;
        }
        const hungUp = field(body, 'CallStatus') === 'completed';

        // A lead on hold offered to whoever came free, not taken (T17): the
        // offer ended, and back on hold - unless the lead hung up meanwhile.
        const offerId = autoCallId(req.query.offer);
        if (offerId !== null) {
          // Declined is the browser saying no (`busy`); a ring that never
          // completed - `failed`, `canceled` - is neither theirs nor a decline.
          const outcome = hungUp ? 'hung_up' : status === 'no-answer' ? 'missed' : status === 'busy' ? 'declined' : 'failed';
          const agentId = await ac.endOffer(call.callId, offerId, outcome);
          missed = { callId: call.callId, callSid: call.callSid, rung: agentId === null ? [] : [agentId], hungUp };
          log.info('auto_call.offer_not_taken', { callId: call.callId, offerId, agentId, outcome, dialStatus: status });
          const lines = hungUp ? null : await ac.loadLines(call.callId);
          if (hungUp) await ac.missTransfer(call.callId);
          else if (lines) reply = backOnHold(call.callId, lines);
        } else {
          const holder = autoCallId(req.query.holder);
          missed = {
            callId: call.callId,
            callSid: call.callSid,
            rung: holder !== null ? [holder] : rungFrom(req.query.rung),
            hungUp,
          };
          const ringOthers = holder !== null && !hungUp;
          const [lines, free, context, onCall] = await Promise.all([
            ac.loadLines(call.callId),
            ringOthers ? ac.freePeople() : Promise.resolve([]),
            ringOthers ? ac.transferContext(call.callId) : Promise.resolve(null),
            hungUp ? Promise.resolve(false) : ac.someoneOnOrJustOffCall(call.callId),
          ]);

          // What follows: everyone else free rung, after the lead's own agent
          // (T15b); on hold for someone on a call (T16); or the busy line.
          let plan: TransferPlan | null = null;
          if (holder !== null && !hungUp && lines && context) {
            log.info('auto_call.holder_not_taken', { callId: call.callId, agentId: holder, dialStatus: status });
            plan = planAfterHolder(lines, { free, holder, onCall });
          } else if (lines && !hungUp) {
            plan = planNobodyTook(lines, { onCall });
          }

          // The notice was said before the first ring; a ring here is never the holder first (`planAfterHolder`).
          if (plan?.kind === 'ring' && lines && context) {
            reply = await ringTwiml(call, lines, plan, { party: context, notice: false });
          } else if (plan?.kind === 'hold' && lines) {
            reply = await holdNowTwiml(call.callId, lines, plan, false);
          } else if (plan?.kind === 'end' && (seriReply = await nobodyTookYes(call.callId, 'ring'))) {
            // A list customer's 1 rung out, the caller there: to Seri (F22); her own yes - she comes back (F23).
            reply = seriReply;
          } else {
            await ac.missTransfer(call.callId);
            log.info('auto_call.transfer_missed', {
              callId: call.callId,
              reason: hungUp ? 'hung_up' : 'not_taken',
              dialStatus: status,
            });
            if (plan?.kind === 'end' && lines) {
              reply = endTwiml(lines, plan);
            }
          }
        }
      } catch (err) {
        log.error('auto_call.after_failed', { callId: req.query.call, err: errText(err) });
        reply = hangupTwiml();
      }
      res.send(reply);

      // Twilio has its answer. Only a ring that ran out turns a switch off -
      // asked of Twilio when several were rung, and not at all when it was
      // taken, declined or the lead hung up (`rangOut`).
      if (missed && !missed.hungUp && status === 'no-answer' && missed.rung.length > 0) {
        try {
          const ac = autoCalls();
          const rings = missed.rung.length > 1 ? await ac.transferRings(deps.twilio!, missed.callSid) : [];
          if (rings === null) log.warn('auto_call.rings_unread', { callId: missed.callId });
          const byAgent = latestRingByAgent(rings ?? [], deps.twilio!.identityPrefix);
          for (const agentId of rangOut({ dialStatus: status, hungUp: missed.hungUp, rung: missed.rung, rings: byAgent })) {
            const switchedOff = await ac.switchOffAfterMissedRing(agentId, missed.callId);
            log.info('auto_call.ring_missed', { callId: missed.callId, agentId, switchedOff });
          }
        } catch (err) {
          log.error('auto_call.switch_off_failed', { callId: missed.callId, err: errText(err) });
        }
      }
    })
  );

  // A lead waiting on hold (T16) - Twilio asks when a track of hold music
  // ends, and the hold watcher sends them here when they should not wait any
  // more (`api/hold-watch.ts`). Someone may yet take them, and not the safety
  // stop yet: their place, then the next track. Otherwise the busy line -
  // `transfer_missed`, so an agent calls them back. While they are ringing
  // someone who came free (T17), this is the music page's own request, sent as
  // the music was cut for that ring: it changes nothing and repeats the ring -
  // Twilio follows the ring's redirect, not this.
  router.post(
    '/auto/hold',
    asyncHandler(async (req, res) => {
      res.type('text/xml');
      let reply = hangupTwiml();
      try {
        const call = await automatedCall(req);
        const hungUp = field((req.body ?? {}) as Record<string, unknown>, 'CallStatus') === 'completed';
        if (!call || hungUp) {
          if (!call) log.warn('auto_call.unknown_call', { path: req.path, callId: req.query.call });
          res.send(reply);
          return;
        }
        const ac = autoCalls();
        const [lines, state, live, maxSeconds] = await Promise.all([
          ac.loadLines(call.callId),
          ac.holdState(call.callId),
          ac.liveOffer(call.callId),
          ac.readHoldMaxSeconds(),
        ]);
        const coming = state && !live ? await ac.someoneComing(call.callId) : false;
        let seriReply: string | null = null;
        if (!lines) {
          log.error('auto_call.no_lines', { callId: call.callId });
        } else if (state && live) {
          reply = (await offerTwiml(call, live, lines)) ?? reply;
        } else if (state && holdGoesOn({ waitedSeconds: state.waitedSeconds, maxSeconds, someoneComing: coming })) {
          const track = holdTrackIndex(req.query.track, state.waitedSeconds);
          reply = holdTwiml(deps.twilio!, {
            callId: call.callId,
            lines,
            say: [placeLine(lines, state.place)],
            track: holdTrack(track),
            nextTrack: track + 1,
          });
        } else if (state && (seriReply = await nobodyTookYes(call.callId, 'hold'))) {
          // The hold over with nobody: a list customer's to Seri (F22), her own yes back to her (F23) - the hold over for it.
          reply = seriReply;
        } else {
          // Not waiting any more - or no longer on hold at all, when the
          // watcher and the music's end both sent it here: the busy line.
          await ac.missTransfer(call.callId);
          log.info('auto_call.hold_ended', {
            callId: call.callId,
            reason: !state ? 'not_on_hold' : coming ? 'waited_too_long' : 'nobody_coming',
            waitedSeconds: state?.waitedSeconds ?? null,
            // The watcher cutting the music, or the music's own end.
            via: req.query.via === 'watcher' ? 'watcher' : 'music',
          });
          reply = endTwiml(lines, { kind: 'end', say: [lines.busyBody], result: 'transfer_missed' });
        }
      } catch (err) {
        log.error('auto_call.hold_failed', { callId: req.query.call, err: errText(err) });
        reply = hangupTwiml();
      }
      res.send(reply);
    })
  );

  // A lead on hold, sent here to ring the person who came free (T17) - the
  // offer the address names, while it is still open. Gone - ended, or never
  // heard back - back on hold, where it is decided again.
  router.post(
    '/auto/offer',
    asyncHandler(async (req, res) => {
      res.type('text/xml');
      let reply = hangupTwiml();
      try {
        const call = await automatedCall(req);
        const offerId = autoCallId(req.query.offer);
        const hungUp = field((req.body ?? {}) as Record<string, unknown>, 'CallStatus') === 'completed';
        if (!call || offerId === null) {
          log.warn('auto_call.unknown_call', { path: req.path, callId: req.query.call });
          res.send(reply);
          return;
        }
        const ac = autoCalls();
        // The lead hung up as the music was cut: the offer is over, never rung.
        if (hungUp) {
          await ac.endOffer(call.callId, offerId, 'hung_up');
          res.send(reply);
          return;
        }
        const [lines, offer] = await Promise.all([ac.loadLines(call.callId), ac.liveOffer(call.callId, offerId)]);
        if (!lines) {
          log.error('auto_call.no_lines', { callId: call.callId });
        } else if (offer) {
          const ring = await offerTwiml(call, offer, lines);
          if (ring) {
            log.info('auto_call.offer_ringing', { callId: call.callId, offerId, agentId: offer.agentId });
            reply = ring;
          } else {
            await ac.endOffer(call.callId, offerId, 'unsent');
            reply = backOnHold(call.callId, lines);
          }
        } else {
          reply = backOnHold(call.callId, lines);
        }
      } catch (err) {
        log.error('auto_call.offer_failed', { callId: req.query.call, err: errText(err) });
        reply = hangupTwiml();
      }
      res.send(reply);
    })
  );

  // A list customer's call answered (C15, CALL-LISTS.md "The call"): a second
  // of quiet, then the list's message and ask, keys only. Nothing found, or the
  // database down - a quiet hang-up, never Twilio's "application error".
  router.post(
    '/auto/list-answer',
    asyncHandler(async (req, res) => {
      res.type('text/xml');
      let reply = hangupTwiml();
      try {
        const call = await automatedCall(req);
        const said = call ? await listSaid(call.callId) : null;
        if (!call || !said) {
          log.warn('auto_call.unknown_call', { path: req.path, callId: req.query.call });
        } else {
          log.info('auto_call.answered', { callId: call.callId, callSid: call.callSid, to: 'list' });
          reply = listCallTwiml(deps.twilio!, { callId: call.callId, lines: said.lines, message: said.message, ask: said.ask, asking: 1 });
        }
      } catch (err) {
        log.error('auto_call.answer_failed', { callId: req.query.call, err: errText(err) });
        reply = hangupTwiml();
      }
      res.send(reply);
    })
  );

  // A list customer's key, or none after the ask (C15). 1: kept, and put through.
  // 2 (C17): kept with their link made ready, the form-sent line said - the call
  // ends `link_sent` - and the link texted once Twilio has its answer, never
  // keeping the call waiting on EZ Texting (`sendFormText`).
  // Anything else, or nothing: the ask again; after the second time, the goodbye,
  // kept `no_response` - unless Twilio's verdict is still to come, or a machine's
  // voicemail is about to take the call: then a silent wait, a key still heard
  // (`ask=wait`, C16, `afterSilence`). Each write checks Twilio's verdict in its
  // transaction (`listCallResult`), and nothing is done once the voicemail has
  // the call.
  router.post(
    '/auto/list-key',
    asyncHandler(async (req, res) => {
      res.type('text/xml');
      let reply = hangupTwiml();
      /** The call whose 2 is texted its link, once Twilio has its answer. */
      // Set in a branch the compiler cannot follow past the catch: typed, not narrowed to null.
      let textFor = null as number | null;
      try {
        const call = await automatedCall(req);
        const said = call ? await listSaid(call.callId) : null;
        if (!call || !said) {
          log.warn('auto_call.unknown_call', { path: req.path, callId: req.query.call });
          res.send(reply);
          return;
        }
        const ac = autoCalls();
        const key = field((req.body ?? {}) as Record<string, unknown>, 'Digits');
        const asking: ListAsking = req.query.ask === '2' ? 2 : req.query.ask === 'wait' ? 'wait' : 1;
        // The waits done so far - Twilio's own request, signed, so a number we wrote.
        const waits = asking === 'wait' ? Math.max(0, Number.parseInt(String(req.query.wait), 10) || 0) : 0;
        log.info('list_call.key', { callId: call.callId, key: key || null, asking, ...(asking === 'wait' ? { waits } : {}) });
        if (key === '1') {
          const kept = await ac.listCallResult(call.callId, { key: '1' });
          if (kept.takenByVerdict || !kept.keySaved) {
            // The voicemail has the call, or a key was kept already - Twilio
            // asking again: nothing more is done for it.
            log.info('list_call.key_ignored', { callId: call.callId, takenByVerdict: kept.takenByVerdict });
          } else {
            reply = await planListYes(call, said.lines);
          }
        } else if (key === '2') {
          const kept = await ac.listCallResult(call.callId, { key: '2', result: 'link_sent' });
          if (kept.takenByVerdict || !kept.keySaved) {
            log.info('list_call.key_ignored', { callId: call.callId, takenByVerdict: kept.takenByVerdict });
          } else {
            reply = endTwiml(said.lines, { kind: 'end', say: [said.formSent], result: 'link_sent' });
            textFor = call.callId;
          }
        } else {
          const verdict = await ac.listCallVerdict(call.callId);
          const step = afterSilence(asking, waits, verdict);
          if (step === 'taken') {
            log.info('auto_call.after_takeover', { callId: call.callId, path: req.path });
          } else if (step === 'ask_again') {
            reply = listCallTwiml(deps.twilio!, { callId: call.callId, lines: said.lines, message: null, ask: said.ask, asking: 2 });
          } else if (step === 'wait') {
            log.info('list_call.wait', { callId: call.callId, wait: waits + 1, verdict });
            reply = listWaitTwiml(deps.twilio!, { callId: call.callId, wait: waits + 1 });
          } else {
            const kept = await ac.listCallResult(call.callId, { result: 'no_response' });
            if (!kept.takenByVerdict) reply = endTwiml(said.lines, { kind: 'end', say: [said.goodbye], result: 'no_response' });
          }
        }
      } catch (err) {
        log.error('list_call.key_failed', { callId: req.query.call, err: errText(err) });
        reply = hangupTwiml();
      }
      res.send(reply);
      // Never throws: what became of the text is kept on its row and logged.
      if (textFor !== null) await autoCalls().sendFormText(textFor, formAddress(deps.twilio!));
    })
  );

  return router;
}
