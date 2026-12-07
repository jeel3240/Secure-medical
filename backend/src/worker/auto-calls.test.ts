/**
 * The robot placing its calls by itself - T20, AUTO-CALLS.md. The database and
 * Twilio are replaced: what is under test is the order of a look, and that it
 * never places more than there is room for.
 */
import { DEFAULT_CALL_HOURS, type DueCall } from '../core/auto-dial';
import { dialDueLeads, holdChanges, stopChange, worthLogging, type DialDeps } from './auto-calls';
import type { PlaceAutoCallResult } from './place-auto-call';

// Monday 2026-10-26, 12:00 in Arizona; and 10:00, before the hours.
const NOON = new Date('2026-10-26T19:00:00Z');
const EARLY = new Date('2026-10-26T17:00:00Z');
const SINCE = new Date('2026-10-20T00:00:00Z');

/** Lead `leadId`'s due call, for its conversation `leadId + 500`. */
const call = (leadId: number): DueCall => ({ leadId, conversationId: leadId + 500 });
const calls = (...leadIds: number[]) => leadIds.map(call);

function deps(over: Partial<DialDeps> = {}) {
  const order: string[] = [];
  const leadsToCall = jest.fn(async (opts: { limit: number }) => calls(101, 102, 103).slice(0, opts.limit));
  const placeAutoCall = jest.fn(async (due: DueCall & { seriOn: boolean }): Promise<PlaceAutoCallResult> => ({ kind: 'placed', callId: due.leadId + 1000 }));
  const d: DialDeps = {
    closeUnplacedCalls: async () => {
      order.push('close');
      return 0;
    },
    autoCallsSince: async () => {
      order.push('since');
      return SINCE;
    },
    readCallHours: async () => DEFAULT_CALL_HOURS,
    dialRoom: async () => {
      order.push('room');
      // One person free, two calls each: room for two.
      return { free: 1, perPerson: 2, underway: 0, onHold: false, silent: 0, callsOn: true, callable: true, refused: false };
    },
    leadsToCall,
    stillDue: async ({ leadId }) => call(leadId),
    placeAutoCall,
    withDialLock: async (look) => look(),
    ...over,
  };
  return { deps: d, order, leadsToCall, placeAutoCall };
}

describe('one look', () => {
  it('closes calls that never reached Twilio, notes when calls were switched on, then dials - in that order', async () => {
    const { deps: d, order } = deps();
    await dialDueLeads(d, NOON);
    expect(order).toEqual(['close', 'since', 'room']);
  });

  it('outside the calling hours: closes and notes, places nothing', async () => {
    const { deps: d, order, leadsToCall, placeAutoCall } = deps();
    const look = await dialDueLeads(d, EARLY);
    expect(look.inside).toBe(false);
    expect(order).toEqual(['close', 'since']);
    expect(leadsToCall).not.toHaveBeenCalled();
    expect(placeAutoCall).not.toHaveBeenCalled();
  });

  it('never more calls than there is room for - the leads asked for up to the room, oldest first', async () => {
    const { deps: d, leadsToCall, placeAutoCall } = deps();
    const look = await dialDueLeads(d, NOON);
    expect(leadsToCall).toHaveBeenCalledWith({ now: NOON, since: SINCE, waitMinutes: 60, limit: 2, seriOn: false, held: [] });
    expect(placeAutoCall.mock.calls.map(([due]) => due)).toEqual(calls(101, 102).map((c) => ({ ...c, seriOn: false })));
    expect(look).toMatchObject({ inside: true, room: 2, due: 2, placed: 2 });
  });

  it('each call is placed for the conversation it is due for when asked again - not the one first listed (B15)', async () => {
    const { deps: d, placeAutoCall } = deps({ stillDue: async ({ leadId }) => ({ leadId, conversationId: 900 + leadId }) });
    await dialDueLeads(d, NOON);
    expect(placeAutoCall.mock.calls.map(([due]) => due)).toEqual([
      { leadId: 101, conversationId: 1001, seriOn: false },
      { leadId: 102, conversationId: 1002, seriOn: false },
    ]);
  });

  it('no room - nobody free, or a lead on hold: no lead is even looked up', async () => {
    const open = { free: 3, perPerson: 5, underway: 0, onHold: false, silent: 0, callsOn: true, callable: true, refused: false };
    for (const [room, stopped] of [
      [{ ...open, free: 0 }, null],
      [{ ...open, underway: 15 }, null],
      [{ ...open, onHold: true }, 'on_hold'],
      [{ ...open, silent: 2 }, 'silent'],
      [{ ...open, refused: true }, 'refused'],
      [{ ...open, callsOn: false, callable: false }, 'calls_off'],
      [{ ...open, callable: false }, 'no_caller'],
    ] as const) {
      const { deps: d, leadsToCall } = deps({ dialRoom: async () => room });
      const look = await dialDueLeads(d, NOON);
      expect([look.room, look.stopped]).toEqual([0, stopped]);
      expect(leadsToCall).not.toHaveBeenCalled();
    }
  });

  it('every call\'s end counted: placed, refused, failed, unconfirmed', async () => {
    const results: PlaceAutoCallResult[] = [
      { kind: 'placed', callId: 1 },
      { kind: 'refused', reason: 'blocked' },
      { kind: 'failed', callId: 3 },
    ];
    const { deps: d } = deps({
      dialRoom: async () => ({ free: 5, perPerson: 5, underway: 0, onHold: false, silent: 0, callsOn: true, callable: true, refused: false }),
      placeAutoCall: async () => results.shift() ?? { kind: 'unconfirmed', callId: 4 },
      leadsToCall: async () => calls(1, 2, 3, 4),
    });
    expect(await dialDueLeads(d, NOON)).toMatchObject({ due: 4, placed: 1, refused: 1, failed: 1, unconfirmed: 1 });
  });

  it('Twilio refusing one for our account, or not answering: the look ends there - the next would go the same way', async () => {
    for (const stop of [{ kind: 'notPlaced', callId: 1 }, { kind: 'unconfirmed', callId: 1 }] as const) {
      const results: PlaceAutoCallResult[] = [{ kind: 'placed', callId: 9 }, stop];
      const placeAutoCall = jest.fn(async (): Promise<PlaceAutoCallResult> => results.shift() ?? { kind: 'placed', callId: 2 });
      const { deps: d } = deps({
        dialRoom: async () => ({ free: 5, perPerson: 5, underway: 0, onHold: false, silent: 0, callsOn: true, callable: true, refused: false }),
        leadsToCall: async () => calls(1, 2, 3, 4),
        placeAutoCall,
      });
      const look = await dialDueLeads(d, NOON);
      expect(placeAutoCall).toHaveBeenCalledTimes(2);
      expect(look).toMatchObject({ due: 4, placed: 1, [stop.kind]: 1 });
    }
  });

  it('each lead asked again just before its call - one that replied or was picked up meanwhile is skipped', async () => {
    const { deps: d, placeAutoCall } = deps({ stillDue: async ({ leadId }) => (leadId !== 101 ? call(leadId) : null) });
    const look = await dialDueLeads(d, NOON);
    expect(placeAutoCall.mock.calls.map(([due]) => due.leadId)).toEqual([102]);
    expect(look).toMatchObject({ due: 2, skipped: 1, placed: 1 });
  });

  it('another worker dialling: nothing looked up here', async () => {
    const { deps: d, leadsToCall, order } = deps({ withDialLock: async () => null });
    const look = await dialDueLeads(d, NOON);
    expect(look.locked).toBe(true);
    expect(order).toEqual(['close', 'since']);
    expect(leadsToCall).not.toHaveBeenCalled();
  });

  it('logged only when something happened - not every half minute', () => {
    const quiet = {
      closed: 0,
      inside: true,
      room: 2,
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
    expect(worthLogging(quiet)).toBe(false);
    expect(worthLogging({ ...quiet, due: 1, placed: 1 })).toBe(true);
    expect(worthLogging({ ...quiet, closed: 1 })).toBe(true);
    expect(worthLogging({ ...quiet, locked: true })).toBe(true);
  });
});

describe('Seri asked about first (A17) - per bucket (B41)', () => {
  /** Lead 101 is in bucket 1, 102 in bucket 2, 103 in bucket 3: due unless its bucket is held back. */
  const BUCKET: Record<number, number> = { 101: 1, 102: 2, 103: 3 };
  const byBucket = () => {
    const leadsToCall = jest.fn(async (opts: { limit: number; held: number[] }) =>
      calls(101, 102, 103).filter((c) => !opts.held.includes(BUCKET[c.leadId])).slice(0, opts.limit)
    );
    const stillDue = jest.fn(async (opts: { leadId: number; held: number[] }) => (opts.held.includes(BUCKET[opts.leadId]) ? null : call(opts.leadId)));
    return { leadsToCall, stillDue };
  };
  const ready = async () => ({ held: [], err: null });

  it('ready in every bucket: the calls go out as before', async () => {
    const seriReady = jest.fn(ready);
    const { deps: d, placeAutoCall } = deps({ seriReady });
    const look = await dialDueLeads(d, NOON);
    expect(placeAutoCall).toHaveBeenCalledTimes(2);
    expect(look).toMatchObject({ stopped: null, placed: 2, seriAsked: true, held: [], aiError: null });
  });

  it('three fallbacks in bucket 1: it alone held back - bucket 2\'s leads called, the look goes on', async () => {
    const seriReady = async () => ({ held: [{ bucketId: 1, why: 'ai_fallbacks' as const }], err: null });
    const { leadsToCall, stillDue } = byBucket();
    const { deps: d, placeAutoCall } = deps({ seriReady, leadsToCall, stillDue });
    const look = await dialDueLeads(d, NOON);
    expect(leadsToCall).toHaveBeenCalledWith(expect.objectContaining({ held: [1] }));
    expect(stillDue.mock.calls.map(([opts]) => opts.held)).toEqual([[1], [1]]);
    expect(placeAutoCall.mock.calls.map(([due]) => due.leadId)).toEqual([102, 103]);
    expect(look).toMatchObject({ stopped: null, room: 2, placed: 2, held: [{ bucketId: 1, why: 'ai_fallbacks' }], aiError: null });
  });

  it('OpenAI down: only the buckets with Seri on held back - the others called - and why', async () => {
    const seriReady = async () => ({
      held: [
        { bucketId: 1, why: 'openai_down' as const },
        { bucketId: 3, why: 'openai_down' as const },
      ],
      err: 'OpenAI 401 invalid_api_key',
    });
    const { leadsToCall, stillDue } = byBucket();
    const { deps: d, placeAutoCall } = deps({ seriReady, leadsToCall, stillDue });
    const look = await dialDueLeads(d, NOON);
    expect(leadsToCall).toHaveBeenCalledWith(expect.objectContaining({ held: [1, 3] }));
    expect(placeAutoCall.mock.calls.map(([due]) => due.leadId)).toEqual([102]);
    expect(look).toMatchObject({ stopped: null, placed: 1, aiError: 'OpenAI 401 invalid_api_key' });
  });

  it('every bucket held back: nothing placed - nobody due', async () => {
    const seriReady = async () => ({ held: [1, 2, 3].map((bucketId) => ({ bucketId, why: 'openai_down' as const })), err: 'OpenAI timed out' });
    const { leadsToCall, stillDue } = byBucket();
    const { deps: d, placeAutoCall } = deps({ seriReady, leadsToCall, stillDue });
    expect(await dialDueLeads(d, NOON)).toMatchObject({ due: 0, placed: 0, stopped: null });
    expect(placeAutoCall).not.toHaveBeenCalled();
  });

  it('back up: the next look places again', async () => {
    let held = [{ bucketId: 1, why: 'openai_down' as const }];
    const { leadsToCall, stillDue } = byBucket();
    const { deps: d, placeAutoCall } = deps({ seriReady: async () => ({ held, err: null }), leadsToCall, stillDue });
    await dialDueLeads(d, NOON);
    held = [];
    await dialDueLeads(d, NOON);
    expect(placeAutoCall.mock.calls.map(([due]) => due.leadId)).toEqual([102, 103, 101, 102]);
  });

  it('a lead\'s bucket held back between the look and its call: skipped, not placed', async () => {
    let asked = 0;
    const stillDue = jest.fn(async (opts: { leadId: number; held: number[] }) => (asked++ === 0 ? null : call(opts.leadId)));
    const { deps: d, placeAutoCall } = deps({ seriReady: ready, stillDue });
    expect(await dialDueLeads(d, NOON)).toMatchObject({ skipped: 1, placed: 1 });
    expect(placeAutoCall).toHaveBeenCalledTimes(1);
  });

  it('never asked - no Seri to ask about: no bucket held back, and said so', async () => {
    const { deps: d, leadsToCall, placeAutoCall } = deps();
    const look = await dialDueLeads(d, NOON);
    expect(leadsToCall).toHaveBeenCalledWith(expect.objectContaining({ held: [] }));
    expect(placeAutoCall).toHaveBeenCalledTimes(2);
    expect(look).toMatchObject({ seriAsked: false, held: [] });
  });

  it('whether she takes calls anywhere, read once a look, reaches the room, the leads, each lead asked again and the lock (B53, B58)', async () => {
    const dialRoom = jest.fn(async () => ({ free: 1, perPerson: 2, underway: 0, onHold: false, silent: 0, callsOn: true, callable: true, refused: false }));
    const seriOn = jest.fn(async () => true);
    const { deps: d, leadsToCall, placeAutoCall } = deps({ seriOn, dialRoom, seriReady: ready });
    const stillDue = jest.spyOn(d, 'stillDue');
    await dialDueLeads(d, NOON);
    expect(seriOn).toHaveBeenCalledTimes(1);
    expect(dialRoom).toHaveBeenCalledWith({ seriOn: true });
    expect(leadsToCall).toHaveBeenCalledWith(expect.objectContaining({ seriOn: true }));
    expect(stillDue.mock.calls.map(([opts]) => opts.seriOn)).toEqual([true, true]);
    expect(placeAutoCall.mock.calls.map(([due]) => due.seriOn)).toEqual([true, true]);
  });

  it('no switch to read: off', async () => {
    const dialRoom = jest.fn(async () => ({ free: 1, perPerson: 2, underway: 0, onHold: false, silent: 0, callsOn: true, callable: true, refused: false }));
    const { deps: d } = deps({ dialRoom });
    await dialDueLeads(d, NOON);
    expect(dialRoom).toHaveBeenCalledWith({ seriOn: false });
  });

  it('not asked when there is no room, nor outside the hours - OpenAI is not checked to place nothing', async () => {
    const seriReady = jest.fn(ready);
    const full = deps({
      seriReady,
      dialRoom: async () => ({ free: 0, perPerson: 5, underway: 0, onHold: false, silent: 0, callsOn: true, callable: true, refused: false }),
    });
    expect(await dialDueLeads(full.deps, NOON)).toMatchObject({ seriAsked: false, held: [] });
    await dialDueLeads(deps({ seriReady }).deps, EARLY);
    expect(seriReady).not.toHaveBeenCalled();
  });
});

describe('a stop logged once when it starts and once when it ends', () => {
  it('a new stop, and dialling again, are changes; the same stop again is not', () => {
    expect(stopChange(null, { stopped: 'silent' })).toEqual({ now: 'silent' });
    expect(stopChange('silent', { stopped: 'silent' })).toBeNull();
    expect(stopChange('silent', { stopped: null })).toEqual({ now: null });
  });

  it('waiting on hold is no stop', () => {
    expect(stopChange(null, { stopped: 'on_hold' })).toBeNull();
  });
});

describe('a bucket held back for Seri, logged once when it starts and once when it ends (B41)', () => {
  const A_DOWN = { bucketId: 1, why: 'openai_down' as const };
  const A_FALLBACKS = { bucketId: 1, why: 'ai_fallbacks' as const };
  const B_DOWN = { bucketId: 2, why: 'openai_down' as const };

  it('a bucket newly held: started, naming it and why', () => {
    expect(holdChanges([], { seriAsked: true, held: [A_FALLBACKS] })).toEqual({ started: [A_FALLBACKS], ended: [] });
  });

  it('the same hold again: nothing', () => {
    expect(holdChanges([A_DOWN, B_DOWN], { seriAsked: true, held: [A_DOWN, B_DOWN] })).toBeNull();
  });

  it('held no more: ended - the bucket and what had held it', () => {
    expect(holdChanges([A_DOWN, B_DOWN], { seriAsked: true, held: [B_DOWN] })).toEqual({ started: [], ended: [A_DOWN] });
  });

  it('held for another reason now: started again, not ended', () => {
    expect(holdChanges([A_DOWN], { seriAsked: true, held: [A_FALLBACKS] })).toEqual({ started: [A_FALLBACKS], ended: [] });
  });

  it('a look that did not ask about her - no room - says nothing: the holds stand', () => {
    expect(holdChanges([A_DOWN], { seriAsked: false, held: [] })).toBeNull();
  });
});
