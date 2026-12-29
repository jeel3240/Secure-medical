/**
 * The whole system, end to end: a lead arrives, answers its flow's questions, is
 * scored, reaches the queue, gets worked by an agent, and shows up on the
 * timeline - and leads who never reply get an automated call (T25,
 * docs/AUTO-CALLS.md), every one of them Seri's, the AI agent's (A20, B54,
 * docs/AI-AGENT.md): nobody called while the calls are off - her switch too since
 * B58 - then a yes taken by a
 * person, a yes nobody takes, and the link; nothing placed while OpenAI is
 * down; her calls ending each way - a call back, a transfer, the link, a stop,
 * and OpenAI failing mid-call: a goodbye, and the lead first in the queue - and
 * the api restarting mid-call, the call picked back up where it was.
 * Then two buckets (B43, docs/BUCKETS.md): a lead taken in by the real poller -
 * antibiotics' group read whole, from a stand-in account at EZ Texting's HTTP
 * edge, and she moved to its in-app group (B24); a test bucket added - its own
 * flow, lines, knowledge pack and group - and the poller reading both; a person
 * held for it while antibiotics' questions are open, and picked up; its own
 * question, Seri's call with its pack and its link; antibiotics' leads not
 * called with its calls off, and them switched off between a call placed and
 * picked up - the goodbye, and a call back; its missed-call line and text; Seri
 * failing there, the lead first in the queue; its leads not called with its calls
 * off; and people closed in antibiotics arriving in it - Sold starts, Wrong
 * number does not - each added to its group by the partner and read by the real
 * poll. Then a call list (C27, docs/CALL-LISTS.md): uploaded with a row for each
 * reason set aside, started, and called by the same look as a lead's call with
 * Seri - hers placed first - a customer pressing 1 put through to a person who
 * sets their status, details and email; one pressing 2, texted their link, filling
 * in the form twice; a machine; silence twice; five unanswered tries; one who
 * becomes a lead before their next - until the list is done, and its results.
 *
 * Phase 3 task 28. This is the script the original plan asks for (ORIGINAL-PLAN.md), and the closest
 * thing to a rehearsal of a real day before UAT.
 *
 * **What it does not prove.** EZ Texting and Twilio are stubbed at their HTTP
 * boundaries, so every check below holds right up to the moment a text or a
 * call would leave the building - and no further. Nothing here shows that a
 * real phone buzzes or rings, or that a person hears the call. Those legs need
 * the test account and a real phone, which `docs/RUNNING.md` and
 * `docs/auto-call-tickets/` (T26) describe. Until then this script proves the machine, not the delivery.
 *
 * Stubbed at `axios.post`, deliberately, not at `sendMessage`: replacing
 * `sendMessage` would take the `dnc_list` check out with it, and the script
 * would certify a compliance guard it had just removed. Twilio likewise, at
 * its library's one request method (`RequestClient.request`), so what we ask
 * Twilio for - the number, the webhooks, voicemail detection - is built by
 * the real code and checked here. Twilio's side of a call is its webhooks,
 * posted to the real routes and signed as Twilio signs them, each one the
 * address the previous answer gave - as Twilio follows them. OpenAI is a
 * local server at its HTTP edge (`OPENAI_BASE_URL`), answering Seri's brain
 * as each step scripts - the acts it understands, the words it speaks - while
 * the brain itself decides, as on a call; Seri's relay is the real WebSocket
 * on a real server, connected as ConversationRelay connects - signed, then
 * `setup`.
 *
 * It writes rows, so it refuses to run against a database that holds any:
 *
 *   docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE e2e'
 *   DATABASE_URL=postgres://app:app@localhost:5433/e2e node scripts/migrate.js
 *   DATABASE_URL=postgres://app:app@localhost:5433/e2e JWT_SECRET=x \
 *     EZT_USERNAME=x EZT_PASSWORD=x EZT_SEND_GROUP=weightloss \
 *     npx ts-node --transpile-only scripts/end-to-end.ts
 *
 * It sets the calling hours of that database to every hour of every day, so it
 * passes whenever it is run.
 */
import { check, checkCount, eventually, failureCount } from './check';
import { seedBucket, seedCallList, seedLead, seedListCall, seedListCustomer } from './seed';
import axios from 'axios';
import RequestClient from 'twilio/lib/base/RequestClient';
import { FakeEzt } from './fake-ezt';

/** Every text the system tried to send, in order. */
const sent: { to: string; body: string }[] = [];
let stubId = 0;

/**
 * The EZ Texting account, stood in for at its HTTP edge (`fake-ezt.ts`, B24):
 * its groups and contacts - the real client reads, creates and moves through it.
 * Every read of the contacts kept, by its parameters (B43). Anything else the
 * system asks EZ Texting for fails the run.
 */
const account = new FakeEzt();
const eztRead: Record<string, unknown>[] = [];
type AxiosOpts = { params?: Record<string, unknown> };

(axios as { post: unknown }).post = async (url: string, payload: unknown, opts?: AxiosOpts) => {
  if (!url.endsWith('/messages')) return account.http('POST', url, opts, payload);
  const text = payload as { toNumbers: string[]; message: string };
  sent.push({ to: text.toNumbers[0], body: text.message });
  return { data: { id: `e2e-${++stubId}` } };
};
(axios as { get: unknown }).get = async (url: string, opts: AxiosOpts = {}) => {
  if (url.endsWith('/contacts')) eztRead.push(opts.params ?? {});
  return account.http('GET', url, opts);
};
(axios as { delete: unknown }).delete = async (url: string, opts: AxiosOpts = {}) => account.http('DELETE', url, opts);

/** Every request made of Twilio's REST API, in order. */
const twilioAsked: { method: string; uri: string; data: Record<string, unknown> }[] = [];
let twilioCalls = 0;

// Only placing a call is answered: anything else the system asks Twilio for
// here fails the run, so it is noticed rather than answered by accident.
(RequestClient.prototype as { request: unknown }).request = async (opts: {
  method: string;
  uri: string;
  data?: Record<string, unknown>;
}) => {
  const method = opts.method.toUpperCase();
  twilioAsked.push({ method, uri: opts.uri, data: opts.data ?? {} });
  if (method === 'POST' && /\/Calls\.json$/.test(opts.uri)) {
    const sid = `CA${String(++twilioCalls).padStart(32, '0')}`;
    return { statusCode: 201, body: { sid, status: 'queued' }, headers: {} };
  }
  // A live call's instructions replaced - a machine's voicemail (C16, C27).
  const updated = /\/Calls\/(CA\w{32})\.json$/.exec(opts.uri);
  if (method === 'POST' && updated) return { statusCode: 200, body: { sid: updated[1], status: 'in-progress' }, headers: {} };
  throw new Error(`Twilio was asked for something this script does not answer: ${method} ${opts.uri}`);
};

/**
 * Every line the app logged, as `lib/log.ts` writes them - one JSON object a
 * line, info to `console.log`, warn and error to `console.error` - kept, and
 * printed as before: for a check that an event was logged.
 */
const logged: Record<string, unknown>[] = [];
for (const name of ['log', 'error'] as const) {
  const print = console[name].bind(console);
  console[name] = (...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].startsWith('{"ts":')) {
      try {
        logged.push(JSON.parse(args[0]));
      } catch {
        // Not one of the app's lines.
      }
    }
    print(...args);
  };
}

import http from 'http';
import type { AddressInfo } from 'net';
import request from 'supertest';
import twilio from 'twilio';
import WebSocket from 'ws';
import { DROPPED_CALLBACK_NOTE, NO_SCRIPT_GOODBYE } from '../src/ai/after';
import { cachedProbe, fallbackStreak, openAiProbe, seriCanTake, seriReadiness } from '../src/ai/health';
import { loadPacks, packKeys, PACKS, type PackFiles } from '../src/ai/knowledge';
import { pollOnce, type BucketPoll } from '../src/worker/poller';
import { Brain } from '../src/ai/brain';
import { openAiSpeak, openAiUnderstand } from '../src/ai/openai';
import { attachRelay } from '../src/ai/relay';
import { pgRelayStore } from '../src/ai/relay-store';
import { readSeriCallsAnywhere, readSeriTakesAnywhere, seriBucketIds } from '../src/ai/settings';
import { openingQuestion } from '../src/db/flows';
import { sendOpener } from '../src/worker/opener';
import { pool } from '../src/db/pool';
import { config } from '../src/config';
import { checkBucketGroups, setMainGroup } from '../src/db/bucket-groups';
import { switchCalls, switchTexts } from '../src/db/buckets';
import { createApp } from '../src/api/app';
import { pgUserStore } from '../src/db/users';
import { recordActivity } from '../src/db/activity';
import { hashPassword } from '../src/api/auth/password';
import { listQueue } from '../src/db/queue';
import { listAdminLeads } from '../src/db/leads';
import { getLeadDetail } from '../src/db/lead-detail';
import { getTimeline } from '../src/db/timeline';
import { addNote } from '../src/db/notes';
import { createCallback } from '../src/db/callbacks';
import { setDisposition } from '../src/db/dispositions';
import { claimLead, releaseLead } from '../src/db/claims';
import { markLeadRead } from '../src/db/read-flag';
import { sendAgentSms } from '../src/db/agent-sms';
import { getHealth } from '../src/db/health';
import { finishCall, startCall } from '../src/db/calls';
import { freePeople } from '../src/db/presence';
import { readCallHours } from '../src/db/call-script';
import {
  autoCallsSince,
  closeUnplacedCalls,
  dialRoom,
  leadsToCall,
  recordAutoCallsSwitch,
  REFUSED_PAUSE_MINUTES,
  stillDue,
  withDialLock,
} from '../src/db/auto-dial';
import { dialDueLeads, type DialDeps } from '../src/worker/auto-calls';
import { placeAutoCall, placeCallBack, placeListCall } from '../src/worker/place-auto-call';
import { callBacksDue } from '../src/db/call-backs-due';
import { nextDayCallFrom } from '../src/core/call-back-day';
import { listCustomersToCall, tidyLists } from '../src/db/list-dial';
import type { AutoCallNumbers } from '../src/auto-calls-settings';
import type { TwilioSettings } from '../src/twilio-settings';
import { permissionsOf } from '../src/db/permissions';


/**
 * A made-up Twilio account: nothing here reaches Twilio. What matters is that
 * the webhooks are signed with its token and named from its address, as the
 * real ones are. No prefix on the browsers' names, as in production.
 */
const TWILIO: TwilioSettings = {
  accountSid: `AC${'1'.repeat(32)}`,
  authToken: 'e2e-auth-token-not-a-real-one',
  apiKey: `SK${'2'.repeat(32)}`,
  apiSecret: 'e2e-api-secret-not-a-real-one',
  twimlAppSid: `AP${'3'.repeat(32)}`,
  callerId: '+14805550100',
  publicUrl: 'https://e2e.example.com',
  identityPrefix: '',
};

/** Not a real key: OpenAI here is the local stand-in below. */
const OPENAI_KEY = 'sk-e2e-not-a-real-key';

/**
 * The test bucket's knowledge pack (B43), under a key no production bucket uses:
 * antibiotics' files with a campaign of its own - another brand and offer, so a
 * call shows whose pack it was given - and a version of its own. Put in the
 * registry by this script, before anything loads it (`loadPacks` keeps what it
 * first reads), as the change adding a bucket's Seri adds its pack there (B49):
 * so no test pack is compiled into production.
 */
const TEST_PACK = 'e2e_test';
const TEST_PACK_VERSION = 'e2e-test-1';
const TEST_INTRO = 'This is Seri from Example Clinic, calling about our offer of up to 15% off your first visit.';
{
  const antibiotics = PACKS.find((p) => p.key === 'antibiotics')!.files;
  const versioned = (file: unknown) => ({ ...(file as Record<string, unknown>), version: TEST_PACK_VERSION });
  (PACKS as PackFiles[]).push({
    key: TEST_PACK,
    files: {
      answers: versioned(antibiotics.answers),
      products: versioned(antibiotics.products),
      playbook: versioned(antibiotics.playbook),
      campaign: {
        ...versioned(antibiotics.campaign),
        brand: 'Example Clinic',
        offer_line: 'up to 15% off your first visit',
        offer_brief: 'up to 15% off their first visit',
        offer_percentage: 15,
        opening_line: `[friendly, upbeat] ${TEST_INTRO} [curious] Would you like to hear more about it?`,
      },
    },
  });
}

/**
 * OpenAI, at its HTTP edge (A20, A30): a local server `OPENAI_BASE_URL` points
 * at. Seri's brain asks it two ways, answered in the order each step scripts
 * them: understanding the lead's words - strict JSON, `response_format` - with
 * the acts in `understood`; and her words for what the brain decided - streamed
 * a piece at a time - from `spoken`, written from the brief when the words
 * depend on it, like a time said back. `fail` answers one with OpenAI's error.
 * The one-word check the dialler makes (A17) - neither - is answered up, or down
 * while `openAiDown`. Nothing here decides: the brain's policy does, as on a call.
 */
type Understood =
  | 'fail'
  | {
      acts: string[];
      reason?: string | null;
      time?: { day: string | null; hour: number | null; minute: number | null; ampm: 'am' | 'pm' | null } | null;
      /** On a call to us (F14): the intake's values. */
      name?: { first: string | null; last: string | null } | null;
      email?: string | null;
      number?: string | null;
    };
type Spoken = 'fail' | string | ((brief: string) => string);
const understood: Understood[] = [];
const spoken: Spoken[] = [];
const openAiAsked: { kind: 'understand' | 'speak' | 'check'; tools: boolean; messages: { role: string; content?: unknown }[] }[] = [];
let openAiDown = false;
const asked = (kind: 'understand' | 'speak') => openAiAsked.filter((a) => a.kind === kind);

/** The time a brief says to say back - "in exactly these words for the time: "..."" - as the model says it. */
const sayTimeBack = (brief: string) => `So that's ${/exactly these words for the time: "([^"]+)"/.exec(brief)?.[1] ?? '?'}?`;

function fakeOpenAi(): http.Server {
  return http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      const messages: { role: string; content?: unknown }[] = body.messages ?? [];
      const kind = body.stream === true ? 'speak' : body.response_format ? 'understand' : 'check';
      openAiAsked.push({ kind, tools: 'tools' in body, messages });
      const json = (status: number, payload: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      const error = { error: { message: 'The server had an error.', type: 'server_error' } };
      const answer = (content: string) =>
        json(200, {
          id: 'chatcmpl-e2e',
          object: 'chat.completion',
          created: 0,
          model: body.model,
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        });
      if (kind === 'check') return openAiDown ? json(503, error) : answer('OK');
      if (kind === 'understand') {
        const next = understood.shift() ?? { acts: ['other'] };
        if (next === 'fail') return json(500, error);
        return answer(
          JSON.stringify({
            acts: next.acts,
            reason: next.reason ?? null,
            time: next.time ?? null,
            name: next.name ?? null,
            email: next.email ?? null,
            number: next.number ?? null,
          })
        );
      }
      const next = spoken.shift() ?? 'Sure.';
      if (next === 'fail') return json(500, error);
      const words = typeof next === 'function' ? next(String(messages.at(-1)?.content ?? '')) : next;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta: unknown, finish: string | null = null) =>
        res.write(
          `data: ${JSON.stringify({ id: 'chatcmpl-e2e', object: 'chat.completion.chunk', created: 0, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
        );
      // Her words a few at a time, as OpenAI writes them.
      for (const piece of words.match(/\S+\s*/g) ?? []) chunk({ content: piece });
      chunk({}, 'stop');
      res.end('data: [DONE]\n\n');
    });
  });
}

/**
 * ConversationRelay's side of a call to Seri: the WebSocket opened as the
 * TwiML says - `url`, signed for it - then `setup` naming our row, and the
 * lead's words as Twilio sends them. Everything the relay sends back is kept.
 */
class Relay {
  received: { type: string; token?: string; last?: boolean; handoffData?: string }[] = [];
  /** The close code, once the relay closed the connection. */
  readonly closed: Promise<number>;
  private constructor(private readonly ws: WebSocket) {
    ws.on('message', (data) => this.received.push(JSON.parse(data.toString())));
    this.closed = new Promise((resolve) => ws.on('close', (code) => resolve(code)));
  }

  /** `reconnect`: Twilio opening it again after the line dropped, its nth time on the call. */
  static async open(port: number, twiml: string, callSid: string, reconnect?: number): Promise<Relay> {
    const url = attribute(twiml, 'ConversationRelay', 'url');
    const call = attribute(twiml, 'Parameter', 'value');
    // Every <Parameter> the TwiML gives the relay, as Twilio hands them over - the call, and why it is hers (F10).
    const customParameters = Object.fromEntries([...twiml.matchAll(/<Parameter name="([^"]+)" value="([^"]*)"\/>/g)].map((m) => [m[1], m[2]]));
    const ws = new WebSocket(url.replace(TWILIO.publicUrl.replace('https:', 'wss:'), `ws://127.0.0.1:${port}`), {
      headers: { 'X-Twilio-Signature': twilio.getExpectedTwilioSignature(TWILIO.authToken, url, {}) },
    });
    await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
    const relay = new Relay(ws);
    relay.send({
      type: 'setup',
      sessionId: `VX${call}`,
      callSid,
      callType: 'PSTN',
      customParameters,
      ...(reconnect ? { connectionType: 'reconnect', reconnectAttempt: reconnect } : { connectionType: 'initial' }),
    });
    return relay;
  }

  send(message: Record<string, unknown>): void {
    this.ws.send(JSON.stringify(message));
  }

  /** What she said, in order. */
  said(): string {
    return this.received
      .filter((m) => m.type === 'text')
      .map((m) => m.token)
      .join('');
  }

  /** The lead speaks; resolves when her reply is over - its closing `last`, or the session's end. */
  async says(words: string): Promise<void> {
    const before = this.received.length;
    this.send({ type: 'prompt', voicePrompt: words, lang: 'en-US', last: true });
    await eventually(
      async () => this.received.slice(before),
      (after) => after.some((m) => m.type === 'end' || (m.type === 'text' && m.last === true))
    );
  }

  /** The `end` the relay sent - her action, as Twilio hands it to the action URL. */
  async ended(): Promise<string> {
    const end = await eventually(
      async () => this.received.find((m) => m.type === 'end'),
      (m) => m !== undefined
    );
    if (!end) throw new Error('the relay never ended the session');
    return end.handoffData ?? '';
  }

  close(): void {
    this.ws.close(1000);
  }
}

/**
 * Built on first use rather than at import, so `config` is read after the
 * env is in place. A module-scope `let app` assigned inside main() looked
 * fine and was undefined by the time `reply()` ran. Calling set up and
 * automated calls on, as on a server with `AUTO_CALLS=on`.
 */
let cachedApp: ReturnType<typeof createApp> | null = null;
function api() {
  cachedApp ??= createApp({
    users: pgUserStore,
    jwtSecret: config.jwtSecret,
    secureCookies: false,
    twilio: TWILIO,
    autoCalls: true,
    // Seri needs a key; her switch decides whether she takes calls (A13).
    openAiKey: OPENAI_KEY,
    // And a call to us nobody can take (F19): her readiness, OpenAI's by the stand-in's state.
    seriCanTake: seriCanTake({
      enabled: true,
      apiKey: OPENAI_KEY,
      packs: packKeys,
      probe: () => (openAiDown ? { ok: false, err: 'OpenAI down' } : { ok: true }),
      pauseMinutes: REFUSED_PAUSE_MINUTES,
    }),
    activity: { record: (entry) => recordActivity(pool, entry) },
  });
  return cachedApp;
}

/** A phone's grants, as `source:kind`, each once, sorted (F01) - a number on two rows of a list has a grant for each. */
async function grantsOf(phone: string): Promise<string[]> {
  return [...new Set((await permissionsOf(pool, phone)).map((g) => `${g.source}:${g.kind}`))].sort();
}

function step(title: string): void {
  console.log(`\n${title}`);
}

async function refuseIfNotEmpty(): Promise<void> {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM leads`);
  if (rows[0].n > 0) {
    console.error('Refusing to run: this database already holds leads. Use a scratch database.');
    process.exit(1);
  }
}

/**
 * Drives one inbound reply through the real webhook handler.
 *
 * Built as a supertest request rather than a call to `applyReply`, because the
 * handler does things the state machine does not: it stores the inbound
 * message, dedupes it, and sets `has_unread_inbound`. Calling `applyReply`
 * directly skipped all of that - the first run of this script recorded zero
 * inbound messages and still passed most of its checks, which is exactly the
 * shortcut an end-to-end script exists to catch.
 */
async function reply(phone: string, text: string, receivedAt = new Date()) {
  const res = await request(api())
    .post(`/api/webhooks/eztexting/${config.ezt.webhookToken}`)
    .send({
      type: 'inbound_text.received',
      fromNumber: phone.replace('+', ''),
      toNumber: '15205550109',
      message: text,
      received: receivedAt.toISOString(),
      optIn: false,
      optOut: false,
    });
  return res.status;
}

/**
 * Twilio asking one of our webhooks: `address` as a TwiML answer gave it -
 * absolute, `&amp;` and all - signed with the account's token over the full
 * address and the parameters, as Twilio signs.
 */
async function twilioAsks(address: string, params: Record<string, string>): Promise<{ status: number; twiml: string }> {
  const path = address.replace(/&amp;/g, '&').replace(TWILIO.publicUrl, '');
  const signature = twilio.getExpectedTwilioSignature(TWILIO.authToken, TWILIO.publicUrl + path, params);
  const res = await request(api()).post(path).type('form').set('X-Twilio-Signature', signature).send(params);
  return { status: res.status, twiml: res.text };
}

/** An attribute of the first `<tag>` in a TwiML answer - the address Twilio follows next. */
function attribute(twiml: string, tag: string, name: string): string {
  const found = new RegExp(`<${tag}\\b[^>]*\\b${name}="([^"]+)"`).exec(twiml);
  if (!found) throw new Error(`No <${tag} ${name}> in: ${twiml}`);
  return found[1];
}

/** The conversation as it stands, for checking what a reply did. */
async function conversation(leadId: number) {
  const { rows } = await pool.query(
    `SELECT status, step, score, tier FROM conversations WHERE lead_id = $1`,
    [leadId]
  );
  return rows[0];
}

/** The automated call to a lead - Seri's - as saved. */
async function robotCall(leadId: number) {
  const { rows } = await pool.query(
    `SELECT id, twilio_call_sid AS sid, agent_id, outcome, duration_sec, script_result, answered_by, ended_at
     FROM calls WHERE lead_id = $1 AND direction = 'automated'`,
    [leadId]
  );
  return rows[0];
}

const PHONE = '+15557000001';
const CASEY = '+15557000002';
const RILEY = '+15557000003';
const AVERY = '+15557000004';
// Seri's calls (A20).
const DANA = '+15557000005';
const ELI = '+15557000006';
const FRAN = '+15557000007';
const GIL = '+15557000008';
const HAL = '+15557000009';
const IVY = '+15557000010';
// Two buckets (B43).
const KIT = '+15557000011';
const SOL = '+15557000012';
const MAX = '+15557000013';
const LOU = '+15557000014';
const NIA = '+15557000015';
const PAT = '+15557000016';
const QUINN = '+15557000017';
// A call list (C27): a lead beside it with Seri, its customers, a number blocked, one in another list.
const RAY = '+15557000018';
const ANA = '+15557000101';
const BEN = '+15557000102';
const CAL = '+15557000103';
const DEE = '+15557000104';
const EVE = '+15557000105';
const FAY = '+15557000106';
/** Strangers on our number (E04, E08) - numbers no step has made a lead of. */
const STRANGER = '+15557000201';
const STRANGER_TWO = '+15557000202';
const LIST_BLOCKED = '+15557000107';
const LIST_ELSEWHERE = '+15557000108';
const ZED = '+15557000109';
const UMA = '+15557000203';
/** The number a hidden caller gives Seri (F24), and a caller put through when an agent comes free (F21). */
const HIDDEN_GIVES = '+15557000204';
const VIC = '+15557000205';
const KIM = '+15557000206';

/** The test bucket's EZ Texting group (B43): its own, as each bucket has (BUCKETS.md). */
const TEST_GROUP = { id: 'e2e-test-group', name: 'E2E test leads' };

/**
 * The partner adding a number to `group` on the account: a contact made first
 * when it has none - of the source the poller reads, added `minutesAgo` - and one
 * it holds keeps its own.
 */
function partnerAdds(group: { id: string; name: string }, phone: string, first: string, minutesAgo: number): void {
  account.add(group.id, phone, {
    firstName: first,
    lastName: 'Test',
    source: config.ezt.source,
    createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  });
}

/**
 * A lead that came in 70 minutes ago and never answered the first question,
 * sent `textedMinutesAgo` ago - due for an automated call, an hour after it.
 */
async function silentLead(phone: string, first: string, textedMinutesAgo: number): Promise<number> {
  const { leadId: id } = await seedLead(pool, {
    phone,
    firstName: first,
    lastName: 'Test',
    source: 'CORE-G-27',
    received: { ago: '70 minutes' },
    conversation: { start: 'open' },
  });
  await sendOpener({ id, phone, firstName: first }, (await openingQuestion(pool, id))!);
  await pool.query(
    `UPDATE conversations SET question_sent_at = now() - ($2 || ' minutes')::interval WHERE lead_id = $1`,
    [id, String(textedMinutesAgo)]
  );
  return id;
}

/**
 * A queue row that ranks as a promised call, with the earlier promises first: a
 * call back due, a missed "yes" or a time given to Seri (Wants a call), or a
 * missed call - every lead's since F16 - read Working while an agent holds it.
 */
const promisedCall = (r: { tag: { kind: string; due?: true } | null }) =>
  (r.tag?.kind === 'callback' && r.tag.due === true) || r.tag?.kind === 'wants_call' || r.tag?.kind === 'missed_call' || r.tag?.kind === 'working';

async function main(): Promise<void> {
  await refuseIfNotEmpty();

  console.log('End-to-end: one lead, start to finish; then Seri calls nine more; then a second bucket; then a call list.');
  console.log('EZ Texting, Twilio and OpenAI are stubbed - nothing is texted, nothing rings, no AI is asked.\n');

  // ---------------------------------------------------------------- the agent
  const agent = (
    await pool.query(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ('agent@example.com', 'x', 'Rae Whitfield', 'agent') RETURNING id`
    )
  ).rows[0].id;

  // ------------------------------------------------------------- 1. lead in
  step('1. A lead arrives from the partner');
  // In the flow new leads get, on its first question, with its arrival - as the poller does.
  const { leadId } = await seedLead(pool, {
    phone: PHONE,
    firstName: 'Jordan',
    lastName: 'Miller',
    source: 'CORE-G-27',
    conversation: { start: 'open' },
  });

  // Before the first question has gone out, a text from them is not an answer
  // to it - reply-flow.ts, "a reply before our text".
  await reply(PHONE, 'yes', new Date(Date.now() - 5000));
  check('a text before the first question went out answers nothing', (await conversation(leadId)).score, 0);

  // The first question, sent the way the poller sends it - worker/opener.ts.
  const opener = await sendOpener({ id: leadId, phone: PHONE, firstName: 'Jordan' }, (await openingQuestion(pool, leadId))!);
  check('the first question goes out', [opener.sent, sent.length], [true, 1]);

  check('the lead is stored', leadId > 0, true);
  check('from EZ Texting: it may be called and texted (F01)', await grantsOf(PHONE), ['ezt_arrival:call', 'ezt_arrival:text']);
  check('nothing is scored yet', (await getLeadDetail(leadId))?.conversation?.score, 0);
  check('and it is not in the queue', (await listQueue({})).leads.length, 0);

  // ------------------------------------------------------------ 2. the flow
  step('2. The three-question flow');

  check('the webhook accepts the first reply', await reply(PHONE, 'yes'), 200);
  const c1 = await conversation(leadId);
  check('it moves to Q2', c1.step, 20);
  check('and scores replying + Yes', c1.score, 30);

  // A word, not a number: matchAnswer accepts both.
  await reply(PHONE, 'no', new Date(Date.now() + 1000));
  const c2 = await conversation(leadId);
  check('a word answer is understood', c2.step, 30);
  check('and scores that No', c2.score, 35);

  await reply(PHONE, '2', new Date(Date.now() + 2000));
  const c3 = await conversation(leadId);
  check('answering Q3 completes it', c3.status, 'completed');
  check('the score is replying + Yes + No + Talk to an agent + finishing', c3.score, 90);
  check('and the tier is HOT', c3.tier, 'HOT');

  // The first question, then one text per answer - each a reply and, until
  // the last, the next question.
  check('four messages went out', sent.length, 4);
  check('all to the lead', new Set(sent.map((s) => s.to)).size, 1);

  // ------------------------------------------------------------- 3. queue
  step('3. The lead reaches the queue');
  const queue = await listQueue({});
  const queued = queue.leads.find((l) => l.id === leadId);

  check('it is in the queue', queued !== undefined, true);
  check('at the top', queue.leads[0]?.id, leadId);
  check('as HOT', queued?.tier, 'HOT');
  check('with its answers', queued?.answers.map((a) => a.label), ['Yes', 'No', 'Talk to an agent']);
  check('and nobody holds it', queued?.tag?.kind !== 'working', true);

  // ------------------------------------------------------------- 4. claim
  step('4. An agent picks it up');
  const claim = await claimLead(leadId, agent);
  check('the claim succeeds', claim.ok, true);

  const afterClaim = (await listQueue({})).leads.find((l) => l.id === leadId);
  check('the queue shows who has it', afterClaim?.tag?.agentName, 'Rae Whitfield');

  // A second agent must not be able to take it.
  const other = (
    await pool.query(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ('other@example.com', 'x', 'Sam Okonjo', 'agent') RETURNING id`
    )
  ).rows[0].id;
  const stolen = await claimLead(leadId, other);
  check('a second agent is refused', stolen.ok, false);

  // ------------------------------------------------------- 5. agent works it
  step('5. The agent works the lead');

  const note = await addNote(leadId, agent, 'Spoke briefly, wants a call after 3pm.');
  check('a note is saved', note.ok, true);

  const callback = await createCallback(leadId, agent, new Date(Date.now() + 3600_000));
  check('a callback is booked', callback.ok, true);

  const sms = await sendAgentSms(leadId, agent, 'Hi Jordan, confirming our call this afternoon.');
  check('the agent can text', sms.ok, true);
  // Not a take-over: this conversation already completed, and the take-over
  // timestamp is only set while one is still `open`. There is no automated
  // flow left to stop. A lead taken over mid-flow is covered by
  // scripts/agent-sms-live-check.ts.
  check('no take-over on a finished conversation', sms.ok && sms.message.tookOver, false);

  // Rule 2b: a reply after the handoff is stored but never scored or answered.
  const sentBefore = sent.length;
  await reply(PHONE, '2', new Date(Date.now() + 3000));
  check('a later reply sends nothing', sent.length, sentBefore);
  check('and does not change the score', (await conversation(leadId)).score, 90);

  // --------------------------------------------------------- 6. the timeline
  step('6. The timeline tells the whole story');
  const timeline = (await getTimeline(leadId)) ?? [];
  const kinds = timeline.map((e) => e.kind);

  check('it has entries', timeline.length > 0, true);
  check('the lead arriving is first, in its bucket (B12)', [timeline[0]?.detail.event, timeline[0]?.detail.bucket], ['arrived', 'Antibiotics']);
  // The first question, and a text for each of the three answers.
  check('the outbound questions are there', kinds.filter((k) => k === 'sms').length, 4);
  // Every text they sent is kept - the one that came before the first question
  // included, though it answered nothing.
  check('so are the replies', kinds.filter((k) => k === 'inbound').length, 5);
  check('the agent SMS is marked as theirs', kinds.includes('agent_sms'), true);
  check('the note is there', kinds.includes('note'), true);
  check('the callback is there', kinds.includes('callback'), true);

  const scored = timeline.find((e) => e.detail.event === 'scored');
  check('the score is shown as an event', scored?.detail.score, 90);

  // ------------------------------------------------------- 7. unread + read
  step('7. An inbound reply is flagged and cleared');
  await pool.query(`UPDATE leads SET has_unread_inbound = true WHERE id = $1`, [leadId]);
  check('the card shows it unread', (await getLeadDetail(leadId))?.flags.unread, true);

  const read = await markLeadRead(leadId);
  check('opening the lead clears it', read.ok, true);
  check('and the card agrees', (await getLeadDetail(leadId))?.flags.unread, false);

  // ------------------------------------------------- 8. release, then Closed
  step('8. The agent lets it go, then closes it');
  const released = await releaseLead(leadId, agent, false);
  check('the release succeeds', released.ok, true);

  const afterRelease = (await listQueue({})).leads.find((l) => l.id === leadId);
  check('the queue frees it - still there, finished and with a callback', [afterRelease !== undefined, afterRelease?.tag?.kind !== 'working'], [true, true]);

  // Wrap up's outcomes are Closed and DNC (2026-09-28, AGENT-WORKSPACE.md);
  // Closed says why (B04).
  const closed = await setDisposition(leadId, agent, 'closed', 'sold');
  check('Closed is recorded, with why', closed.ok && closed.disposition.reason, 'sold');
  check('against the conversation the lead answered',
    closed.ok && closed.disposition.conversationId,
    (await pool.query(`SELECT id FROM conversations WHERE lead_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [leadId])).rows[0].id);
  check('the lead leaves the queue', (await listQueue({})).leads.some((l) => l.id === leadId), false);
  check('Admin > Leads reads Closed', (await listAdminLeads({})).leads.find((l) => l.id === leadId)?.status, 'closed');
  const closedCallback = await pool.query(`SELECT done_at IS NOT NULL AS done FROM callbacks WHERE lead_id = $1`, [leadId]);
  check('and its callback is finished with it', closedCallback.rows[0]?.done, true);
  check('the outcome is on the timeline', ((await getTimeline(leadId)) ?? []).some((e) => e.kind === 'disposition'), true);

  // ------------------------------------------------------------- 9. DNC
  step('9. A do-not-call disposition blocks the number');
  const dnc = await setDisposition(leadId, agent, 'dnc');
  check('it is recorded', dnc.ok, true);
  check('and reports the block', dnc.ok && dnc.disposition.blockedNumber, true);

  check('the lead stays out of the queue', (await listQueue({})).leads.some((l) => l.id === leadId), false);

  const before = sent.length;
  const refused = await sendAgentSms(leadId, agent, 'One more thing');
  check('texting is refused', refused.ok === false && refused.reason, 'blocked');
  // The compliance guarantee, stated as plainly as it can be: nothing left.
  check('and nothing was sent', sent.length, before);

  // ---------------------------------------------- 10. automated calls on
  step('10. Automated calls on: nobody is called until Seri is on - then she calls a lead who never replied');

  // Switched on three hours ago - leads after it are called first - and, for
  // this scratch database, calling at any hour on any day.
  await recordAutoCallsSwitch(true);
  // Written as the robot writes it: UTC, with a Z (`NOW_TEXT`, db/auto-dial.ts).
  await pool.query(
    `UPDATE settings SET value = to_char((now() - interval '3 hours') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
     WHERE key = 'auto_calls_since'`
  );
  await pool.query(`UPDATE settings SET value = 'mon,tue,wed,thu,fri,sat,sun' WHERE key = 'auto_call_days'`);
  await pool.query(`UPDATE settings SET value = '00:00' WHERE key = 'auto_call_hours_start'`);
  await pool.query(`UPDATE settings SET value = '23:59' WHERE key = 'auto_call_hours_end'`);

  // Every call is Seri's (B54): antibiotics' robot script is kept as a record, switched off (migration 040).
  check('no robot script is active - antibiotics\' kept, switched off (B54)', (
    await pool.query(`SELECT count(*)::int AS kept, count(*) FILTER (WHERE is_active)::int AS active FROM call_scripts`)
  ).rows[0], { kept: 1, active: 0 });

  // Who takes the "yes": an agent who signs in, has the app open, and
  // switches "Taking calls" on - through the routes the browser uses.
  const PASSWORD = 'e2e-password-not-a-real-one';
  const maya: number = (
    await pool.query(
      `INSERT INTO users (email, password_hash, name, role) VALUES ('maya@example.com', $1, 'Maya Chen', 'agent') RETURNING id`,
      [await hashPassword(PASSWORD)]
    )
  ).rows[0].id;
  const browser = request.agent(api());
  check('she signs in', (await browser.post('/api/auth/login').send({ email: 'maya@example.com', password: PASSWORD })).status, 200);
  check('her browser says it can take a call', (await browser.post('/api/calls/ringable').send({ available: true })).status, 200);
  check('she switches Taking calls on', (await browser.post('/api/calls/taking-calls').send({ on: true })).status, 200);
  check('she is free - the only one', await freePeople(pool), [maya]);

  // Three leads who never answered their first text, an hour or more ago.
  const casey = await silentLead(CASEY, 'Casey', 65);
  const riley = await silentLead(RILEY, 'Riley', 63);
  const avery = await silentLead(AVERY, 'Avery', 61);

  // OpenAI at its HTTP edge, and Seri's relay on a real server, as the API runs it.
  const openAi = fakeOpenAi();
  await new Promise<void>((resolve) => openAi.listen(0, '127.0.0.1', resolve));
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${(openAi.address() as AddressInfo).port}/v1`;
  /** The api's relay on a server of its own: a fresh one is the api after a restart, with nothing in memory. */
  const startApi = async () => {
    const server = http.createServer(api());
    const relay = attachRelay(server, {
      twilio: TWILIO,
      packs: loadPacks(),
      store: pgRelayStore(pool),
      // Her brain, as api/index.ts wires it: understand, decide, speak - one per call.
      brain: (setup) => new Brain(setup, { understand: openAiUnderstand(OPENAI_KEY), speak: openAiSpeak(OPENAI_KEY) }),
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { server, relay, port: (server.address() as AddressInfo).port };
  };
  const { server, relay: seriRelay, port: relayPort } = await startApi();
  /** Where her relay listens now: the api's, then the restarted api's (step 20). */
  let seriPort = relayPort;

  // The worker's look, wired as worker/index.ts wires it, with these settings
  // and these test numbers - outside production only test numbers are rung -
  // and Seri asked about first (A17): OpenAI checked on every look here, not
  // once a minute.
  const numbers: AutoCallNumbers = { only: new Set([CASEY, RILEY, AVERY]), invalid: 0 };
  const only = [...numbers.only!];
  const dialler: DialDeps = {
    closeUnplacedCalls,
    autoCallsSince,
    readCallHours: () => readCallHours(pool),
    dialRoom,
    leadsToCall: (opts) => leadsToCall({ ...opts, only }),
    stillDue: (opts) => stillDue({ ...opts, only }),
    placeAutoCall: (call) => placeAutoCall({ ...call, settings: TWILIO, numbers }),
    withDialLock,
    seriOn: () => readSeriCallsAnywhere(pool, OPENAI_KEY),
    seriTakes: () => readSeriTakesAnywhere(pool, OPENAI_KEY),
    seriReady: seriReadiness({
      buckets: () => seriBucketIds(pool, OPENAI_KEY),
      paused: (bucketId) => fallbackStreak(pool, REFUSED_PAUSE_MINUTES, bucketId),
      probe: cachedProbe(openAiProbe(OPENAI_KEY), { ttlMs: 0 }),
    }),
  };

  // Five calls go out for each person free (T29). Here one, so each lead's
  // story is told on its own - the setting changed as a migration would.
  check('five calls at once for each person free, as migration 021 says', (await dialRoom()).perPerson, 5);
  await pool.query(`UPDATE settings SET value = '1' WHERE key = 'auto_call_calls_per_person'`);

  const nobodyToAnswer = await dialDueLeads(dialler);
  check('antibiotics\' calls off - 044 joined them with Seri\'s switch, off here: nothing placed, and why (B58)', [
    nobodyToAnswer.stopped,
    nobodyToAnswer.room,
    nobodyToAnswer.placed,
  ], ['calls_off', 0, 0]);

  const antibioticsBucket = (await pool.query(`SELECT id FROM buckets WHERE key = 'antibiotics'`)).rows[0].id as number;
  check('antibiotics\' calls switched on - Seri\'s, every call hers - as `npm run bucket -- calls antibiotics on` does, and recorded', (await switchCalls(pool, antibioticsBucket, true))?.changed, true);

  const look = await dialDueLeads(dialler);
  check('one look: one person free, one call each here - to the lead waiting longest', [look.inside, look.room, look.placed], [true, 1, 1]);
  const placed = twilioAsked[twilioAsked.length - 1];
  const caseyCall = await robotCall(casey);
  check('Twilio is asked to ring Casey, from our number', [placed?.data.To, placed?.data.From], [CASEY, TWILIO.callerId]);
  check('with our webhooks for the call and voicemail detection beside it', [
    placed?.data.Url,
    placed?.data.MachineDetection,
    placed?.data.AsyncAmd,
  ], [`${TWILIO.publicUrl}/api/webhooks/twilio/auto/answer?call=${caseyCall?.id}`, 'DetectMessageEnd', 'true']);
  check('the call is saved, with the call Twilio gave back', [caseyCall?.sid, caseyCall?.agent_id, caseyCall?.script_result], [
    `CA${'1'.padStart(32, '0')}`, null, null,
  ]);
  check('the next look places nothing: that one person may be needed for this call', (await dialDueLeads(dialler)).placed, 0);

  /** One call to Seri: Twilio asks what to do, the verdict says a person, and the relay opens. */
  const answerSeri = async (leadId: number) => {
    const call = await robotCall(leadId);
    const at = (path: string) => `/api/webhooks/twilio/auto/${path}?call=${call.id}`;
    const answered = await twilioAsks(at('answer'), { CallSid: call.sid, CallStatus: 'in-progress' });
    const verdict = await twilioAsks(at('amd'), { CallSid: call.sid, AnsweredBy: 'human' });
    const relay = await Relay.open(seriPort, answered.twiml, call.sid);
    /** Twilio, once the session has ended: the action URL, then - when the call is over - its end. */
    const after = (params: Record<string, string>) =>
      twilioAsks(attribute(answered.twiml, 'Connect', 'action'), { CallSid: call.sid, CallStatus: 'in-progress', SessionId: `VX${call.id}`, ...params });
    const over = (seconds: number) => twilioAsks(at('status'), { CallSid: call.sid, CallStatus: 'completed', CallDuration: String(seconds) });
    return { call, at, answered, verdict, relay, after, over };
  };
  const seriRecord = async (leadId: number) =>
    (await pool.query(`SELECT script_result, ai_ended_with FROM calls WHERE lead_id = $1 AND direction = 'automated'`, [leadId])).rows[0];

  // ---------------------------------------- 11. yes, and a person takes it
  step('11. Casey picks up, asks Seri for a person, and Maya takes it');
  const ca = await answerSeri(casey);
  check('Twilio is told to connect the call to Seri - no robot question, nothing listened for by Twilio', [
    ca.answered.status,
    attribute(ca.answered.twiml, 'ConversationRelay', 'welcomeGreeting'),
    ca.answered.twiml.includes('<Gather'),
    ca.answered.twiml.includes('Are you interested in ordering?'),
  ], [200, '[friendly] Hi, is this Casey?', false, false]);
  check('voicemail detection says a person: nothing changes', ca.verdict.status, 204);
  await ca.relay.says('Yes.');
  understood.push({ acts: ['interested', 'wants_person'] });
  spoken.push('Great, connecting you now.');
  await ca.relay.says("Yes, I'd like to order. Can I talk to someone?");
  const caseyHandoff = await ca.relay.ended();
  check('her "connecting you", and her action: a transfer', [ca.relay.said().trimEnd().endsWith('Great, connecting you now.'), JSON.parse(caseyHandoff).action], [
    true, 'transfer_to_agent',
  ]);
  ca.relay.close();
  const yes = await ca.after({ SessionStatus: 'ended', HandoffData: caseyHandoff });
  check('Maya\'s browser rings, as a transfer - no step said yes to (B54) - and nothing she said is said again', [
    yes.twiml.includes(`<Identity>agent-${maya}</Identity>`),
    yes.twiml.includes('<Parameter name="reason" value="transfer"/>'),
    yes.twiml.includes('<Parameter name="step"'),
    yes.twiml.includes('connecting you'),
  ], [true, true, false, false]);

  const taken = await twilioAsks(attribute(yes.twiml, 'Client', 'url'), {
    // Fixed ids in letters, never one the stub hands out (CA0...1, CA0...2, ...).
    CallSid: `CA${'c'.repeat(32)}`,
    ParentCallSid: caseyCall.sid,
    To: `client:agent-${maya}`,
    CallStatus: 'in-progress',
  });
  check('she accepts', taken.status, 200);
  check('the lead is hers', (await getLeadDetail(casey))?.claimedBy?.name, 'Maya Chen');
  check('and the call: taken', [(await robotCall(casey)).agent_id, (await robotCall(casey)).script_result], [maya, 'transferred']);
  check('the queue says she is working it', (await listQueue({})).leads.find((l) => l.id === casey)?.tag, {
    kind: 'working', agentId: maya, agentName: 'Maya Chen',
  });

  // They talk; the ring's end, then the call's.
  await twilioAsks(attribute(yes.twiml, 'Dial', 'action'), { CallSid: caseyCall.sid, CallStatus: 'in-progress', DialCallStatus: 'completed', DialCallDuration: '95' });
  check('the call ends', (await ca.over(130)).status, 204);
  const caseyEnded = await robotCall(casey);
  check('saved: answered, by a person, 130 seconds, ended', [caseyEnded.outcome, caseyEnded.answered_by, caseyEnded.duration_sec, caseyEnded.ended_at !== null], [
    'answered', 'human', 130, true,
  ]);
  check('saved: transferred, her part ended with the transfer', await seriRecord(casey), { script_result: 'transferred', ai_ended_with: 'transfer_to_agent' });
  const caseyLine = ((await getTimeline(casey)) ?? []).find((e) => e.kind === 'call')?.detail as {
    scriptResult: string;
    answers: unknown[];
    seri: { turns: { who: string; text: string }[]; ended: { action: string } };
  };
  check('the timeline has the call, what Casey said to Seri, and no robot answers', [
    caseyLine?.scriptResult,
    caseyLine?.answers,
    caseyLine?.seri.turns.filter((t) => t.who === 'lead').map((t) => t.text),
    caseyLine?.seri.ended.action,
  ], ['transferred', [], ['Yes.', "Yes, I'd like to order. Can I talk to someone?"], 'transfer_to_agent']);
  const caseyRow = (await listAdminLeads({})).leads.find((l) => l.id === casey);
  check('Admin > Leads: Working, its call taken', [caseyRow?.status, caseyRow?.call], ['working', 'transferred']);

  // ------------------------------------------ 12. yes, and nobody takes it
  step('12. Riley asks for a person, and nobody takes it');
  const look2 = await dialDueLeads(dialler);
  check('Maya is free again: the next look calls Riley', look2.placed, 1);
  const ri = await answerSeri(riley);
  const rileyCall = ri.call;
  const rileyParams = { CallSid: rileyCall.sid, CallStatus: 'in-progress' };
  understood.push({ acts: ['wants_person'] });
  spoken.push('Great, connecting you now.');
  await ri.relay.says('Can I just talk to a real person?');
  const rileyHandoff = await ri.relay.ended();
  ri.relay.close();
  const rileyYes = await ri.after({ SessionStatus: 'ended', HandoffData: rileyHandoff });
  check('her transfer rings Maya', [JSON.parse(rileyHandoff).action, rileyYes.twiml.includes(`<Identity>agent-${maya}</Identity>`)], ['transfer_to_agent', true]);

  // Maya lets it ring out; nobody is on a call, so nobody is coming.
  const rangOut = await twilioAsks(attribute(rileyYes.twiml, 'Dial', 'action'), { ...rileyParams, DialCallStatus: 'no-answer' });
  check('nobody took it: Seri comes back on the line - not the busy line (F23)', [
    rangOut.twiml.includes('<ConversationRelay'),
    attribute(rangOut.twiml, 'ConversationRelay', 'welcomeGreeting').includes('Sorry, nobody could pick up just now'),
    rangOut.twiml.includes('<Parameter name="back" value="1"/>'),
    rangOut.twiml.includes('An agent will call you back shortly'),
  ], [true, true, true, false]);
  // Riley hangs up before she says a word: her session's end, with nothing of hers to carry out.
  await twilioAsks(attribute(rangOut.twiml, 'Connect', 'action'), {
    CallSid: rileyCall.sid,
    CallStatus: 'completed',
    SessionId: `VX${rileyCall.id}b`,
    SessionStatus: 'completed',
  });
  const switchedOff = await eventually(
    async () => (await pool.query(`SELECT taking_calls, taking_calls_why FROM users WHERE id = $1`, [maya])).rows[0],
    (row) => row.taking_calls === false
  );
  check('letting it ring out switched Maya off', [switchedOff.taking_calls, switchedOff.taking_calls_why], [false, 'missed_transfer']);
  await ri.over(40);
  check('the call: a yes nobody took - Riley gone before she came back', await seriRecord(riley), { script_result: 'transfer_missed', ai_ended_with: 'transfer_to_agent' });

  const firstInQueue = (await listQueue({})).leads[0];
  check('Riley is first in the queue, before every scored lead: Wants a call', [firstInQueue?.id, firstInQueue?.tag], [riley, { kind: 'wants_call' }]);
  check('the card says so', (await getLeadDetail(riley))?.flags.missedYes, true);
  check('and Admin > Leads', (await listAdminLeads({})).leads.find((l) => l.id === riley)?.call, 'transfer_missed');

  // Maya picks Riley up and calls them back from the browser.
  await claimLead(riley, maya);
  const callBackSid = `CA${'b'.repeat(32)}`;
  check('Maya calls Riley back', (await startCall({ callSid: callBackSid, leadId: riley, agentId: maya })).ok, true);
  check('someone got back to them: no longer waiting on us', (await getLeadDetail(riley))?.flags.missedYes, false);
  await finishCall({ callSid: callBackSid, outcome: 'answered', durationSec: 60 });
  await releaseLead(riley, maya, false);

  // --------------------------------------------------- 13. the link
  step('13. Avery says no, then asks Seri for the link');
  // Maya switches back on - nobody free, no call.
  check('with nobody free nothing is placed', (await dialDueLeads(dialler)).placed, 0);
  await browser.post('/api/calls/taking-calls').send({ on: true });
  check('Maya back on: the next look calls Avery', (await dialDueLeads(dialler)).placed, 1);
  const av = await answerSeri(avery);
  await av.relay.says('Yes.');
  understood.push({ acts: ['not_interested'] });
  spoken.push('Okay. May I ask why not?');
  // Not a bare "no", which is read without OpenAI: her brain asks it.
  await av.relay.says("I'm not really interested right now.");
  check('a no: she asks why', av.relay.said().trimEnd().endsWith('May I ask why not?'), true);
  understood.push({ acts: ['wants_link'] });
  spoken.push("Sure, I'll text you the link now. Have a great day!");
  await av.relay.says('Can you just text me the link?');
  const averyHandoff = await av.relay.ended();
  av.relay.close();
  const linkYes = await av.after({ SessionStatus: 'ended', HandoffData: averyHandoff });
  check('then the link: her action, and the call ends - nothing said for her', [
    JSON.parse(averyHandoff).action,
    linkYes.twiml.includes('<Hangup/>'),
    linkYes.twiml.includes('<Say'),
  ], ['send_link', true, false]);
  // Sent once Twilio has its answer - looked for until it is. EZ Texting
  // takes the number without its "+".
  const toAvery = (s: { to: string; body: string }) => s.to === AVERY.slice(1) && s.body.includes('anti-ez');
  const linkText = await eventually(async () => sent.find(toAvery), (found) => found !== undefined);
  check('the link is texted to Avery, once', [linkText !== undefined, sent.filter(toAvery).length], [true, 1]);
  await av.over(25);
  check('saved: link_sent', await seriRecord(avery), { script_result: 'link_sent', ai_ended_with: 'send_link' });
  const averyRow = (await listAdminLeads({})).leads.find((l) => l.id === avery);
  check('two tracks at once: still awaiting a text reply, and the link sent', [averyRow?.status, averyRow?.call], ['awaiting_reply', 'link_sent']);
  check('Avery is not in the queue - nothing for an agent to do', (await listQueue({})).leads.some((l) => l.id === avery), false);

  // Avery texts back. Having talked to Seri, a text is for a person, not an
  // answer to the first question (STATE-MACHINE.md 2d).
  const textsBefore = sent.length;
  check('Avery texts "thanks" - the webhook takes it', await reply(AVERY, 'thanks'), 200);
  check('nothing is sent back - no "Sorry, please reply 1 for Yes or 2 for No"', sent.length, textsBefore);
  check('it waits for a person: Inbound reply', (await listQueue({})).leads.find((l) => l.id === avery)?.tag, { kind: 'inbound_reply' });
  check('the card says a call stopped the questions', (await getLeadDetail(avery))?.conversation?.phoneTookOverAt !== null, true);
  check('Twilio was asked only to place the three calls', twilioAsked.map((r) => r.method), ['POST', 'POST', 'POST']);

  // ------------------------------------------------ 14. OpenAI down
  step('14. OpenAI down: Seri\'s calls held back until it answers');
  const seriNumbers: AutoCallNumbers = { only: new Set([DANA, ELI, FRAN, GIL, HAL, IVY]), invalid: 0 };
  const seriOnly = [...seriNumbers.only!];
  const seriDialler: DialDeps = {
    ...dialler,
    leadsToCall: (opts) => leadsToCall({ ...opts, only: seriOnly }),
    stillDue: (opts) => stillDue({ ...opts, only: seriOnly }),
    placeAutoCall: (call) => placeAutoCall({ ...call, settings: TWILIO, numbers: seriNumbers }),
  };
  /** A lead due for Seri's call, Maya's browser saying it can take one, and the look that calls them. */
  const seriCalls = async (phone: string, first: string) => {
    const id = await silentLead(phone, first, 61);
    await browser.post('/api/calls/ringable').send({ available: true });
    return id;
  };

  const dana = await seriCalls(DANA, 'Dana');
  openAiDown = true;
  const heldBack = await dialDueLeads(seriDialler);
  check('OpenAI not answering its one-word check: antibiotics, the bucket of hers, held back - nothing placed, and why (B41)', [heldBack.held, heldBack.aiError, heldBack.placed], [
    [{ bucketId: antibioticsBucket, why: 'openai_down' }],
    'OpenAI 503 server_error',
    0,
  ]);
  openAiDown = false;
  check('OpenAI back: the next look calls Dana', (await dialDueLeads(seriDialler)).placed, 1);

  // ------------------------------------------------ 15. a call back
  step('15. Dana talks to Seri, and books a call back');
  const d = await answerSeri(dana);
  check('Twilio is told to connect the call to Seri, greeting Dana by name, friendly', [
    d.answered.twiml.includes('<ConversationRelay'),
    attribute(d.answered.twiml, 'ConversationRelay', 'welcomeGreeting'),
  ], [true, '[friendly] Hi, is this Dana?']);
  const askedBefore = openAiAsked.length;
  await d.relay.says('Yes.');
  check('"Yes." to the greeting: her introduction, said by code at once - OpenAI never asked', [
    d.relay.said().includes('This is Seri from eDrugstore, calling about our offer of up to 25% off your first order.'),
    openAiAsked.length,
  ], [true, askedBefore]);
  check('she took it with its bucket\'s pack, antibiotics\' - the key and version saved on the call (B40)',
    (await pool.query(`SELECT ai_knowledge_key AS key, ai_knowledge_version AS version FROM calls WHERE id = $1`, [d.call.id])).rows[0],
    { key: 'antibiotics', version: loadPacks().get('antibiotics')?.version });
  understood.push({ acts: ['wants_callback'], time: { day: 'tomorrow', hour: 3, minute: null, ampm: 'pm' } });
  spoken.push(sayTimeBack);
  await d.relay.says("I'm driving. Can someone call me tomorrow at 3?");
  const danaUnderstood = asked('understand').at(-1);
  check('her brain asks what Dana meant, with what she had just said - then speaks what it decided, with no tools', [
    String(danaUnderstood?.messages.at(-1)?.content).includes('Seri just said: This is Seri from eDrugstore'),
    String(danaUnderstood?.messages.at(-1)?.content).endsWith("The caller just said: I'm driving. Can someone call me tomorrow at 3?"),
    asked('speak').at(-1)?.tools,
  ], [true, true, false]);
  // A call back only for a time she has said back and Dana agreed (A21, call 92) - decided in code.
  // The test leads' 555 area code tells no zone: the time is Arizona's, and said so - never "your time" (review H11).
  check('she says the time back, as a question - and books nothing yet', [
    d.relay.said().endsWith("So that's tomorrow at 3 PM Arizona time? "),
    d.relay.received.some((m) => m.type === 'end'),
  ], [true, false]);
  understood.push({ acts: ['agrees'] });
  spoken.push('Perfect, someone will call you tomorrow at 3 PM Arizona time. Have a great day!');
  await d.relay.says('Yes, that works.');
  const danaHandoff = await d.relay.ended();
  check('her action ends the session, after her last line', JSON.parse(danaHandoff).action, 'book_callback');
  d.relay.close();
  const danaAfter = await d.after({ SessionStatus: 'ended', HandoffData: danaHandoff });
  check('the action URL hangs up - nothing said for her', [danaAfter.twiml.includes('<Hangup/>'), danaAfter.twiml.includes('<Say')], [true, false]);
  await d.over(70);
  check('saved: callback_booked, her part ended with it', await seriRecord(dana), { script_result: 'callback_booked', ai_ended_with: 'book_callback' });
  const danaBooking = (await pool.query(`SELECT agent_id, reason, note FROM callbacks WHERE lead_id = $1`, [dana])).rows;
  check('her call back: nobody\'s yet, with her line for whoever calls', danaBooking, [{ agent_id: null, reason: 'ai_booked', note: 'Asked for a call back.' }]);
  check('on Dana\'s page', (await getLeadDetail(dana))?.aiCallback?.note, 'Asked for a call back.');
  const danaSeri = ((await getTimeline(dana)) ?? []).find((e) => e.kind === 'call')?.detail.seri as { turns: unknown[]; ended: { action: string } };
  check('on the timeline: her conversation - greeting, three each - and how it ended', [danaSeri?.turns.length, danaSeri?.ended.action], [7, 'book_callback']);
  check('Admin > Leads: Callback booked', (await listAdminLeads({})).leads.find((l) => l.id === dana)?.call, 'callback_booked');
  check('not due yet: not in the queue', (await listQueue({})).leads.some((l) => l.id === dana), false);

  // Tomorrow comes.
  await pool.query(`UPDATE callbacks SET scheduled_at = now() - interval '1 minute' WHERE lead_id = $1`, [dana]);
  const dueRow = (await listQueue({})).leads[0];
  check('due: first in the queue, a callback nobody has, due', [dueRow?.id, dueRow?.tag?.kind, dueRow?.tag?.due, dueRow?.tag?.agentName], [dana, 'callback', true, undefined]);
  check('Maya picks Dana up', (await browser.post(`/api/leads/${dana}/claim`)).status, 200);
  check('the call back is hers now', (await pool.query(`SELECT agent_id FROM callbacks WHERE lead_id = $1`, [dana])).rows[0].agent_id, maya);
  const overdue = (await browser.get('/api/callbacks?when=overdue&tz=America/Phoenix')).body.callbacks as { leadId: number; reason: string }[];
  check('on her My Callbacks', overdue.map((c) => [c.leadId, c.reason]), [[dana, 'ai_booked']]);
  await browser.post(`/api/leads/${dana}/release`);

  // ------------------------------------------------ 16. a transfer
  step('16. Eli wants to order now: Seri puts him through to Maya');
  const eli = await seriCalls(ELI, 'Eli');
  check('the next look calls Eli', (await dialDueLeads(seriDialler)).placed, 1);
  const e = await answerSeri(eli);
  understood.push({ acts: ['confirm_identity', 'interested', 'wants_person'] });
  spoken.push('Great, connecting you now.');
  await e.relay.says("Yes, I'd like to order. Can I talk to someone?");
  const eliHandoff = await e.relay.ended();
  e.relay.close();
  const eliAfter = await e.after({ SessionStatus: 'ended', HandoffData: eliHandoff });
  check('Maya\'s browser rings, as a transfer - no step said yes to (B54) - and nothing she said is said again', [
    eliAfter.twiml.includes(`<Identity>agent-${maya}</Identity>`),
    eliAfter.twiml.includes('<Parameter name="step"'),
    eliAfter.twiml.includes('connecting you'),
  ], [true, false, false]);
  const eliTaken = await twilioAsks(attribute(eliAfter.twiml, 'Client', 'url'), {
    CallSid: `CA${'e'.repeat(32)}`,
    ParentCallSid: e.call.sid,
    To: `client:agent-${maya}`,
    CallStatus: 'in-progress',
  });
  check('she accepts: the lead is hers', [eliTaken.status, (await getLeadDetail(eli))?.claimedBy?.name], [200, 'Maya Chen']);
  await twilioAsks(attribute(eliAfter.twiml, 'Dial', 'action'), { CallSid: e.call.sid, CallStatus: 'in-progress', DialCallStatus: 'completed' });
  await e.over(150);
  check('saved: transferred, her part ended with the transfer', await seriRecord(eli), { script_result: 'transferred', ai_ended_with: 'transfer_to_agent' });
  await browser.post(`/api/leads/${eli}/release`);

  // ------------------------------------------------ 17. the link
  step('17. Fran just wants the link');
  const fran = await seriCalls(FRAN, 'Fran');
  check('the next look calls Fran', (await dialDueLeads(seriDialler)).placed, 1);
  const f = await answerSeri(fran);
  understood.push({ acts: ['wants_link'] });
  spoken.push("Sure, I'll text you the link now. Have a great day!");
  await f.relay.says('Just text me the link, I will look later.');
  const franHandoff = await f.relay.ended();
  f.relay.close();
  await f.after({ SessionStatus: 'ended', HandoffData: franHandoff });
  const toFran = (t: { to: string; body: string }) => t.to === FRAN.slice(1) && t.body.includes('anti-ez');
  await eventually(async () => sent.filter(toFran), (found) => found.length > 0);
  check('the link is texted, once', sent.filter(toFran).length, 1);
  await f.over(40);
  check('saved: link_sent', await seriRecord(fran), { script_result: 'link_sent', ai_ended_with: 'send_link' });

  // ------------------------------------------------ 18. a stop
  step('18. Gil says stop: the number is blocked, whatever she would say');
  const gil = await seriCalls(GIL, 'Gil');
  check('the next look calls Gil', (await dialDueLeads(seriDialler)).placed, 1);
  const g = await answerSeri(gil);
  const askedBeforeGil = openAiAsked.length;
  await g.relay.says('Stop calling me.');
  const gilHandoff = await g.relay.ended();
  check('the stop line, and the opt-out - OpenAI never asked', [g.relay.said(), JSON.parse(gilHandoff).action, openAiAsked.length], [
    'Okay, we will not call you again. Goodbye.',
    'opt_out',
    askedBeforeGil,
  ]);
  g.relay.close();
  await g.after({ SessionStatus: 'ended', HandoffData: gilHandoff });
  await g.over(15);
  check('saved: opted_out, and the number blocked', [
    (await seriRecord(gil)).script_result,
    (await pool.query(`SELECT reason FROM dnc_list WHERE phone = $1 AND released_at IS NULL`, [GIL])).rows[0]?.reason,
  ], ['opted_out', 'call_opt_out']);

  // ------------------------------------------------ 19. OpenAI fails
  step('19. OpenAI fails on Hal\'s call: a goodbye, and Hal first in the queue');
  const hal = await seriCalls(HAL, 'Hal');
  check('the next look calls Hal', (await dialDueLeads(seriDialler)).placed, 1);
  const h = await answerSeri(hal);
  understood.push('fail');
  await h.relay.says('What is this about?');
  const halHandoff = await h.relay.ended();
  check('her part ends with the fallback, and why', JSON.parse(halHandoff), { action: 'fallback', why: 'model_failed' });
  h.relay.close();
  const halAfter = await h.after({ SessionStatus: 'ended', HandoffData: halHandoff });
  // Antibiotics' robot script is still in the database, switched off: nothing reads it (B54).
  check('the goodbye, and the call ends - no script takes over, antibiotics\' own included (B54)', [
    halAfter.twiml.includes(NO_SCRIPT_GOODBYE),
    halAfter.twiml.includes('<Hangup/>'),
    halAfter.twiml.includes('<Gather'),
    halAfter.twiml.includes('Are you interested in ordering?'),
  ], [true, true, false, false]);
  await h.over(50);
  check('saved: callback_booked, her part a fallback - what the dialler counts (A17)', await seriRecord(hal), {
    script_result: 'callback_booked',
    ai_ended_with: 'fallback',
  });
  check('logged: a call back booked because she failed', logged.filter((l) => l.event === 'auto_call.callback_booked' && l.callId === h.call.id).map((l) => l.because), [
    'seri_failed',
  ]);
  // Due now by the api's clock, which may run a moment ahead of the database's -
  // about 15 ms with Postgres in Docker on a laptop: due that moment later.
  const halBooking = await eventually(
    async () => (await pool.query(`SELECT agent_id, note, scheduled_at <= now() AS due FROM callbacks WHERE lead_id = $1`, [hal])).rows,
    (rows) => rows[0]?.due === true
  );
  check('a call back, due now, nobody\'s, with its note', halBooking, [{ agent_id: null, note: DROPPED_CALLBACK_NOTE, due: true }]);
  const queueAfterHal = (await listQueue({})).leads;
  const halAt = queueAfterHal.findIndex((r) => r.id === hal);
  check('first in the queue - behind only promised calls before it - a call back nobody has, due', [
    halAt >= 0,
    queueAfterHal.slice(0, halAt).every(promisedCall),
    queueAfterHal[halAt]?.tag?.kind,
    queueAfterHal[halAt]?.tag?.due,
    queueAfterHal[halAt]?.tag?.agentName,
  ], [true, true, 'callback', true, undefined]);

  // ------------------------------------------------ 20. the api restarts mid-call
  step('20. The api restarts while Ivy talks to Seri: her call is picked back up where it was');
  const ivy = await seriCalls(IVY, 'Ivy');
  check('the next look calls Ivy', (await dialDueLeads(seriDialler)).placed, 1);
  const v = await answerSeri(ivy);
  await v.relay.says('Yes.');
  // A deploy: Docker stops the api, which hands each call back to Twilio to reconnect.
  await seriRelay.stop();
  check('the api stopping closes her line with 1012 - Twilio keeps the call and reconnects', await v.relay.closed, 1012);
  server.close();
  const restarted = await startApi();
  seriPort = restarted.port;
  // Twilio reconnects to the api that started, then replays what Ivy said meanwhile.
  const v2 = await Relay.open(restarted.port, v.answered.twiml, v.call.sid, 1);
  understood.push({ acts: ['agrees', 'wants_callback'], time: { day: 'tomorrow', hour: 3, minute: null, ampm: 'pm' } });
  spoken.push(sayTimeBack);
  await v2.says('Yes. Can someone call me tomorrow at 3?');
  const afterRestart = String(asked('understand').at(-1)?.messages.at(-1)?.content);
  // Said back, then "Yes." - read without OpenAI, from the record kept before the restart.
  spoken.push('Perfect, someone will call you tomorrow at 3 PM Arizona time. Have a great day!');
  await v2.says('Yes.');
  const ivyHandoff = await v2.ended();
  check('her brain is asked with the call so far - her greeting, Ivy\'s yes, her introduction - then what Ivy said after the restart', [
    afterRestart.includes('Seri: Hi, is this Ivy?\nCaller: Yes.\nSeri: This is Seri from eDrugstore'),
    afterRestart.endsWith('The caller just said: Yes. Can someone call me tomorrow at 3?'),
    v2.said().includes("So that's tomorrow at 3 PM Arizona time? "),
  ], [true, true, true]);
  check('no second greeting: the restarted api never said one', v2.said().includes('Hi, is this Ivy?'), false);
  check('her action ends the session, on the new line', JSON.parse(ivyHandoff).action, 'book_callback');
  v2.close();
  const ivyAfter = await v.after({ SessionStatus: 'ended', HandoffData: ivyHandoff });
  check('the action URL hangs up, as on any call', ivyAfter.twiml.includes('<Hangup/>'), true);
  await v.over(95);
  check('saved once: callback_booked, her part ended with it', await seriRecord(ivy), { script_result: 'callback_booked', ai_ended_with: 'book_callback' });
  const ivyActivity = (
    await pool.query(
      `SELECT action, detail FROM activity_log WHERE action LIKE 'ai_agent.%' AND action <> 'ai_agent.switched' AND (detail->>'callId')::int = $1 ORDER BY id`,
      [v.call.id]
    )
  ).rows.map((r) => [r.action, r.detail.attempt ?? r.detail.action ?? null]);
  check('recorded: started once, picked back up once - attempt 1 - and ended once', ivyActivity, [
    ['ai_agent.started', null],
    ['ai_agent.reconnected', 1],
    ['ai_agent.ended', 'book_callback'],
  ]);
  const ivyTurns = (await pool.query(`SELECT who FROM call_ai_turns WHERE call_id = $1 ORDER BY id`, [v.call.id])).rows.map((r) => r.who);
  // `system`: the brain's record of each reply (A31), and the note where the line dropped.
  check('every turn kept, in order, with the brain\'s record of each reply and a note where the line dropped', ivyTurns, [
    'seri', 'lead', 'system', 'seri', 'system', 'lead', 'system', 'seri', 'lead', 'system', 'seri', 'action',
  ]);
  const ivySeri = ((await getTimeline(ivy)) ?? []).find((e) => e.kind === 'call')?.detail.seri as { turns: unknown[]; ended: { action: string } };
  check('on the timeline: one conversation, as if nothing happened', [ivySeri?.turns.length, ivySeri?.ended.action], [7, 'book_callback']);

  // ------------------------------------------- 21. the real poller (B43)
  step('21. Kit arrives through the real poller - antibiotics\' group, read whole, and she is moved');
  // The poller has never run here, and the endpoint says so rather than
  // pretending everything is fine.
  check('before it: the poller honestly reported as never run', (await getHealth()).checks.find((c) => c.name === 'poller')?.status, 'degraded');
  check('and antibiotics has no EZ Texting group yet', (await getHealth()).checks.find((c) => c.name === 'groups')?.status, 'degraded');
  check('the test pack is in the registry beside antibiotics\' - put there before anything loaded it', [...loadPacks().keys()], ['antibiotics', TEST_PACK]);
  // Set by the command, as every main group is since B55 - production's was
  // filled from EZT_GROUP, once, at the first cycle after Phase 8's deploy.
  const ABX_NAME = 'Antibiotics';
  const ABX_GROUP = { id: account.group(ABX_NAME), name: ABX_NAME };
  const abxId = (await pool.query(`SELECT id FROM buckets WHERE key = 'antibiotics'`)).rows[0].id as number;
  const groupSet = await setMainGroup(pool, abxId, ABX_NAME);
  check('antibiotics given its group by the command, by its id (B21)', groupSet.result === 'set' && groupSet.group.id, ABX_GROUP.id);
  check('the worker\'s look then finds nothing to change', (await checkBucketGroups(pool)).changes, []);
  check('no switch-over to run: this database never read a group the old way (042, B25)', (await pool.query(`SELECT switched_over_at IS NOT NULL AS done FROM buckets WHERE key = 'antibiotics'`)).rows[0].done, true);
  partnerAdds(ABX_GROUP, KIT, 'Kit', 2);
  // The account's list a read behind each move, as it lags on the account (B56).
  account.listLag = 1;
  const firstPoll = await pollOnce();
  const abxPoll = firstPoll.buckets[0];
  check('one poll, a read like any: Kit read, taken in, texted, moved - nothing failed', [abxPoll?.fetched, abxPoll?.inserted, abxPoll?.openersSent, abxPoll?.moved, abxPoll?.failed], [1, 1, 1, 1, 0]);
  check('EZ Texting read as the poller reads it: the group\'s name, the source, 200 a page', [eztRead[0]?.['filters[groupName][like]'], eztRead[0]?.['filters[source][eq]'], eztRead[0]?.size], [ABX_NAME, config.ezt.source, 200]);
  const ABX_IN_APP = account.idOf(`${ABX_NAME} - In app`)!;
  check('Kit moved: out of antibiotics\' group, into "- In app", which the app made', [account.inGroup(ABX_GROUP.id), account.inGroup(ABX_IN_APP)], [[], [KIT]]);
  check('the leads seeded before her, none in the group, settled: no arrival left waiting for a move', [
    (abxPoll?.settled ?? 0) > 0,
    (await pool.query(`SELECT count(*)::int AS n FROM bucket_arrivals WHERE moved_at IS NULL`)).rows[0].n,
  ], [true, 0]);
  const leadOf = async (phone: string): Promise<number> => (await pool.query(`SELECT id FROM leads WHERE phone = $1`, [phone])).rows[0].id;
  const arrivalsOf = async (leadId: number) =>
    (await pool.query(`SELECT b.key, a.result FROM bucket_arrivals a JOIN buckets b ON b.id = a.bucket_id WHERE a.lead_id = $1 ORDER BY a.id`, [leadId])).rows;
  const kit = await leadOf(KIT);
  check('her arrival: antibiotics, started, with her source, moved', (await pool.query(`SELECT source, moved_at IS NOT NULL AS moved FROM bucket_arrivals WHERE lead_id = $1`, [kit])).rows, [{ source: config.ezt.source, moved: true }]);
  check('in antibiotics', await arrivalsOf(kit), [{ key: 'antibiotics', result: 'started' }]);
  check('texted antibiotics\' question 1 - the one Jordan got in step 1, with her name', sent.at(-1), { to: KIT.slice(1), body: sent[0].body.replace('Jordan', 'Kit') });
  const sentToKit = sent.length;
  const lagged = (await pollOnce()).buckets[0];
  check('the next read, the list behind her move: Kit listed in antibiotics\' group still - read alone, out of it, left alone; nothing sent (B56)', [
    lagged?.fetched,
    lagged?.lagging,
    lagged?.inserted,
    lagged?.moved,
    sent.length - sentToKit,
    (await arrivalsOf(kit)).length,
  ], [1, 1, 0, 0, 0, 1]);
  account.listLag = 0;
  check('after it: the poller reported fine', (await getHealth()).checks.find((c) => c.name === 'poller')?.status, 'ok');

  // ------------------------------------------- 22. a second bucket (B43)
  step('22. A second bucket - the test bucket, its own group: the poller reads both');
  // Made as a migration adding a bucket would: its own lines - each starting
  // "E2E test: " - its flow, its calls on - Seri's, one switch since B58 - its
  // knowledge pack, then its texts switch (B26).
  const test = await seedBucket(pool, { key: 'e2e_test', name: 'E2E test', calls: true });
  const testQ1: number = (
    await pool.query(
      `INSERT INTO flow_questions (flow_id, key, position, body, clarify_body, heading)
       VALUES ($1, 'q1', 10, 'E2E test: Hi {first_name}, want to hear about our test offer? Reply 1 for Yes or 2 for No',
               'E2E test: Reply 1 for Yes or 2 for No', 'Interest')
       RETURNING id`,
      [test.flowId]
    )
  ).rows[0].id;
  await pool.query(
    `INSERT INTO flow_choices (flow_id, question_id, choice, label, words, points, reply_body, ending)
     VALUES ($1, $2, '1', 'Yes', '{yes}', 10, 'E2E test: Thanks!', 'completed'),
            ($1, $2, '2', 'No', '{no}', 0, 'E2E test: Okay.', 'declined')`,
    [test.flowId, testQ1]
  );
  await pool.query(`UPDATE buckets SET knowledge_key = $2 WHERE id = $1`, [test.bucketId, TEST_PACK]);
  check('its calls - Seri\'s - on as it was made, its pack its own', [(await pool.query(`SELECT calls_on FROM buckets WHERE id = $1`, [test.bucketId])).rows[0].calls_on, (await seriBucketIds(pool, OPENAI_KEY)).includes(test.bucketId)], [true, true]);
  account.group(TEST_GROUP.name, TEST_GROUP.id);
  check('its group set by the command\'s function, by its name (B21)', (await setMainGroup(pool, test.bucketId, TEST_GROUP.name)).result, 'set');
  check('its texts off, as a new bucket\'s: the poller leaves its group alone (B26)', (await pollOnce()).buckets.map((b) => b.bucketId), [abxPoll!.bucketId]);
  check('its texts switched on, and recorded', (await switchTexts(pool, test.bucketId, true))?.changed, true);
  const bothRead = await pollOnce();
  check('the poller reads both, in bucket id order - each group empty, nobody taken in', bothRead.buckets.map((b) => [b.bucketId, b.fetched, b.inserted]), [
    [abxPoll!.bucketId, 0, 0],
    [test.bucketId, 0, 0],
  ]);

  // The partner adds each test-bucket contact to its group; the real poll reads
  // it, takes them in and moves them (B24). The test bucket's part of the poll.
  const arrives = async (phone: string, first: string, minutesAgo: number): Promise<BucketPoll> => {
    partnerAdds(TEST_GROUP, phone, first, minutesAgo);
    const poll = await pollOnce();
    return poll.buckets.find((b) => b.bucketId === test.bucketId)!;
  };
  const TEST_IN_APP = () => account.idOf(`${TEST_GROUP.name} - In app`)!;
  /** Its open conversation's first question sent 61 minutes ago - due for Seri's call. */
  const textedAnHourAgo = (leadId: number) =>
    pool.query(`UPDATE conversations SET question_sent_at = now() - interval '61 minutes' WHERE lead_id = $1 AND status = 'open'`, [leadId]);
  /** The worker's look as Seri's, ringing only `phones`; Maya's browser saying first it can take a call. */
  const lookFor = async (phones: string[]) => {
    await browser.post('/api/calls/ringable').send({ available: true });
    const numbers: AutoCallNumbers = { only: new Set(phones), invalid: 0 };
    return dialDueLeads({
      ...seriDialler,
      leadsToCall: (opts) => leadsToCall({ ...opts, only: phones }),
      stillDue: (opts) => stillDue({ ...opts, only: phones }),
      placeAutoCall: (call) => placeAutoCall({ ...call, settings: TWILIO, numbers }),
    });
  };

  // ------------------------------------------------ 23. held (B23, B28)
  step('23. Kit added to the test bucket while antibiotics\' questions are open: held');
  const textsBeforeKit = sent.length;
  const kitAgain = await arrives(KIT, 'Kit', 1);
  check('an arrival and nothing else - and moved', [kitAgain.noted, kitAgain.inserted, kitAgain.returned, kitAgain.openersSent, kitAgain.moved], [1, 0, 0, 0, 1]);
  check('Kit out of the test group, into its "- In app"; still in antibiotics\' - two in-app groups, one person', [account.inGroup(TEST_GROUP.id), account.inGroup(TEST_IN_APP()), account.inGroup(ABX_IN_APP)], [[], [KIT], [KIT]]);
  check('her arrivals: antibiotics started, the test bucket held', await arrivalsOf(kit), [
    { key: 'antibiotics', result: 'started' },
    { key: 'e2e_test', result: 'held' },
  ]);
  check('nothing texted for the test bucket, and no conversation started in it', [
    sent.length,
    (await pool.query(`SELECT count(*)::int AS n FROM conversations WHERE lead_id = $1`, [kit])).rows[0].n,
  ], [textsBeforeKit, 1]);
  check('the queue: Needs review · 2 buckets', (await listQueue({})).leads.find((r) => r.id === kit)?.tag, { kind: 'two_buckets' });
  check('Admin > Leads: Needs review', (await listAdminLeads({})).leads.find((r) => r.id === kit)?.status, 'needs_review');
  check('Maya picks her up', (await browser.post(`/api/leads/${kit}/claim`)).status, 200);
  check('the queue: Working, Maya\'s - the tag cleared', (await listQueue({})).leads.find((r) => r.id === kit)?.tag, {
    kind: 'working', agentId: maya, agentName: 'Maya Chen',
  });
  check('Admin > Leads: Working', (await listAdminLeads({})).leads.find((r) => r.id === kit)?.status, 'working');
  await browser.post(`/api/leads/${kit}/release`);
  check('let go, the tag does not come back: she was picked up', (await listQueue({})).leads.find((r) => r.id === kit)?.tag?.kind === 'two_buckets', false);

  // ------------------------------------- 24. the test bucket's own (B53, B40)
  step('24. Sol arrives in the test bucket: its question 1; no reply - Seri calls with the test pack');
  check('a new person, started, texted', (({ inserted, openersSent }) => [inserted, openersSent])(await arrives(SOL, 'Sol', 70)), [1, 1]);
  const sol = await leadOf(SOL);
  check('the test bucket\'s question 1, with Sol\'s name', sent.at(-1), {
    to: SOL.slice(1),
    body: 'E2E test: Hi Sol, want to hear about our test offer? Reply 1 for Yes or 2 for No',
  });
  await textedAnHourAgo(sol);
  check('an hour on, no reply: the next look calls Sol - Seri is on for the bucket, with its pack', (await lookFor([SOL])).placed, 1);
  const so = await answerSeri(sol);
  check('Twilio connects Sol to Seri', [
    so.answered.twiml.includes('<ConversationRelay'),
    attribute(so.answered.twiml, 'ConversationRelay', 'welcomeGreeting'),
  ], [true, '[friendly] Hi, is this Sol?']);
  await so.relay.says('Yes.');
  check('her introduction the test pack\'s: its brand and offer', so.relay.said().includes(TEST_INTRO), true);
  check('the call saves the test pack\'s key and version', (await pool.query(`SELECT ai_knowledge_key AS key, ai_knowledge_version AS version FROM calls WHERE id = $1`, [so.call.id])).rows[0], {
    key: TEST_PACK, version: TEST_PACK_VERSION,
  });
  understood.push({ acts: ['not_interested'] });
  spoken.push('Okay. May I ask why not?');
  // Not a bare "no", which is read without OpenAI: her brain asks it.
  await so.relay.says("I'm not really interested right now.");
  check('a no: her brain asked with the test pack\'s brand - then she asks why', [
    JSON.stringify(asked('understand').at(-1)?.messages).includes('Example Clinic'),
    so.relay.said().includes('May I ask why not?'),
  ], [true, true]);
  understood.push({ acts: ['wants_link'] });
  spoken.push("Sure, I'll text you the link now. Have a great day!");
  await so.relay.says('Just text me the link.');
  const solHandoff = await so.relay.ended();
  check('then the link: her action', JSON.parse(solHandoff).action, 'send_link');
  so.relay.close();
  await so.after({ SessionStatus: 'ended', HandoffData: solHandoff });
  const linkToSol = (t: { to: string; body: string }) => t.to === SOL.slice(1) && t.body.startsWith('E2E test: ') && t.body.includes('anti-ez');
  await eventually(async () => sent.filter(linkToSol), (found) => found.length > 0);
  check('the test bucket\'s link text is texted, once', sent.filter(linkToSol).length, 1);
  await so.over(40);
  check('saved: link_sent', await seriRecord(sol), { script_result: 'link_sent', ai_ended_with: 'send_link' });

  // ------------------------------------- 25. Antibiotics' calls off (B54, B58)
  step('25. Antibiotics\' calls off - Seri\'s too: Max is not called; on, his call placed, then off before he picks up - a goodbye, and a call back');
  check('antibiotics\' calls switched off', (await switchCalls(pool, antibioticsBucket, false))?.changed, true);
  const max = await silentLead(MAX, 'Max', 61);
  const maxOff = await lookFor([MAX]);
  // Not even picked: no robot script calls in her place (B54) - the test bucket, hers, keeps the dialler going.
  check('Max, waiting in antibiotics, is not due - not picked, not called: its calls are off, and nothing calls in her place', [
    maxOff.stopped,
    maxOff.due,
    maxOff.placed,
    (await pool.query(`SELECT count(*)::int AS n FROM calls WHERE lead_id = $1`, [max])).rows[0].n,
  ], [null, 0, 0, 0]);

  check('antibiotics\' calls on again: the next look calls Max', [
    (await switchCalls(pool, antibioticsBucket, true))?.changed,
    (await lookFor([MAX])).placed,
  ], [true, 1]);
  const maxCall = await robotCall(max);
  // Switched off while his phone rings: read when he picks up, so this call is no longer hers to take.
  check('antibiotics\' calls switched off again, his phone still ringing', (await switchCalls(pool, antibioticsBucket, false))?.changed, true);
  const loggedBefore = logged.length;
  const maxAnswered = await twilioAsks(`/api/webhooks/twilio/auto/answer?call=${maxCall.id}`, { CallSid: maxCall.sid, CallStatus: 'in-progress' });
  check('he picks up: not Seri, no robot question - the goodbye, and the call ends', [
    maxAnswered.status,
    maxAnswered.twiml.includes('<ConversationRelay'),
    maxAnswered.twiml.includes('<Gather'),
    maxAnswered.twiml.includes(NO_SCRIPT_GOODBYE),
    maxAnswered.twiml.includes('<Hangup/>'),
  ], [200, false, false, true, true]);
  check('logged: she could not take it, and a call back booked because of it', logged.slice(loggedBefore).filter((l) => l.callId === maxCall.id).map((l) => [l.event, l.level, l.because ?? null]), [
    ['auto_call.seri_unavailable', 'warn', null],
    ['auto_call.callback_booked', 'info', 'seri_unavailable'],
  ]);
  await twilioAsks(`/api/webhooks/twilio/auto/status?call=${maxCall.id}`, { CallSid: maxCall.sid, CallStatus: 'completed', CallDuration: '10' });
  check('saved: callback_booked - her part never started', [
    await seriRecord(max),
    (await pool.query(`SELECT ai_started_at FROM calls WHERE id = $1`, [maxCall.id])).rows[0].ai_started_at,
  ], [{ script_result: 'callback_booked', ai_ended_with: null }, null]);
  const maxBooking = await eventually(
    async () => (await pool.query(`SELECT agent_id, note, scheduled_at <= now() AS due FROM callbacks WHERE lead_id = $1`, [max])).rows,
    (rows) => rows[0]?.due === true
  );
  check('a call back, due now, nobody\'s, with its note', maxBooking, [{ agent_id: null, note: DROPPED_CALLBACK_NOTE, due: true }]);
  check('recorded, in the activity log, against his call', (
    await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'callback.booked' AND lead_id = $1 AND (detail->>'callId')::int = $2`, [max, maxCall.id])
  ).rows[0].n, 1);
  const queueAfterMax = (await listQueue({})).leads;
  const maxAt = queueAfterMax.findIndex((r) => r.id === max);
  check('first in the queue - behind only promised calls before it - a call back nobody has, due', [
    maxAt >= 0,
    queueAfterMax.slice(0, maxAt).every(promisedCall),
    queueAfterMax[maxAt]?.tag?.kind,
    queueAfterMax[maxAt]?.tag?.due,
    queueAfterMax[maxAt]?.tag?.agentName,
  ], [true, true, 'callback', true, undefined]);

  // --------------------------------------------------- 26. missed (B33)
  step('26. Sol calls back, rung, nobody answers - Seri unable just then: the test bucket\'s missed-call line and text');
  await browser.post('/api/calls/ringable').send({ available: true });
  const solRings = `CA${'d'.repeat(32)}`;
  const incoming = await twilioAsks('/api/webhooks/twilio/incoming', { CallSid: solRings, From: SOL, To: TWILIO.callerId, CallStatus: 'ringing' });
  check('Sol\'s call rings everyone free - Maya - marked hers, the test bucket\'s calls on (F20)', [
    incoming.twiml.includes(`<Identity>agent-${maya}</Identity>`),
    (await pool.query(`SELECT seri_ready_at IS NOT NULL AS seri FROM calls WHERE twilio_call_sid = $1`, [solRings])).rows[0].seri,
  ], [true, true]);
  const textsBeforeMissed = sent.length;
  // OpenAI down as the ring runs out: she cannot take it after all.
  openAiDown = true;
  const missed = await twilioAsks(attribute(incoming.twiml, 'Dial', 'action'), { CallSid: solRings, DialCallStatus: 'no-answer' });
  openAiDown = false;
  check('nobody takes it, Seri unable: Sol hears the test bucket\'s missed-call line', [missed.status, missed.twiml.includes('E2E test: ')], [200, true]);
  const missedText = await eventually(async () => sent.slice(textsBeforeMissed), (after) => after.length > 0);
  check('and is texted the test bucket\'s missed-call text, once - today\'s end', missedText.map((t) => [t.to, t.body.startsWith('E2E test: ')]), [[SOL.slice(1), true]]);

  step('26b. Sol calls again, rung, nobody answers: Seri answers - and he hangs up on her: no text (F20)');
  const solAgain = `CA${'d'.repeat(31)}e`;
  const again = await twilioAsks('/api/webhooks/twilio/incoming', { CallSid: solAgain, From: SOL, To: TWILIO.callerId, CallStatus: 'ringing' });
  const textsBeforeSeri = sent.length;
  const toSeri = await twilioAsks(attribute(again.twiml, 'Dial', 'action'), { CallSid: solAgain, DialCallStatus: 'no-answer', CallStatus: 'in-progress' });
  check('the ring run out, Sol still there: to Seri, taking his details - no line', [
    toSeri.twiml.includes('<ConversationRelay'),
    attribute(toSeri.twiml, 'ConversationRelay', 'welcomeGreeting').includes('this is Seri. Everyone\'s busy right now'),
    attribute(toSeri.twiml, 'Connect', 'action').includes('/api/webhooks/twilio/incoming/seri-after?call='),
    toSeri.twiml.includes('<Say'),
  ], [true, true, true, false]);
  const solCall = (await pool.query(`SELECT id, agent_id, ended_at IS NOT NULL AS ended FROM calls WHERE twilio_call_sid = $1`, [solAgain])).rows[0];
  check('handed to her, recorded - still going, nobody\'s', [
    solCall.ended,
    solCall.agent_id,
    (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'call.to_seri' AND detail->>'callId' = $1`, [String(solCall.id)])).rows[0].n,
  ], [false, null, 1]);
  const solGone = await twilioAsks(attribute(toSeri.twiml, 'Connect', 'action'), {
    CallSid: solAgain,
    CallStatus: 'completed',
    SessionId: `VX${solCall.id}`,
    SessionStatus: 'completed',
  });
  check('he hangs up on her: missed, hung up - and no text: she answered, nothing was missed', [
    solGone.twiml.includes('<Hangup/>'),
    (await pool.query(`SELECT outcome, script_result FROM calls WHERE id = $1`, [solCall.id])).rows[0],
    sent.length,
  ], [true, { outcome: 'missed', script_result: 'hung_up' }, textsBeforeSeri]);

  // ----------------------------------------------- 27. Seri fails (B51, B34)
  step('27. OpenAI fails on Lou\'s call in the test bucket: a goodbye, and Lou first in the queue');
  await arrives(LOU, 'Lou', 70);
  const lou = await leadOf(LOU);
  await textedAnHourAgo(lou);
  check('the next look calls Lou', (await lookFor([LOU])).placed, 1);
  const lo = await answerSeri(lou);
  await lo.relay.says('Yes.');
  understood.push('fail');
  await lo.relay.says('What is this about?');
  const louHandoff = await lo.relay.ended();
  check('her part ends with the fallback, and why', JSON.parse(louHandoff), { action: 'fallback', why: 'model_failed' });
  lo.relay.close();
  const louAfter = await lo.after({ SessionStatus: 'ended', HandoffData: louHandoff });
  check('the goodbye, and the call ends - as in antibiotics (step 19)', [
    louAfter.twiml.includes(NO_SCRIPT_GOODBYE),
    louAfter.twiml.includes('<Hangup/>'),
    louAfter.twiml.includes('Are you interested in ordering?'),
  ], [true, true, false]);
  await lo.over(30);
  check('saved: callback_booked, her part a fallback', await seriRecord(lou), { script_result: 'callback_booked', ai_ended_with: 'fallback' });
  // Due now by the api's clock, which may run a moment ahead of the database's -
  // about 15 ms with Postgres in Docker on a laptop: due that moment later.
  const louBooking = await eventually(
    async () => (await pool.query(`SELECT agent_id, note, scheduled_at <= now() AS due FROM callbacks WHERE lead_id = $1`, [lou])).rows,
    (rows) => rows[0]?.due === true
  );
  check('a call back, due now, nobody\'s, with its note', louBooking, [
    { agent_id: null, note: DROPPED_CALLBACK_NOTE, due: true },
  ]);
  const queueNow = (await listQueue({})).leads;
  const louAt = queueNow.findIndex((r) => r.id === lou);
  check('first in the queue - behind only promised calls before it - a call back nobody has, due', [
    louAt >= 0,
    queueNow.slice(0, louAt).every(promisedCall),
    queueNow[louAt]?.tag?.kind,
    queueNow[louAt]?.tag?.due,
    queueNow[louAt]?.tag?.agentName,
  ], [true, true, 'callback', true, undefined]);

  check('calls off for the test bucket, on for antibiotics', [
    (await switchCalls(pool, test.bucketId, false))?.changed,
    (await switchCalls(pool, antibioticsBucket, true))?.changed,
  ], [true, true]);
  await arrives(NIA, 'Nia', 70);
  const nia = await leadOf(NIA);
  await textedAnHourAgo(nia);
  const niaLook = await lookFor([NIA]);
  // Not even picked: the look's own rule, before the lock that would refuse her too (`startAutomatedCall`).
  check('Nia, waiting in the test bucket, is not due - not picked, not called: Seri is off for it - on for antibiotics', [
    niaLook.due,
    niaLook.placed,
    (await pool.query(`SELECT count(*)::int AS n FROM calls WHERE lead_id = $1`, [nia])).rows[0].n,
  ], [0, 0, 0]);

  // ------------------------------------------------- 28. a call list (C27)
  step('28. A call list: uploaded, checked, started, and called beside a lead\'s call with Seri - to the end, and its results');
  check('list calls on - by migration 051 (C29), as the deploy leaves them', (await pool.query(`SELECT value FROM settings WHERE key = 'call_lists_on'`)).rows[0].value, 'true');
  // One number on the DNC list, one waiting in another list that is calling.
  await pool.query(`INSERT INTO dnc_list (phone, reason) VALUES ($1, 'sms_stop')`, [LIST_BLOCKED]);
  await seedListCustomer(pool, await seedCallList(pool, { name: 'Another list', state: 'calling', createdBy: maya }), { phone: LIST_ELSEWHERE });
  const listFile = [
    'Customer ID,First Name,Email,Phone,Product',
    `L-1,Ana,ana@example.com,${ANA},Amoxicillin`,
    `L-2,Ben,ben@example.com,${BEN},Doxycycline`,
    `L-3,Cal,,${CAL},Amoxicillin`,
    `L-4,Dee,dee@example.com,${DEE},Amoxicillin`,
    `L-5,Eve,,${EVE},Cefalexin`,
    `L-6,Fay,fay@example.com,${FAY},Amoxicillin`,
    'L-7,Gus,,not a phone,Amoxicillin',
    `L-8,Hana,,${ANA},Amoxicillin`,
    `L-9,Ivo,,${CASEY},Amoxicillin`,
    `L-10,Jo,,${LIST_BLOCKED},Amoxicillin`,
    `L-11,Kai,,${LIST_ELSEWHERE},Amoxicillin`,
  ].join('\n');
  const uploaded = await browser
    .post('/api/call-lists')
    .query({ name: 'E2E list', bucket: 'antibiotics', callerName: 'Test caller', fileName: 'e2e.csv' })
    .set('Content-Type', 'text/csv')
    .send(listFile);
  const listId = uploaded.body.id as number;
  check('Maya uploads the file: a draft, every row kept, each reason set aside counted', [
    uploaded.status,
    uploaded.body.state,
    uploaded.body.rows,
    uploaded.body.toCall,
    uploaded.body.setAside,
  ], [201, 'draft', 11, 6, { dnc: 1, bad_number: 1, duplicate: 1, already_lead: 1, other_list: 1 }]);
  check('each customer with a phone may be called - the upload grants it (F01)', [await grantsOf(ANA), await grantsOf(BEN)], [['list_upload:call'], ['list_upload:call']]);
  check('she starts it', [(await browser.post(`/api/call-lists/${listId}/start`)).body.state], ['calling']);
  const customerOf = async (phone: string): Promise<number> =>
    (await pool.query(`SELECT id FROM list_customers WHERE list_id = $1 AND phone = $2 ORDER BY row_number LIMIT 1`, [listId, phone])).rows[0].id;
  const [ana, ben, cal, dee, eve, fay] = await Promise.all([ANA, BEN, CAL, DEE, EVE, FAY].map(customerOf));
  const standing = async (id: number) =>
    (await pool.query(`SELECT tries, result, status, status_from, next_try_at > now() AS later FROM list_customers WHERE id = $1`, [id])).rows[0];
  /** A list customer's newest call, as saved. */
  const listCall = async (customerId: number) =>
    (await pool.query(`SELECT id, twilio_call_sid AS sid, script_result, outcome FROM calls WHERE list_customer_id = $1 ORDER BY id DESC LIMIT 1`, [customerId])).rows[0] as {
      id: number;
      sid: string;
      script_result: string | null;
      outcome: string | null;
    };
  const listAt = (call: { id: number }, path: string) => `/api/webhooks/twilio/auto/${path}?call=${call.id}`;

  // The look as the worker wires it: Seri's lead, then the list - test numbers only.
  const listPhones = [ANA, BEN, CAL, DEE, EVE, FAY];
  const listNumbers: AutoCallNumbers = { only: new Set([...listPhones, RAY]), invalid: 0 };
  const listLook = async () => {
    await browser.post('/api/calls/ringable').send({ available: true });
    return dialDueLeads({
      ...seriDialler,
      leadsToCall: (opts) => leadsToCall({ ...opts, only: [RAY] }),
      stillDue: (opts) => stillDue({ ...opts, only: [RAY] }),
      placeAutoCall: (call) => placeAutoCall({ ...call, settings: TWILIO, numbers: listNumbers }),
      tidyLists,
      listCustomersToCall: (limit) => listCustomersToCall(limit, listPhones),
      placeList: (customer) => placeListCall({ listCustomerId: customer.listCustomerId, settings: TWILIO, numbers: listNumbers }),
    });
  };

  // Room for them all at once: ten calls for each person free here.
  await pool.query(`UPDATE settings SET value = '10' WHERE key = 'auto_call_calls_per_person'`);
  const ray = await silentLead(RAY, 'Ray', 61);
  const askedBeforeList = twilioAsked.length;
  const firstLook = await listLook();
  const placedTo = twilioAsked.slice(askedBeforeList).filter((r) => /\/Calls\.json$/.test(r.uri)).map((r) => r.data.To);
  check('one look: Ray\'s call with Seri first, then the six customers to call - none set aside', [
    firstLook.placed,
    firstLook.listPlaced,
    placedTo[0],
    [...placedTo.slice(1)].sort(),
  ], [1, 6, RAY, [...listPhones].sort()]);
  const anaCall = await listCall(ana);
  const listPlaced = twilioAsked.find((r) => r.data.To === ANA);
  check('a list call: its own answer webhook, the shorter machine detection beside it', [
    listPlaced?.data.Url,
    listPlaced?.data.MachineDetection,
    listPlaced?.data.AsyncAmd,
  ], [`${TWILIO.publicUrl}${listAt(anaCall, 'list-answer')}`, 'DetectMessageEnd', 'true']);
  const rayCall = await robotCall(ray);
  await twilioAsks(`/api/webhooks/twilio/auto/status?call=${rayCall.id}`, { CallSid: rayCall.sid, CallStatus: 'no-answer' });

  /** A list call answered by a person: the message and the ask, and the verdict. */
  const answerList = async (customerId: number) => {
    const call = await listCall(customerId);
    const answered = await twilioAsks(listAt(call, 'list-answer'), { CallSid: call.sid, CallStatus: 'in-progress' });
    await twilioAsks(listAt(call, 'amd'), { CallSid: call.sid, AnsweredBy: 'human' });
    return { call, answered };
  };
  const listOver = (call: { id: number; sid: string }, status: string, seconds = 0) =>
    twilioAsks(listAt(call, 'status'), { CallSid: call.sid, CallStatus: status, ...(status === 'completed' ? { CallDuration: String(seconds) } : {}) });

  // Ana presses 1: put through to Maya, who sets her status, saves new details and confirms the email.
  const an = await answerList(ana);
  check('Ana hears the list\'s message in Seri\'s name - not the one the upload sent - then the ask - keys only', [
    an.answered.twiml.includes('Hey, this is Seri from eDrugstore.') && !an.answered.twiml.includes('Test caller'),
    an.answered.twiml.includes('press 1'),
    attribute(an.answered.twiml, 'Gather', 'action').includes('ask=1'),
  ], [true, true, true]);
  const anaYes = await twilioAsks(attribute(an.answered.twiml, 'Gather', 'action'), { CallSid: an.call.sid, Digits: '1' });
  check('she presses 1: Maya\'s browser rings - a list ring, with Ana and her list, never a lead', [
    anaYes.twiml.includes(`<Identity>agent-${maya}</Identity>`),
    anaYes.twiml.includes('<Parameter name="reason" value="list"/>'),
    anaYes.twiml.includes(`<Parameter name="listCustomerId" value="${ana}"/>`),
    anaYes.twiml.includes('<Parameter name="listName" value="E2E list"/>'),
    anaYes.twiml.includes('<Parameter name="leadId"'),
  ], [true, true, true, true, false]);
  const anaTaken = await twilioAsks(attribute(anaYes.twiml, 'Client', 'url'), {
    CallSid: `CA${'d'.repeat(32)}`,
    ParentCallSid: an.call.sid,
    To: `client:agent-${maya}`,
    CallStatus: 'in-progress',
  });
  check('Maya accepts: the call is hers, and no lead is claimed', [anaTaken.status, (await listCall(ana)).script_result], [200, 'transferred']);
  await twilioAsks(attribute(anaYes.twiml, 'Dial', 'action'), { CallSid: an.call.sid, CallStatus: 'in-progress', DialCallStatus: 'completed', DialCallDuration: '80' });
  await listOver(an.call, 'completed', 95);
  check('the call ends: Ana reached, one try', [(await standing(ana)).result, (await standing(ana)).tries], ['reached', 1]);
  check('Maya sets Email', (await browser.post(`/api/list-customers/${ana}/status`).send({ status: 'email' })).body, { changed: true, blocked: false });
  const anaDetails = await browser.post(`/api/list-customers/${ana}/details`).send({
    phone: ANA,
    email: 'ana.new@example.com',
    street: '1 Test St',
    city: 'Testville',
    state: 'AZ',
    zip: '85001',
  });
  check('she saves new details', [anaDetails.status, anaDetails.body.changed], [200, ['phone', 'email', 'street', 'city', 'state', 'zip']]);
  check('and confirms the newest email', (await browser.post(`/api/list-customers/${ana}/email/confirm`)).body, { email: 'ana.new@example.com', changed: true });

  // Ben presses 2: the form-sent line, one text with his link, and the form filled in - twice.
  const be = await answerList(ben);
  const textsBeforeBen = sent.length;
  const benTwo = await twilioAsks(attribute(be.answered.twiml, 'Gather', 'action'), { CallSid: be.call.sid, Digits: '2' });
  check('Ben presses 2: the form-sent line, and the call ends', [benTwo.twiml.includes('<Hangup/>'), (await listCall(ben)).script_result, (await standing(ben)).result], [
    true,
    'link_sent',
    'form_sent',
  ]);
  check('his 2 grants a text (F01)', await grantsOf(BEN), ['list_upload:call', 'pressed_2:text']);
  const benText = await eventually(
    async () => sent.slice(textsBeforeBen),
    (texts) => texts.length > 0
  );
  const benCode = /\/f\/([A-Za-z0-9_-]+)/.exec(benText[0]?.body ?? '')?.[1] ?? '';
  check('one text, to Ben, with his link on our address', [benText.length, benText[0]?.to, benText[0]?.body.includes(`${TWILIO.publicUrl}/f/`), benCode.length > 0], [
    1,
    BEN.slice(1),
    true,
    true,
  ]);
  await listOver(be.call, 'completed', 20);
  const form = await request(api()).get(`/api/form/${benCode}`);
  check('the form, opened through the link, signed in as no one: his phone - and no email in full, only a hint', [
    form.status,
    form.body.phone,
    form.body.email,
    form.body.emailHint,
    JSON.stringify(form.body).includes('ben@example.com'),
  ], [200, BEN, null, 'b•••@example.com', false]);
  const answers = { contactBy: 'sms', phone: '(555) 700-0102', email: 'ben.new@example.com', street: '2 Test Ave', apt: '', city: 'Testville', state: 'az', zip: '85002' };
  check('he submits it', (await request(api()).post(`/api/form/${benCode}`).send(answers)).status, 200);
  check('form filled, SMS - set by the form', [(await standing(ben)).result, (await standing(ben)).status, (await standing(ben)).status_from], ['form_filled', 'sms', 'form']);
  check('and again, a second version - both kept', [
    (await request(api()).post(`/api/form/${benCode}`).send({ ...answers, apt: 'Apt 3' })).status,
    (await pool.query(`SELECT count(*)::int AS n FROM list_customer_details WHERE list_customer_id = $1 AND source = 'form'`, [ben])).rows[0].n,
  ], [200, 2]);

  // Cal: a machine - the list's voicemail, and due the next calling day.
  const calCall = await listCall(cal);
  await twilioAsks(listAt(calCall, 'list-answer'), { CallSid: calCall.sid, CallStatus: 'in-progress' });
  await twilioAsks(listAt(calCall, 'amd'), { CallSid: calCall.sid, AnsweredBy: 'machine_end_beep' });
  const voicemail = await eventually(
    async () => twilioAsked.find((r) => r.method === 'POST' && r.uri.endsWith(`/Calls/${calCall.sid}.json`)),
    (asked) => asked !== undefined
  );
  await listOver(calCall, 'completed', 25);
  check('Cal: a machine - the call turned to the list\'s voicemail', [String(voicemail?.data.Twiml ?? '').includes('<Say'), (await listCall(cal)).script_result], [
    true,
    'voicemail_left',
  ]);
  check('one try, due again the next calling day', await standing(cal), { tries: 1, result: null, status: null, status_from: null, later: true });

  // Dee: silence twice - the ask again, then the goodbye.
  const de = await answerList(dee);
  const deeAgain = await twilioAsks(attribute(de.answered.twiml, 'Gather', 'action'), { CallSid: de.call.sid });
  check('Dee says nothing: the ask again', attribute(deeAgain.twiml, 'Gather', 'action').includes('ask=2'), true);
  const deeBye = await twilioAsks(attribute(deeAgain.twiml, 'Gather', 'action'), { CallSid: de.call.sid });
  check('nothing again: the goodbye, and the call ends - no key', [deeBye.twiml.includes('<Hangup/>'), (await listCall(dee)).script_result], [true, 'no_response']);
  await listOver(de.call, 'completed', 30);
  check('one try, due the next calling day', await standing(dee), { tries: 1, result: null, status: null, status_from: null, later: true });

  // Eve and Fay: unanswered.
  for (const id of [eve, fay]) await listOver(await listCall(id), 'no-answer');
  check('Eve and Fay unanswered: a try each, due the next calling day', [await standing(eve), await standing(fay)], [
    { tries: 1, result: null, status: null, status_from: null, later: true },
    { tries: 1, result: null, status: null, status_from: null, later: true },
  ]);

  // Fay becomes a lead before her next try: stopped at the next look.
  await seedLead(pool, { phone: FAY, firstName: 'Fay', lastName: 'Test', source: 'CORE-G-27', conversation: { start: 'open' } });
  const stopLook = await listLook();
  check('Fay now a lead: stopped at the next look, never called again', [stopLook.listStopped, (await standing(fay)).result, stopLook.listPlaced], [1, 'stopped_lead', 0]);

  // The next calling days, brought forward: Cal, Dee and Eve unanswered until their fifth try.
  const nextDay = () => pool.query(`UPDATE list_customers SET next_try_at = now() - interval '1 minute' WHERE id = ANY($1::int[])`, [[cal, dee, eve]]);
  const placedEachDay: number[] = [];
  for (let day = 2; day <= 5; day++) {
    await nextDay();
    placedEachDay.push((await listLook()).listPlaced);
    for (const id of [cal, dee, eve]) await listOver(await listCall(id), 'no-answer');
  }
  check('four more calling days: the three called each - one a day', placedEachDay, [3, 3, 3, 3]);
  check('after five tries each: not reached', [await standing(cal), await standing(dee), await standing(eve)].map((s) => [s.tries, s.result]), [
    [5, 'not_reached'],
    [5, 'not_reached'],
    [5, 'not_reached'],
  ]);
  check('Eve: five calls, each unanswered', (await pool.query(`SELECT script_result FROM calls WHERE list_customer_id = $1 ORDER BY id`, [eve])).rows.map((r) => r.script_result), [
    'unanswered',
    'unanswered',
    'unanswered',
    'unanswered',
    'unanswered',
  ]);

  // Nobody left to call: done by itself at the next look; then the results.
  const doneLook = await listLook();
  check('the next look: the list done - nobody left to call', [doneLook.listsDone, (await browser.get(`/api/call-lists/${listId}`)).body.state], [1, 'done']);
  const results = await browser.get(`/api/call-lists/${listId}/results.csv`);
  const resultLines = results.text.replace(/^\uFEFF/, '').trimEnd().split('\r\n').map((line) => line.split(','));
  const header = resultLines[0];
  const resultRow = (id: string) => Object.fromEntries(header.map((name, i) => [name.replace(/ \(.*\)$/, ''), resultLines.find((r) => r[0] === id)?.[i] ?? null]));
  check('the results downloaded: every row of the file, in its order', [results.status, resultLines.slice(1).map((r) => r[0])], [
    200,
    ['L-1', 'L-2', 'L-3', 'L-4', 'L-5', 'L-6', 'L-7', 'L-8', 'L-9', 'L-10', 'L-11'],
  ]);
  const anaRow = resultRow('L-1');
  check("Ana's: reached, Email by Maya, her new details by Maya, the email confirmed by Maya", [
    anaRow.Result,
    anaRow.Status,
    anaRow['Status Set By'],
    anaRow['Details Email'],
    anaRow['Details From'],
    anaRow['Email Confirmed By'],
  ], ['reached', 'Email', 'Maya Chen', 'ana.new@example.com', 'Maya Chen', 'Maya Chen']);
  const benRow = resultRow('L-2');
  check("Ben's: form filled, SMS by the form, the form's newest answers - his file's email beside them", [
    benRow.Result,
    benRow.Status,
    benRow['Status Set By'],
    benRow['Details Phone'],
    benRow.Apt,
    benRow['Details From'],
    benRow.Email,
  ], ['form filled', 'SMS', 'Form', '(555) 700-0102', 'Apt 3', 'Form', 'ben@example.com']);
  check('the rest: not reached, stopped, and each reason set aside - Jo on the DNC list now', [
    'L-3', 'L-4', 'L-5', 'L-6', 'L-7', 'L-8', 'L-9', 'L-10', 'L-11',
  ].map((id) => [resultRow(id).Result, resultRow(id)['On DNC Now']]), [
    ['not reached', 'no'],
    ['not reached', 'no'],
    ['not reached', 'no'],
    ['stopped · became a lead', 'no'],
    ['set aside · bad number', 'no'],
    ['set aside · duplicate', 'no'],
    ['set aside · already a lead', 'no'],
    ['set aside · DNC', 'yes'],
    ['set aside · in another list', 'no'],
  ]);
  check('the download recorded, by Maya', (await pool.query(`SELECT actor_id, detail FROM activity_log WHERE action = 'list.downloaded'`)).rows, [
    { actor_id: maya, detail: { listId, rows: 11 } },
  ]);
  check('no list customer became a lead, or was texted, but Ben\'s link', [
    (await pool.query(`SELECT count(*)::int AS n FROM leads WHERE phone = ANY($1::text[])`, [[ANA, BEN, CAL, DEE, EVE]])).rows[0].n,
    sent.filter((t) => [ANA, BEN, CAL, DEE, EVE, FAY].map((p) => p.slice(1)).includes(t.to)).length,
  ], [0, 1]);
  await pool.query(`UPDATE settings SET value = '1' WHERE key = 'auto_call_calls_per_person'`);

  // ------------------------------------------ 29. closed, then back (B22)
  step('29. Closed in antibiotics, then added to the test bucket: Sold starts its questions, Wrong number nothing');
  const closedAs = async (phone: string, first: string, reason: 'sold' | 'wrong_number'): Promise<number> => {
    const { leadId: id } = await seedLead(pool, {
      phone,
      firstName: first,
      lastName: 'Test',
      source: 'CORE-G-27',
      received: { ago: '3 days' },
      conversation: { status: 'completed', score: 90, tier: 'HOT', completedAt: { ago: '3 days' } },
    });
    const done = await setDisposition(id, agent, 'closed', reason);
    check(`${first}: Closed, ${reason}`, done.ok && done.disposition.reason, reason);
    return id;
  };
  const pat = await closedAs(PAT, 'Pat', 'sold');
  const quinn = await closedAs(QUINN, 'Quinn', 'wrong_number');
  const patIn = await arrives(PAT, 'Pat', 1);
  check('Pat, sold: started again, the test bucket\'s question 1 texted', [patIn.returned, patIn.openersSent, sent.at(-1)?.to, sent.at(-1)?.body.startsWith('E2E test: Hi Pat,')], [
    1, 1, PAT.slice(1), true,
  ]);
  const textsBeforeQuinn = sent.length;
  const quinnIn = await arrives(QUINN, 'Quinn', 1);
  check('Quinn, a wrong number: the arrival recorded, nothing started or texted', [quinnIn.noted, quinnIn.openersSent, sent.length], [1, 0, textsBeforeQuinn]);
  check('their arrivals', [await arrivalsOf(pat), await arrivalsOf(quinn)], [
    [{ key: 'antibiotics', result: 'started' }, { key: 'e2e_test', result: 'started' }],
    [{ key: 'antibiotics', result: 'started' }, { key: 'e2e_test', result: 'wrong_number' }],
  ]);
  check('Quinn has one conversation, antibiotics\'', (await pool.query(`SELECT count(*)::int AS n FROM conversations WHERE lead_id = $1`, [quinn])).rows[0].n, 1);

  // ------------------------------------- 29b. someone we do not know (E04, E08)
  step('29b. A stranger rings our number: made a lead in the first bucket, Maya rung, she takes it; a second, nobody free, to Seri - who takes his details and books his time; never texted');
  await browser.post('/api/calls/ringable').send({ available: true });
  const textsBeforeStranger = sent.length;
  const strangerRings = `CA${'e'.repeat(32)}`;
  const strangerIn = await twilioAsks('/api/webhooks/twilio/incoming', { CallSid: strangerRings, From: STRANGER, To: TWILIO.callerId, CallStatus: 'ringing' });
  check('everyone free rings - Maya', strangerIn.twiml.includes(`<Identity>agent-${maya}</Identity>`), true);
  const stranger = await leadOf(STRANGER);
  check('made a lead in the first bucket, antibiotics - called in, never asked anything', [
    (await pool.query(`SELECT c.status, b.key FROM conversations c JOIN flows f ON f.id = c.flow_id JOIN buckets b ON b.id = f.bucket_id WHERE c.lead_id = $1`, [stranger])).rows,
    (await pool.query(`SELECT source, result, moved_at IS NOT NULL AS moved FROM bucket_arrivals WHERE lead_id = $1`, [stranger])).rows,
    sent.length,
  ], [[{ status: 'called_in', key: 'antibiotics' }], [{ source: 'called_in', result: 'started', moved: true }], textsBeforeStranger]);
  check('they called us: they may be called, not texted (F01)', await grantsOf(STRANGER), ['called_us:call']);
  const strangerTaken = await twilioAsks(attribute(strangerIn.twiml, 'Client', 'url'), {
    CallSid: `CA${'f'.repeat(32)}`,
    ParentCallSid: strangerRings,
    To: `client:agent-${maya}`,
    CallStatus: 'in-progress',
  });
  check('she accepts: the lead is hers', [strangerTaken.status, (await getLeadDetail(stranger))?.claimedBy?.name], [200, 'Maya Chen']);
  const strangerOver = await twilioAsks(attribute(strangerIn.twiml, 'Dial', 'action'), { CallSid: strangerRings, DialCallStatus: 'completed', DialCallDuration: '75' });
  check('they talk, and it ends: nothing more said, nothing texted', [strangerOver.twiml.includes('<Say>'), sent.length], [false, textsBeforeStranger]);

  await browser.post('/api/calls/ringable').send({ available: false });
  const secondRings = `CA${'9'.repeat(31)}e`;
  const secondIn = await twilioAsks('/api/webhooks/twilio/incoming', { CallSid: secondRings, From: STRANGER_TWO, To: TWILIO.callerId, CallStatus: 'ringing' });
  check('a second, nobody free, antibiotics\' calls on: straight to Seri, taking his details - no ring, no line (F19)', [
    secondIn.twiml.includes('<Dial'),
    secondIn.twiml.includes('<Say'),
    attribute(secondIn.twiml, 'ConversationRelay', 'welcomeGreeting').includes("Thanks for calling eDrugstore, this is Seri. Everyone's busy right now"),
    attribute(secondIn.twiml, 'ConversationRelay', 'welcomeGreeting').endsWith('May I have your name?'),
    attribute(secondIn.twiml, 'Connect', 'action').includes('/api/webhooks/twilio/incoming/seri-after?call='),
    secondIn.twiml.includes('<Parameter name="mode" value="intake"/>'),
  ], [false, false, true, true, true, true]);
  const second = await leadOf(STRANGER_TWO);
  const secondCall = (await pool.query(`SELECT id, outcome, seri_ready_at IS NOT NULL AS seri FROM calls WHERE twilio_call_sid = $1`, [secondRings])).rows[0];
  check('made a lead, the call left open and marked hers', [second > 0, secondCall.outcome, secondCall.seri], [true, null, true]);

  const rx = await Relay.open(seriPort, secondIn.twiml, secondRings);
  understood.push({ acts: ['gives_name'], name: { first: 'Rex', last: 'Hale' } });
  spoken.push("Thanks, Rex. What's the best email for you?");
  await rx.says("It's Rex Hale.");
  understood.push({ acts: ['gives_email'], email: 'rex@example.com' });
  // Read back by code (F32) - exactly what is kept; OpenAI's speak is not asked.
  await rx.says('rex at example dot com');
  check('his email read back by code, exactly as kept (F32)', rx.said().endsWith('Let me read that back: r e x at example dot com. Is that right? '), true);
  spoken.push('And when is a good time for someone to call you back?');
  await rx.says('Yes.');
  understood.push({ acts: ['wants_callback'], time: { day: 'tomorrow', hour: 3, minute: null, ampm: 'pm' } });
  spoken.push(sayTimeBack);
  await rx.says('Tomorrow at 3.');
  check('she asked his name, his email - read back - and the time, said back', [
    asked('understand').at(-1)?.messages.some((m) => String(m.content).includes('Nobody on the team was free')),
    rx.said().endsWith("So that's tomorrow at 3 PM Arizona time? "),
    rx.received.some((m) => m.type === 'end'),
  ], [true, true, false]);
  spoken.push('Perfect, someone will call you tomorrow at 3 PM Arizona time. Have a great day!');
  await rx.says('Yes.');
  const rexHandoff = await rx.ended();
  check('agreed: her action books the time', JSON.parse(rexHandoff).action, 'book_callback');
  rx.close();
  const rexAfter = await twilioAsks(attribute(secondIn.twiml, 'Connect', 'action'), {
    CallSid: secondRings,
    CallStatus: 'in-progress',
    SessionId: `VX${secondCall.id}`,
    SessionStatus: 'ended',
    HandoffData: rexHandoff,
  });
  check('her part over: the call ends - nothing said for her', [rexAfter.twiml.includes('<Hangup/>'), rexAfter.twiml.includes('<Say')], [true, false]);
  check('saved missed - no person took it - with her result (F18)', (
    await pool.query(`SELECT outcome, script_result, ai_ended_with FROM calls WHERE id = $1`, [secondCall.id])
  ).rows[0], { outcome: 'missed', script_result: 'callback_booked', ai_ended_with: 'book_callback' });
  check('his time booked, Seri\'s, nobody\'s - naming the call', (
    await pool.query(`SELECT reason, agent_id, booked_by_call_id FROM callbacks WHERE lead_id = $1 AND done_at IS NULL`, [second])
  ).rows, [{ reason: 'ai_booked', agent_id: null, booked_by_call_id: secondCall.id }]);
  check('what she heard filled his empty fields - the email once he confirmed it (F15)', (
    await pool.query(`SELECT first_name, last_name, email FROM leads WHERE id = $1`, [second])
  ).rows[0], { first_name: 'Rex', last_name: 'Hale', email: 'rex@example.com' });
  const rexSeri = ((await getTimeline(second)) ?? []).find((e) => e.kind === 'call')?.detail.seri as { ended: { action: string }; heard: unknown[] } | undefined;
  check('on his timeline: her part, and what she heard (F17)', [rexSeri?.ended.action, rexSeri?.heard], ['book_callback', [
    { field: 'first_name', value: 'Rex', confirmed: false, saved: true },
    { field: 'last_name', value: 'Hale', confirmed: false, saved: true },
    { field: 'email', value: 'rex@example.com', confirmed: true, saved: true },
  ]]);
  check('never texted: he called us, and may not be texted (F02) - nothing sent, no message kept', [
    sent.length,
    (await pool.query(`SELECT count(*)::int AS n FROM messages WHERE lead_id = $1`, [second])).rows[0].n,
  ], [textsBeforeStranger, 0]);
  const rexRow = (await listQueue({})).leads.find((r) => r.id === second);
  check('in the queue: Wants a call, at his time - not due yet (F16)', [rexRow?.tag?.kind, rexRow?.tag?.due], ['wants_call', undefined]);
  await browser.post('/api/calls/ringable').send({ available: true });

  // ------------------------------------- 29c. a list customer calls back (E09)
  step('29c. Cal, from the call list, rings us back: everyone free rings as his - the card naming his list - and Maya takes it; he stays a list customer');
  const calRings = `CA${'7'.repeat(31)}c`;
  const calIn = await twilioAsks('/api/webhooks/twilio/incoming', { CallSid: calRings, From: CAL, To: TWILIO.callerId, CallStatus: 'ringing' });
  const calId = (await pool.query(`SELECT id FROM list_customers WHERE phone = $1 ORDER BY list_id DESC, id DESC LIMIT 1`, [CAL])).rows[0].id;
  check('Maya rung, as his: his list and a call back - never his number', [
    calIn.twiml.includes(`<Identity>agent-${maya}</Identity>`),
    calIn.twiml.includes(`<Parameter name="listCustomerId" value="${calId}"/>`),
    calIn.twiml.includes('<Parameter name="callBack" value="1"/>'),
    calIn.twiml.includes(CAL.slice(2)),
  ], [true, true, true, false]);
  const calTaken = await twilioAsks(attribute(calIn.twiml, 'Client', 'url'), {
    CallSid: `CA${'6'.repeat(31)}c`,
    ParentCallSid: calRings,
    To: `client:agent-${maya}`,
    CallStatus: 'in-progress',
  });
  await twilioAsks(attribute(calIn.twiml, 'Dial', 'action'), { CallSid: calRings, DialCallStatus: 'completed', DialCallDuration: '40' });
  check('she takes it: his call, hers, answered - no lead made, no try counted', [
    calTaken.status,
    (await pool.query(`SELECT list_customer_id, lead_id, agent_id, outcome, try_settled_at FROM calls WHERE twilio_call_sid = $1`, [calRings])).rows,
    (await pool.query(`SELECT count(*)::int AS n FROM leads WHERE phone = $1`, [CAL])).rows[0].n,
  ], [200, [{ list_customer_id: calId, lead_id: null, agent_id: maya, outcome: 'answered', try_settled_at: null }], 0]);

  step("29d. Cal rings again, nobody free: to Seri, and he hangs up on her - on the queue's Missed calls card; Maya calls him back from his page - off it, never a try");
  const calTriesBefore = (await pool.query(`SELECT tries, result FROM list_customers WHERE id = $1`, [calId])).rows[0];
  const onCard = async () =>
    ((await browser.get('/api/leads')).body.missedListCalls as { listCustomerId: number; listName: string; calls: number }[])
      .filter((m) => m.listCustomerId === calId)
      .map((m) => ({ listCustomerId: m.listCustomerId, listName: m.listName, calls: m.calls }));
  check('taken a moment ago: not on the card', await onCard(), []);
  await browser.post('/api/calls/ringable').send({ available: false });
  const calAgainSid = `CA${'3'.repeat(31)}d`;
  const calAgain = await twilioAsks('/api/webhooks/twilio/incoming', { CallSid: calAgainSid, From: CAL, To: TWILIO.callerId, CallStatus: 'ringing' });
  check('nobody free, his list\'s bucket\'s calls on: to Seri, as his - no line (F19)', [
    calAgain.twiml.includes('<Dial'),
    calAgain.twiml.includes('<ConversationRelay'),
    calAgain.twiml.includes('Our team member is not available right now'),
  ], [false, true, false]);
  // He hangs up before saying a word: Twilio ends her session, and asks her action URL.
  const calHungUp = await twilioAsks(attribute(calAgain.twiml, 'Connect', 'action'), {
    CallSid: calAgainSid,
    CallStatus: 'completed',
    SessionId: 'VX-CAL',
    SessionStatus: 'completed',
  });
  check('ended: missed, hung up - his call, no lead made (F18)', [
    calHungUp.twiml.includes('<Hangup/>'),
    (await pool.query(`SELECT list_customer_id, lead_id, outcome, script_result FROM calls WHERE twilio_call_sid = $1`, [calAgainSid])).rows,
  ], [true, [{ list_customer_id: calId, lead_id: null, outcome: 'missed', script_result: 'hung_up' }]]);
  const calList = (await pool.query(`SELECT l.name FROM list_customers lc JOIN call_lists l ON l.id = lc.list_id WHERE lc.id = $1`, [calId])).rows[0].name;
  check('on the card, for everyone: him, his list, one call', await onCard(), [{ listCustomerId: calId, listName: calList, calls: 1 }]);
  await browser.post('/api/calls/ringable').send({ available: true });
  const mayaCalls = `CA${'5'.repeat(31)}d`;
  const dialled = await twilioAsks('/api/webhooks/twilio/voice', { CallSid: mayaCalls, From: `client:agent-${maya}`, listCustomerId: String(calId) });
  check('dialled: his number, from ours', [
    dialled.status,
    dialled.twiml.includes(`>${CAL}</Number>`),
    dialled.twiml.includes(`callerId="${TWILIO.callerId}"`),
  ], [200, true, true]);
  await twilioAsks('/api/webhooks/twilio/status', { CallSid: `CA${'4'.repeat(31)}d`, ParentCallSid: mayaCalls, CallStatus: 'completed', CallDuration: '45' });
  check('his call, hers, outbound and answered - no lead, no try counted', [
    (await pool.query(`SELECT list_customer_id, lead_id, agent_id, direction, outcome, try_settled_at FROM calls WHERE twilio_call_sid = $1`, [mayaCalls])).rows,
    (await pool.query(`SELECT tries, result FROM list_customers WHERE id = $1`, [calId])).rows[0],
  ], [[{ list_customer_id: calId, lead_id: null, agent_id: maya, direction: 'outbound', outcome: 'answered', try_settled_at: null }], calTriesBefore]);
  check('Maya got back to him: off the card', await onCard(), []);

  step("29e. Zed, on a call list, presses 1 with nobody free: Seri answers and books his time - on the Missed calls card with it; the robot's tries end (F22)");
  await browser.post('/api/calls/ringable').send({ available: false });
  // Minutes pass: nobody is just off a call, so nobody is coming - the 1 has nobody at all.
  await pool.query(`UPDATE calls SET ended_at = now() - interval '10 minutes' WHERE ended_at > now() - interval '10 minutes'`);
  const zedList = await seedCallList(pool, { name: 'Seri list', state: 'calling', createdBy: maya });
  const zed = await seedListCustomer(pool, zedList, { phone: ZED, firstName: 'Zed', email: 'zed@example.com' });
  const zedSid = `CA${'8'.repeat(31)}f`;
  const zedCall = await seedListCall(pool, zed, { callSid: zedSid, answeredBy: 'human' });
  const zedOne = await twilioAsks(`/api/webhooks/twilio/auto/list-key?call=${zedCall}&ask=1`, { CallSid: zedSid, Digits: '1' });
  check('he presses 1, nobody free: to Seri, checking it is him - not the busy line, never "Thanks for calling" on our call (F31)', [
    zedOne.twiml.includes('<ConversationRelay'),
    // As Twilio is sent it - a voice tag before it, its apostrophes XML-escaped - so matched by the parts with neither.
    attribute(zedOne.twiml, 'ConversationRelay', 'welcomeGreeting').includes('Sorry, nobody could pick up just now') &&
      !attribute(zedOne.twiml, 'ConversationRelay', 'welcomeGreeting').includes('Thanks for calling') &&
      attribute(zedOne.twiml, 'ConversationRelay', 'welcomeGreeting').endsWith('Am I speaking with Zed?'),
    attribute(zedOne.twiml, 'Connect', 'action').endsWith(`/api/webhooks/twilio/auto/ai-after?call=${zedCall}`),
    zedOne.twiml.includes('All our agents are busy'),
  ], [true, true, true, false]);
  const zx = await Relay.open(seriPort, zedOne.twiml, zedSid);
  spoken.push('And when is a good time for someone to call you back?');
  await zx.says('Yes.');
  understood.push({ acts: ['wants_callback'], time: { day: 'tomorrow', hour: 3, minute: null, ampm: 'pm' } });
  spoken.push(sayTimeBack);
  await zx.says('Tomorrow at 3.');
  spoken.push('Perfect, someone will call you tomorrow at 3 PM Arizona time. Have a great day!');
  await zx.says('Yes.');
  const zedHandoff = await zx.ended();
  zx.close();
  const zedAfter = await twilioAsks(attribute(zedOne.twiml, 'Connect', 'action'), {
    CallSid: zedSid,
    CallStatus: 'in-progress',
    SessionId: `VX${zedCall}`,
    SessionStatus: 'ended',
    HandoffData: zedHandoff,
  });
  check('his time booked: her action, and the call ends', [JSON.parse(zedHandoff).action, zedAfter.twiml.includes('<Hangup/>')], ['book_callback', true]);
  check('its reason: he asked for a person on our call - he did not call us (F31)', JSON.parse(zedHandoff).reason, 'Asked for a person on our call; nobody was free - wants a call back.');
  check('kept on the robot\'s call, his callback theirs - nobody\'s', [
    (await pool.query(`SELECT script_result FROM calls WHERE id = $1`, [zedCall])).rows[0].script_result,
    (await pool.query(`SELECT reason, agent_id, list_customer_id FROM callbacks WHERE booked_by_call_id = $1`, [zedCall])).rows,
  ], ['callback_booked', [{ reason: 'ai_booked', agent_id: null, list_customer_id: zed }]]);
  const zedCard = ((await browser.get('/api/leads')).body.missedListCalls as { listCustomerId: number; callbackAt: string | null }[]).find((m) => m.listCustomerId === zed);
  check('on the Missed calls card, with his time', zedCard?.callbackAt !== null && zedCard?.callbackAt !== undefined, true);
  await twilioAsks(`/api/webhooks/twilio/auto/status?call=${zedCall}`, { CallSid: zedSid, CallStatus: 'completed', CallDuration: '90' });
  check('the robot\'s tries end: reached, never called again', (
    await pool.query(`SELECT tries, result, next_try_at FROM list_customers WHERE id = $1`, [zed])
  ).rows[0], { tries: 1, result: 'reached', next_try_at: null });
  await browser.post('/api/calls/ringable').send({ available: true });

  step('29f. Uma rings, nobody free, and hangs up on Seri: the next calling day, her call goes out to Uma (F25, F26)');
  await browser.post('/api/calls/ringable').send({ available: false });
  const textsBeforeUma = sent.length;
  const umaSid = `CA${'7'.repeat(31)}f`;
  const umaIn = await twilioAsks('/api/webhooks/twilio/incoming', { CallSid: umaSid, From: UMA, To: TWILIO.callerId, CallStatus: 'ringing' });
  check('nobody free: to Seri', umaIn.twiml.includes('<ConversationRelay'), true);
  await twilioAsks(attribute(umaIn.twiml, 'Connect', 'action'), { CallSid: umaSid, CallStatus: 'completed', SessionId: 'VX-UMA', SessionStatus: 'completed' });
  const umaMissed = (await pool.query(`SELECT id, outcome, script_result FROM calls WHERE twilio_call_sid = $1`, [umaSid])).rows[0];
  check('she hung up before a word: missed, hung_up - no text', [umaMissed.outcome, umaMissed.script_result, sent.length], ['missed', 'hung_up', textsBeforeUma]);
  check('not due today', (await callBacksDue(10, new Date(), { only: [UMA] })).length, 0);

  // The next calling day, at about the time she called - the clock stood in; Maya taking calls.
  await browser.post('/api/calls/taking-calls').send({ on: true });
  await browser.post('/api/calls/ringable').send({ available: true });
  const umaDay = new Date(nextDayCallFrom(new Date(), await readCallHours(pool)).getTime() + 60_000);
  const askedBeforeBack = twilioAsked.length;
  const backLook = await dialDueLeads(
    {
      ...dialler,
      leadsToCall: async () => [],
      stillDue: async () => null,
      callBacksDue: (limit, now, held) => callBacksDue(limit, now, { only: [UMA], held }),
      placeCallBack: (due) => placeCallBack({ ...due, settings: TWILIO, numbers: { only: new Set([UMA]), invalid: 0 } }),
    },
    umaDay
  );
  check('a look the next calling day: her next-day call placed', [backLook.callBacksDue, backLook.callBacksPlaced], [1, 1]);
  const backCall = (await pool.query(`SELECT id, direction, twilio_call_sid AS sid FROM calls WHERE call_back_of = $1`, [umaMissed.id])).rows[0];
  const toUma = twilioAsked.slice(askedBeforeBack).find((r) => r.data.To === UMA);
  check('Twilio asked to ring Uma, from our number, answered at Seri\'s own route, voicemail detection beside it', [
    toUma?.data.From,
    toUma?.data.Url,
    toUma?.data.MachineDetection,
  ], [TWILIO.callerId, `${TWILIO.publicUrl}/api/webhooks/twilio/auto/answer?call=${backCall.id}`, 'DetectMessageEnd']);
  const backAnswered = await twilioAsks(`/api/webhooks/twilio/auto/answer?call=${backCall.id}`, { CallSid: backCall.sid, CallStatus: 'in-progress' });
  check('she takes it as her next-day call - her first line made by the code: the day, never a time (F27)', [
    backAnswered.twiml.includes('<Parameter name="mode" value="call_back"/>'),
    /^(\[[a-z, ]+\] )?Hi, this is Seri from eDrugstore\. We see you called us (yesterday|on [A-Z][a-z]+day)\. Can I connect you to an agent\?$/.test(
      attribute(backAnswered.twiml, 'ConversationRelay', 'welcomeGreeting')
    ),
  ], [true, true]);
  await twilioAsks(`/api/webhooks/twilio/auto/status?call=${backCall.id}`, { CallSid: backCall.sid, CallStatus: 'completed', CallDuration: '30' });
  check('one try: over, and never due again', [
    (await pool.query(`SELECT outcome, script_result FROM calls WHERE id = $1`, [backCall.id])).rows[0],
    (await callBacksDue(10, umaDay, { only: [UMA] })).length,
  ], [{ outcome: 'answered', script_result: 'hung_up' }, 0]);

  // ------------------------------------------- 29g. the next-day voicemail (F28)
  step("29g. Uma rings again, nobody free, and hangs up on Seri: the next calling day her next-day call reaches a machine - the next-day voicemail, with the day (F28)");
  await browser.post('/api/calls/ringable').send({ available: false });
  const umaAgainSid = `CA${'7'.repeat(30)}fe`;
  const umaAgainIn = await twilioAsks('/api/webhooks/twilio/incoming', { CallSid: umaAgainSid, From: UMA, To: TWILIO.callerId, CallStatus: 'ringing' });
  check('nobody free: to Seri again', umaAgainIn.twiml.includes('<ConversationRelay'), true);
  await twilioAsks(attribute(umaAgainIn.twiml, 'Connect', 'action'), { CallSid: umaAgainSid, CallStatus: 'completed', SessionId: 'VX-UMA2', SessionStatus: 'completed' });
  const umaAgain = (await pool.query(`SELECT id FROM calls WHERE twilio_call_sid = $1`, [umaAgainSid])).rows[0];
  await browser.post('/api/calls/ringable').send({ available: true });
  const umaNextDay = new Date(nextDayCallFrom(new Date(), await readCallHours(pool)).getTime() + 60_000);
  const askedBeforeMachine = twilioAsked.length;
  const machineLook = await dialDueLeads(
    {
      ...dialler,
      leadsToCall: async () => [],
      stillDue: async () => null,
      callBacksDue: (limit, now, held) => callBacksDue(limit, now, { only: [UMA], held }),
      placeCallBack: (due) => placeCallBack({ ...due, settings: TWILIO, numbers: { only: new Set([UMA]), invalid: 0 } }),
    },
    umaNextDay
  );
  check('her new missed call: a next-day call of its own, placed', [machineLook.callBacksDue, machineLook.callBacksPlaced], [1, 1]);
  const machineCall = (await pool.query(`SELECT id, twilio_call_sid AS sid FROM calls WHERE call_back_of = $1`, [umaAgain.id])).rows[0];
  await twilioAsks(`/api/webhooks/twilio/auto/answer?call=${machineCall.id}`, { CallSid: machineCall.sid, CallStatus: 'in-progress' });
  await twilioAsks(`/api/webhooks/twilio/auto/amd?call=${machineCall.id}`, { CallSid: machineCall.sid, AnsweredBy: 'machine_end_beep' });
  const umaVoicemail = await eventually(
    async () => twilioAsked.slice(askedBeforeMachine).find((r) => r.method === 'POST' && r.uri.endsWith(`/Calls/${machineCall.sid}.json`)),
    (found) => found !== undefined
  );
  await twilioAsks(`/api/webhooks/twilio/auto/status?call=${machineCall.id}`, { CallSid: machineCall.sid, CallStatus: 'completed', CallDuration: '25' });
  check('a machine: the next-day voicemail - no name held, so none said - with the day and our number, never a time; one try', [
    /<Say[^>]*>Hi, this is Seri from eDrugstore\. We saw you called us (yesterday|on [A-Z][a-z]+day) and wanted to get back to you\. Please call us back at [^<]+\. Thank you, and have a great day!<\/Say>/.test(
      String(umaVoicemail?.data.Twiml ?? '')
    ),
    (await pool.query(`SELECT script_result FROM calls WHERE id = $1`, [machineCall.id])).rows[0].script_result,
    (await callBacksDue(10, umaNextDay, { only: [UMA] })).length,
  ], [true, 'voicemail_left', 0]);

  // --------------------------------------------------- 29h. a hidden number (F24)
  step('29h. A hidden number rings, nobody free: Seri asks for the best number - part of one asked again (F39) - and reads it back - a lead made with it - then the name and the time (F24)');
  await browser.post('/api/calls/ringable').send({ available: false });
  const textsBeforeHidden = sent.length;
  const hiddenSid = `CA${'6'.repeat(31)}f`;
  const hiddenIn = await twilioAsks('/api/webhooks/twilio/incoming', { CallSid: hiddenSid, From: 'anonymous', To: TWILIO.callerId, CallStatus: 'ringing' });
  check('nobody we know and no number to call back: to Seri, who asks for one first - no ring', [
    hiddenIn.twiml.includes('<Dial'),
    attribute(hiddenIn.twiml, 'ConversationRelay', 'welcomeGreeting').endsWith("What's the best number to reach you?"),
  ], [false, true]);
  const hiddenCall = (await pool.query(`SELECT id, lead_id, list_customer_id FROM calls WHERE twilio_call_sid = $1`, [hiddenSid])).rows[0];
  check('the call names nobody yet', [hiddenCall.lead_id, hiddenCall.list_customer_id], [null, null]);
  const callNames = async () => (await pool.query(`SELECT lead_id FROM calls WHERE id = $1`, [hiddenCall.id])).rows[0].lead_id as number | null;
  const hx = await Relay.open(seriPort, hiddenIn.twiml, hiddenSid);
  understood.push({ acts: ['gives_number'], number: '0204' });
  spoken.push('Sorry, I only caught part of that. Could you say the whole number again?');
  await hx.says('Oh two oh four.');
  check('part of a number: never kept or read back - the whole number asked again (F39)', [
    String(asked('speak').at(-1)?.messages.at(-1)?.content ?? '').includes("You didn't get the whole number"),
    hx.said().includes('Let me read that back'),
    (await pool.query(`SELECT count(*)::int AS n FROM call_details_heard WHERE call_id = $1`, [hiddenCall.id])).rows[0].n,
  ], [true, false, 0]);
  understood.push({ acts: ['gives_number'], number: '5557000204' });
  await hx.says('Five five five, seven hundred, oh two oh four.');
  check('the number read back by code, digit by digit (F32)', hx.said().endsWith('Let me read that back: 5 5 5, 7 0 0, 0 2 0 4. Is that right? '), true);
  check('heard, not yet read back and confirmed: still nobody', await callNames(), null);
  spoken.push('Thanks. May I have your name?');
  await hx.says('Yes.');
  const hiddenLead = await eventually(callNames, (id) => id !== null);
  check('confirmed: a lead made with it, called in, and the call names it (F24)', [
    (await pool.query(`SELECT phone FROM leads WHERE id = $1`, [hiddenLead])).rows[0].phone,
    await grantsOf(HIDDEN_GIVES),
    (await pool.query(`SELECT count(*)::int AS n FROM activity_log WHERE action = 'call.caller_named' AND lead_id = $1`, [hiddenLead])).rows[0].n,
  ], [HIDDEN_GIVES, ['called_us:call'], 1]);
  understood.push({ acts: ['gives_name'], name: { first: 'Hana', last: null } });
  spoken.push("Thanks, Hana. What's the best email for you?");
  await hx.says("It's Hana.");
  understood.push({ acts: ['declines'] });
  spoken.push('No problem. When is a good time for someone to call you back?');
  await hx.says("I'd rather not give an email.");
  understood.push({ acts: ['wants_callback'], time: { day: 'tomorrow', hour: 10, minute: null, ampm: 'am' } });
  spoken.push(sayTimeBack);
  await hx.says('Tomorrow at 10.');
  spoken.push('Perfect, someone will call you tomorrow at 10 AM Arizona time. Have a great day!');
  await hx.says('Yes.');
  const hanaHandoff = await hx.ended();
  hx.close();
  check('her name taken, no email pressed for, the time agreed: booked', JSON.parse(hanaHandoff).action, 'book_callback');
  const hanaAfter = await twilioAsks(attribute(hiddenIn.twiml, 'Connect', 'action'), {
    CallSid: hiddenSid,
    CallStatus: 'in-progress',
    SessionId: `VX${hiddenCall.id}`,
    SessionStatus: 'ended',
    HandoffData: hanaHandoff,
  });
  check('her part over: the call ends', hanaAfter.twiml.includes('<Hangup/>'), true);
  check('her time booked on the lead made from the number, her name filled - never texted', [
    (await pool.query(`SELECT reason, booked_by_call_id FROM callbacks WHERE lead_id = $1 AND done_at IS NULL`, [hiddenLead])).rows,
    (await pool.query(`SELECT first_name, email FROM leads WHERE id = $1`, [hiddenLead])).rows[0],
    sent.length,
  ], [[{ reason: 'ai_booked', booked_by_call_id: hiddenCall.id }], { first_name: 'Hana', email: null }, textsBeforeHidden]);

  // ------------------------------------------ 29i. an agent comes free (F21)
  step('29i. Vic rings, nobody free: Seri answers - Maya comes free while they talk: she offers, he says yes, and Maya takes him (F21)');
  const vicSid = `CA${'5'.repeat(31)}f`;
  const vicIn = await twilioAsks('/api/webhooks/twilio/incoming', { CallSid: vicSid, From: VIC, To: TWILIO.callerId, CallStatus: 'ringing' });
  check('nobody free: to Seri', [vicIn.twiml.includes('<Dial'), vicIn.twiml.includes('<ConversationRelay')], [false, true]);
  const vic = await leadOf(VIC);
  const vicCall = (await pool.query(`SELECT id FROM calls WHERE twilio_call_sid = $1`, [vicSid])).rows[0];
  const vx = await Relay.open(seriPort, vicIn.twiml, vicSid);
  await browser.post('/api/calls/ringable').send({ available: true });
  understood.push({ acts: ['gives_name'], name: { first: 'Vic', last: null } });
  spoken.push('Thanks, Vic. Good news - someone just came free. Would you like me to put you through now?');
  await vx.says("It's Vic.");
  check('Maya free now: in place of her next question, a person offered - the brief asks for it (F21)', [
    String(asked('speak').at(-1)?.messages.at(-1)?.content ?? '').includes('Offer to connect them with someone on our team now.'),
    String(asked('speak').at(-1)?.messages.at(-1)?.content ?? '').includes('Ask for the best email'),
  ], [true, false]);
  spoken.push('Great, connecting you now.');
  await vx.says('Yes please.');
  const vicHandoff = await vx.ended();
  vx.close();
  check('his yes: her action, the transfer', JSON.parse(vicHandoff).action, 'transfer_to_agent');
  const vicYes = await twilioAsks(attribute(vicIn.twiml, 'Connect', 'action'), {
    CallSid: vicSid,
    CallStatus: 'in-progress',
    SessionId: `VX${vicCall.id}`,
    SessionStatus: 'ended',
    HandoffData: vicHandoff,
  });
  check('Maya rung, its end back to Seri', [
    vicYes.twiml.includes(`<Identity>agent-${maya}</Identity>`),
    attribute(vicYes.twiml, 'Dial', 'action').includes(`/api/webhooks/twilio/incoming/seri-back?call=${vicCall.id}`),
  ], [true, true]);
  const vicTaken = await twilioAsks(attribute(vicYes.twiml, 'Client', 'url'), {
    CallSid: `CA${'d'.repeat(32)}`,
    ParentCallSid: vicSid,
    To: `client:agent-${maya}`,
    CallStatus: 'in-progress',
  });
  check('she accepts: the lead is hers', [vicTaken.status, (await getLeadDetail(vic))?.claimedBy?.name], [200, 'Maya Chen']);
  const vicOver = await twilioAsks(attribute(vicYes.twiml, 'Dial', 'action'), { CallSid: vicSid, CallStatus: 'in-progress', DialCallStatus: 'completed', DialCallDuration: '60' });
  check('they talk, and it ends: nothing more said', vicOver.twiml.includes('<Say'), false);
  check('saved answered, transferred, her part ended with the transfer - no callback', [
    (await pool.query(`SELECT outcome, script_result, ai_ended_with, agent_id FROM calls WHERE id = $1`, [vicCall.id])).rows[0],
    (await pool.query(`SELECT count(*)::int AS n FROM callbacks WHERE lead_id = $1 AND done_at IS NULL`, [vic])).rows[0].n,
  ], [{ outcome: 'answered', script_result: 'transferred', ai_ended_with: 'transfer_to_agent', agent_id: maya }, 0]);

  // ------------------------------------ 29j. a hidden number that is Rex's (F34)
  step("29j. A hidden number rings, nobody free, and gives Rex's number: once confirmed, Rex is checked by name and his email - held - is not asked (F34)");
  await browser.post('/api/calls/ringable').send({ available: false });
  const rexHiddenSid = `CA${'4'.repeat(31)}f`;
  const rexHiddenIn = await twilioAsks('/api/webhooks/twilio/incoming', { CallSid: rexHiddenSid, From: 'anonymous', To: TWILIO.callerId, CallStatus: 'ringing' });
  const rexHiddenCall = (await pool.query(`SELECT id FROM calls WHERE twilio_call_sid = $1`, [rexHiddenSid])).rows[0].id as number;
  const rh = await Relay.open(seriPort, rexHiddenIn.twiml, rexHiddenSid);
  understood.push({ acts: ['gives_number'], number: STRANGER_TWO.slice(2) });
  await rh.says('Five five five, seven hundred, oh two oh two.');
  spoken.push('Thanks. Am I speaking with Rex?');
  await rh.says('Yes.');
  check('his number confirmed: the call names Rex\'s lead, and she checks it is Rex - not "May I have your name?"', [
    (await pool.query(`SELECT lead_id FROM calls WHERE id = $1`, [rexHiddenCall])).rows[0].lead_id,
    String(asked('speak').at(-1)?.messages.at(-1)?.content ?? '').includes('that you are speaking with Rex'),
  ], [second, true]);
  understood.push({ acts: ['confirm_identity'] });
  spoken.push('And when is a good time for someone to call you back?');
  await rh.says("Yes, it's me.");
  check('Rex: on to the time - his email, held, never asked; where the call stands says so (F38)', [
    String(asked('speak').at(-1)?.messages.at(-1)?.content ?? '').includes('Ask'),
    String(asked('speak').at(-1)?.messages.at(-1)?.content ?? '').includes('Ask for the best email'),
    String(asked('speak').at(-1)?.messages.at(-1)?.content ?? '').includes('- Their email: nothing more needed - never ask for it.'),
  ], [true, false, true]);
  rh.close();
  await twilioAsks(attribute(rexHiddenIn.twiml, 'Connect', 'action'), { CallSid: rexHiddenSid, CallStatus: 'completed', SessionId: `VX${rexHiddenCall}`, SessionStatus: 'completed' });

  // ------------------------------- 29k. the time first, then the details (F36)
  step('29k. Kim rings, nobody free, and names her time first: Seri says it back, then takes her name and email - and the yes to the email books the time agreed before them (F36)');
  const kimSid = `CA${'1'.repeat(31)}a`;
  const kimIn = await twilioAsks('/api/webhooks/twilio/incoming', { CallSid: kimSid, From: KIM, To: TWILIO.callerId, CallStatus: 'ringing' });
  check('nobody free: to Seri', [kimIn.twiml.includes('<Dial'), kimIn.twiml.includes('<ConversationRelay')], [false, true]);
  const kim = await leadOf(KIM);
  const kimCall = (await pool.query(`SELECT id FROM calls WHERE twilio_call_sid = $1`, [kimSid])).rows[0].id as number;
  const kx = await Relay.open(seriPort, kimIn.twiml, kimSid);
  understood.push({ acts: ['wants_callback'], time: { day: 'tomorrow', hour: 3, minute: null, ampm: 'pm' } });
  spoken.push(sayTimeBack);
  await kx.says('Can someone call me tomorrow at 3?');
  check('her time said back before anything else', kx.said().endsWith("So that's tomorrow at 3 PM Arizona time? "), true);
  spoken.push('Great. And may I have your name?');
  await kx.says('Yes.');
  understood.push({ acts: ['gives_name'], name: { first: 'Kim', last: null } });
  spoken.push("Thanks, Kym. What's the best email for you?");
  await kx.says("It's Kim, k y m.");
  check('her name kept as she spelled it, not as it sounded (F40)', (
    await pool.query(`SELECT value FROM call_details_heard WHERE call_id = $1 AND field = 'first_name'`, [kimCall])
  ).rows.map((r) => r.value), ['Kym']);
  understood.push({ acts: ['gives_email'], email: 'kim@example.com' });
  await kx.says('kim at example dot com');
  check('the last reply before her yes is the email read back - no time in it', kx.said().endsWith('Let me read that back: k i m at example dot com. Is that right? '), true);
  spoken.push('Perfect, someone will call you tomorrow at 3 PM Arizona time. Have a great day!');
  await kx.says('Yes.');
  const kimHandoff = await kx.ended();
  kx.close();
  check('her yes to the email: the time agreed before it booked, not refused (F36)', JSON.parse(kimHandoff).action, 'book_callback');
  check('her goodbye told the day and time booked, and where the call stands - every detail taken (F38)', [
    String(asked('speak').at(-1)?.messages.at(-1)?.content ?? '').includes('The call back is booked for tomorrow at 3 PM Arizona time.'),
    String(asked('speak').at(-1)?.messages.at(-1)?.content ?? '').includes('- The call back: tomorrow at 3 PM Arizona time - agreed.'),
  ], [true, true]);
  await twilioAsks(attribute(kimIn.twiml, 'Connect', 'action'), {
    CallSid: kimSid,
    CallStatus: 'in-progress',
    SessionId: `VX${kimCall}`,
    SessionStatus: 'ended',
    HandoffData: kimHandoff,
  });
  check('her time booked, naming the call - and no refusal on the call\'s record', [
    (await pool.query(`SELECT reason, booked_by_call_id FROM callbacks WHERE lead_id = $1 AND done_at IS NULL`, [kim])).rows,
    (await pool.query(`SELECT count(*)::int AS n FROM call_ai_turns WHERE call_id = $1 AND who = 'system' AND text LIKE 'Not done:%'`, [kimCall])).rows[0].n,
  ], [[{ reason: 'ai_booked', booked_by_call_id: kimCall }], 0]);

  // Seri's last call is 29k's: her relay, and OpenAI's stand-in, done with.
  restarted.server.close();
  openAi.close();

  // ---------------------------------------------------------- 30. health
  step('30. The system reports on itself');
  const health = await getHealth();
  check('the database check passes', health.checks.find((c) => c.name === 'database')?.status, 'ok');
  // `info`, not `ok`: a webhook check is a number for a human, never an alarm,
  // so it has its own status rather than passing or failing.
  check('the webhook check reports the replies', health.checks.find((c) => c.name === 'webhook')?.status, 'info');
  check('the poller reported fine - its last read a moment ago', health.checks.find((c) => c.name === 'poller')?.status, 'ok');
  check('both buckets\' groups found', health.checks.find((c) => c.name === 'groups')?.status, 'ok');

  console.log(
    failureCount() === 0
      ? `\nAll ${checkCount()} checks passed.\n\nNot proved: that a real text arrives, a real phone rings, or the real model answers as scripted - EZ Texting, Twilio and OpenAI were stubbed - EZ Texting by a stand-in account at its HTTP edge, so the real client's reads, groups and moves ran, against it.`
      : `\n${failureCount()} of ${checkCount()} checks FAILED.`
  );

  await pool.end();
  process.exit(failureCount() === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
