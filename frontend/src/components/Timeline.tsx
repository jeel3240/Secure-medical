import type { TimelineEntry, TimelineKind } from '../api/workspace';
import { outcomeLabel } from '../api/workspace';
import { CALL_RESULT_WORDS } from '../lib/call-results';
import { dayLabel, formatDay, formatTime, isSameDay } from '../lib/format';
import { CallAnswers } from './CallAnswers';
import { SeriConversation } from './SeriConversation';
import { CallTranscript } from './CallTranscript';
import { PAY_PER_CALL_SOURCE } from '../lib/source';

/**
 * The lead's history: one ordered list built from messages, calls, notes,
 * callbacks, dispositions and the system events the backend derives.
 *
 * The full-width Lead Timeline page's list. It takes entries rather than
 * fetching, as the page polls and adds a sidebar. Phase 3 task 18. The
 * workspace's centre column has its own, `Conversation.tsx`, which shares the
 * words for a call and a system event from here (`callText`, `systemText`).
 *
 * DESIGN-PROMPT.md 3, "Timeline"; AGENT-WORKSPACE.md, "The timeline".
 *
 * **Oldest first, newest at the bottom,** as the brief asks, so the list reads
 * like a conversation. The page does not scroll itself, so it does not jump
 * under someone reading from the top. (An `autoScroll` for the workspace went
 * unused once the workspace had its own list - removed, review Q7, 2026-11-23.)
 */

const LABEL: Record<TimelineKind, string> = {
  system: 'SYS',
  sms: 'SMS',
  inbound: 'IN',
  agent_sms: 'AGENT',
  call: 'CALL',
  note: 'NOTE',
  callback: 'CB',
  disposition: 'DISP',
  activity: 'LOG',
};

/** `34s`, `2:14` - how a call length reads in a list. */
function duration(seconds: unknown): string {
  const n = typeof seconds === 'number' ? seconds : 0;
  if (n < 60) return `${n}s`;
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}

/**
 * A call in words - shared with the workspace conversation. Only an answered
 * call has a length worth showing; "no answer · 0s" said nothing. A call with
 * no outcome yet is still going, or Twilio has not reported back.
 */
const CALL_OUTCOME: Record<string, string> = {
  // A machine picked up, not the lead - Twilio's detection, TWILIO.md "Voicemail".
  voicemail: 'voicemail',
  no_answer: 'no answer',
  busy: 'busy',
  failed: 'failed',
  canceled: 'cancelled',
};


/**
 * The robot's call by how its script ended (`lib/call-results.ts`, shared with
 * Admin > Leads), or null while it has no result - then it reads as T5 had it.
 */
function robotCallText(detail: Record<string, unknown>, author: string | null): string | null {
  const result = detail.scriptResult;
  if (typeof result !== 'string') return null;
  if (result === 'transferred') return `Automated call · said yes · ${author ?? 'an agent'} took it · ${duration(detail.durationSec)}`;
  // Never picked up: Twilio's words for why, as for any call we place.
  if (result === 'unanswered') {
    const why = typeof detail.outcome === 'string' && detail.outcome !== 'voicemail' ? CALL_OUTCOME[detail.outcome] : null;
    return `Automated call · ${why ?? 'no answer'}`;
  }
  return `Automated call · ${CALL_RESULT_WORDS[result] ?? result.replace(/_/g, ' ')}`;
}

/**
 * `author` is the agent on the call: theirs, the one it rang, or - on the
 * robot's call - who took its transfer, named in the line itself.
 */
export function callText(detail: Record<string, unknown>, author: string | null = null): string {
  const { outcome } = detail;
  // A robot call names its bucket once the person has been in more than one -
  // the server sends `bucket` only then, as on the markers (TIMELINE.md, B16).
  if (detail.direction === 'automated' && typeof detail.bucket === 'string' && detail.bucket) {
    return `${callText({ ...detail, bucket: null }, author)} · ${detail.bucket}`;
  }
  // A lead calling us. Missed says it all; an answered one has a length.
  if (detail.direction === 'inbound') {
    if (typeof outcome !== 'string') return 'Incoming call · ringing';
    if (outcome === 'missed') return 'Missed call · told we will call back';
    if (outcome === 'answered') return `Incoming call · answered · ${duration(detail.durationSec)}`;
    return `Incoming call · ${CALL_OUTCOME[outcome] ?? outcome.replace(/_/g, ' ')}`;
  }
  // The robot's call says how its script ended (T21); until it has, and for an
  // agent's call, the call itself in words (T5).
  if (detail.direction === 'automated') {
    const robot = robotCallText(detail, author);
    if (robot) return robot;
  }
  const what = detail.direction === 'automated' ? 'Automated call' : 'Outbound call';
  if (typeof outcome !== 'string') return `${what} · in progress`;
  if (outcome === 'answered') return `${what} · answered · ${duration(detail.durationSec)}`;
  return `${what} · ${CALL_OUTCOME[outcome] ?? outcome.replace(/_/g, ' ')}`;
}

const CALL_REFUSAL: Record<string, string> = {
  not_holder: 'the lead was not picked up',
  blocked: 'the number is on the do-not-call list',
  not_found: 'the lead could not be found',
};

/** `40 min`, `2 h 5 min` - how long a lead was held. */
function heldFor(sinceIso: unknown, untilIso: string): string | null {
  if (typeof sinceIso !== 'string') return null;
  const minutes = Math.round((Date.parse(untilIso) - Date.parse(sinceIso)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  if (minutes < 1) return 'under a minute';
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * An activity-log entry in words - AUDIT.md. These are the actions that leave
 * no row of their own: who held the lead and for how long, a callback that was
 * moved, a text or a call that was refused. `at` is when it happened, which a
 * release needs to say how long the lead had been held.
 */
export function activityText(detail: Record<string, unknown>, at: string): string {
  const subject = typeof detail.subject === 'string' ? detail.subject : null;
  const when = (iso: unknown) => {
    const date = typeof iso === 'string' ? new Date(iso) : null;
    return date ? `${formatDay(date)} ${formatTime(date)}` : 'an unknown time';
  };

  switch (detail.action) {
    case 'lead.picked_up':
      return 'Picked up the lead';
    case 'lead.released': {
      const held = heldFor(detail.heldSince, at);
      const how = detail.forced
        ? `Released the lead from ${subject ?? 'another agent'}`
        : detail.because === 'outcome'
          ? 'Lead released - outcome saved'
          : 'Put the lead back in the queue';
      return held ? `${how} · held ${held}` : how;
    }
    case 'callback.taken':
      return `Took the callback Seri booked for ${when(detail.scheduledAt)}`;
    case 'callback.rescheduled':
      return `Callback moved from ${when(detail.from)} to ${when(detail.to)}`;
    case 'callback.reopened':
      return 'Callback reopened - it had been marked done';
    case 'sms.blocked':
      return 'Text not sent - the number is on the do-not-call list';
    case 'call.refused':
      return `Call not placed - ${CALL_REFUSAL[String(detail.reason)] ?? 'it was refused'}`;
    default:
      return String(detail.action ?? 'Activity');
  }
}

/**
 * How the questions stood when the score was earned. A lead who asked only for
 * offers, or to hear from a rep, has a `completed` conversation too - and
 * "completed" alone would read as the questions answered.
 */
function scoredAs(detail: Record<string, unknown>): string {
  if (detail.endOutcome === 'offers') return 'offers only';
  if (detail.endOutcome === 'wants_contact') return 'wants a call';
  if (detail.endOutcome === 'declined') return 'not interested';
  return String(detail.status);
}

/**
 * What came of an arrival other than new questions (B12; `bucket_arrivals`).
 * `started` needs no word: the questions that follow say it.
 */
function arrivalNote(detail: Record<string, unknown>): string | null {
  switch (detail.result) {
    case 'held':
      return detail.activeIn ? `held - active in ${detail.activeIn}` : 'held';
    case 'blocked':
      return 'number blocked';
    case 'wrong_number':
      return 'closed as wrong number';
    case 'mid_flow':
      return 'already answering';
    default:
      return null;
  }
}

/**
 * The words for a system event - shared with the workspace conversation. A
 * marker names its bucket once the person has been in more than one: the
 * server sends `bucket` only then (TIMELINE.md, "System events").
 */
export function systemText(detail: Record<string, unknown>): string {
  const inBucket = detail.bucket && detail.event !== 'arrived' ? ` · ${detail.bucket}` : '';
  switch (detail.event) {
    case 'arrived':
      // A stranger who rang a pay-per-call number (E05): called in, not added to a group.
      if (detail.source === PAY_PER_CALL_SOURCE) return [`Called in · pay per call · ${detail.bucket}`, arrivalNote(detail)].filter(Boolean).join(' · ');
      return [`Arrived in ${detail.bucket}`, detail.source, arrivalNote(detail)].filter(Boolean).join(' · ');
    case 'lead_received':
      return `Lead received${detail.source ? ` from ${detail.source}` : ''}`;
    case 'scored':
      return `Scored ${detail.score} · ${detail.tier ?? 'no tier'} · ${scoredAs(detail)}${inBucket}`;
    case 'agent_took_over':
      // Worth spelling out: this is why the automated questions stopped.
      return `Agent took over - automated questions stopped${inBucket}`;
    case 'phone_took_over':
      // The lead answered the robot's call, or rang us (STATE-MACHINE.md 2d).
      return `Phone call - automated questions stopped${inBucket}`;
    case 'conversation_expired':
      return `Conversation expired${inBucket}`;
    default:
      return String(detail.event ?? 'System event');
  }
}

function entryText(entry: TimelineEntry): string {
  const d = entry.detail;

  switch (entry.kind) {
    case 'system':
      return systemText(d);
    case 'call':
      return callText(d, entry.author);
    case 'callback': {
      const at = typeof d.scheduledAt === 'string' ? new Date(d.scheduledAt) : null;
      const when = at ? `${formatDay(at)} ${formatTime(at)}` : 'unscheduled';
      // One the system booked because their call was missed has no chosen time.
      if (d.reason === 'missed_call') return d.doneAt ? 'Missed call returned' : 'Callback added · missed call';
      // Seri's, at a time the lead picked, with her line for whoever calls (A15).
      if (d.reason === 'ai_booked') {
        const note = typeof d.note === 'string' && d.note ? ` · ${d.note}` : '';
        return d.doneAt ? `Callback completed (was ${when})` : `Callback booked by Seri for ${when}${note}`;
      }
      return d.doneAt ? `Callback completed (was ${when})` : `Callback scheduled for ${when}`;
    }
    case 'disposition':
      // "Closed · Sold" - why, when it was asked (B04).
      return `Disposition: ${outcomeLabel(String(d.value), d.reason)}`;
    case 'activity':
      return activityText(d, entry.at);
    default:
      return typeof d.body === 'string' ? d.body : '';
  }
}

export function Timeline({
  entries,
  emptyText = 'Nothing has happened on this lead yet.',
}: {
  entries: TimelineEntry[];
  emptyText?: string;
}) {
  if (entries.length === 0) {
    return <p className="timeline__empty">{emptyText}</p>;
  }

  let lastDay: Date | null = null;
  const now = new Date();

  return (
    <ol className="timeline">
      {entries.map((entry, index) => {
        const at = new Date(entry.at);
        // Day separators, so a lead worked over a week does not read as one
        // long afternoon - named as the conversation names them (W1).
        const newDay = !lastDay || !isSameDay(lastDay, at);
        lastDay = at;

        // Ours or an agent's own: a text EZ Texting refused is kept, marked
        // failed (db/failed-sends.ts), and must not read as sent.
        const failed =
          (entry.kind === 'sms' || entry.kind === 'agent_sms') && entry.detail.deliveryStatus === 'failed';
        // The robot's call names who took it in its own line (T21).
        const robotCall = entry.kind === 'call' && entry.detail.direction === 'automated';
        const byline = robotCall ? null : entry.author;

        return (
          <li key={`${entry.kind}-${entry.at}-${index}`}>
            {newDay && <div className="timeline__day">{dayLabel(at, now)}</div>}

            <div className={`timeline__entry timeline__entry--${entry.kind}`}>
              <span className="timeline__kind">{LABEL[entry.kind]}</span>

              <div className="timeline__body">
                <p className="timeline__text">{entryText(entry)}</p>
                <p className="timeline__meta">
                  {byline && <span className="timeline__author">{byline}</span>}
                  {failed && <span className="timeline__failed">Delivery failed</span>}
                </p>
                {entry.kind === 'call' && <CallAnswers detail={entry.detail} />}
                {entry.kind === 'call' && <SeriConversation detail={entry.detail} />}
                {entry.kind === 'call' && <CallTranscript detail={entry.detail} agentName={entry.author} />}
              </div>

              <time className="timeline__time tabular" dateTime={entry.at}>
                {formatTime(at)}
              </time>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
