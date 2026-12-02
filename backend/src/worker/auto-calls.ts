/**
 * The robot placing its calls by itself - T20, docs/AUTO-CALLS.md "When a lead
 * is called" and "Traffic". One look on each of the worker's ticks (every 30
 * seconds), while automated calls are on and calling is set up:
 *
 * 1. The robot's calls that never reached Twilio are closed
 *    (`closeUnplacedCalls`) - whatever the hour.
 * 2. Outside the calling hours, nothing more.
 * 3. The room: five calls for each person free to take a "yes" (T29), less
 *    the robot's calls still going with nobody on them; none while a lead
 *    waits on hold (`callsToPlace`).
 * 4. The leads due, up to the room (`leadsToCall`) - new leads first, then
 *    those already waiting at the switch-on, oldest first - each asked again
 *    just before its call (`stillDue`) - the calls go out one after another,
 *    and meanwhile a lead may reply or be picked up - and placed as from T12
 *    (`placeAutoCall`). Twilio refusing one for our account's reasons, or not
 *    answering, ends the look there: the next call would go the same way
 *    (and the robot then pauses - `dialRoom`, `refused`).
 *
 * Between them, with room to place calls: is Seri ready (`seriReady`, A17,
 * `ai/health.ts`), for each bucket whose calls go to her? OpenAI not answering -
 * every such bucket - or a bucket's last three calls of hers all falling back -
 * that bucket - and none of its leads is called this look (B41): a lead's one
 * call is never spent on a broken Seri. The other buckets' calls go on.
 *
 * Steps 3 and 4 hold the dial lock (`withDialLock`): a second worker looks
 * nothing up while one is dialling.
 */

import type { SeriHold, SeriReadiness } from '../ai/health';
import { callsToPlace, insideCallHours, type CallHours, type DialRoom, type DueCall } from '../core/auto-dial';
import type { PlaceAutoCallResult } from './place-auto-call';

/** What one look reads and does - the database and Twilio, replaced in tests. */
export interface DialDeps {
  closeUnplacedCalls: () => Promise<number>;
  autoCallsSince: () => Promise<Date>;
  readCallHours: () => Promise<CallHours>;
  /** Room for calls; `seriOn`, a bucket with no script and her switched on for it can be answered (B53, B35). */
  dialRoom: (opts: { seriOn: boolean }) => Promise<DialRoom>;
  /** Each due call with the conversation it is for (B15) - none in a bucket `held` back for Seri (B41). */
  leadsToCall: (opts: { now: Date; since: Date; waitMinutes: number; limit: number; seriOn: boolean; held: number[] }) => Promise<DueCall[]>;
  /** The lead's call as it stands just before it is placed, or null once it is no longer due. */
  stillDue: (opts: { leadId: number; now: Date; since: Date; waitMinutes: number; seriOn: boolean; held: number[] }) => Promise<DueCall | null>;
  /** Placed - refused under the lead's lock with no script unless Seri takes it: reachable (`seriOn`, B53), on for its bucket (B35). */
  placeAutoCall: (call: DueCall & { seriOn: boolean }) => Promise<PlaceAutoCallResult>;
  withDialLock: <T>(look: () => Promise<T>) => Promise<T | null>;
  /**
   * Seri switched on in any bucket, with her key (`readAiAgentOnAnywhere`, B35) -
   * no OpenAI asked. Absent: off. On, a bucket with no script and her switched on
   * for it can be called by her alone (B53); each bucket's own switch is read
   * with its leads.
   */
  seriOn?: () => Promise<boolean>;
  /**
   * Which buckets whose calls go to Seri are held back - OpenAI down, or the
   * bucket's calls of hers falling back (A17, per bucket since B41). Absent: she
   * is never asked about - no bucket is held back.
   */
  seriReady?: () => Promise<SeriReadiness>;
}

/** What a look did - logged when anything happened. */
export interface DialLook {
  /** Calls that never reached Twilio, closed. */
  closed: number;
  inside: boolean;
  /** How many calls there was room for. */
  room: number;
  /**
   * Why there was none, when it was not only nobody free: a lead on hold,
   * Twilio silent, Twilio refusing our calls a short while ago, every bucket's
   * calls switched off (B34), nobody to answer in those on - no script, and
   * Seri off (B53). Seri's health no longer stops every call: it holds back her
   * buckets (`held`, B41).
   */
  stopped: 'on_hold' | 'silent' | 'refused' | 'calls_off' | 'no_caller' | null;
  /** Whether Seri was asked about this look - only with room to place calls (A17); a look that did not ask says nothing of her. */
  seriAsked: boolean;
  /** The buckets held back for Seri this look, by id, and why (B41). */
  held: SeriHold[];
  /** OpenAI's failure when it was down: its status and code (`plainError`). */
  aiError: string | null;
  /** The robot's calls Twilio has said nothing about since they were placed (`dialRoom`). */
  silent: number;
  /** Leads due, up to the room. */
  due: number;
  /** Due when looked up, no longer when their turn came - replied, picked up. */
  skipped: number;
  placed: number;
  refused: number;
  failed: number;
  /** Twilio refused it for our account's reasons - not the lead's call. */
  notPlaced: number;
  unconfirmed: number;
  /** Another worker was dialling. */
  locked: boolean;
}

export async function dialDueLeads(deps: DialDeps, now = new Date()): Promise<DialLook> {
  const look: DialLook = {
    closed: 0,
    inside: false,
    room: 0,
    stopped: null,
    silent: 0,
    due: 0,
    skipped: 0,
    placed: 0,
    refused: 0,
    failed: 0,
    notPlaced: 0,
    unconfirmed: 0,
    locked: false,
    seriAsked: false,
    held: [],
    aiError: null,
  };
  look.closed = await deps.closeUnplacedCalls();
  // When automated calls were last switched on - written by the worker at
  // each switch-on (`recordAutoCallsSwitch`), and here if it is missing - so
  // leads that arrived after it are called before those already waiting then.
  const since = await deps.autoCallsSince();
  const hours = await deps.readCallHours();
  look.inside = insideCallHours(now, hours);
  if (!look.inside) return look;

  const dialled = await deps.withDialLock(async () => {
    // Seri's switches, read once a look: on in some bucket, one with no script can be called (B53, B35).
    const seriOn = deps.seriOn ? await deps.seriOn() : false;
    const room = await deps.dialRoom({ seriOn });
    look.silent = room.silent;
    look.stopped = room.onHold
      ? 'on_hold'
      : room.silent > 0
        ? 'silent'
        : room.refused
          ? 'refused'
          : !room.callsOn
            ? 'calls_off'
            : !room.callable
              ? 'no_caller'
              : null;
    look.room = callsToPlace(room);
    if (look.room === 0) return;
    // Asked only with room to place calls: OpenAI is not checked to place none.
    if (deps.seriReady) {
      const seri = await deps.seriReady();
      look.seriAsked = true;
      look.held = seri.held;
      look.aiError = seri.err;
    }
    // The buckets held back for her are left out; every other bucket's calls go on (B41).
    const held = look.held.map((h) => h.bucketId);
    const leads = await deps.leadsToCall({ now, since, waitMinutes: hours.waitMinutes, limit: look.room, seriOn, held });
    look.due = leads.length;
    for (const { leadId } of leads) {
      // Placed for the conversation it is due for now, should that have changed.
      const due = await deps.stillDue({ leadId, now, since, waitMinutes: hours.waitMinutes, seriOn, held });
      if (!due) {
        look.skipped += 1;
        continue;
      }
      const result = await deps.placeAutoCall({ ...due, seriOn });
      look[result.kind] += 1;
      if (result.kind === 'notPlaced' || result.kind === 'unconfirmed') break;
    }
  });
  if (dialled === null) look.locked = true;
  return look;
}

/**
 * Why the robot is stopped after this look, when that has changed since the
 * last - `was` - or null when nothing changed: the worker logs each stop once
 * when it starts and once when it ends, not every half minute (T20 review).
 * Waiting on hold is the robot working as it should, not a stop.
 */
export function stopChange(was: DialLook['stopped'], look: Pick<DialLook, 'stopped'>): { now: DialLook['stopped'] } | null {
  const now = look.stopped === 'on_hold' ? null : look.stopped;
  return now === was ? null : { now };
}

/**
 * Which buckets started or stopped being held back for Seri with this look
 * (B41), against `was`, the holds the worker last logged - or null when none
 * changed: each logged once when it starts, naming the bucket and why, and once
 * when it ends. A bucket held for another reason than before has started again.
 * Seri is asked about only when there is room to place calls (A17): a look that
 * did not ask says nothing about her, so a hold stands until she is asked again,
 * rather than ending each time nobody is free.
 */
export function holdChanges(
  was: readonly SeriHold[],
  look: Pick<DialLook, 'seriAsked' | 'held'>
): { started: SeriHold[]; ended: SeriHold[] } | null {
  if (!look.seriAsked) return null;
  const before = new Map(was.map((h) => [h.bucketId, h.why]));
  const after = new Set(look.held.map((h) => h.bucketId));
  const started = look.held.filter((h) => before.get(h.bucketId) !== h.why);
  const ended = was.filter((h) => !after.has(h.bucketId));
  return started.length > 0 || ended.length > 0 ? { started, ended } : null;
}

/** Whether a look is worth a log line: something was closed, due, or another worker held the lock. */
export function worthLogging(look: DialLook): boolean {
  return look.closed > 0 || look.due > 0 || look.locked;
}
