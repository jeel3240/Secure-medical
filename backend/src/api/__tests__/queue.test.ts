import request from 'supertest';
import { buildApp, seedUser, signIn } from './helpers';
import type { MissedListCall } from '../../db/missed-list-calls';
import type { QueuePage, QueueQuery } from '../../db/queue';

const listQueue = jest.fn<Promise<QueuePage>, [QueueQuery]>();
const bucketKeys = jest.fn<Promise<string[]>, []>();
jest.mock('../../db/queue', () => ({ listQueue: (q: QueueQuery) => listQueue(q), bucketKeys: () => bucketKeys() }));
const missedListCalls = jest.fn<Promise<MissedListCall[]>, []>();
jest.mock('../../db/missed-list-calls', () => ({ missedListCalls: () => missedListCalls() }));

const PASSWORD = 'correct-horse-battery';

const PAGE: QueuePage = {
  leads: [],
  counts: { all: 0 },
  sources: [],
  buckets: [{ key: 'antibiotics', name: 'Antibiotics', n: 0 }],
  total: 0,
  limit: 100,
};

beforeEach(() => {
  listQueue.mockReset();
  listQueue.mockResolvedValue(PAGE);
  bucketKeys.mockReset().mockResolvedValue(['antibiotics', 'weightloss']);
  missedListCalls.mockReset().mockResolvedValue([]);
});

async function setup() {
  const { app, users } = await buildApp();
  await seedUser(users, { email: 'maya@example.com', password: PASSWORD });
  const agent = await signIn(app, 'maya@example.com', PASSWORD);
  return { app, users, agent };
}

/** What the route asked the database for, on its single call. */
function askedFor(): QueueQuery {
  expect(listQueue).toHaveBeenCalledTimes(1);
  return listQueue.mock.calls[0][0];
}

describe('who can read the queue', () => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    const res = await request(app).get('/api/leads');
    expect(res.status).toBe(401);
    expect(listQueue).not.toHaveBeenCalled();
  });

  it('lets an agent in - this is their screen', async () => {
    const { agent } = await setup();
    expect((await agent.get('/api/leads')).status).toBe(200);
  });

  it('lets a superadmin in too', async () => {
    const { app, users } = await setup();
    await seedUser(users, { email: 'boss@example.com', role: 'superadmin', password: PASSWORD });
    const boss = await signIn(app, 'boss@example.com', PASSWORD);
    expect((await boss.get('/api/leads')).status).toBe(200);
  });

  it('holds back a user still on a temporary password', async () => {
    const { app, users } = await setup();
    await seedUser(users, { email: 'new@example.com', password: PASSWORD, mustChangePassword: true });
    const fresh = await signIn(app, 'new@example.com', PASSWORD);

    const res = await fresh.get('/api/leads');
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('password_change_required');
    expect(listQueue).not.toHaveBeenCalled();
  });

  it('turns away a deactivated agent mid-session', async () => {
    const { users, agent } = await setup();
    const maya = await users.findByEmail('maya@example.com');
    await users.update(maya!.id, { isActive: false });
    expect((await agent.get('/api/leads')).status).toBe(401);
  });
});

describe('the page it hands back', () => {
  it('returns what the query found, unchanged', async () => {
    const { agent } = await setup();
    const page: QueuePage = {
      leads: [
        {
          id: 7,
          phone: '+16025550100',
          firstName: 'Jeel',
          lastName: 'K',
          source: 'CORE-G-27',
          bucket: { key: 'antibiotics', name: 'Antibiotics' },
          receivedAt: '2026-09-22T10:00:00.000Z',
          score: 90,
          tier: 'HOT',
          answers: [
            { key: 'q1', heading: 'Requested info', label: 'Yes' },
            { key: 'q2', heading: 'Used telemedicine', label: 'Yes' },
            { key: 'q3', heading: 'Next step', label: 'Talk to an agent' },
          ],
          conversationStatus: 'completed',
          tag: null,
        },
      ],
      counts: { all: 3, HOT: 1, WARM: 2 },
      sources: ['CORE-G-27'],
      buckets: [{ key: 'antibiotics', name: 'Antibiotics', n: 3 }],
      total: 3,
      limit: 100,
    };
    listQueue.mockResolvedValue(page);

    const res = await agent.get('/api/leads');
    expect(res.status).toBe(200);
    // The leads' page unchanged, the Missed calls card beside it (E10).
    expect(res.body).toEqual({ ...page, missedListCalls: [] });
  });

  it('is never cached - a queue a minute old is wrong', async () => {
    const { agent } = await setup();
    const res = await agent.get('/api/leads');
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('the filters an agent sets', () => {
  it('asks for nothing in particular when no filter is set', async () => {
    const { agent } = await setup();
    await agent.get('/api/leads');
    expect(askedFor()).toEqual({ tier: undefined, source: undefined, since: undefined, q: undefined, limit: undefined });
  });

  it('takes several tiers at once, however they are typed', async () => {
    const { agent } = await setup();
    await agent.get('/api/leads?tier=hot,%20Warm');
    expect(askedFor().tier).toEqual(['HOT', 'WARM']);
  });

  it('takes several sources at once', async () => {
    const { agent } = await setup();
    await agent.get('/api/leads?source=CORE-G-27,CORE-G-31');
    expect(askedFor().source).toEqual(['CORE-G-27', 'CORE-G-31']);
  });

  it('a filter given twice is both - never dropped without a word (review M19)', async () => {
    const { agent } = await setup();
    await agent.get('/api/leads?source=CORE-G-27&source=CORE-G-31&tier=hot&tier=warm');
    expect(askedFor().source).toEqual(['CORE-G-27', 'CORE-G-31']);
    expect(askedFor().tier).toEqual(['HOT', 'WARM']);
  });

  it('a search given twice is refused - which was meant cannot be told (review M19)', async () => {
    const { agent } = await setup();
    const res = await agent.get('/api/leads?q=jeel&q=kim');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_q');
  });

  it.each([
    ['1h', 3600_000],
    ['24h', 24 * 3600_000],
    ['7d', 7 * 24 * 3600_000],
    ['30d', 30 * 24 * 3600_000],
  ])('turns the %s window into a cutoff time', async (since, ago) => {
    const { agent } = await setup();
    const before = Date.now();
    await agent.get(`/api/leads?since=${since}`);

    const cutoff = askedFor().since!.getTime();
    expect(cutoff).toBeGreaterThanOrEqual(before - ago - 1000);
    expect(cutoff).toBeLessThanOrEqual(Date.now() - ago);
  });

  it('treats "all" as no time limit', async () => {
    const { agent } = await setup();
    await agent.get('/api/leads?since=all');
    expect(askedFor().since).toBeUndefined();
  });

  it('trims the search box, and ignores it when it holds only spaces', async () => {
    const { agent } = await setup();
    await agent.get('/api/leads?q=%20%20jeel%20%20');
    expect(askedFor().q).toBe('jeel');

    listQueue.mockClear();
    await agent.get('/api/leads?q=%20%20');
    expect(askedFor().q).toBeUndefined();
  });

  it('passes a page size through', async () => {
    const { agent } = await setup();
    await agent.get('/api/leads?limit=25');
    expect(askedFor().limit).toBe(25);
  });

  it('takes several buckets at once, however they are typed - checked against the buckets there are (B27)', async () => {
    const { agent } = await setup();
    await agent.get('/api/leads?bucket=Antibiotics,weightloss');
    expect(askedFor().bucket).toEqual(['antibiotics', 'weightloss']);
    expect(bucketKeys).toHaveBeenCalledTimes(1);
  });

  it('with no bucket asked for, does not read them', async () => {
    const { agent } = await setup();
    await agent.get('/api/leads?bucket=');
    expect(askedFor().bucket).toBeUndefined();
    expect(bucketKeys).not.toHaveBeenCalled();
  });

  it('ignores empty filter values rather than filtering on nothing', async () => {
    const { agent } = await setup();
    await agent.get('/api/leads?tier=&source=&q=&limit=');
    expect(askedFor()).toEqual({ tier: undefined, source: undefined, since: undefined, q: undefined, limit: undefined });
  });
});

describe('filters that make no sense', () => {
  it.each([
    ['tier=PLATINUM', 'invalid_tier'],
    ['tier=hot,PLATINUM', 'invalid_tier'],
    ['since=yesterday', 'invalid_since'],
    ['since=90d', 'invalid_since'],
    ['limit=0', 'invalid_limit'],
    ['limit=-5', 'invalid_limit'],
    ['limit=ten', 'invalid_limit'],
    ['bucket=skincare', 'invalid_bucket'],
    ['bucket=antibiotics,skincare', 'invalid_bucket'],
  ])('rejects ?%s with 400 %s and never runs the query', async (qs, code) => {
    const { agent } = await setup();
    const res = await agent.get(`/api/leads?${qs}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(code);
    expect(listQueue).not.toHaveBeenCalled();
  });
});

describe('the Missed calls card beside the leads (E10)', () => {
  const CAL: MissedListCall = {
    listCustomerId: 4,
    firstName: 'Cal',
    phone: '+15555550140',
    listId: 2,
    listName: 'December customers',
    calledAt: '2026-12-24T16:00:00.000Z',
    calls: 2,
    callbackAt: '2026-12-29T17:00:00.000Z',
    due: false,
  };

  it('in the response, as the database gave it', async () => {
    missedListCalls.mockResolvedValue([CAL]);
    const { agent } = await setup();
    const res = await agent.get('/api/leads');
    expect(res.status).toBe(200);
    expect(res.body.missedListCalls).toEqual([CAL]);
    expect(res.body.leads).toEqual([]);
  });

  it('whatever the filters - they are about leads', async () => {
    missedListCalls.mockResolvedValue([CAL]);
    const { agent } = await setup();
    const res = await agent.get('/api/leads?tier=hot&q=nobody&since=1h');
    expect(res.body.missedListCalls).toEqual([CAL]);
    expect(missedListCalls).toHaveBeenCalledTimes(1);
  });

  it('none: an empty list', async () => {
    const { agent } = await setup();
    expect((await agent.get('/api/leads')).body.missedListCalls).toEqual([]);
  });

  it('not read for anyone not signed in', async () => {
    const { app } = await setup();
    await request(app).get('/api/leads');
    expect(missedListCalls).not.toHaveBeenCalled();
  });
});
