/**
 * Twilio's webhooks for browser calling - Phase 4, TWILIO.md.
 *
 *   POST /api/webhooks/twilio/voice           how to connect a call the browser started
 *   POST /api/webhooks/twilio/status          how a call ended - outgoing or incoming
 *   POST /api/webhooks/twilio/answered-by     who picked up a call we placed: a person or a machine
 *   POST /api/webhooks/twilio/recording       a call's recording is ready, for its transcript
 *   POST /api/webhooks/twilio/notice          the recording notice a lead we called hears first
 *   POST /api/webhooks/twilio/incoming        a lead is calling our number
 *   POST /api/webhooks/twilio/incoming/after  ringing the agent is over: what to say
 *   POST /api/webhooks/twilio/incoming/claim  a person accepted a lead's call that rang everyone free (T19)
 *
 * And the automated call's, T12 on (AUTO-CALLS.md) - each naming the call's
 * row, `?call=<id>`, in the address Twilio signs:
 *
 *   POST /api/webhooks/twilio/auto/answer     the lead picked up: the first question - or Seri (A13)
 *   POST /api/webhooks/twilio/auto/gather     the lead answered a question, or said nothing (T13)
 *   POST /api/webhooks/twilio/auto/status     how the call ended
 *   POST /api/webhooks/twilio/auto/amd        who picked up: a person or a machine - a machine's voicemail (T18)
 *   POST /api/webhooks/twilio/auto/claim      a person accepted the transfer (T15a)
 *   POST /api/webhooks/twilio/auto/after      the transfer's ringing is over (T15a)
 *   POST /api/webhooks/twilio/auto/hold       a lead waiting on hold: their place, the music (T16)
 *   POST /api/webhooks/twilio/auto/offer      a lead on hold ringing the person who came free (T17)
 *   POST /api/webhooks/twilio/auto/ai-after   Seri's part is over: her action carried out, or the script (A14)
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
import { afterSeri, fallbackAsk, sessionStatus } from '../ai/after';
import { checkCallbackTime } from '../ai/callback-time';
import { matchSpokenChoice, type SpokenAnswer } from '../core/answers';
import {
  firstAsk,
  handleAnswer,
  holdGoesOn,
  machineVerdict,
  OPT_OUT_KEY,
  placeLine,
  planAfterHolder,
  planNobodyTook,
  planTransfer,
  rangOut,
  type CallResult,
  type CallLines,
  type TransferAction,
  type TransferPlan,
} from '../core/call-script';
import {
  agentIdFromIdentity,
  answeredByFor,
  NEUTRAL_MISSED_CALL_SPEECH,
  outcomeForStatus,
  REFUSAL_SPEECH,
  talkSeconds,
} from '../core/calls';
import {
  autoCallTwiml,
  dialTwiml,
  emptyTwiml,
  endTwiml,
  hangupTwiml,
  holdTrack,
  holdTrackIndex,
  holdTwiml,
  isFromTwilio,
  missedCallTwiml,
  recordingNoticeTwiml,
  refusalTwiml,
  ringAgentTwiml,
  ringEveryoneTwiml,
  seriTwiml,
  transferTwiml,
  voicemailTwiml,
} from '../integrations/twilio';
import type { TransferContext } from '../db/auto-calls';
import { errText, log } from '../lib/log';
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

/** The automated call's row, the script it says, and whether Seri takes it - loaded lazily, as above. */
function autoCalls() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const rows = require('../db/auto-calls') as typeof import('../db/auto-calls');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const script = require('../db/call-script') as typeof import('../db/call-script');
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
  return {
    seriGreeting: (callId: number, apiKey: string) => seri.seriGreeting(pool, callId, apiKey),
    recordedHandoff: (callId: number) => relayStore.recordedHandoff(pool, callId),
    endAiCall: (callId: number, handoff: Handoff) => relayStore.endAiCall(pool, callId, handoff),
    linkAutomatedCall: rows.linkAutomatedCall,
    keepAnswer: rows.keepAnswer,
    keepCallResult: rows.keepCallResult,
    actOnVerdict: rows.actOnVerdict,
    takenByVerdict: rows.takenByVerdict,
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
    readHoldMaxSeconds: () => script.readHoldMaxSeconds(pool),
    someoneComing: offers.someoneComing,
    liveOffer: offers.liveOffer,
    endOffer: offers.endOffer,
    readOfferRingSeconds: () => script.readOfferRingSeconds(pool),
    transferRings: twilioCalls.transferRings,
    loadScript: (callId: number) => script.loadScriptForCall(pool, callId),
    loadLines: (callId: number) => script.loadCallLines(pool, callId),
    readMinConfidence: () => script.readMinConfidence(pool),
    readRingSeconds: () => script.readRingSeconds(pool),
    readCallHours: () => script.readCallHours(pool),
  };
}

/** What a transfer's ring shows the lead said yes to - a step of the script, or none (`NO_STEP`). */
type RungStep = { id: number | null; heading: string };

/** No step: Seri's call in a bucket with no script (B53) - the ring says only that the lead said yes. */
const NO_STEP: RungStep = { id: null, heading: '' };

/** A "yes" planned against who is free (`planYes`), with the lead the ring shows. */
interface PlannedYes {
  plan: TransferPlan;
  lead: TransferContext['lead'];
}

const field = (body: Record<string, unknown>, key: string): string =>
  typeof body[key] === 'string' ? (body[key] as string) : '';

/** A positive whole number from a webhook's address - the call's row, a step - or null. */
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

/** What the lead said or pressed, as Twilio's `<Gather>` reports it. */
function spokenAnswer(body: Record<string, unknown>): SpokenAnswer {
  const confidence = Number(field(body, 'Confidence'));
  return {
    heard: field(body, 'SpeechResult') || null,
    digits: field(body, 'Digits') || null,
    confidence: field(body, 'Confidence') !== '' && confidence >= 0 && confidence <= 1 ? confidence : null,
  };
}

export function twilioWebhooksRouter(deps: AppDeps): Router {
  const router = Router();
  router.use(express.urlencoded({ extended: false, limit: '20kb' }));

  router.use((req: Request, res: Response, next: NextFunction) => {
    // The automated call's, and ringing everyone free for a lead calling back
    // (T19), exist only with automated calls on.
    const autoOnly = req.path.startsWith('/auto/') || req.path === '/incoming/claim';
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

      res.type('text/xml');

      if (!callSid || agentId === null || !Number.isInteger(leadId) || leadId < 1) {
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

  const recordEnd = async (callSid: string, status: unknown, duration: unknown): Promise<void> => {
    const outcome = outcomeForStatus(status);
    if (!callSid || !outcome) return;
    const durationSec = talkSeconds(outcome, duration);
    const { recorded, missedLeadId } = await db().finishCall({ callSid, outcome, durationSec });
    log.info('call.finished', { callSid, outcome, durationSec, recorded, missed: missedLeadId !== null });
    if (missedLeadId !== null) await leadTexts().sendMissedCallText(missedLeadId);
  };

  router.post(
    '/status',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      // The callback is on the far leg - the lead's for a call we placed, the
      // agent's browser for one we received; our row is keyed by the first
      // leg, which Twilio sends as the parent. (A ring to everyone free, T19,
      // has none: its end is `/incoming/after`'s.)
      await recordEnd(field(body, 'ParentCallSid'), body.CallStatus, body.CallDuration);

      // Always 204: there is nothing for Twilio to retry, even for a status we
      // do not record.
      res.sendStatus(204);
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
        incoming = await db().startIncomingCall({ callSid, fromPhone, ringFree: deps.autoCalls });
      } catch (err) {
        log.error('call.incoming_failed', { callSid, err: errText(err) });
        res.send(missedCallTwiml(NEUTRAL_MISSED_CALL_SPEECH));
        return;
      }

      if (incoming.kind === 'ring') {
        log.info('call.incoming', { callSid, leadId: incoming.lead.id, agentId: incoming.agentId });
        res.send(ringAgentTwiml(deps.twilio!, incoming.agentId, incoming.lead, callSid));
        return;
      }
      if (incoming.kind === 'group') {
        log.info('call.incoming', { callSid, leadId: incoming.lead.id, ring: 'group', rung: incoming.agentIds.length });
        res.send(ringEveryoneTwiml(deps.twilio!, incoming.agentIds, incoming.lead, callSid));
        return;
      }

      log.info('call.incoming', { callSid, missed: true, known: incoming.kind === 'missed' });
      if (incoming.kind === 'missed' && incoming.firstReport) {
        await leadTexts().sendMissedCallText(incoming.leadId);
      }
      res.send(missedCallTwiml(incoming.kind === 'missed' ? await missedLine({ leadId: incoming.leadId }) : NEUTRAL_MISSED_CALL_SPEECH));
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
  router.post(
    '/incoming/after',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      let status = field(body, 'DialCallStatus');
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
      try {
        await recordEnd(field(body, 'CallSid'), status, 0);
      } catch (err) {
        // The lead is listening: they still hear the message.
        log.error('call.missed_not_recorded', { callSid: field(body, 'CallSid'), err: errText(err) });
      }
      res.send(missedCallTwiml(await missedLine({ callSid: field(body, 'CallSid') })));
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
        log.info('call.taken', { callSid: parentSid, agentId, leadId: taken.leadId, tookOverFrom: taken.tookOverFrom });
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
      lead: context.lead,
      step: context.yesStep ?? NO_STEP,
      ringSeconds,
    });
  };

  /** Back on hold: straight on to `/auto/hold`, which says the place and decides again. */
  const backOnHold = (callId: number, lines: CallLines) =>
    holdTwiml(deps.twilio!, { callId, lines, say: [], track: null });

  /**
   * A "yes" to put through, planned against who is free right now - the
   * lead's own agent alone first, if they are (T15a, T15b); nobody free, on
   * hold for someone on a call (T16), or the busy line. Shared by an answer on
   * the script (`/auto/gather`) and Seri's transfer (`/auto/ai-after`, A14).
   * Its result, if it ends now, is kept by the caller before `yesTwiml`.
   */
  const planYes = async (callId: number, lines: CallLines, transfer: TransferAction): Promise<PlannedYes> => {
    const ac = autoCalls();
    const [context, free, onCall] = await Promise.all([
      ac.transferContext(callId),
      ac.freePeople(),
      ac.someoneOnOrJustOffCall(callId),
    ]);
    if (!context) throw new Error('the automated call has no row');
    return { plan: planTransfer(lines, transfer, { free, holder: context.heldBy, onCall }), lead: context.lead };
  };

  /**
   * What Twilio is told for a planned "yes", once its result is kept: the
   * people rung, after the recording notice; on hold - marked so now, with the
   * notice too, since whoever takes them from hold is recorded (T17); or the
   * busy line. `step` is what the ring shows the lead said yes to.
   */
  const yesTwiml = async (
    call: { callId: number; callSid: string },
    lines: CallLines,
    yes: PlannedYes,
    step: RungStep
  ): Promise<string> => {
    const { plan } = yes;
    if (plan.kind === 'ring') return ringTwiml(call, lines, plan, { lead: yes.lead, step, notice: true });
    if (plan.kind === 'hold') return holdNowTwiml(call.callId, lines, plan, true);
    log.info('auto_call.transfer_missed', { callId: call.callId, reason: 'nobody_free' });
    return endTwiml(lines, plan);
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
    opts: { lead: TransferContext['lead']; step: RungStep; notice: boolean }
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
      lead: opts.lead,
      step: opts.step,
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

  // The lead picked up: connected to Seri when she is switched on (A13,
  // AI-AGENT.md section 2); otherwise a second's quiet, then the first
  // question, listening for the answer. Anything wrong and the call simply
  // ends - the lead is never left listening to Twilio's "application error".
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
        // Her call needs no script (B53): what it says outside her words is the
        // bucket's. With her off, the script's first question - a bucket with none
        // is never called then (B34), so none here is a fault.
        const [script, lines] = await Promise.all([autoCalls().loadScript(call.callId), autoCalls().loadLines(call.callId)]);
        if (!lines) {
          log.error('auto_call.no_lines', { callId: call.callId });
          res.send(hangupTwiml());
          return;
        }
        const greeting = await autoCalls().seriGreeting(call.callId, deps.openAiKey ?? '');
        if (greeting !== null) {
          log.info('auto_call.answered', { callId: call.callId, callSid: call.callSid, to: 'seri' });
          res.send(seriTwiml(deps.twilio!, { callId: call.callId, greeting }));
          return;
        }
        if (!script) {
          log.error('auto_call.no_script', { callId: call.callId });
          res.send(hangupTwiml());
          return;
        }
        const action = firstAsk(script);
        if (action.kind === 'end' && action.brokenScript) log.error('auto_call.broken_script', { callId: call.callId });
        log.info('auto_call.answered', { callId: call.callId, callSid: call.callSid, to: 'script' });
        res.send(autoCallTwiml(deps.twilio!, { callId: call.callId, lines, action, pauseFirst: true }));
      } catch (err) {
        log.error('auto_call.answer_failed', { callId: req.query.call, err: errText(err) });
        res.send(hangupTwiml());
      }
    })
  );

  // The lead answered a question, or said nothing - T13. What it means is
  // `matchSpokenChoice` (T7), what follows `handleAnswer` (T8, T13); this
  // keeps the answer, its result and any block (`keepAnswer`), and says what
  // comes next. The address names the step and which asking it was.
  router.post(
    '/auto/gather',
    asyncHandler(async (req, res) => {
      res.type('text/xml');
      /** The lead to text the link to, once Twilio has its answer. */
      let linkFor: { leadId: number; callId: number } | null = null;
      try {
        const call = await automatedCall(req);
        const stepId = autoCallId(req.query.step);
        const attempt = req.query.try === '1' ? 1 : req.query.try === '2' ? 2 : null;
        if (!call || stepId === null || attempt === null) {
          log.warn('auto_call.unknown_call', { path: req.path, callId: req.query.call });
          res.send(hangupTwiml());
          return;
        }
        const ac = autoCalls();
        const [script, lines, minConfidence] = await Promise.all([
          ac.loadScript(call.callId),
          ac.loadLines(call.callId),
          ac.readMinConfidence(),
        ]);
        if (!script || !lines) {
          log.error(lines ? 'auto_call.no_script' : 'auto_call.no_lines', { callId: call.callId });
          res.send(hangupTwiml());
          return;
        }

        const body = (req.body ?? {}) as Record<string, unknown>;
        const spoken = spokenAnswer(body);
        const step = script.steps.find((s) => s.id === stepId) ?? null;
        const match = matchSpokenChoice(spoken, step?.choices ?? [], {
          optOutWords: lines.optOutWords,
          optOutKey: OPT_OUT_KEY,
          minConfidence,
        });
        // Twilio asks here even after the lead hung up - `handleAnswer`.
        const hungUp = field(body, 'CallStatus') === 'completed';
        const outcome = handleAnswer(script, lines, stepId, attempt, match, hungUp);

        // A "yes" to a transfer is put through to whoever is free right now -
        // `planYes`; nobody, and its result is the busy line's.
        const yes = outcome.next?.kind === 'transfer' ? await planYes(call.callId, lines, outcome.next) : null;
        const next = outcome.next?.kind === 'transfer' ? null : outcome.next;
        const result: CallResult | null = yes?.plan.kind === 'end' ? yes.plan.result : outcome.result;

        const { kept, leadId, takenByVerdict } = await ac.keepAnswer({
          callId: call.callId,
          step: step && { id: step.id, key: step.key },
          attempt,
          spoken,
          record: outcome.answer,
          result,
          blockNumber: outcome.blockNumber,
        });
        // The voicemail message has the call (T18): this is the greeting, or
        // the page the message replaced - nothing follows from it, and nothing
        // is logged as if it had.
        if (takenByVerdict) {
          log.info('auto_call.after_takeover', { callId: call.callId, path: req.path });
          res.send(hangupTwiml());
          return;
        }
        // What was heard stays in the database, never in the logs.
        log.info('auto_call.answer', {
          callId: call.callId,
          step: step?.key ?? stepId,
          attempt,
          meaning: match.result === 'choice' ? match.choice.label : match.result,
          confidence: spoken.confidence,
          hungUp,
          result,
          kept,
        });
        if (outcome.brokenScript) log.error('auto_call.broken_script', { callId: call.callId, step: stepId });
        // Texted once - only for the first copy of this request, `kept` - and
        // after Twilio has its answer, so the lead hears "check your SMS"
        // without waiting on EZ Texting (T14).
        if (outcome.sendLink && kept && leadId !== null) linkFor = { leadId, callId: call.callId };

        if (yes) {
          res.send(await yesTwiml(call, lines, yes, { id: stepId, heading: step?.heading ?? '' }));
        } else {
          res.send(next ? autoCallTwiml(deps.twilio!, { callId: call.callId, lines, action: next }) : hangupTwiml());
        }
      } catch (err) {
        log.error('auto_call.gather_failed', { callId: req.query.call, err: errText(err) });
        res.send(hangupTwiml());
      }
      // Never throws: a text that could not be sent is logged, and the call's
      // answer is already saved as `link_sent`.
      if (linkFor !== null) await leadTexts().sendCallLinkText(linkFor.leadId, linkFor.callId);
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
   * after Twilio has its answer, as on the script (T14).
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
    // failed with nothing recorded, the script takes the call.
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

    // Her failing hands the call to the bucket's script - or, with none, to a
    // goodbye and a call back (B51): the script is read first to know which.
    const fellBack = handoff?.action === 'fallback' && !hungUp;
    const fallbackScript = fellBack ? await ac.loadScript(call.callId) : null;
    const next = afterSeri(handoff, hungUp, !fellBack || fallbackScript !== null);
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

    if (next.kind === 'goodbye') {
      // No script to take the call (B51): a person calls them instead. Booked
      // first, whatever becomes of the goodbye - the lead must not be lost - due
      // now, open to everyone, so they are first in the queue (A16).
      const hours = await ac.readCallHours();
      const kept = await ac.keepCallResult({
        callId: call.callId,
        result: 'callback_booked',
        blockNumber: false,
        callback: { at: new Date(), note: next.note, timeZone: hours.timeZone },
      });
      if (kept.takenByVerdict) {
        log.info('auto_call.after_takeover', { callId: call.callId, path: req.path });
        return hangupTwiml();
      }
      if (kept.callbackId !== null) log.info('auto_call.callback_booked', { callId: call.callId, callbackId: kept.callbackId, because: 'seri_failed' });
      const lines = await ac.loadLines(call.callId);
      if (!lines) {
        log.error('auto_call.no_lines', { callId: call.callId });
        return hangupTwiml();
      }
      return autoCallTwiml(deps.twilio!, { callId: call.callId, lines, action: { kind: 'end', say: next.say, result: 'callback_booked' } });
    }

    const [script, lines] = await Promise.all([fellBack ? fallbackScript : ac.loadScript(call.callId), ac.loadLines(call.callId)]);
    if (!lines) {
      log.error('auto_call.no_lines', { callId: call.callId });
      return hangupTwiml();
    }
    if (next.kind === 'script') {
      // Her backup, the bucket's script - `afterSeri` gives `script` only when there is one.
      if (!script) return hangupTwiml();
      const ask = fallbackAsk(script);
      if (!ask) log.error('auto_call.broken_script', { callId: call.callId });
      return ask ? autoCallTwiml(deps.twilio!, { callId: call.callId, lines, action: ask }) : hangupTwiml();
    }

    // Her "Great, connecting you now." is said: the recording notice, then the
    // transfer, in the bucket's lines (B53). What the ring shows the lead said
    // yes to is the offer, the script's first step - her call is that offer; with
    // no script, only that they said yes.
    const yes = await planYes(call.callId, lines, { kind: 'transfer', say: [] });
    const kept = await ac.keepCallResult({
      callId: call.callId,
      result: yes.plan.kind === 'end' ? yes.plan.result : null,
      blockNumber: false,
    });
    if (kept.takenByVerdict) {
      log.info('auto_call.after_takeover', { callId: call.callId, path: req.path });
      return hangupTwiml();
    }
    const offer = script?.steps[0];
    return yesTwiml(call, lines, yes, offer ? { id: offer.id, heading: offer.heading } : NO_STEP);
  };

  // Seri's part of the call is over - A14, AI-AGENT.md section 3. Her action
  // carried out with today's code: a transfer as the script's "yes" is put
  // through, the link texted, a stop blocked, a goodbye's result saved - and
  // nothing said that she has said; or, when she failed, the script from its
  // first question (`afterSeri`). The lead hung up: what she had already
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

  // How the call ended: saved as every call's end is (`finishCall`), on the
  // row this address names - and a script that never reached its own end is
  // given one: unanswered, or hung up (T13).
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
  // is acted on: a repeated request changes nothing.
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
        // The bucket's message, in its voice (B50, B53) - no script needed.
        const lines = await ac.loadLines(call.callId);
        if (!lines) {
          log.error('auto_call.no_lines', { callId: call.callId });
          return;
        }
        const acted = await ac.actOnVerdict(call.callId, verdict, (action, callSid) =>
          ac.replaceCall(deps.twilio!, callSid, action === 'voicemail' ? voicemailTwiml(deps.twilio!, lines) : hangupTwiml())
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
        log.info('auto_call.transferred', { callId, agentId, leadId: taken.leadId, tookOverFrom: taken.tookOverFrom });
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
          // It shows the step the lead said yes to, as the first ring did - none on Seri's call with no script (B53).
          if (plan?.kind === 'ring' && lines && context) {
            reply = await ringTwiml(call, lines, plan, { lead: context.lead, step: context.yesStep ?? NO_STEP, notice: false });
          } else if (plan?.kind === 'hold' && lines) {
            reply = await holdNowTwiml(call.callId, lines, plan, false);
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

  return router;
}
