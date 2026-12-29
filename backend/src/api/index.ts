import http from 'http';
import { KnowledgeError, loadPacks, packKeys, unknownPacks, type Knowledge } from '../ai/knowledge';
import { Brain } from '../ai/brain';
import { openAiSpeak, openAiUnderstand } from '../ai/openai';
import { attachRelay, type Relay } from '../ai/relay';
import { pgRelayStore, recordedHandoff } from '../ai/relay-store';
import { readAutoCalls } from '../auto-calls-settings';
import { config } from '../config';
import { recordActivity } from '../db/activity';
import { bucketPackKeys } from '../db/buckets';
import { callsOnHold, settleAutomatedCall, settleCallToUs } from '../db/auto-calls';
import { readHoldMaxSeconds } from '../db/call-script';
import { callsLeftOpen, finishCall } from '../db/calls';
import { sendMissedCallText } from '../db/lead-texts';
import { endOffer, endStaleOffers, someoneComing, startOffer } from '../db/hold-offers';
import { pool } from '../db/pool';
import { pgUserStore } from '../db/users';
import { identityFor } from '../core/calls';
import { callEnd, incomingRings, recheckHold, sendToOffer } from '../integrations/twilio-calls';
import { createApp } from './app';
import { watchHolds } from './hold-watch';
import { closeFromTwilio, INCOMING_LEFT_OPEN_MINUTES, LEFT_OPEN_MINUTES, watchLeftOpen } from './left-open';
import { errText, log } from '../lib/log';
import { startupProblems } from './startup-checks';
import { backgroundProbe, openAiProbe, seriCanTake } from '../ai/health';
import { REFUSED_PAUSE_MINUTES } from '../db/auto-dial';

const isProduction = process.env.NODE_ENV === 'production';

// Refuses to start on a production setting that would leave a hole -
// startup-checks.ts says which and why.
const problems = startupProblems({
  production: isProduction,
  jwtSecret: config.jwtSecret,
  webhookToken: config.ezt.webhookToken,
  twilio: config.twilio,
});
if (problems.length > 0) {
  const missing = config.twilio.status === 'incomplete' ? config.twilio.missing : undefined;
  for (const reason of problems) {
    log.error('api.refused_start', reason === 'twilio_incomplete' ? { reason, missing } : { reason });
  }
  process.exit(1);
}

// Seri's knowledge packs - AI-KNOWLEDGE.md, one per bucket (B36). A broken one
// must never reach a call, so it stops the start, whether or not the AI agent is
// on: the packs are in the repo, so a broken one is a bug, found here on the
// first start rather than when she is switched on (BUCKETS.md, Decisions: a
// broken knowledge pack stops the API, 2026-11-27).
// The relay gets them all, and each call its bucket's (B40).
let packs: ReadonlyMap<string, Knowledge>;
try {
  packs = loadPacks();
} catch (err) {
  if (!(err instanceof KnowledgeError)) throw err;
  for (const problem of err.problems) {
    log.error('api.refused_start', { reason: 'ai_knowledge_invalid', pack: err.pack, problem });
  }
  process.exit(1);
}

// Locally a partial set only warns: calling stays off, everything else runs.
if (config.twilio.status === 'incomplete') {
  log.warn('calling.off', { reason: 'incomplete_settings', missing: config.twilio.missing });
}

// Automated calls: AUTO_CALLS=on, and calling set up - AUTO-CALLS.md. Either
// missing leaves them off, said once here rather than found out later.
const autoCallsSetting = readAutoCalls(process.env);
if (autoCallsSetting.unknown !== null) {
  log.warn('auto_calls.off', { reason: 'unknown_value', value: autoCallsSetting.unknown });
} else if (autoCallsSetting.on && config.twilio.status !== 'on') {
  log.warn('auto_calls.off', { reason: 'calling_off' });
}
const autoCalls = autoCallsSetting.on && config.twilio.status === 'on';

const app = createApp({
  users: pgUserStore,
  jwtSecret: config.jwtSecret,
  secureCookies: isProduction,
  twilio: config.twilio.status === 'on' ? config.twilio.settings : null,
  autoCalls,
  openAiKey: config.openai.apiKey,
  // Seri on calls to us (F11): her readiness asked at once, OpenAI's probe in the background.
  seriCanTake: seriCanTake({
    enabled: autoCalls,
    apiKey: config.openai.apiKey,
    packs: packKeys,
    probe: backgroundProbe(openAiProbe(config.openai.apiKey)),
    pauseMinutes: REFUSED_PAUSE_MINUTES,
  }),
  textsSending: Boolean(config.ezt.sendGroup),
  activity: { record: (entry) => recordActivity(pool, entry) },
});

const port = process.env.PORT || 3000;
// Made now, listening only once every bucket's pack is known to be here (below).
const server = http.createServer(app);

// Seri's relay - the WebSocket Twilio opens when a call goes to her (A10,
// A11, AI-AGENT.md). Only with automated calls on, like their webhooks: she
// only ever takes an automated call. OpenAI is reached only when a call does.
const relay: Relay | null =
  autoCalls && config.twilio.status === 'on'
    ? attachRelay(server, {
        twilio: config.twilio.settings,
        packs,
        store: pgRelayStore(pool),
        // Her brain (A30): understand, decide, speak - one per call.
        brain: (setup) => new Brain(setup, { understand: openAiUnderstand(config.openai.apiKey), speak: openAiSpeak(config.openai.apiKey) }),
      })
    : null;

// A call is ended from Twilio's own record of it, as `/status` would - for a
// call on hold the watcher finds over, and for any call whose end never came
// (`api/left-open.ts`, review H4, 2026-11-22). With calling set up.
const twilioSettings = config.twilio.status === 'on' ? config.twilio.settings : null;
const closeIfOver = twilioSettings
  ? closeFromTwilio({
      callEnd: (callSid) => callEnd(twilioSettings, callSid),
      finishCall,
      settleAutomatedCall,
      // A call to us is ended by who took it, a lead's missed one texted (E12).
      incomingRings: (callSid) => incomingRings(twilioSettings, callSid),
      identityOf: (agentId) => identityFor(agentId, twilioSettings.identityPrefix),
      sendMissedCallText,
      // A call to us Seri could take: her result, from the relay's record (F18).
      settleCallToUs: async (callId) => settleCallToUs(callId, await recordedHandoff(pool, callId)),
    })
  : null;
if (closeIfOver) watchLeftOpen({ callsLeftOpen: () => callsLeftOpen(LEFT_OPEN_MINUTES, INCOMING_LEFT_OPEN_MINUTES), closeIfOver });

// A lead on hold is looked at every 30 seconds, not only when a track of hold
// music ends, and offered to whoever is free - AUTO-CALL-TRANSFER.md "The hold line".
// Only with automated calls on.
if (autoCalls && twilioSettings && closeIfOver) {
  const settings = twilioSettings;
  watchHolds({
    endStaleOffers,
    startOffer,
    sendToOffer: (offer) => sendToOffer(settings, offer.callSid, offer.callId, offer.offerId),
    endOffer,
    callsOnHold,
    someoneComing,
    readHoldMaxSeconds: () => readHoldMaxSeconds(pool),
    recheckHold: (callSid, callId) => recheckHold(settings, callSid, callId),
    closeIfOver,
  });
}

/**
 * Stopping - a deploy, `docker compose up -d`, or a restart: Docker sends
 * SIGTERM and waits 10 seconds. No new connections; each call with Seri has
 * its turns written and its connection closed with 1012, so Twilio keeps the
 * call and reconnects to the api that starts next - Caddy holds the reconnect
 * while it does (AI-AGENT.md section 2, "When the line drops"); then the
 * requests under way are let finish, two seconds at most.
 */
let stopping = false;
function stop(signal: string): void {
  if (stopping) return;
  stopping = true;
  log.info('api.stopping', { signal, seriCalls: relay?.liveCalls() ?? 0 });
  const exit = () => process.exit(0);
  setTimeout(exit, 4_000).unref();
  // Not listening first, so a reconnect waits at Caddy for the next api rather than reaching this one.
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  void (relay?.stop() ?? Promise.resolve())
    .then(() => Promise.race([closed, new Promise<void>((resolve) => setTimeout(resolve, 2_000).unref())]))
    .then(exit, exit);
}
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));

// Every bucket's Seri pack is one compiled in (B36) - a key the build never
// imported would leave her calls in that bucket with nothing to say - or the
// api refuses to start, naming each. The database not answering is not a
// reason to refuse: the api starts as it always has, and says so.
void bucketPackKeys(pool).then(
  (buckets) => {
    const unknown = unknownPacks(buckets, packKeys());
    // `pack`, not `knowledgeKey`: a field ending in "key" is redacted (LOGGING.md, "Redaction"), and a pack's key is no secret.
    for (const { bucketId, knowledgeKey } of unknown) log.error('api.refused_start', { reason: 'ai_pack_unknown', bucketId, pack: knowledgeKey });
    if (unknown.length > 0) process.exit(1);
    listen();
  },
  (err) => {
    log.warn('api.packs_unchecked', { err: errText(err) });
    listen();
  }
);

function listen(): void {
  server.listen(port, () => {
    log.info('api.started', {
      port,
      calling: config.twilio.status,
      autoCalls: autoCalls ? 'on' : 'off',
      // Each pack and its version - "antibiotics approved-2026-12-26".
      knowledge: [...packs.values()].map((p) => `${p.key} ${p.version}`).join(', '),
    });
  });
}
