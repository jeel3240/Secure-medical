/**
 * The relay's database - A10 and A11, docs/AI-AGENT.md sections 3 and 9.
 *
 * Seri takes a call once: `startAiCall` marks the row and records it in one
 * transaction, and only for the automated call Twilio's `setup` names. When the
 * line drops and Twilio opens the relay again, `resumeAiCall` gives back the
 * call so far - her turns, and the action she ended with if she had. Every
 * turn is then one add-only `call_ai_turns` row. The words are kept here and
 * never in the logs. Before each reply, who could take the call now - the same
 * rules the transfer itself follows - and once, how her part ended
 * (`endAiCall`) - and, for the page that carries it out, the action she
 * ended with (`recordedHandoff`, A14).
 */

import type { Pool } from 'pg';
import { nameHiddenCaller, TAKEN_BY_VERDICT_SQL } from '../db/calls';
import { readPhone } from '../core/call-list-file';
import { callerCanBeLead } from '../core/new-caller';
import type { CallHours } from '../core/auto-dial';
import type { CallLines } from '../core/call-script';
import { recordActivity } from '../db/activity';
import { callPackKeySql } from '../db/buckets';
import { loadCallLines, readCallHours } from '../db/call-script';
import type { Db } from '../db/flows';
import { freePeople, someoneOnOrJustOffCall } from '../db/presence';
import { fallbackHandoff, fromHandoff, type Handoff } from './actions';
import type { VerdictState } from './conversation';
import type { WhoIsThere } from './instructions';
import { newestGivenEmailSql, saveHeardEmail } from '../db/list-customers';
import { fillLeadFromHeard } from '../db/lead-detail';
import type { HeardDetail } from './openai';

/**
 * The call Seri has just taken, and what we hold of whom she is talking to - a
 * lead, a new caller (a lead its call made), or a list customer (F09).
 */
export interface AiCall {
  callId: number;
  /** The lead's - none on a list customer's call. */
  leadId: number | null;
  /** The list customer's - none on a lead's call. */
  listCustomerId: number | null;
  /** Her own call, or a call to us nobody took (F09). */
  direction: 'automated' | 'inbound';
  firstName: string | null;
  /** A lead's; a list customer's file has none. */
  lastName: string | null;
  /** A lead's, or a list customer's newest - null when we hold none. */
  email: string | null;
  phone: string;
  /** Her next-day call (F26, F27): when the call it returns was made - null on any other call. */
  calledAt: Date | null;
}

/**
 * Whom the call `c` (so aliased) is with, as `AiCall` holds it - its lead `l` and
 * list customer `lc`, each LEFT JOINed - for `startAiCall` and `resumeAiCall`.
 */
const PARTY_SQL = `c.id AS "callId", c.lead_id AS "leadId", c.list_customer_id AS "listCustomerId", c.direction,
       COALESCE(l.first_name, lc.first_name) AS "firstName", l.last_name AS "lastName",
       COALESCE(l.email, ${newestGivenEmailSql('lc.id')}, lc.email) AS email,
       COALESCE(l.phone, lc.phone, '') AS phone,
       (SELECT k.created_at FROM calls k WHERE k.id = c.call_back_of) AS "calledAt"`;

/** Why a `setup` does not start Seri. */
export type StartRefusal =
  | 'no_such_call'
  /** An agent's own call, or a call to us not handed to her (`seri_ready_at`): never hers. */
  | 'not_automated'
  /** The row is another Twilio call's: the `<Parameter>` and the call disagree. */
  | 'other_call'
  /** She already took it: a second connection for the same call. */
  | 'already_started'
  /** It has ended, or has its result already. */
  | 'over'
  /** A comeback (F10) on a call whose first part never ran, or has not ended. */
  | 'not_started';

export type StartResult = { ok: true; call: AiCall } | { ok: false; reason: StartRefusal };

/** Why a reconnect does not pick a call back up. `not_started`: she never took it - the relay starts it instead. */
export type ResumeRefusal = 'no_such_call' | 'not_automated' | 'other_call' | 'not_started' | 'over';

/** A call picked back up: when she took it, the pack she took it with, and every turn kept so far, in order. */
export interface Resumed {
  call: AiCall;
  startedAt: Date;
  /** The pack she started the call with (`ai_knowledge_key`, B36) - on every call she took since B13 (045). */
  knowledgeKey: string;
  turns: { who: TurnWho; text: string }[];
  /** The action she had ended with before the line dropped - it is carried out, not talked over again. Null while she was still talking. */
  ended: Handoff | null;
}

export type ResumeResult = ({ ok: true } & Resumed) | { ok: false; reason: ResumeRefusal };

export type TurnWho = 'lead' | 'seri' | 'action' | 'system';

export interface Turn {
  callId: number;
  who: TurnWho;
  text: string;
  /** Seri's turns only: how long she took to start. */
  latencyMs?: number | null;
  /** The relay's own notes only: the new brain's record of a reply (A31, migration 024). */
  data?: unknown;
}

/**
 * What a call of hers reads once, at the start: its bucket's lines - her stop
 * line and words (B50) - and pack (B40), and the agents' hours. Not its
 * script: she needs none (B53); it is her backup only when she fails, read
 * then (`/auto/ai-after`).
 */
export interface CallSettings {
  lines: CallLines | null;
  /** The key of its bucket's knowledge pack (`buckets.knowledge_key`) - null when the bucket has none. */
  knowledgeKey: string | null;
  hours: CallHours;
}

/** What the relay needs of the database - faked in its tests. */
export interface RelayStore {
  startAiCall(input: { callId: number; callSid: string; knowledgeKey: string; knowledgeVersion: string }): Promise<StartResult>;
  /** Her comeback on the call after a transfer nobody took (F10). */
  startComeback(input: { callId: number; callSid: string }): Promise<StartResult>;
  /** Keeps a detail she heard on the call (F13), and what it fills (F15). */
  saveHeard(callId: number, detail: HeardDetail): Promise<void>;
  /** Whom a number a hidden caller gave is, if anyone we hold (F34) - absent in a fake store: nobody. */
  whoHas?(number: string): Promise<NumberHolder | null>;
  resumeAiCall(input: { callId: number; callSid: string; attempt: number | null }): Promise<ResumeResult>;
  saveTurn(turn: Turn): Promise<void>;
  callSettings(callId: number): Promise<CallSettings>;
  whoIsThere(callId: number): Promise<WhoIsThere>;
  endAiCall(callId: number, handoff: Handoff): Promise<boolean>;
  verdict(callId: number): Promise<VerdictState>;
}

/**
 * Marks the call as Seri's - `ai_started_at`, and the knowledge pack and its
 * version she uses (B36) - and records `ai_agent.started`, together. One UPDATE
 * decides, so two connections for one call cannot both start it. Her own
 * automated call - a lead's or a list customer's - or a call to us handed to her,
 * marked `seri_ready_at` (F09); never an agent's own.
 */
export async function startAiCall(
  pool: Pool,
  input: { callId: number; callSid: string; knowledgeKey: string; knowledgeVersion: string }
): Promise<StartResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const started = await client.query(
      `UPDATE calls c
          SET ai_started_at = now(), ai_knowledge_version = $3, ai_knowledge_key = $4
        WHERE c.id = $1
          AND (c.direction = 'automated' OR (c.direction = 'inbound' AND c.seri_ready_at IS NOT NULL))
          -- A party, or a call to us naming nobody yet - a hidden number (F24).
          AND (c.lead_id IS NOT NULL OR c.list_customer_id IS NOT NULL OR c.direction = 'inbound')
          AND c.twilio_call_sid = $2
          AND c.ai_started_at IS NULL
          AND c.ended_at IS NULL
          AND c.script_result IS NULL
        RETURNING c.id`,
      [input.callId, input.callSid, input.knowledgeVersion, input.knowledgeKey]
    );
    if (started.rows.length === 0) {
      await client.query('ROLLBACK');
      return { ok: false, reason: await whyNotStarted(pool, input) };
    }
    const call = (await client.query(
      `SELECT ${PARTY_SQL} FROM calls c LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN list_customers lc ON lc.id = c.list_customer_id
       WHERE c.id = $1`,
      [input.callId]
    )).rows[0] as AiCall;
    await recordActivity(client, {
      action: 'ai_agent.started',
      actorId: null,
      leadId: call.leadId,
      listCustomerId: call.listCustomerId,
      detail: { callId: call.callId, knowledgeKey: input.knowledgeKey, knowledgeVersion: input.knowledgeVersion },
    });
    await client.query('COMMIT');
    return { ok: true, call };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Her comeback on the call - F10: after a transfer nobody took, she comes back on
 * the same call. `ai_back_at`, once, only after her first part ended and while the
 * call is going with no result; `ai_agent.started` with `back`, together. The pack
 * is the one she started the call with.
 */
export async function startComeback(pool: Pool, input: { callId: number; callSid: string }): Promise<StartResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const back = await client.query(
      `UPDATE calls c SET ai_back_at = now()
        WHERE c.id = $1 AND c.twilio_call_sid = $2
          AND c.ai_started_at IS NOT NULL AND c.ai_ended_with IS NOT NULL AND c.ai_back_at IS NULL
          AND c.ended_at IS NULL AND c.script_result IS NULL
        RETURNING c.ai_knowledge_key AS "knowledgeKey"`,
      [input.callId, input.callSid]
    );
    if (back.rows.length === 0) {
      await client.query('ROLLBACK');
      return { ok: false, reason: await whyNoComeback(pool, input) };
    }
    const call = (await client.query(
      `SELECT ${PARTY_SQL} FROM calls c LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN list_customers lc ON lc.id = c.list_customer_id
       WHERE c.id = $1`,
      [input.callId]
    )).rows[0] as AiCall;
    await recordActivity(client, {
      action: 'ai_agent.started',
      actorId: null,
      leadId: call.leadId,
      listCustomerId: call.listCustomerId,
      detail: { callId: call.callId, back: true, knowledgeKey: back.rows[0].knowledgeKey },
    });
    await client.query('COMMIT');
    return { ok: true, call };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** For the log: why a comeback did not start. */
async function whyNoComeback(q: Db, input: { callId: number; callSid: string }): Promise<StartRefusal> {
  const { rows } = await q.query(
    `SELECT direction, seri_ready_at, twilio_call_sid, ai_started_at, ai_ended_with, ai_back_at FROM calls WHERE id = $1`,
    [input.callId]
  );
  const c = rows[0];
  if (!c) return 'no_such_call';
  if (!mayBeHers(c)) return 'not_automated';
  if (c.twilio_call_sid !== input.callSid) return 'other_call';
  if (c.ai_back_at !== null) return 'already_started';
  if (c.ai_started_at === null || c.ai_ended_with === null) return 'not_started';
  return 'over';
}

/** A call she may take: her own automated call, or a call to us handed to her (F09). */
function mayBeHers(c: { direction: string; seri_ready_at: Date | null }): boolean {
  return c.direction === 'automated' || (c.direction === 'inbound' && c.seri_ready_at !== null);
}

/** For the log: which of the UPDATE's conditions failed. */
async function whyNotStarted(q: Db, input: { callId: number; callSid: string }): Promise<StartRefusal> {
  const { rows } = await q.query(
    `SELECT direction, seri_ready_at, twilio_call_sid, ai_started_at, ended_at, script_result FROM calls WHERE id = $1`,
    [input.callId]
  );
  const c = rows[0];
  if (!c) return 'no_such_call';
  if (!mayBeHers(c)) return 'not_automated';
  if (c.twilio_call_sid !== input.callSid) return 'other_call';
  if (c.ai_started_at !== null) return 'already_started';
  return 'over';
}

/**
 * A call of hers Twilio opened the relay for again, after the line dropped:
 * the call as `startAiCall` left it - the same Twilio call, hers, not over -
 * with its turns, and `ai_agent.reconnected` recorded, together. Any number of
 * times: Twilio reconnects a call up to five times. The row is locked, so a
 * reconnect reads the turns of a call nobody else is ending.
 */
export async function resumeAiCall(
  pool: Pool,
  input: { callId: number; callSid: string; attempt: number | null }
): Promise<ResumeResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT ${PARTY_SQL}, c.seri_ready_at,
              c.twilio_call_sid AS "callSid", COALESCE(c.ai_back_at, c.ai_started_at) AS "startedAt", c.ai_back_at AS "backAt",
              c.ai_knowledge_key AS "knowledgeKey",
              CASE WHEN c.ai_back_at IS NULL THEN c.ai_ended_with ELSE c.ai_back_ended_with END AS "endedWith",
              c.ended_at IS NOT NULL OR c.script_result IS NOT NULL AS over
         FROM calls c
         LEFT JOIN leads l ON l.id = c.lead_id
         LEFT JOIN list_customers lc ON lc.id = c.list_customer_id
        WHERE c.id = $1 AND (c.lead_id IS NOT NULL OR c.list_customer_id IS NOT NULL OR c.direction = 'inbound')
          FOR UPDATE OF c`,
      [input.callId]
    );
    const c = rows[0];
    const refused: ResumeRefusal | null = !c
      ? 'no_such_call'
      : !mayBeHers({ direction: c.direction, seri_ready_at: c.seri_ready_at })
        ? 'not_automated'
        : c.callSid !== input.callSid
          ? 'other_call'
          : c.startedAt === null
            ? 'not_started'
            : c.over
              ? 'over'
              : null;
    if (refused) {
      await client.query('ROLLBACK');
      return { ok: false, reason: refused };
    }
    // In a comeback (F10), only its own turns: her first part's transfer is not hers to carry out again.
    const turns = await client.query(
      `SELECT who, text, data FROM call_ai_turns WHERE call_id = $1 AND ($2::timestamptz IS NULL OR created_at >= $2) ORDER BY id`,
      [input.callId, c.backAt]
    );
    const lastAction = [...turns.rows].reverse().find((t) => t.who === 'action');
    const ended: Handoff | null = lastAction
      ? fromHandoff(lastAction.text)
      : c.endedWith !== null
        ? fallbackHandoff('ended_before_drop')
        : null;
    await recordActivity(client, {
      action: 'ai_agent.reconnected',
      actorId: null,
      leadId: c.leadId,
      listCustomerId: c.listCustomerId,
      detail: { callId: input.callId, attempt: input.attempt, ended: ended !== null, ...(c.backAt ? { back: true } : {}) },
    });
    await client.query('COMMIT');
    return {
      ok: true,
      call: {
        callId: c.callId,
        leadId: c.leadId,
        listCustomerId: c.listCustomerId,
        direction: c.direction,
        firstName: c.firstName,
        lastName: c.lastName,
        email: c.email,
        phone: c.phone,
        calledAt: c.calledAt,
      },
      startedAt: c.startedAt,
      knowledgeKey: c.knowledgeKey,
      // A record only where one was kept (A31): the lead's turns and hers carry words alone.
      turns: turns.rows.map((t) => (t.data === null ? { who: t.who, text: t.text } : t)),
      ended,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Keeps a detail Seri heard (F13) - `call_details_heard`, add-only: a name, an
 * email, a number, as heard, read back and confirmed or not. Its record is itself:
 * kept, like her turns, for the agent to read. In the same transaction, what it
 * fills (F15, `core/heard-details.ts`): a lead's empty field (`fillLeadFromHeard`),
 * or a list customer's new email as a new version of their details
 * (`saveHeardEmail`) - each recorded, by Seri. The first name heard on the call
 * decides whether it is the person we hold: this detail's, when it is one, else
 * the newest kept before it. A number read back and confirmed on a call naming
 * nobody - a hidden number (F24) - names its caller first (`nameHiddenCaller`):
 * what she hears after it fills their record.
 */
export async function saveHeard(pool: Pool, callId: number, detail: HeardDetail): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`INSERT INTO call_details_heard (call_id, field, value, confirmed) VALUES ($1, $2, $3, $4)`, [
      callId,
      detail.field,
      detail.value,
      detail.confirmed,
    ]);
    if (detail.field === 'callback_number' && detail.confirmed) await nameHiddenCaller(client, callId, detail.value);
    const { rows } = await client.query(
      `SELECT c.lead_id AS "leadId", c.list_customer_id AS "listCustomerId",
              (SELECT h.value FROM call_details_heard h WHERE h.call_id = c.id AND h.field = 'first_name' ORDER BY h.id DESC LIMIT 1) AS "heardFirst"
       FROM calls c WHERE c.id = $1`,
      [callId]
    );
    const call = rows[0] as { leadId: number | null; listCustomerId: number | null; heardFirst: string | null };
    if (call.leadId !== null) await fillLeadFromHeard(client, call.leadId, callId, detail, call.heardFirst);
    else if (call.listCustomerId !== null) await saveHeardEmail(client, call.listCustomerId, callId, detail, call.heardFirst);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Whom a number belongs to, as the intake needs it (F34): their first name, and whether we hold an email. */
export interface NumberHolder {
  firstName: string | null;
  email: boolean;
}

/**
 * Whom the number a hidden caller gave is (F34), by the same order that names the
 * call once they confirm it (`nameHiddenCaller`): a lead with it, else the newest
 * list's customer - their first name and whether we hold an email (a lead's, or a
 * list customer's newest). Null for a number that could be no one's lead, or nobody
 * we hold. Read-only: the call is named only once the number is confirmed.
 */
export async function whoHas(q: Db, number: string): Promise<NumberHolder | null> {
  const phone = readPhone(number);
  if (phone === null || !callerCanBeLead(phone)) return null;
  const { rows } = await q.query(
    `SELECT first_name AS "firstName", email FROM leads WHERE phone = $1
     UNION ALL
     (SELECT lc.first_name, COALESCE(${newestGivenEmailSql('lc.id')}, lc.email)
      FROM list_customers lc
      WHERE lc.phone = $1 AND NOT EXISTS (SELECT 1 FROM leads WHERE phone = $1)
      ORDER BY lc.list_id DESC, lc.id DESC
      LIMIT 1)`,
    [phone]
  );
  const held = rows[0] as { firstName: string | null; email: string | null } | undefined;
  return held ? { firstName: held.firstName, email: Boolean(held.email?.trim()) } : null;
}

export async function saveTurn(q: Db, turn: Turn): Promise<void> {
  await q.query(`INSERT INTO call_ai_turns (call_id, who, text, latency_ms, data) VALUES ($1, $2, $3, $4, $5)`, [
    turn.callId,
    turn.who,
    turn.text,
    turn.latencyMs ?? null,
    turn.data === undefined ? null : JSON.stringify(turn.data),
  ]);
}

/**
 * Who could take the call now - section 3, with the transfer's own rules, so
 * what she is told is what the transfer will find: someone free (`FREE_SQL`);
 * nobody free, but someone on a call or writing its note, or another robot
 * call's transfer ringing - the hold line (T16, T17); or nobody - the busy line.
 */
export async function whoIsThere(q: Db, callId: number): Promise<WhoIsThere> {
  const [free, coming] = await Promise.all([freePeople(q), someoneOnOrJustOffCall(q, callId)]);
  if (free.length > 0) return 'free';
  return coming ? 'coming' : 'nobody';
}

/**
 * How her part of the call ended - `ai_ended_with` - and `ai_agent.ended`,
 * together. Once: false when it was already recorded, or she never started.
 * A `fallback` is written here too, with why (A12): the robot counts them (A17).
 */
export async function endAiCall(pool: Pool, callId: number, handoff: Handoff): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Her comeback (F10) ends in its own column; her first part's ending stays as it was.
    const { rows } = await client.query(
      `UPDATE calls
          SET ai_ended_with = CASE WHEN ai_back_at IS NULL THEN $2 ELSE ai_ended_with END,
              ai_back_ended_with = CASE WHEN ai_back_at IS NULL THEN ai_back_ended_with ELSE $2 END
        WHERE id = $1 AND ai_started_at IS NOT NULL
          AND CASE WHEN ai_back_at IS NULL THEN ai_ended_with IS NULL ELSE ai_back_ended_with IS NULL END
        RETURNING lead_id AS "leadId", list_customer_id AS "listCustomerId", ai_back_at IS NOT NULL AS back`,
      [callId, handoff.action]
    );
    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return false;
    }
    await recordActivity(client, {
      action: 'ai_agent.ended',
      actorId: null,
      leadId: rows[0].leadId,
      listCustomerId: rows[0].listCustomerId,
      detail: {
        callId,
        ...(rows[0].back ? { back: true } : {}),
        action: handoff.action,
        ...(handoff.action === 'end_call' ? { reason: handoff.reason } : {}),
        ...(handoff.action === 'fallback' ? { why: handoff.why } : {}),
      },
    });
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Twilio's verdict on who answered the call, as an ending action of hers waits
 * on it (A18): not come yet, come - any verdict, `calls.answered_by` - or come
 * and the voicemail message took the call (`TAKEN_BY_VERDICT_SQL`, T18).
 */
export async function verdictState(q: Db, callId: number): Promise<VerdictState> {
  const { rows } = await q.query(
    `SELECT answered_by IS NOT NULL AS known, ${TAKEN_BY_VERDICT_SQL} AS taken FROM calls WHERE id = $1`,
    [callId]
  );
  const r = rows[0];
  if (!r) return 'in';
  return r.taken ? 'taken' : r.known ? 'in' : 'pending';
}

/**
 * The action the relay ended Seri's part with, as it kept it - her `action`
 * turn, its `handoffData` (A14). For a lead who hung up: Twilio then sends no
 * `HandoffData`, but a stop or a link she had already ended with is still
 * carried out. Null when she ended with none - the lead hung up first.
 */
export async function recordedHandoff(q: Db, callId: number): Promise<Handoff | null> {
  // In a comeback (F10), only its own: her first part's transfer was carried out already.
  const { rows } = await q.query(
    `SELECT t.text FROM call_ai_turns t JOIN calls c ON c.id = t.call_id
     WHERE t.call_id = $1 AND t.who = 'action' AND (c.ai_back_at IS NULL OR t.created_at >= c.ai_back_at)
     ORDER BY t.id DESC LIMIT 1`,
    [callId]
  );
  return rows[0] ? fromHandoff(rows[0].text) : null;
}

/** The key of the pack of the call's bucket (B40) - null when it has none. */
async function callPackKey(q: Db, callId: number): Promise<string | null> {
  const { rows } = await q.query(`SELECT ${callPackKeySql('$1::int')} AS key`, [callId]);
  return rows[0].key;
}

export function pgRelayStore(pool: Pool): RelayStore {
  return {
    startAiCall: (input) => startAiCall(pool, input),
    startComeback: (input) => startComeback(pool, input),
    saveHeard: (callId, detail) => saveHeard(pool, callId, detail),
    whoHas: (number) => whoHas(pool, number),
    resumeAiCall: (input) => resumeAiCall(pool, input),
    saveTurn: (turn) => saveTurn(pool, turn),
    callSettings: async (callId) => {
      const [lines, knowledgeKey, hours] = await Promise.all([loadCallLines(pool, callId), callPackKey(pool, callId), readCallHours(pool)]);
      return { lines, knowledgeKey, hours };
    },
    whoIsThere: (callId) => whoIsThere(pool, callId),
    endAiCall: (callId, handoff) => endAiCall(pool, callId, handoff),
    verdict: (callId) => verdictState(pool, callId),
  };
}
