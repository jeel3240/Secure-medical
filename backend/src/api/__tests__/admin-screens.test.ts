/**
 * The three read-only admin screens: Configuration, Overview and the DNC list.
 * The database layer is mocked; the route contract and the superadmin guard are
 * what is under test. The SQL is proved by scripts/admin-live-check.ts.
 *
 * Read-only is a decision, not an omission (Jeel, 2026-09-23), so these tests
 * also pin that no writer exists - but a bucket's switches on Configuration,
 * each its own route, tested below: Seri's (Jeel, 2026-11-24), its texts and
 * its calls (B32).
 */
import request from 'supertest';
import type { TwilioSettings } from '../../twilio-settings';
import { buildApp, seedUser, signIn } from './helpers';

const getAdminConfig = jest.fn();
const getOverview = jest.fn();
const listDnc = jest.fn();

jest.mock('../../db/admin-config', () => ({ getAdminConfig: (calling: unknown, bucket: unknown) => getAdminConfig(calling, bucket) }));
jest.mock('../../db/admin-overview', () => ({ getOverview: (p: unknown) => getOverview(p) }));
jest.mock('../../db/admin-dnc', () => ({ listDnc: (q: unknown) => listDnc(q) }));
const switchAiAgent = jest.fn();
jest.mock('../../ai/settings', () => ({
  ...jest.requireActual('../../ai/settings'),
  switchAiAgent: (...a: unknown[]) => switchAiAgent(...a),
}));
jest.mock('../../db/pool', () => ({ pool: { name: 'the pool' } }));
const listBuckets = jest.fn();
const switchTexts = jest.fn();
const switchCalls = jest.fn();
jest.mock('../../db/buckets', () => ({
  ...jest.requireActual('../../db/buckets'),
  listBuckets: (...a: unknown[]) => listBuckets(...a),
  switchTexts: (...a: unknown[]) => switchTexts(...a),
  switchCalls: (...a: unknown[]) => switchCalls(...a),
}));
const readBucketGroups = jest.fn();
jest.mock('../../db/bucket-groups', () => ({ readBucketGroups: (...a: unknown[]) => readBucketGroups(...a) }));

/** The buckets as `listBuckets` lists them: antibiotics with its pack, weight loss with none. */
const BUCKETS = [
  { id: 1, key: 'antibiotics', name: 'Antibiotics', textsOn: true, callsOn: true, aiAgentOn: false, packed: true },
  { id: 2, key: 'weightloss', name: 'Weight loss', textsOn: false, callsOn: false, aiAgentOn: false, packed: false },
];

/** Their groups as `readBucketGroups` reads them: antibiotics' main group set, weight loss's not yet. */
const GROUPS = [
  { bucketId: 1, key: 'antibiotics', main: { id: 'g-1', name: 'Antibiotics', missingSince: null }, inApp: null },
  { bucketId: 2, key: 'weightloss', main: null, inApp: null },
];

const PASSWORD = 'correct-horse-battery';

beforeEach(() => {
  getAdminConfig.mockReset().mockResolvedValue({ messages: [], scoring: {}, tiers: [] });
  getOverview.mockReset().mockResolvedValue({ period: 'today', kpis: {}, agents: [], activity: [] });
  listDnc.mockReset().mockResolvedValue({
    rows: [],
    total: 0,
    page: 1,
    limit: 50,
    counts: { all: 0, blocked: 0, released: 0 },
  });
});

async function setup(opts: { twilio?: TwilioSettings | null; autoCalls?: boolean; openAiKey?: string; textsSending?: boolean } = {}) {
  const { app, users } = await buildApp(opts);
  await seedUser(users, { email: 'maya@example.com', name: 'Maya', password: PASSWORD });
  const bossUser = await seedUser(users, {
    email: 'boss@example.com',
    name: 'Boss',
    role: 'superadmin',
    password: PASSWORD,
  });
  const agent = await signIn(app, 'maya@example.com', PASSWORD);
  const boss = await signIn(app, 'boss@example.com', PASSWORD);
  return { app, agent, boss, bossId: bossUser.id };
}

describe.each([
  ['/api/admin/config', () => getAdminConfig],
  ['/api/admin/overview', () => getOverview],
  ['/api/admin/dnc', () => listDnc],
])('%s', (path, mock) => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    expect((await request(app).get(path)).status).toBe(401);
    expect(mock()).not.toHaveBeenCalled();
  });

  it('turns away an agent', async () => {
    const { agent } = await setup();
    // The per-agent table and activity feed are the only place one agent's
    // work is visible to anyone but themselves - AUTH.md.
    expect((await agent.get(path)).status).toBe(403);
    expect(mock()).not.toHaveBeenCalled();
  });

  it('lets a superadmin in', async () => {
    const { boss } = await setup();
    expect((await boss.get(path)).status).toBe(200);
  });

  it.each(['post', 'put', 'patch', 'delete'] as const)('has no %s', async (method) => {
    const { boss } = await setup();
    // Read-only is a decision, not an omission: Jeel, 2026-09-23.
    expect((await boss[method](path).send({})).status).toBe(404);
  });
});

describe('Configuration', () => {
  it('returns the live values', async () => {
    const { boss } = await setup();
    getAdminConfig.mockResolvedValue({
      messages: [{ key: 'question_1', body: 'Hi', segments: 1, costsExtraSegment: false }],
      scoring: { awards: [], questions: [], maxScore: 100 },
      tiers: [{ name: 'HOT', minScore: 75, maxScore: 100 }],
      settings: { expiryDays: 7, maxInvalidBeforeReview: 1, segmentLimit: 160 },
      longestFirstName: 'Christopher',
      longestNameIsFallback: false,
    });

    const res = await boss.get('/api/admin/config');
    expect(res.status).toBe(200);
    expect(res.body.scoring.maxScore).toBe(100);
    expect(res.body.messages[0].key).toBe('question_1');
  });

  // What only the api knows about calls, for the call lines and settings - T24.
  const TWILIO: TwilioSettings = {
    accountSid: `AC${'1'.repeat(32)}`,
    authToken: 'f'.repeat(32),
    apiKey: `SK${'2'.repeat(32)}`,
    apiSecret: 'S'.repeat(32),
    twimlAppSid: `AP${'3'.repeat(32)}`,
    callerId: '+14805308582',
    publicUrl: 'https://calls.example.com',
    identityPrefix: 'dev-',
  };

  it('tells the read model whether automated calls are on, the calling number, and whether calls are recorded', async () => {
    const { boss } = await setup({ twilio: { ...TWILIO, transcriptionServiceSid: `GA${'4'.repeat(32)}` }, autoCalls: true });
    expect((await boss.get('/api/admin/config')).status).toBe(200);
    expect(getAdminConfig).toHaveBeenCalledWith({ autoCalls: true, callbackNumber: '+14805308582', recorded: true, openAiKeySet: false, textsSending: false }, undefined);
  });

  it('calling set up, automated calls off, nothing recorded', async () => {
    const { boss } = await setup({ twilio: TWILIO, autoCalls: false });
    await boss.get('/api/admin/config');
    expect(getAdminConfig).toHaveBeenCalledWith({ autoCalls: false, callbackNumber: '+14805308582', recorded: false, openAiKeySet: false, textsSending: false }, undefined);
  });

  it('whether this server sends texts, for the Texts card (B32)', async () => {
    const { boss } = await setup({ textsSending: true });
    await boss.get('/api/admin/config');
    expect(getAdminConfig).toHaveBeenCalledWith(expect.objectContaining({ textsSending: true }), undefined);
  });

  it('calling not set up: off, no number', async () => {
    const { boss } = await setup();
    await boss.get('/api/admin/config');
    expect(getAdminConfig).toHaveBeenCalledWith({ autoCalls: false, callbackNumber: null, recorded: false, openAiKeySet: false, textsSending: false }, undefined);
  });

  describe('one bucket at a time (B31)', () => {
    const calling = { autoCalls: false, callbackNumber: null, recorded: false, openAiKeySet: false, textsSending: false };

    it('no bucket asked for: the first, and the buckets are not read', async () => {
      const { boss } = await setup();
      listBuckets.mockReset().mockResolvedValue(BUCKETS);
      expect((await boss.get('/api/admin/config')).status).toBe(200);
      expect((await boss.get('/api/admin/config?bucket=')).status).toBe(200);
      expect(getAdminConfig.mock.calls).toEqual([
        [calling, undefined],
        [calling, undefined],
      ]);
      expect(listBuckets).not.toHaveBeenCalled();
    });

    it('?bucket= picks one, in any case', async () => {
      const { boss } = await setup();
      listBuckets.mockReset().mockResolvedValue(BUCKETS);
      expect((await boss.get('/api/admin/config?bucket=WeightLoss')).status).toBe(200);
      expect(getAdminConfig).toHaveBeenCalledWith(calling, 'weightloss');
    });

    it('one that is not a bucket is refused, naming the buckets there are - nothing read', async () => {
      const { boss } = await setup();
      listBuckets.mockReset().mockResolvedValue(BUCKETS);
      const res = await boss.get('/api/admin/config?bucket=skincare');
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: 'invalid_bucket', message: 'Bucket must be one of: antibiotics, weightloss.' });
      expect(getAdminConfig).not.toHaveBeenCalled();
    });

    it('more than one - a list, or given twice - is refused: the page shows one', async () => {
      const { boss } = await setup();
      listBuckets.mockReset().mockResolvedValue(BUCKETS);
      expect((await boss.get('/api/admin/config?bucket=antibiotics,weightloss')).body.error).toBe('invalid_bucket');
      expect((await boss.get('/api/admin/config?bucket=antibiotics&bucket=weightloss')).body.error).toBe('invalid_bucket');
      expect(getAdminConfig).not.toHaveBeenCalled();
    });
  });
});

describe("Seri's switch on Configuration (Jeel, 2026-11-24) - a bucket's, since B35", () => {
  const PATH = '/api/admin/config/buckets/antibiotics/ai-agent';
  beforeEach(() => {
    switchAiAgent.mockReset().mockResolvedValue({ from: 'off', to: 'on', changed: true });
    listBuckets.mockReset().mockResolvedValue(BUCKETS);
  });

  it('tells the read model whether the key is set', async () => {
    const { boss } = await setup({ openAiKey: 'sk-test' });
    await boss.get('/api/admin/config');
    expect(getAdminConfig).toHaveBeenCalledWith(expect.objectContaining({ openAiKeySet: true, textsSending: false }), undefined);
  });

  it('turns away anyone not signed in, and an agent', async () => {
    const { app, agent } = await setup({ openAiKey: 'sk-test' });
    expect((await request(app).post(PATH).send({ on: true })).status).toBe(401);
    expect((await agent.post(PATH).send({ on: true })).status).toBe(403);
    expect(switchAiAgent).not.toHaveBeenCalled();
  });

  it('switches the bucket\'s on, recorded as by this superadmin, from the website', async () => {
    const { boss, bossId } = await setup({ openAiKey: 'sk-test' });
    const res = await boss.post(PATH).send({ on: true });
    expect([res.status, res.body]).toEqual([200, { on: true, changed: true }]);
    expect(switchAiAgent).toHaveBeenCalledWith({ name: 'the pool' }, 1, 'on', { via: 'website', userId: bossId });
  });

  it('takes the bucket\'s key in any case', async () => {
    const { boss } = await setup({ openAiKey: 'sk-test' });
    expect((await boss.post('/api/admin/config/buckets/Antibiotics/ai-agent').send({ on: true })).status).toBe(200);
    expect(switchAiAgent.mock.calls[0][1]).toBe(1);
  });

  it('no such bucket: 404, nothing switched', async () => {
    const { boss } = await setup({ openAiKey: 'sk-test' });
    const res = await boss.post('/api/admin/config/buckets/skincare/ai-agent').send({ on: true });
    expect([res.status, res.body.error]).toEqual([404, 'not_found']);
    expect(switchAiAgent).not.toHaveBeenCalled();
  });

  it('the bucket gone as it is switched: 404', async () => {
    const { boss } = await setup({ openAiKey: 'sk-test' });
    switchAiAgent.mockResolvedValue(null);
    expect((await boss.post(PATH).send({ on: true })).status).toBe(404);
  });

  it('refuses on for a bucket with no knowledge pack - she cannot take its calls - and changes nothing', async () => {
    const { boss } = await setup({ openAiKey: 'sk-test' });
    const res = await boss.post('/api/admin/config/buckets/weightloss/ai-agent').send({ on: true });
    expect([res.status, res.body.error, res.body.message]).toEqual([409, 'no_pack', 'Weight loss has no knowledge pack, so Seri cannot take its calls.']);
    expect(switchAiAgent).not.toHaveBeenCalled();
  });

  it('off for a bucket with no pack is allowed', async () => {
    const { boss, bossId } = await setup({ openAiKey: 'sk-test' });
    switchAiAgent.mockResolvedValue({ from: 'on', to: 'off', changed: true });
    expect((await boss.post('/api/admin/config/buckets/weightloss/ai-agent').send({ on: false })).status).toBe(200);
    expect(switchAiAgent).toHaveBeenCalledWith({ name: 'the pool' }, 2, 'off', { via: 'website', userId: bossId });
  });

  it('the one switch for every bucket is gone', async () => {
    const { boss } = await setup({ openAiKey: 'sk-test' });
    expect((await boss.post('/api/admin/config/ai-agent').send({ on: true })).status).toBe(404);
    expect(switchAiAgent).not.toHaveBeenCalled();
  });

  it('refuses on without the key, and changes nothing', async () => {
    const { boss } = await setup();
    const res = await boss.post(PATH).send({ on: true });
    expect([res.status, res.body.error]).toEqual([409, 'no_key']);
    expect(switchAiAgent).not.toHaveBeenCalled();
  });

  it('off needs no key - she can always be stopped', async () => {
    const { boss, bossId } = await setup();
    switchAiAgent.mockResolvedValue({ from: 'on', to: 'off', changed: true });
    expect((await boss.post(PATH).send({ on: false })).status).toBe(200);
    expect(switchAiAgent).toHaveBeenCalledWith({ name: 'the pool' }, 1, 'off', { via: 'website', userId: bossId });
  });

  it.each([[{}], [{ on: 'yes' }], [{ on: 1 }]])('refuses a body that is not on or off: %j', async (body) => {
    const { boss } = await setup({ openAiKey: 'sk-test' });
    expect((await boss.post(PATH).send(body)).status).toBe(400);
    expect(switchAiAgent).not.toHaveBeenCalled();
  });
});

/**
 * A bucket's texts and calls switches on Configuration (B32) - as Seri's: superadmin
 * only, `{ on }`, the bucket by its key, refused where switching on could do
 * nothing, and switched as by whoever clicked.
 */
describe.each([
  {
    which: 'texts',
    switcher: switchTexts,
    // Weight loss has no group yet: there is nobody to text.
    refusal: [409, 'no_group', 'Weight loss has no EZ Texting group yet, so there is nobody to text. It is set on the server: npm run bucket -- group.'],
  },
  {
    which: 'calls',
    switcher: switchCalls,
    // Weight loss has no pack: Seri, who makes every call, cannot take its calls.
    refusal: [409, 'no_pack', "Weight loss has no knowledge pack: its calls are Seri's, and she cannot take them without one."],
  },
])("a bucket's $which switch on Configuration (B32)", ({ which, switcher, refusal }) => {
  const path = (key: string) => `/api/admin/config/buckets/${key}/${which}`;
  beforeEach(() => {
    switcher.mockReset().mockResolvedValue({ from: false, to: true, changed: true });
    listBuckets.mockReset().mockResolvedValue(BUCKETS);
    readBucketGroups.mockReset().mockResolvedValue(GROUPS);
  });

  it('turns away anyone not signed in, and an agent', async () => {
    const { app, agent } = await setup();
    expect((await request(app).post(path('antibiotics')).send({ on: true })).status).toBe(401);
    expect((await agent.post(path('antibiotics')).send({ on: true })).status).toBe(403);
    expect(switcher).not.toHaveBeenCalled();
  });

  it("switches the bucket's, recorded as by this superadmin, from the website", async () => {
    const { boss, bossId } = await setup();
    const res = await boss.post(path('antibiotics')).send({ on: true });
    expect([res.status, res.body]).toEqual([200, { on: true, changed: true }]);
    expect(switcher).toHaveBeenCalledWith({ name: 'the pool' }, 1, true, { via: 'website', userId: bossId });
  });

  it('already so: 200, changed false - nothing recorded is the switch\'s to say', async () => {
    const { boss } = await setup();
    switcher.mockResolvedValue({ from: true, to: true, changed: false });
    expect((await boss.post(path('antibiotics')).send({ on: true })).body).toEqual({ on: true, changed: false });
  });

  it("takes the bucket's key in any case", async () => {
    const { boss } = await setup();
    expect((await boss.post(path('Antibiotics')).send({ on: true })).status).toBe(200);
    expect(switcher.mock.calls[0][1]).toBe(1);
  });

  it('no such bucket: 404, nothing switched', async () => {
    const { boss } = await setup();
    const res = await boss.post(path('skincare')).send({ on: true });
    expect([res.status, res.body.error]).toEqual([404, 'not_found']);
    expect(switcher).not.toHaveBeenCalled();
  });

  it('the bucket gone as it is switched: 404', async () => {
    const { boss } = await setup();
    switcher.mockResolvedValue(null);
    expect((await boss.post(path('antibiotics')).send({ on: false })).status).toBe(404);
  });

  it('refuses on where it could do nothing, and changes nothing', async () => {
    const { boss } = await setup();
    const res = await boss.post(path('weightloss')).send({ on: true });
    expect([res.status, res.body.error, res.body.message]).toEqual(refusal);
    expect(switcher).not.toHaveBeenCalled();
  });

  it('off is never refused - a bucket can always be stopped', async () => {
    const { boss, bossId } = await setup();
    switcher.mockResolvedValue({ from: true, to: false, changed: true });
    expect((await boss.post(path('weightloss')).send({ on: false })).status).toBe(200);
    expect(switcher).toHaveBeenCalledWith({ name: 'the pool' }, 2, false, { via: 'website', userId: bossId });
  });

  it.each([[{}], [{ on: 'on' }], [{ on: 1 }], [{ on: null }]])('refuses a body that is not on or off: %j', async (body) => {
    const { boss } = await setup();
    const res = await boss.post(path('antibiotics')).send(body);
    expect([res.status, res.body.error]).toEqual([400, 'invalid_body']);
    expect(switcher).not.toHaveBeenCalled();
  });
});

describe("the texts switch's group (B32)", () => {
  beforeEach(() => {
    switchTexts.mockReset().mockResolvedValue({ from: false, to: true, changed: true });
    listBuckets.mockReset().mockResolvedValue(BUCKETS);
  });

  it('a group missing on the account still lets texts on - they start when it is back', async () => {
    readBucketGroups.mockReset().mockResolvedValue([{ ...GROUPS[0], main: { ...GROUPS[0].main!, missingSince: new Date() } }, GROUPS[1]]);
    const { boss } = await setup();
    expect((await boss.post('/api/admin/config/buckets/antibiotics/texts').send({ on: true })).status).toBe(200);
  });

  it('off does not read the groups at all', async () => {
    readBucketGroups.mockReset();
    const { boss } = await setup();
    expect((await boss.post('/api/admin/config/buckets/weightloss/texts').send({ on: false })).status).toBe(200);
    expect(readBucketGroups).not.toHaveBeenCalled();
  });
});

describe('Overview', () => {
  it('defaults to today', async () => {
    const { boss } = await setup();
    await boss.get('/api/admin/overview');
    expect(getOverview).toHaveBeenCalledWith('today');
  });

  it.each(['today', '7d', '30d'])('accepts period=%s', async (period) => {
    const { boss } = await setup();
    expect((await boss.get(`/api/admin/overview?period=${period}`)).status).toBe(200);
    expect(getOverview).toHaveBeenCalledWith(period);
  });

  it('rejects an unknown period', async () => {
    const { boss } = await setup();
    const res = await boss.get('/api/admin/overview?period=all-time');

    expect(res.status).toBe(400);
    expect(getOverview).not.toHaveBeenCalled();
  });

  it('returns what the page shows and no call figures - removed 2026-09-28', async () => {
    const { boss } = await setup();
    const res = await boss.get('/api/admin/overview');

    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('callsBuilt');
    expect(res.body).not.toHaveProperty('funnel');
  });
});

describe('the DNC list', () => {
  it('shows every row by default, released included', async () => {
    const { boss } = await setup();
    await boss.get('/api/admin/dnc');

    // Hiding released rows would stop the list matching who is blocked.
    expect(listDnc.mock.calls[0][0].state).toBe('all');
  });

  it.each(['all', 'blocked', 'released'])('accepts state=%s', async (state) => {
    const { boss } = await setup();
    expect((await boss.get(`/api/admin/dnc?state=${state}`)).status).toBe(200);
    expect(listDnc.mock.calls[0][0].state).toBe(state);
  });

  it('rejects an unknown state', async () => {
    const { boss } = await setup();
    expect((await boss.get('/api/admin/dnc?state=deleted')).status).toBe(400);
    expect(listDnc).not.toHaveBeenCalled();
  });

  it('passes the search through', async () => {
    const { boss } = await setup();
    await boss.get('/api/admin/dnc?q=602');
    expect(listDnc.mock.calls[0][0].q).toBe('602');
  });

  it('pages', async () => {
    const { boss } = await setup();
    await boss.get('/api/admin/dnc?page=3');
    expect(listDnc.mock.calls[0][0].page).toBe(3);
  });

  it.each(['0', '-1', 'two', '1e20', '100001', '2.5'])('rejects page=%s - a 400, never a 500 from the offset (review M17)', async (page) => {
    const { boss } = await setup();
    expect((await boss.get(`/api/admin/dnc?page=${page}`)).status).toBe(400);
    expect(listDnc).not.toHaveBeenCalled();
  });

  it('returns the counts for every tab', async () => {
    const { boss } = await setup();
    listDnc.mockResolvedValue({
      rows: [],
      total: 3,
      page: 1,
      limit: 50,
      counts: { all: 5, blocked: 3, released: 2 },
    });

    const res = await boss.get('/api/admin/dnc?state=blocked');
    expect(res.body.counts).toEqual({ all: 5, blocked: 3, released: 2 });
  });
});
