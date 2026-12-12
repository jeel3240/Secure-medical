/**
 * The dashboard's rules that are not SQL - docs/DASHBOARD.md.
 *
 * Pure: how the leaderboard is ordered, and how Seri's calls are grouped into
 * the few rows the dashboard shows. The counts themselves are db/dashboard.ts.
 */

import type { CallResult } from './call-script';

/** One person's numbers on the leaderboard, for the period asked. */
export interface AgentNumbers {
  agentId: number;
  name: string;
  /** Leads they closed as sold - leads, not presses, as Overview counts them. */
  sold: number;
  /** Different leads they spoke to on a call: one they placed, took, or took over from Seri. */
  talkedTo: number;
  /** Calls they placed from the browser, answered or not. */
  callsMade: number;
}

/** Sold out of talked to - 0 when they spoke to nobody, never a division by zero. */
export function soldRate(agent: Pick<AgentNumbers, 'sold' | 'talkedTo'>): number {
  return agent.talkedTo > 0 ? agent.sold / agent.talkedTo : 0;
}

/**
 * Best first: the most sold; at the same number sold, the better rate - two
 * sales from six people beats two from ten (Jeel, 2026-12-12: "doing better" is
 * fair only next to how many they spoke to); then the most talked to; then by
 * name, so the order never shuffles between two refreshes.
 */
export function rankAgents<T extends AgentNumbers>(agents: readonly T[]): T[] {
  return [...agents].sort(
    (a, b) =>
      b.sold - a.sold ||
      soldRate(b) - soldRate(a) ||
      b.talkedTo - a.talkedTo ||
      a.name.localeCompare(b.name)
  );
}

/** The rows of Seri's card: how a call that reached nobody ended, and what happened on one a person answered. */
export type SeriGroup =
  | 'voicemail'
  | 'noAnswer'
  | 'transferred'
  | 'transferMissed'
  | 'callbackBooked'
  | 'linkSent'
  | 'notInterested'
  | 'hungUp';

/**
 * Where each way an automated call ends is shown. Every `CallResult` is named -
 * the compiler refuses a new one until it is placed here, so a call can never
 * drop out of the count unnoticed. `not_placed` is not a result: such a call
 * never reached the lead, and no screen shows it (`AUTO-CALLS.md`).
 *
 * - **Not interested** takes an opt-out too: both said no; the opt-out also
 *   blocked the number, which the lead's timeline shows.
 * - **Hung up** takes `no_response`: the lead picked up and said nothing she
 *   could act on - for the team, the same as hanging up.
 */
export const SERI_GROUP_OF: Readonly<Record<CallResult, SeriGroup>> = {
  voicemail_left: 'voicemail',
  unanswered: 'noAnswer',
  transferred: 'transferred',
  transfer_missed: 'transferMissed',
  callback_booked: 'callbackBooked',
  link_sent: 'linkSent',
  not_interested: 'notInterested',
  opted_out: 'notInterested',
  hung_up: 'hungUp',
  no_response: 'hungUp',
};

/** Seri's calls in the period, as the dashboard shows them. */
export interface SeriSummary {
  /** Calls that ended, every way but `not_placed`. A call still going counts once it ends. */
  made: number;
  /** Someone picked up: every call but a voicemail and no answer. */
  answered: number;
  voicemail: number;
  noAnswer: number;
  /** What happened when someone answered; adds up to `answered`. */
  outcomes: Record<Exclude<SeriGroup, 'voicemail' | 'noAnswer'>, number>;
}

/**
 * Seri's card from how many calls ended each way (`calls.script_result`). A
 * result it does not know - `not_placed`, or one a later migration adds before
 * this file is told - is left out rather than guessed at.
 */
export function seriSummary(byResult: Readonly<Record<string, number>>): SeriSummary {
  const n: Record<SeriGroup, number> = {
    voicemail: 0,
    noAnswer: 0,
    transferred: 0,
    transferMissed: 0,
    callbackBooked: 0,
    linkSent: 0,
    notInterested: 0,
    hungUp: 0,
  };
  let made = 0;
  for (const [result, count] of Object.entries(byResult)) {
    if (!Object.prototype.hasOwnProperty.call(SERI_GROUP_OF, result)) continue;
    n[SERI_GROUP_OF[result as CallResult]] += count;
    made += count;
  }
  return {
    made,
    answered: made - n.voicemail - n.noAnswer,
    voicemail: n.voicemail,
    noAnswer: n.noAnswer,
    outcomes: {
      transferred: n.transferred,
      transferMissed: n.transferMissed,
      callbackBooked: n.callbackBooked,
      linkSent: n.linkSent,
      notInterested: n.notInterested,
      hungUp: n.hungUp,
    },
  };
}
