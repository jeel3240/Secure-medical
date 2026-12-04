/**
 * Admin > Configuration: what we ask, and what each answer is worth.
 *
 * Read straight from the active flow (`flows`, `flow_questions`, `flow_choices` -
 * docs/FLOWS.md), `settings` and `tiers` on every request,
 * never from a copy in the frontend. That is the whole point of the page - not
 * documentation of what we intended, but a window on the values the state
 * machine is actually using. ADMIN.md, "Configuration".
 *
 * And since T24 the automated call's: its bucket's call lines and the settings a
 * call reads, each through the reader the call itself uses (`db/call-script.ts`),
 * so a missing or malformed value shows as the value the call falls back to.
 *
 * Read-only: Jeel's decision, 2026-09-23. Changes go through a numbered
 * migration and a PR. There is no writer here and there should not be one.
 * The switches the page can change - Seri's since 2026-11-24, the bucket's texts
 * and calls since B32 - are only read here (`aiAgent`, `texts`, `calls`); they
 * are written by `switchAiAgent` (`ai/settings.ts`), `switchTexts` and
 * `switchCalls` (`db/buckets.ts`), the same for the commands and the page's
 * buttons.
 *
 * **One bucket at a time - B31.** What is a bucket's is the shown bucket's - its
 * flow and scoring, its texts and missed-call text, its call lines, its
 * switches; the first bucket unless the page picks
 * another. What every bucket shares is the same whichever is shown - the tiers,
 * the texts' settings, the robot's hours and limits, the longest first name.
 */

import { expiryDays } from './sql';
import { loadFlow } from './flows';
import { RECORDING_NOTICE } from '../core/calls';
import { WEEKDAYS } from '../core/auto-dial';
import type { CallLines } from '../core/call-script';
import { questionShort } from '../core/questions';
import { pool } from './pool';
import { NAME_FALLBACK, SEGMENT_LIMIT } from '../core/messages';
import {
  loadBucketLines,
  readCallHours,
  readCallsPerPerson,
  readHoldMaxSeconds,
  readOfferRingSeconds,
  readRingSeconds,
} from './call-script';

export interface ConfiguredMessage {
  /** Stable for the page's list: `q1`, `q1_1`, `clarify_q1`, `review`, `missed_call`. */
  key: string;
  /** What the page calls it: "Question 1", "After Q1 · Yes". */
  name: string;
  /** When a lead gets it: "The opener", "Unclear answer to Q2". */
  when: string;
  /** The text as the lead receives it - a choice's reply and the next question are one text. */
  body: string;
  /**
   * Length as stored, with `{first_name}` left in place. `worstCaseLength` is
   * what actually decides the segment count.
   */
  length: number;
  /**
   * The longest this message can be once a name is substituted, using the
   * longest first name we currently hold. A message that fits in one segment
   * for "Jo" and not for "Christopher" costs two segments for some leads and
   * not others, and the page has to show that.
   */
  worstCaseLength: number;
  segments: number;
  /** True when some leads get a second segment. The screen flags these. */
  costsExtraSegment: boolean;
  /** Whether the copy contains {first_name} at all. */
  personalised: boolean;
}

/** One thing the robot says - T24. Listed in the order a lead can hear them. */
export interface CallLine {
  /** Stable for the page's list: `q1`, `q1_1`, `repeat_q1`, `stop`, `voicemail`. */
  key: string;
  /** What the page calls it: "Q1 · Offer", "After Q1 · Yes", "Busy". */
  name: string;
  /** When it is said: "When the lead picks up", "Then Q2". */
  when: string;
  /** As written: `{callback_number}` and `{place}` are filled in on the call. */
  body: string;
  /** The key that picks it - stop's 9. Null for a line nobody picks. */
  press: string | null;
  /** What may be said for it - stop's words, heard by the relay (`saysStop`). */
  words: string[];
}

/**
 * The settings an automated call reads - T24, through the robot's own readers,
 * so these are the values it uses, fallbacks included.
 */
export interface CallSettings {
  /** `AUTO_CALLS=on` and calling set up: the robot is calling. */
  on: boolean;
  /** Minutes after midnight, in `timeZone`: from, and up to but not including. */
  startMinute: number;
  endMinute: number;
  timeZone: string;
  /** 'mon'..'sun', in the week's order. */
  days: string[];
  /** After the first text, for a lead who has not replied. */
  waitMinutes: number;
  /** How long a "yes" rings people. */
  ringSeconds: number;
  /** How long a lead on hold rings the person who came free. */
  offerRingSeconds: number;
  /** The hold line's safety stop. */
  holdMaxMinutes: number;
  /** Calls going at once for each person free to take a "yes" (T29). */
  callsPerPerson: number;
  /** The number the voicemail asks them to call back - the calling number. Null with calling not set up. */
  callbackNumber: string | null;
}

/** What the page cannot read from the database: the api's own settings - `api/admin/config.ts`. */
export interface CallingContext {
  autoCalls: boolean;
  callbackNumber: string | null;
  /** Calls are recorded, so the recording notice is said before a person joins. */
  recorded: boolean;
  /** `OPENAI_API_KEY` is set on this server: Seri can be switched on (AI-AGENT.md section 7). */
  openAiKeySet: boolean;
  /** This server sends texts: `EZT_SEND_GROUP` set (ENVIRONMENT.md) - the Texts card says so when not (B32). */
  textsSending: boolean;
}

const NO_CALLING: CallingContext = { autoCalls: false, callbackNumber: null, recorded: false, openAiKeySet: false, textsSending: false };


export interface AdminConfig {
  /** The bucket shown - what every per-bucket part below is (B31). */
  bucket: { key: string; name: string };
  /** Every bucket, oldest first - the picker's choices, shown with more than one. */
  buckets: { key: string; name: string }[];
  messages: ConfiguredMessage[];
  scoring: {
    awards: { code: string; label: string | null; points: number }[];
    questions: {
      /** The question's order in the flow. */
      question: number;
      /** 'q1', 'q1-a'. */
      key: string;
      /** What the screens call the question itself: 'Q3', 'Q1-a' - `core/questions.ts`. */
      short: string;
      /** What the screens call its answer: 'Next step'. */
      heading: string;
      choices: { choice: string; label: string | null; points: number }[];
    }[];
    /** Response + completion + the best answer to each question. */
    maxScore: number;
  };
  /** The flow new leads get, which is what this page describes. Null when none is active. */
  flow: { key: string; name: string } | null;
  tiers: { name: string; minScore: number; maxScore: number }[];
  /** Values the state machine reads that are not scoring or copy. */
  settings: { expiryDays: number; maxInvalidBeforeReview: number; segmentLimit: number };
  /** The longest first name on file, which drives worstCaseLength. */
  longestFirstName: string;
  /**
   * True when no name on file is longer than the word used for a lead with no
   * name ("there"), so that is what longestFirstName holds. The page words its
   * note differently then, rather than showing "there" as if it were a name.
   */
  longestNameIsFallback: boolean;
  /**
   * The bucket's own call lines (B50, B53) - the stop, the recording notice, hold,
   * busy and the voicemail, in the voice it says them in: what Seri's calls say
   * word for word, outside her own words (B31).
   */
  callLines: { voice: string; lines: CallLine[] };
  callSettings: CallSettings;
  /**
   * Seri's switch, which the Calls tab can change (Jeel, 2026-11-24) - the shown
   * bucket's (B35): which bucket, its switch as stored, whether the key she
   * needs is set, and whether it has a knowledge pack for her (B36). She takes
   * its calls only with the switch, the key and the pack, and automated calls
   * on; with her off, none of its leads is called (B54).
   */
  aiAgent: { bucket: { key: string; name: string }; on: boolean; keySet: boolean; packed: boolean };
  /**
   * The shown bucket's texts switch (B26), which the Texts tab can change (B32):
   * as stored; its EZ Texting main group's name, null until set (B21) - on is
   * refused until then, there is nobody to read; whether that group is missing on
   * the account, so the poller leaves it alone; and whether this server sends
   * texts at all (`EZT_SEND_GROUP`).
   */
  texts: { on: boolean; group: string | null; groupMissing: boolean; sending: boolean };
  /**
   * The shown bucket's calls switch (B34), which the Calls tab can change (B32),
   * as stored. Its leads are called only with it on, Seri on for it with her key
   * and its pack (`aiAgent`) - every call is hers (B54) - and automated calls on
   * (`callSettings.on`).
   */
  calls: { on: boolean };
}

const segmentsFor = (length: number): number => Math.max(1, Math.ceil(length / SEGMENT_LIMIT));

/**
 * The longest first name we hold, or the fallback when there are no leads.
 *
 * Reading it per request rather than assuming a number: the point of the page
 * is live values, and "this message is one segment" is only true against the
 * names actually on file.
 */
async function longestFirstName(): Promise<string> {
  const { rows } = await pool.query(
    `SELECT first_name FROM leads
     WHERE first_name IS NOT NULL AND first_name <> ''
     ORDER BY length(first_name) DESC, first_name
     LIMIT 1`
  );
  const longest: string = rows[0]?.first_name ?? '';
  // The fallback is what renderMessage substitutes when there is no name, so a
  // shorter longest name must not make the worst case look better than it is.
  return longest.length > NAME_FALLBACK.length ? longest : NAME_FALLBACK;
}

/** One line of a call, as the page lists it. */
const line = (key: string, name: string, when: string, body: string, press: string | null = null, words: readonly string[] = []): CallLine => ({
  key,
  name,
  when,
  body,
  press,
  words: [...words],
});

/**
 * The bucket's own lines, said on any of its calls outside Seri's own words (B50,
 * B53): stop, the recording notice, hold, busy and the voicemail.
 */
function ownLines(own: CallLines, recorded: boolean): CallLine[] {
  const lines: CallLine[] = [];
  lines.push(line('stop', 'Stop', 'Any time on the call - the number is blocked', own.optOutBody, '9', own.optOutWords));
  // Said before anyone joins - a ring, or the hold line - when calls are recorded (T15a).
  if (recorded) lines.push(line('notice', 'Recording notice', 'After a yes, before a person joins', RECORDING_NOTICE));
  lines.push(line('hold', 'Hold', 'A yes nobody took yet, while someone is on a call', own.holdBody));
  lines.push(line('hold_next', 'Next in line', 'On hold, first in line', own.holdNextBody));
  lines.push(line('hold_place', 'Place in line', 'On hold, further back', own.holdPlaceBody));
  lines.push(line('busy', 'Busy', 'A yes nobody took, and nobody coming - the call ends', own.busyBody));
  lines.push(line('voicemail', 'Voicemail', "A machine answered - left after its beep", own.voicemailBody));
  return lines;
}

/** The settings an automated call reads, as the call reads them - fallbacks included. */
async function callSettings(calling: CallingContext): Promise<CallSettings> {
  // One at a time, as the page's other reads (review M18): eleven at once took more connections than the pool has.
  const hours = await readCallHours(pool);
  const ringSeconds = await readRingSeconds(pool);
  const offerRingSeconds = await readOfferRingSeconds(pool);
  const holdMaxSeconds = await readHoldMaxSeconds(pool);
  const callsPerPerson = await readCallsPerPerson(pool);
  return {
    on: calling.autoCalls,
    startMinute: hours.startMinute,
    endMinute: hours.endMinute,
    timeZone: hours.timeZone,
    days: WEEKDAYS.filter((d) => hours.days.has(d)),
    waitMinutes: hours.waitMinutes,
    ringSeconds,
    offerRingSeconds,
    holdMaxMinutes: holdMaxSeconds / 60,
    callsPerPerson,
    callbackNumber: calling.callbackNumber,
  };
}

/**
 * `calling` is what only the api knows - whether automated calls are on, the
 * calling number, whether calls are recorded. Without it: off, no number, not
 * recorded.
 *
 * `bucketKey`: the bucket to show (B31) - the first, oldest, when not given. The
 * route has checked it is one (`parseBucket`); one that is not throws.
 */
export async function getAdminConfig(calling: CallingContext = NO_CALLING, bucketKey?: string): Promise<AdminConfig> {
  // One read at a time: eleven at once, with the call settings', took more than the pool's ten connections on a page
  // polled every 5 seconds (review M18, 2026-11-22). Each is quick.
  const settingsRows = await pool.query(`SELECT key, value FROM settings`);
  const buckets = (await pool.query<{ id: number; key: string; name: string }>(`SELECT id, key, name FROM buckets ORDER BY id`)).rows;
  const shown = bucketKey === undefined ? buckets[0] : buckets.find((b) => b.key === bucketKey);
  if (!shown) {
    throw new Error(bucketKey === undefined ? 'No bucket: the database has not run migration 026' : `No bucket "${bucketKey}"`);
  }
  // The shown bucket's flow (B08).
  const bucketId = shown.id;
  const activeFlow = await pool.query(`SELECT id, key, name FROM flows WHERE is_active AND bucket_id = $1`, [bucketId]);
  const tierRows = await pool.query(`SELECT name, min_score, max_score FROM tiers ORDER BY sort_order`);
  const name = await longestFirstName();
  // Its call lines - the stop, the voicemail, the link (B50), hold, busy and the voice (B53) - are the bucket's.
  const bucketLines = await loadBucketLines(pool, bucketId);
  const call = await callSettings(calling);
  // Its switches (B26, B34, B35) and its main group (B21) - its id and name set together, missing only when held (041's checks).
  const seri = (
    await pool.query<{
      key: string;
      name: string;
      on: boolean;
      packed: boolean;
      texts_on: boolean;
      calls_on: boolean;
      group_name: string | null;
      group_missing: boolean;
    }>(
      `SELECT key, name, ai_agent_on AS on, knowledge_key IS NOT NULL AS packed, texts_on, calls_on,
              ezt_group_name AS group_name, ezt_group_missing_since IS NOT NULL AS group_missing
       FROM buckets WHERE id = $1`,
      [bucketId]
    )
  ).rows[0];

  const settings = new Map<string, string>(settingsRows.rows.map((r) => [r.key, r.value]));
  // The page describes the flow the bucket's new leads get - docs/FLOWS.md.
  const flowRow = activeFlow.rows[0] ?? null;
  const flow = flowRow ? await loadFlow(pool, flowRow.id) : null;

  const message = (key: string, title: string, when: string, body: string): ConfiguredMessage => {
    const personalised = body.includes('{first_name}');
    const worstCaseLength = personalised ? body.replace(/\{first_name\}/g, name).length : body.length;
    return {
      key,
      name: title,
      when,
      body,
      length: body.length,
      worstCaseLength,
      segments: segmentsFor(worstCaseLength),
      costsExtraSegment: worstCaseLength > SEGMENT_LIMIT,
      personalised,
    };
  };

  // Every text a lead can receive, as it is sent, in the order they meet them:
  // the first question, then for each choice its reply joined to whatever
  // question follows, then the unclear replies, and the two outside the flow.
  const messages: ConfiguredMessage[] = [];
  if (flow) {
    const questions = [...flow.questions].sort((a, b) => a.position - b.position);
    const q = (id: number | null) => questions.find((x) => x.id === id);
    const short = questionShort;

    const first = questions[0];
    // "Question 1": from the question's own name, not its position - positions go in tens.
    if (first) messages.push(message(first.key, short(first).replace(/^Q(?=\d)/, 'Question '), 'The opener', first.body));

    for (const question of questions) {
      for (const choice of question.choices) {
        const next = q(choice.nextQuestionId);
        const body = [choice.reply, next?.body].filter(Boolean).join(' ');
        if (!body) continue;
        messages.push(
          message(
            `${question.key}_${choice.choice}`,
            `After ${short(question)} · ${choice.label}`,
            next ? `Then ${short(next)}` : 'Ends the questions',
            body
          )
        );
      }
    }
    for (const question of questions) {
      messages.push(
        message(`clarify_${question.key}`, `Unclear · ${short(question)}`, 'A reply that is not one of the choices', question.clarifyBody)
      );
    }
    messages.push(message('review', 'Review', 'Second unclear reply', flow.reviewBody));
  }
  // The bucket's (B33).
  const missedCall: string | null =
    (await pool.query(`SELECT missed_call_text FROM buckets WHERE id = $1`, [bucketId])).rows[0]?.missed_call_text ?? null;
  if (missedCall) {
    messages.push(message('missed_call', 'Missed call', 'A call to us nobody answered', missedCall));
  }
  // A text too, so it is counted here with the others - T24, T14: the bucket's
  // (B50), texted by Seri on a yes to the link.
  if (bucketLines) {
    messages.push(message('call_link', 'Call · link', 'A yes to the link, on the automated call', bucketLines.linkText));
  }

  const awards = flow
    ? [
        { code: 'responded', label: 'Responded at all', points: flow.respondedPoints },
        { code: 'completed', label: 'Completed the questions', points: flow.completedPoints },
      ]
    : [];

  const questions = flow
    ? [...flow.questions]
        .sort((a, b) => a.position - b.position)
        .map((question) => ({
          question: question.position,
          key: question.key,
          short: questionShort(question),
          heading: question.heading,
          choices: question.choices.map((c) => ({ choice: c.choice, label: c.label, points: c.points })),
        }))
    : [];

  // What a lead who answers everything as well as possible can reach: the
  // awards plus the best answer to each question. A flow with a branch cannot
  // reach every question in one conversation, so this is an upper bound; for
  // the antibiotics flow it is exact, since the branch's choices earn nothing.
  const bestPerQuestion = questions.reduce(
    (total, question) => total + Math.max(0, ...question.choices.map((c) => c.points)),
    0
  );
  const maxScore = awards.reduce((total, a) => total + a.points, 0) + bestPerQuestion;

  const number = (key: string, fallback: number): number => {
    const parsed = Number(settings.get(key));
    return Number.isFinite(parsed) ? parsed : fallback;
  };

  return {
    bucket: { key: shown.key, name: shown.name },
    buckets: buckets.map((b) => ({ key: b.key, name: b.name })),
    messages,
    scoring: { awards, questions, maxScore },
    flow: flowRow ? { key: flowRow.key, name: flowRow.name } : null,
    tiers: tierRows.rows.map((r) => ({
      name: r.name,
      minScore: r.min_score,
      maxScore: r.max_score,
    })),
    settings: {
      expiryDays: expiryDays(settings.get('expiry_days')),
      maxInvalidBeforeReview: number('max_invalid_before_review', 1),
      segmentLimit: SEGMENT_LIMIT,
    },
    longestFirstName: name,
    longestNameIsFallback: name === NAME_FALLBACK,
    callLines: bucketLines ? { voice: bucketLines.voice, lines: ownLines(bucketLines, calling.recorded) } : { voice: '', lines: [] },
    callSettings: call,
    aiAgent: {
      bucket: { key: seri.key, name: seri.name },
      on: seri.on,
      keySet: calling.openAiKeySet,
      packed: seri.packed,
    },
    texts: { on: seri.texts_on, group: seri.group_name, groupMissing: seri.group_missing, sending: calling.textsSending },
    calls: { on: seri.calls_on },
  };
}
