/**
 * The two-group read (B24), with EZ Texting, the database, taking a person in
 * and the buckets' groups mocked.
 *
 * What happens to each person is `takeIn`'s (db/take-in.ts, B23) - proved
 * against a real database by scripts/arrivals-live-check.ts; the whole read
 * against a real database by scripts/poller-live-check.ts. Here: which buckets
 * are read and in what order, what each is handed, who is texted and moved and
 * in what order, a move retried, one failure never stopping the rest, a 429
 * stopping the poll, and when the read is recorded. And the list lagging behind a
 * move (B56): each person read alone before they are taken in. The switch-over
 * (B25) and its tests went in B55, its work done.
 */

const fakeConfig = {
  config: { ezt: { source: 'WebInterface', sendGroup: 'weightloss' } },
};
jest.mock('../config', () => fakeConfig);

/** The order things happened in, across EZ Texting and the database: `read <group>`, `take <phone>`, `text <phone>`, `move <phone>`, `mark <lead>`. */
let order: string[];

class FakeRateLimit extends Error {
  constructor() {
    super('EZ Texting refused: too many requests');
    this.name = 'EztRateLimitError';
  }
}

/** Each group's contacts, by the name the poller asks for; pages of `pageSize`. */
let listed: Map<string, unknown[]>;
let pageSize: number;
type ListOpts = { groupName: string; page: number; size: number; source: string };
const listImpl = async (opts: ListOpts) => {
  order.push(`read ${opts.groupName}`);
  const all = listed.get(opts.groupName) ?? [];
  const content = all.slice(opts.page * pageSize, (opts.page + 1) * pageSize);
  return { content, last: (opts.page + 1) * pageSize >= all.length };
};
const listContacts = jest.fn(listImpl);
/**
 * Each contact as read alone, by its number as listed - set to show a move the
 * list has not caught up with (B56); null, no contact. Else as listed.
 */
let current: Map<string, unknown>;
const readImpl = async (phone: string) => {
  order.push(`look ${phone}`);
  const number = phone.replace(/^\+/, '');
  if (current.has(number)) return current.get(number);
  for (const contacts of listed.values()) {
    const found = (contacts as { phoneNumber: string }[]).find((c) => c.phoneNumber === number);
    if (found) return found;
  }
  return null;
};
const readContact = jest.fn(readImpl);
const moveContact = jest.fn(async (phone: string, _from: string, _to: string) => {
  order.push(`move ${phone}`);
});
const sendMessage = jest.fn(async (to: string[]) => {
  order.push(`text ${to[0]}`);
  return { id: 'sent-1' };
});
jest.mock('../integrations/ezt-client', () => ({
  EztRateLimitError: FakeRateLimit,
  listContacts: (...a: unknown[]) => listContacts(...(a as [never])),
  moveContact: (...a: unknown[]) => moveContact(...(a as [string, string, string])),
  readContact: (...a: unknown[]) => readContact(...(a as [string])),
  sendMessage: (...a: unknown[]) => sendMessage(...(a as [string[]])),
  toE164: (n: string) => `+${n}`,
  groupWithId: (c: { groups?: { id: string; name: string }[] }, id: string) => (c.groups ?? []).find((g) => String(g.id) === id),
}));

interface Bucket {
  bucketId: number;
  key: string;
  name: string;
  main: { id: string; name: string; missingSince: Date | null } | null;
  inApp: { id: string; name: string; missingSince: Date | null } | null;
}
let buckets: Bucket[];
const ensureInAppGroup = jest.fn(async (_pool: unknown, bucketId: number) => ({ group: { id: `inapp-${bucketId}`, name: 'x - In app' }, how: 'held' }));
jest.mock('../db/bucket-groups', () => ({
  readBucketGroups: async () => buckets,
  ensureInAppGroup: (...a: unknown[]) => ensureInAppGroup(...(a as [unknown, number])),
}));

const settleArrivals = jest.fn(async (_q: unknown, _bucketId: number, _phones: string[]) => 0);
const markArrivalMoved = jest.fn(async (_q: unknown, leadId: number, _bucketId: number) => {
  order.push(`mark ${leadId}`);
  return true;
});
jest.mock('../db/arrivals', () => ({
  settleArrivals: (...a: unknown[]) => settleArrivals(...(a as [unknown, number, string[]])),
  markArrivalMoved: (...a: unknown[]) => markArrivalMoved(...(a as [unknown, number, number])),
}));

/** Buckets whose texts are switched off (B26). */
let textsOff: Set<number>;
jest.mock('../db/buckets', () => ({ bucketsWithTextsOff: async () => new Set(textsOff) }));

interface Recorded {
  sql: string;
  values?: unknown[];
}
const recorded: Recorded[] = [];

function answer(sql: string) {
  // The first question of the lead's flow - db/flows.ts.
  if (/JOIN flow_questions fq ON fq.id = c.current_question_id/i.test(sql)) {
    return { rows: [{ body: 'Hi {first_name}, reply 1. A, 2. B, 3. C' }], rowCount: 1 };
  }
  if (/FROM settings WHERE key = \$1/i.test(sql)) return { rows: [{ value: '7' }], rowCount: 1 };
  return { rows: [], rowCount: 1 };
}
const query = jest.fn(async (sql: string, values?: unknown[]) => {
  recorded.push({ sql: sql.replace(/\s+/g, ' ').trim(), values });
  return answer(sql);
});
jest.mock('../db/pool', () => ({
  pool: {
    query: (...a: unknown[]) => query(...(a as [string, unknown[]])),
    connect: async () => ({ query: (...a: unknown[]) => query(...(a as [string, unknown[]])), release: () => undefined }),
  },
}));

interface Contact {
  phone: string;
  optOut: boolean;
}
/** Phones whose taking in throws - B06. */
let takeInFails: Set<string>;
/** Per bucket, the phones already arrived there, not yet moved. */
let unmoved: Map<number, Set<string>>;
/** What `takeIn` decides for a phone - a new person started unless said; opted out, blocked. */
let decided: Map<string, { result: string; newPerson: boolean; openerOwed: boolean }>;
const leadOf = (phone: string) => Number(phone.slice(-3));
/** Taking a person in, faked - db/take-in.ts does it for real. */
const takeIn = jest.fn(async (c: Contact, bucketId: number) => {
  order.push(`take ${c.phone}`);
  if (takeInFails.has(c.phone)) throw new Error('could not take it in');
  const here = unmoved.get(bucketId) ?? new Set<string>();
  unmoved.set(bucketId, here);
  if (here.has(c.phone)) return { taken: false, leadId: leadOf(c.phone) };
  here.add(c.phone);
  const outcome = decided.get(c.phone) ?? (c.optOut ? { result: 'blocked', newPerson: true, openerOwed: false } : { result: 'started', newPerson: true, openerOwed: true });
  return { taken: true, leadId: leadOf(c.phone), ...outcome };
});
jest.mock('../db/take-in', () => ({ takeIn: (...a: unknown[]) => takeIn(...(a as [Contact, number])) }));

// The arrival marked moved, as the database would: the fake's unmoved set follows.
markArrivalMoved.mockImplementation(async (_q, leadId, bucketId) => {
  order.push(`mark ${leadId}`);
  for (const phone of unmoved.get(bucketId) ?? []) if (leadOf(phone) === leadId) unmoved.get(bucketId)!.delete(phone);
  return true;
});

import * as logModule from '../lib/log';
import { pollOnce } from './poller';

const GROUP = { id: '46383471003', name: 'Antibiotics' };
const bucket = (bucketId: number, main: { id: string; name: string } | null = GROUP, missing = false): Bucket => ({
  bucketId,
  key: `b${bucketId}`,
  name: `B${bucketId}`,
  main: main && { ...main, missingSince: missing ? new Date() : null },
  inApp: null,
});

function contact(phone = '15551230001', over: Record<string, unknown> = {}) {
  return {
    phoneNumber: phone,
    firstName: 'Ada',
    lastName: 'L',
    email: null,
    source: 'WebInterface',
    createdAt: '2026-12-03T10:00:00Z',
    optOut: false,
    groups: [{ id: GROUP.id, name: GROUP.name }],
    ...over,
  };
}

const sqlOf = () => recorded.map((r) => r.sql).join(' || ');
const lastReadWritten = () => recorded.some((r) => r.sql.startsWith('INSERT INTO settings') && r.values?.[0] === 'ezt_last_read_at');
/** The log lines of `level`, by event, with their fields. */
function logged(level: 'error' | 'warn' | 'info') {
  const lines: [string, Record<string, unknown>][] = [];
  const spy = jest.spyOn(logModule.log, level).mockImplementation((event: string, fields?: Record<string, unknown>) => {
    lines.push([event, fields ?? {}]);
  });
  return { lines, restore: () => spy.mockRestore() };
}

beforeEach(() => {
  order = [];
  recorded.length = 0;
  query.mockClear();
  listed = new Map([[GROUP.name, [contact()]]]);
  pageSize = 200;
  listContacts.mockReset().mockImplementation(listImpl);
  current = new Map();
  readContact.mockReset().mockImplementation(readImpl);
  moveContact.mockReset().mockImplementation(async (phone: string) => {
    order.push(`move ${phone}`);
  });
  sendMessage.mockReset().mockImplementation(async (to: string[]) => {
    order.push(`text ${to[0]}`);
    return { id: 'sent-1' };
  });
  buckets = [bucket(1)];
  ensureInAppGroup.mockClear();
  settleArrivals.mockClear();
  markArrivalMoved.mockClear();
  takeInFails = new Set();
  unmoved = new Map();
  decided = new Map();
  takeIn.mockClear();
  textsOff = new Set();
});

describe('each person in the main group: taken in, texted when owed, moved (B24)', () => {
  it('handed to takeIn as EZ Texting lists it - its phone in E.164 - in its bucket; the group is the bucket\'s, not kept on the lead (B13)', async () => {
    await pollOnce();

    expect(takeIn.mock.calls).toEqual([
      [
        { phone: '+15551230001', firstName: 'Ada', lastName: 'L', email: null, source: 'WebInterface', createdAt: '2026-12-03T10:00:00Z', optOut: false },
        1,
      ],
    ]);
  });

  it('nothing it lacks made up: no name, email or source - null; opted out - so', async () => {
    listed.set(GROUP.name, [contact('15551230001', { firstName: undefined, lastName: undefined, email: undefined, source: undefined, optOut: true })]);

    await pollOnce();

    expect(takeIn.mock.calls[0][0]).toMatchObject({ firstName: null, lastName: null, email: null, source: null, optOut: true });
  });

  it('a new person: taken in, texted once that is committed, then moved from the main group to the in-app group, then marked moved', async () => {
    const stats = await pollOnce();

    expect(order).toEqual(['read Antibiotics', 'look +15551230001', 'take +15551230001', 'text +15551230001', 'move +15551230001', 'mark 1']);
    expect(moveContact).toHaveBeenCalledWith('+15551230001', GROUP.id, 'inapp-1');
    expect(stats.buckets).toEqual([
      {
        bucketId: 1,
        fetched: 1,
        inserted: 1,
        returned: 0,
        noted: 0,
        skipped: 0,
        lagging: 0,
        suppressed: 0,
        openersSent: 1,
        moved: 1,
        settled: 0,
        failed: 0,
        whole: true,
        durationMs: expect.any(Number),
      },
    ]);
    // The reply window starts when the opener goes out.
    expect(sqlOf()).toMatch(/SET expires_at = now\(\)/i);
  });

  it('someone we hold, started again: counted as returned, texted, moved', async () => {
    decided.set('+15551230001', { result: 'started', newPerson: false, openerOwed: true });

    const [b] = (await pollOnce()).buckets;

    expect(b).toMatchObject({ inserted: 0, returned: 1, openersSent: 1, moved: 1 });
  });

  it('blocked - opted out, on the DNC list, suppressed before: counted, never texted - and moved, so the group holds only people not yet taken in', async () => {
    listed.set(GROUP.name, [contact('15551230001', { optOut: true })]);

    const [b] = (await pollOnce()).buckets;

    expect(b).toMatchObject({ inserted: 0, suppressed: 1, openersSent: 0, moved: 1 });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it.each(['held', 'wrong_number', 'mid_flow'])('%s - an arrival and nothing more: counted as noted, never texted, moved', async (result) => {
    decided.set('+15551230001', { result, newPerson: false, openerOwed: false });

    const [b] = (await pollOnce()).buckets;

    expect(b).toMatchObject({ inserted: 0, returned: 0, noted: 1, openersSent: 0, moved: 1 });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('listed but not in the group by its id - the name filter is `like` - or listed twice: skipped, never taken in', async () => {
    listed.set(GROUP.name, [
      contact('15551230001', { groups: [{ id: '9', name: 'Antibiotics - In app' }] }),
      contact('15551230002'),
      contact('15551230002'),
    ]);

    const [b] = (await pollOnce()).buckets;

    expect(b).toMatchObject({ fetched: 3, skipped: 2, inserted: 1, moved: 1 });
    expect(takeIn.mock.calls.map(([c]) => c.phone)).toEqual(['+15551230002']);
  });
});

describe('a move that failed - retried, never a second arrival or text', () => {
  it('a move EZ Texting refuses: logged by lead, counted, not marked; the rest go on', async () => {
    listed.set(GROUP.name, [contact('15551230001'), contact('15551230002')]);
    moveContact.mockImplementationOnce(async () => {
      throw Object.assign(new Error('Request failed with status code 500'), { response: { status: 500 } });
    });
    const errors = logged('error');

    const [b] = (await pollOnce()).buckets;
    errors.restore();

    expect(b).toMatchObject({ inserted: 2, openersSent: 2, moved: 1, failed: 1 });
    expect(markArrivalMoved.mock.calls.map(([, leadId]) => leadId)).toEqual([2]);
    expect(errors.lines).toEqual([['poll.move_failed', { bucketId: 1, leadId: 1, err: 'Request failed with status code 500' }]]);
  });

  it('read again next cycle, still in the group, already arrived: only the move - no text', async () => {
    moveContact.mockImplementationOnce(async () => {
      throw new Error('down');
    });
    await pollOnce();
    order = [];

    const [b] = (await pollOnce()).buckets;

    expect(order).toEqual(['read Antibiotics', 'look +15551230001', 'take +15551230001', 'move +15551230001', 'mark 1']);
    expect(b).toMatchObject({ inserted: 0, openersSent: 0, moved: 1, failed: 0 });
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });
});

describe('the list lags behind a move - each person read alone first (B56)', () => {
  /** In the in-app group only, as a contact reads alone just after its move. */
  const movedOut = (phone: string) => contact(phone, { groups: [{ id: 'inapp-1', name: 'Antibiotics - In app' }] });
  /** A move as the account makes it: shown at once read alone, never in the list - which still lists them in the main group. */
  const movesLagging = () =>
    moveContact.mockImplementation(async (phone: string) => {
      order.push(`move ${phone}`);
      current.set(phone.slice(1), movedOut(phone.slice(1)));
    });

  it('listed in the main group but out of it read alone - just moved, the list lagging: left alone - not taken in, texted or moved; counted', async () => {
    current.set('15551230001', movedOut('15551230001'));

    const [b] = (await pollOnce()).buckets;

    expect(order).toEqual(['read Antibiotics', 'look +15551230001']);
    expect([takeIn, sendMessage, moveContact, markArrivalMoved].map((fn) => fn.mock.calls.length)).toEqual([0, 0, 0, 0]);
    expect(b).toMatchObject({ fetched: 1, lagging: 1, inserted: 0, moved: 0, failed: 0 });
  });

  it('as B45 met it: taken in, texted and moved; their questions ended; the next read still lists them - nothing more sent', async () => {
    movesLagging();
    await pollOnce();
    // A "2" to the first question: taken in again, they would be started again and texted.
    decided.set('+15551230001', { result: 'started', newPerson: false, openerOwed: true });
    order = [];

    const [b] = (await pollOnce()).buckets;

    expect(order).toEqual(['read Antibiotics', 'look +15551230001']);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(b).toMatchObject({ fetched: 1, lagging: 1, returned: 0, openersSent: 0, moved: 0 });
  });

  it('no contact of that number read alone - deleted from the account since the list was made: left alone too', async () => {
    current.set('15551230001', null);

    const [b] = (await pollOnce()).buckets;

    expect([b.lagging, takeIn.mock.calls.length]).toEqual([1, 0]);
  });

  it('in the main group read alone - added again after a move: taken in at once, as the read alone gives them', async () => {
    current.set('15551230001', contact('15551230001', { firstName: 'Ada May', groups: [{ id: 'inapp-1', name: 'Antibiotics - In app' }, { id: GROUP.id, name: GROUP.name }] }));

    const [b] = (await pollOnce()).buckets;

    expect(b).toMatchObject({ lagging: 0, inserted: 1, openersSent: 1, moved: 1 });
    expect(takeIn.mock.calls[0][0]).toMatchObject({ phone: '+15551230001', firstName: 'Ada May' });
  });

  it('a read alone that fails: logged without phone or name, counted, never taken in - still listed, read again next cycle', async () => {
    readContact.mockRejectedValueOnce(new Error('Request failed with status code 500'));
    const errors = logged('error');

    const [b] = (await pollOnce()).buckets;
    errors.restore();

    expect(b).toMatchObject({ failed: 1, inserted: 0, moved: 0, lagging: 0 });
    expect(takeIn).not.toHaveBeenCalled();
    expect(errors.lines).toEqual([['poll.contact_failed', { bucketId: 1, createdAt: '2026-12-03T10:00:00Z', err: 'Request failed with status code 500' }]]);
  });

  it('a 429 on the read alone stops the poll, as on any call', async () => {
    readContact.mockRejectedValueOnce(new FakeRateLimit());

    const stats = await pollOnce();

    expect(stats.rateLimited).toBe(true);
    expect(takeIn).not.toHaveBeenCalled();
  });
});

describe('a 429 - the account\'s requests for the minute spent', () => {
  it('on a move: the poll stops - nobody after taken in, no later bucket read; the arrival left unmoved', async () => {
    buckets = [bucket(1), bucket(2, { id: '50', name: 'Weight loss' })];
    listed.set(GROUP.name, [contact('15551230001'), contact('15551230002')]);
    listed.set('Weight loss', [contact('15551230003', { groups: [{ id: '50', name: 'Weight loss' }] })]);
    moveContact.mockImplementationOnce(async () => {
      throw new FakeRateLimit();
    });

    const stats = await pollOnce();

    expect(stats.rateLimited).toBe(true);
    expect(order).toEqual(['read Antibiotics', 'look +15551230001', 'take +15551230001', 'text +15551230001']);
    expect(stats.buckets.map((b) => b.bucketId)).toEqual([1]);
    expect(markArrivalMoved).not.toHaveBeenCalled();
  });

  it('on a read: the poll stops, nobody taken in, and it is not recorded as a read', async () => {
    listContacts.mockImplementationOnce(async () => {
      throw new FakeRateLimit();
    });

    const stats = await pollOnce();

    expect([stats.rateLimited, takeIn.mock.calls.length, lastReadWritten()]).toEqual([true, 0, false]);
  });

  it('on the in-app group: the poll stops before anyone is taken in', async () => {
    ensureInAppGroup.mockImplementationOnce(async () => {
      throw new FakeRateLimit();
    });

    const stats = await pollOnce();

    expect([stats.rateLimited, takeIn.mock.calls.length]).toEqual([true, 0]);
  });
});

describe('the read', () => {
  it('reads the main group by its name, the source filter, every page at 200 - all of it before anyone is moved', async () => {
    pageSize = 2;
    listed.set(GROUP.name, ['15551230001', '15551230002', '15551230003'].map((p) => contact(p)));

    const [b] = (await pollOnce()).buckets;

    expect(listContacts.mock.calls.map(([o]) => [o.groupName, o.page, o.size, o.source])).toEqual([
      ['Antibiotics', 0, 200, 'WebInterface'],
      ['Antibiotics', 1, 200, 'WebInterface'],
    ]);
    expect(order.slice(0, 4)).toEqual(['read Antibiotics', 'read Antibiotics', 'look +15551230001', 'take +15551230001']);
    expect(b).toMatchObject({ fetched: 3, inserted: 3, moved: 3, whole: true });
  });

  it('a whole read settles the unmoved arrivals of everyone no longer in the group, by the phones it listed', async () => {
    listed.set(GROUP.name, [contact('15551230001'), contact('15551230002', { groups: [] })]);
    settleArrivals.mockResolvedValueOnce(4);

    const [b] = (await pollOnce()).buckets;

    expect(settleArrivals.mock.calls.map(([, bucketId, phones]) => [bucketId, phones])).toEqual([[1, ['+15551230001']]]);
    expect(b.settled).toBe(4);
  });

  it('cut short at 50 pages: what was read is taken in, nobody settled', async () => {
    pageSize = 1;
    listed.set(GROUP.name, Array.from({ length: 51 }, (_, i) => contact(`1555123${String(i).padStart(4, '0')}`)));

    const [b] = (await pollOnce()).buckets;

    expect(listContacts).toHaveBeenCalledTimes(50);
    expect([b.fetched, b.whole, settleArrivals.mock.calls.length, b.inserted]).toEqual([50, false, 0, 50]);
  });

  it('an empty group: settled, nobody taken in, no in-app group asked for', async () => {
    listed.set(GROUP.name, []);

    const [b] = (await pollOnce()).buckets;

    expect([b.whole, settleArrivals.mock.calls.length, ensureInAppGroup.mock.calls.length]).toEqual([true, 1, 0]);
  });

  it('the in-app group asked for once a bucket, before its first move', async () => {
    listed.set(GROUP.name, [contact('15551230001'), contact('15551230002')]);

    await pollOnce();

    expect(ensureInAppGroup.mock.calls.map(([, bucketId]) => bucketId)).toEqual([1]);
  });
});

describe('the buckets read', () => {
  it('only those with a main group on the account - not one with none, nor one whose group is gone', async () => {
    buckets = [bucket(1, null), bucket(2, GROUP, true), bucket(3)];

    const stats = await pollOnce();

    expect(stats.buckets.map((b) => b.bucketId)).toEqual([3]);
  });

  it('in bucket id order: someone in both groups taken in by the lower first - which the higher then holds (decision 6)', async () => {
    buckets = [bucket(1), bucket(2, { id: '50', name: 'Weight loss' })];
    const both = [{ id: GROUP.id, name: GROUP.name }, { id: '50', name: 'Weight loss' }];
    listed.set(GROUP.name, [contact('15551230001', { groups: both })]);
    listed.set('Weight loss', [contact('15551230001', { groups: both })]);

    await pollOnce();

    expect(takeIn.mock.calls.map(([c, bucketId]) => [c.phone, bucketId])).toEqual([
      ['+15551230001', 1],
      ['+15551230001', 2],
    ]);
    expect(moveContact.mock.calls).toEqual([
      ['+15551230001', GROUP.id, 'inapp-1'],
      ['+15551230001', '50', 'inapp-2'],
    ]);
  });

  it('one bucket\'s read failing never stops the next: logged, and the next read', async () => {
    buckets = [bucket(1), bucket(2, { id: '50', name: 'Weight loss' })];
    listed.set('Weight loss', [contact('15551230003', { groups: [{ id: '50', name: 'Weight loss' }] })]);
    listContacts.mockImplementationOnce(async () => {
      throw new Error('EZ Texting down');
    });
    const errors = logged('error');

    const stats = await pollOnce();
    errors.restore();

    expect(errors.lines).toEqual([['poll.bucket_failed', { bucketId: 1, err: 'EZ Texting down' }]]);
    expect(stats.buckets.map((b) => [b.bucketId, b.inserted])).toEqual([[1, 0], [2, 1]]);
  });

  it('nor one whose in-app group cannot be had: nobody of it taken in, the next read', async () => {
    buckets = [bucket(1), bucket(2, { id: '50', name: 'Weight loss' })];
    listed.set('Weight loss', [contact('15551230003', { groups: [{ id: '50', name: 'Weight loss' }] })]);
    ensureInAppGroup.mockImplementationOnce(async () => {
      throw new Error('b1 has no main group to name its in-app group after');
    });
    const errors = logged('error');

    const stats = await pollOnce();
    errors.restore();

    expect(errors.lines.map(([e]) => e)).toEqual(['poll.bucket_failed']);
    expect(takeIn.mock.calls.map(([, bucketId]) => bucketId)).toEqual([2]);
    expect(stats.buckets[1].inserted).toBe(1);
  });
});

describe('one person never stops the rest - B06', () => {
  beforeEach(() => {
    listed.set(GROUP.name, ['15551230001', '15551230002', '15551230003'].map((p) => contact(p)));
    takeInFails = new Set(['+15551230002']);
  });

  it('one that cannot be taken in: the others taken in, texted and moved; it is counted, logged without phone or name, and left in the group', async () => {
    const errors = logged('error');

    const [b] = (await pollOnce()).buckets;
    errors.restore();

    expect(b).toMatchObject({ inserted: 2, openersSent: 2, moved: 2, failed: 1 });
    expect(moveContact.mock.calls.map(([p]) => p)).toEqual(['+15551230001', '+15551230003']);
    expect(errors.lines).toEqual([['poll.contact_failed', { bucketId: 1, createdAt: '2026-12-03T10:00:00Z', err: 'could not take it in' }]]);
  });

  it('the next poll reads it again, still in the group, and takes it in', async () => {
    await pollOnce();
    takeInFails.clear();
    listed.set(GROUP.name, [contact('15551230002')]);

    const [b] = (await pollOnce()).buckets;

    expect(b).toMatchObject({ inserted: 1, moved: 1, failed: 0 });
  });
});

describe('when EZ Texting was last read - B06', () => {
  it('written on a quiet poll - an empty group', async () => {
    listed.set(GROUP.name, []);
    await pollOnce();
    expect(lastReadWritten()).toBe(true);
  });

  it('and on one where a person failed - it read the account all the same', async () => {
    takeInFails = new Set(['+15551230001']);
    await pollOnce();
    expect(lastReadWritten()).toBe(true);
  });

  it('and with no bucket to read - the worker is alive; health\'s groups check says why nobody is read', async () => {
    buckets = [bucket(1, null)];
    await pollOnce();
    expect([listContacts.mock.calls.length, lastReadWritten()]).toEqual([0, true]);
  });

  it('but not when every read failed', async () => {
    listContacts.mockRejectedValue(new Error('EZ Texting down'));
    const errors = logged('error');
    await pollOnce();
    errors.restore();
    expect(lastReadWritten()).toBe(false);
  });
});

describe('when the opener cannot be sent', () => {
  it('keeps the lead, counts it, leaves the reply window unset - and still moves them: the retry sends it', async () => {
    sendMessage.mockRejectedValue(new Error('EZ Texting down'));

    const [b] = (await pollOnce()).buckets;

    expect(b).toMatchObject({ inserted: 1, openersSent: 0, moved: 1 });
    expect(sqlOf()).not.toMatch(/SET expires_at = now\(\)/i);
  });

  it('keeps the refused opener as a failed message, so the thread shows it', async () => {
    sendMessage.mockRejectedValue(new Error('EZ Texting down'));

    await pollOnce();

    const failed = query.mock.calls.find(([sql]) => /delivery_status/i.test(sql) && /'failed'/.test(sql));
    expect(failed).toBeDefined();
    // The rendered opener, not the template - it is what the agent would read.
    expect(String(failed?.[1]?.[1])).not.toContain('{first_name}');
  });

  it('a send that timed out may have gone: its reply window starts, so a reply counts - and it is not logged as failed (review H12, M15)', async () => {
    sendMessage.mockRejectedValue(Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' }));
    const errors = logged('error');

    await pollOnce();
    errors.restore();

    expect(sqlOf()).toMatch(/SET expires_at = now\(\) \+ \(\$2 \|\| ' days'\)::interval, question_sent_at = now\(\)/i);
    expect(errors.lines.map(([e]) => e)).not.toContain('sms.failed');
    expect(sqlOf()).not.toMatch(/'failed'/);
  });

  it('keeps nothing when the number is blocked - that send was never attempted', async () => {
    sendMessage.mockRejectedValue(Object.assign(new Error('blocked'), { name: 'BlockedNumberError' }));

    await pollOnce();

    expect(sqlOf()).not.toMatch(/'failed'/);
  });
});

describe('a bucket with its texts off - B26', () => {
  beforeEach(() => {
    buckets = [bucket(1), bucket(2, { id: '50', name: 'Weight loss' })];
    listed.set('Weight loss', [contact('15551230009', { groups: [{ id: '50', name: 'Weight loss' }] })]);
  });

  it('is not read at all - its group not asked for, nobody taken in or moved; the others read as always', async () => {
    textsOff = new Set([2]);

    const stats = await pollOnce();

    expect(listContacts.mock.calls.map(([o]) => o.groupName)).toEqual(['Antibiotics']);
    expect(stats.buckets.map((b) => b.bucketId)).toEqual([1]);
    expect(takeIn.mock.calls.map(([, bucketId]) => bucketId)).toEqual([1]);
  });

  it('switched on again: the next read takes in and texts everyone waiting in its group', async () => {
    textsOff = new Set([2]);
    await pollOnce();
    textsOff = new Set();
    order = [];

    const stats = await pollOnce();

    expect(stats.buckets.find((b) => b.bucketId === 2)).toMatchObject({ fetched: 1, inserted: 1, openersSent: 1, moved: 1 });
    expect(order).toContain('text +15551230009');
  });

  it('every bucket off: nobody read, but the read recorded - the worker is alive', async () => {
    textsOff = new Set([1, 2]);

    const stats = await pollOnce();

    expect([stats.buckets, listContacts.mock.calls.length, lastReadWritten()]).toEqual([[], 0, true]);
  });
});
