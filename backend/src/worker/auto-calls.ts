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
 *
 * **Call lists** (C11, CALL-LISTS.md "When list calls go"):
 *
 * - Beside step 1, every look whatever the hour or the room, the lists are
 *   tidied (`tidyLists`): list calls left unsettled settled, customers no longer
 *   due stopped, lists with nobody left done - so a list never waits for ever.
 * - The room of step 3 no longer depends on Seri: her stops - every bucket's
 *   calls off, nobody to answer - keep her leads out, and the room goes to the
 *   lists. Her leads come first (Jeel, 2026-12-14).
 * - After step 4, unless it ended on a call not placed or unconfirmed, while a
 *   list is calling, list calls are on on this server, and Twilio has not just
 *   refused a list call (`listRefused`): the room left (`listRoom`), at most
 *   `auto_call_calls_per_person` a look, goes to the list customers due
 *   (`listCustomersToCall`), each placed in turn (`placeList`, C12), the loop
 *   ending as step 4's does. The cap keeps a look short, and a free person's
 *   room from filling with list calls at once.
 */

import type { SeriHold, SeriReadiness } from '../ai/health';
import { callsToPlace, insideCallHours, listRoom, type CallHours, type DialRoom, type DueCall } from '../core/auto-dial';
import type { DueListCustomer, ListTidy } from '../db/list-dial';
import type { ListPlaceResult, PlaceAutoCallResult } from './place-auto-call';

/** What one look reads and does - the database and Twilio, replaced in tests. */
export interface DialDeps {
  closeUnplacedCalls: () => Promise<number>;
  autoCallsSince: () => Promise<Date>;
  readCallHours: () => Promise<CallHours>;
  /** Room for calls; `seriOn`, a bucket with its calls on and a pack can be answered (B53, B58). */
  dialRoom: (opts: { seriOn: boolean }) => Promise<DialRoom>;
  /** Each due call with the conversation it is for (B15) - none in a bucket `held` back for Seri (B41). */
  leadsToCall: (opts: { now: Date; since: Date; waitMinutes: number; limit: number; seriOn: boolean; held: number[] }) => Promise<DueCall[]>;
  /** The lead's call as it stands just before it is placed, or null once it is no longer due. */
  stillDue: (opts: { leadId: number; now: Date; since: Date; waitMinutes: number; seriOn: boolean; held: number[] }) => Promise<DueCall | null>;
  /** Placed - refused under the lead's lock unless Seri takes it: reachable (`seriOn`, B53), its bucket's calls on with a pack (B34, B58). */
  placeAutoCall: (call: DueCall & { seriOn: boolean }) => Promise<PlaceAutoCallResult>;
  withDialLock: <T>(look: () => Promise<T>) => Promise<T | null>;
  /**
   * Seri takes calls in some bucket - its calls on with a pack - with her key
   * (`readSeriCallsAnywhere`, B58); no OpenAI asked. Absent: off. On, such a
   * bucket can be called (B53, B54); each bucket's own switch is read with its
   * leads.
   */
  seriOn?: () => Promise<boolean>;
  /**
   * Seri takes calls for some bucket - a pack - with her key, whatever any calls
   * switch (`readSeriTakesAnywhere`, F48); no OpenAI asked. Her next-day calls need
   * only this and someone free: they called us, so it is no call to a bucket's
   * leads. Absent: off - no next-day call is placed.
   */
  seriTakes?: () => Promise<boolean>;
  /**
   * Which buckets whose calls go to Seri are held back - OpenAI down, or the
   * bucket's calls of hers falling back (A17, per bucket since B41). Absent: she
   * is never asked about - no bucket is held back.
   */
  seriReady?: () => Promise<SeriReadiness>;
  /** The lists' tidying, every look whatever the hour (`tidyLists`, C11). Absent: nothing of the lists here. */
  tidyLists?: () => Promise<ListTidy>;
  /** The list customers due, up to `limit`, with the look's test numbers (C10) - and the list calls stuck open. */
  listCustomersToCall?: (limit: number) => Promise<{ due: DueListCustomer[]; stuck: number }>;
  /** A list customer's call placed, asked again under their lock first (C12). Absent: no list call is placed. */
  placeList?: (customer: DueListCustomer) => Promise<ListPlaceResult>;
  /** Seri's next-day calls due now, up to `limit`, oldest first, none in a bucket `held` back (F25), whatever its calls switch (F48). Absent: none is placed. */
  callBacksDue?: (limit: number, now: Date, held: readonly number[]) => Promise<{ callId: number }[]>;
  /** One placed, asked again under the person's lock first (F26); `seriOn` here is `seriTakes` (F48). */
  placeCallBack?: (due: { callId: number; seriOn: boolean; held: readonly number[] }) => Promise<{ kind: PlaceAutoCallResult['kind'] }>;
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
   * calls switched off (B34), nobody to answer in those on - Seri off (B53,
   * B54). Seri's health no longer stops every call: it holds back her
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
  /** List calls left unsettled, settled this look (C11). */
  listSettled: number;
  /** List customers stopped: the number now DNC or a lead's, or out of tries. */
  listStopped: number;
  /** Lists done this look - nobody left to call. */
  listsDone: number;
  /** The room left for list calls, after the leads, capped. */
  listRoom: number;
  /** List customers due, up to that room. */
  listDue: number;
  /** List calls placed. */
  listPlaced: number;
  /** List calls open past the left-open sweep's wait, each holding its customer (C10). */
  listStuck: number;
  /** Seri's next-day calls due this look (F26), up to the room. */
  callBacksDue: number;
  /** Of them, placed - before any lead's first call. */
  callBacksPlaced: number;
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
    listSettled: 0,
    listStopped: 0,
    listsDone: 0,
    listRoom: 0,
    listDue: 0,
    listPlaced: 0,
    listStuck: 0,
    callBacksDue: 0,
    callBacksPlaced: 0,
  };
  look.closed = await deps.closeUnplacedCalls();
  // The lists tidied every look, whatever the hour or the room (C11): a list must
  // never wait for ever on a customer nobody will call.
  if (deps.tidyLists) {
    const tidy = await deps.tidyLists();
    look.listSettled = tidy.settled;
    look.listStopped = tidy.stopped;
    look.listsDone = tidy.done;
  }
  // When automated calls were last switched on - written by the worker at
  // each switch-on (`recordAutoCallsSwitch`), and here if it is missing - so
  // leads that arrived after it are called before those already waiting then.
  const since = await deps.autoCallsSince();
  const hours = await deps.readCallHours();
  look.inside = insideCallHours(now, hours);
  if (!look.inside) return look;

  const dialled = await deps.withDialLock(async () => {
    // Whether Seri takes calls anywhere - some bucket's calls on with a pack, her key - read once a look (B53, B58).
    const seriOn = deps.seriOn ? await deps.seriOn() : false;
    // Whether she takes calls for any bucket, its calls switch aside - a pack, her key: her next-day calls' question (F48).
    const seriTakes = deps.seriTakes ? await deps.seriTakes() : false;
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
    // The robot's room, whoever's calls (C11); Seri's leads take it only when she can call.
    const total = callsToPlace(room);
    look.room = room.callable ? total : 0;
    // Her next-day calls take it whenever she takes calls at all, whatever any calls switch (F48): they called us,
    // and the call is to put them through to an agent - someone free, which `total` already asks.
    const backRoom = seriTakes && deps.callBacksDue && deps.placeCallBack ? total : 0;
    if (total === 0) return;
    let ended = false;
    if (look.room > 0 || backRoom > 0) {
      // Asked only with room to place her calls: OpenAI is not checked to place none.
      if (deps.seriReady) {
        const seri = await deps.seriReady();
        look.seriAsked = true;
        look.held = seri.held;
        look.aiError = seri.err;
      }
      // The buckets held back for her are left out; every other bucket's calls go on (B41).
      const held = look.held.map((h) => h.bucketId);
      // Her next-day calls first (F26), before new leads' first calls, in the same room - which,
      // with nobody free, is none: a day with nobody leaves them due.
      if (backRoom > 0 && deps.callBacksDue && deps.placeCallBack) {
        const backs = await deps.callBacksDue(backRoom, now, held);
        look.callBacksDue = backs.length;
        for (const due of backs) {
          const result = await deps.placeCallBack({ callId: due.callId, seriOn: seriTakes, held });
          if (result.kind === 'placed') look.callBacksPlaced += 1;
          if (result.kind === 'notPlaced' || result.kind === 'unconfirmed') {
            ended = true;
            break;
          }
        }
      }
      const leadRoom = look.room - look.callBacksPlaced;
      const leads = ended || leadRoom <= 0 ? [] : await deps.leadsToCall({ now, since, waitMinutes: hours.waitMinutes, limit: leadRoom, seriOn, held });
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
        if (result.kind === 'notPlaced' || result.kind === 'unconfirmed') {
          ended = true;
          break;
        }
      }
    }

    // The list customers, with the room the leads left (C11). Not after a call
    // not placed or unconfirmed - the next would go the same way.
    if (ended || !deps.listCustomersToCall || !deps.placeList || !room.listsCalling || room.listRefused) return;
    look.listRoom = Math.min(listRoom(total, look.placed + look.callBacksPlaced), room.perPerson);
    if (look.listRoom === 0) return;
    const { due: customers, stuck } = await deps.listCustomersToCall(look.listRoom);
    look.listDue = customers.length;
    look.listStuck = stuck;
    for (const customer of customers) {
      const result = await deps.placeList(customer);
      if (result.kind === 'placed') look.listPlaced += 1;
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

/** Whether a look is worth a log line: something was closed, due, settled, stopped or done, or another worker held the lock. */
export function worthLogging(look: DialLook): boolean {
  return (
    look.closed > 0 ||
    look.due > 0 ||
    look.callBacksDue > 0 ||
    look.locked ||
    look.listSettled > 0 ||
    look.listStopped > 0 ||
    look.listsDone > 0 ||
    look.listDue > 0
  );
}
