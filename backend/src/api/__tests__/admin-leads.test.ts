/**
 * Admin > Leads: the route contract and its filters. The SQL is proved by
 * scripts/admin-leads-live-check.ts.
 *
 * A bad filter is refused with a 400, the same as on the queue and the DNC
 * list - until 2026-09-28 this route silently ignored one.
 */
import { buildApp, seedUser, signIn } from './helpers';

const listAdminLeads = jest.fn();
const listLeadBuckets = jest.fn();

jest.mock('../../db/leads', () => ({
  listAdminLeads: (opts: unknown) => listAdminLeads(opts),
  listLeadSources: async () => [],
  listLeadBuckets: () => listLeadBuckets(),
  lastPollAt: async () => null,
}));

const BUCKETS = [
  { key: 'antibiotics', name: 'Antibiotics' },
  { key: 'weightloss', name: 'Weight loss' },
];

const PASSWORD = 'correct-horse-battery';

beforeEach(() => {
  listAdminLeads.mockReset().mockResolvedValue({ rows: [], total: 0, page: 1, counts: {} });
  listLeadBuckets.mockReset().mockResolvedValue(BUCKETS);
});

async function setup() {
  const { app, users } = await buildApp();
  await seedUser(users, { email: 'maya@example.com', name: 'Maya', password: PASSWORD });
  await seedUser(users, { email: 'boss@example.com', name: 'Boss', role: 'superadmin', password: PASSWORD });
  return {
    agent: await signIn(app, 'maya@example.com', PASSWORD),
    boss: await signIn(app, 'boss@example.com', PASSWORD),
  };
}

it('turns away an agent', async () => {
  const { agent } = await setup();
  expect((await agent.get('/api/admin/leads')).status).toBe(403);
  expect(listAdminLeads).not.toHaveBeenCalled();
});

it('reads absent, empty and all as no filter', async () => {
  const { boss } = await setup();
  for (const qs of ['', 'status=&since=', 'status=all&since=all']) {
    expect((await boss.get(`/api/admin/leads?${qs}`)).status).toBe(200);
  }
  for (const [opts] of listAdminLeads.mock.calls) {
    expect(opts).toMatchObject({ status: 'all', since: undefined });
  }
});

it('passes a known status and time window through', async () => {
  const { boss } = await setup();
  const before = Date.now();
  expect((await boss.get('/api/admin/leads?status=working&since=24h')).status).toBe(200);
  const opts = listAdminLeads.mock.calls[0][0];
  expect(opts.status).toBe('working');
  expect(before - opts.since.getTime()).toBeGreaterThanOrEqual(24 * 3600_000 - 1000);
});

it.each([
  // The names retired on 2026-09-28 are refused, not quietly read as All.
  ['status=in_progress', 'invalid_status'],
  ['status=completed', 'invalid_status'],
  ['status=WORKING', 'invalid_status'],
  ['since=yesterday', 'invalid_since'],
  ['since=90d', 'invalid_since'],
  // The Call column's filter - T23. Its values only, as written.
  ['call=voicemail', 'invalid_call'],
  ['call=VOICEMAIL_LEFT', 'invalid_call'],
  ['call=all', 'invalid_call'],
  // The Bucket filter - B29. Buckets there are only, checked against the table.
  ['bucket=skincare', 'invalid_bucket'],
  ['bucket=antibiotics,skincare', 'invalid_bucket'],
])('rejects ?%s with 400 %s and never runs the query', async (qs, code) => {
  const { boss } = await setup();
  const res = await boss.get(`/api/admin/leads?${qs}`);
  expect(res.status).toBe(400);
  expect(res.body.error).toBe(code);
  expect(listAdminLeads).not.toHaveBeenCalled();
});

describe('the Call filter - T23', () => {
  it('is no filter when absent or empty', async () => {
    const { boss } = await setup();
    for (const qs of ['', 'call=']) {
      expect((await boss.get(`/api/admin/leads?${qs}`)).status).toBe(200);
    }
    for (const [opts] of listAdminLeads.mock.calls) {
      expect(opts.call).toBeUndefined();
    }
  });

  it.each(['none', 'calling', 'transferred', 'transfer_missed', 'callback_booked', 'link_sent', 'not_interested', 'voicemail_left',
    'no_response', 'hung_up', 'unanswered', 'opted_out', 'unknown'])('passes call=%s through', async (call) => {
    const { boss } = await setup();
    expect((await boss.get(`/api/admin/leads?call=${call}&status=working`)).status).toBe(200);
    expect(listAdminLeads.mock.calls[0][0]).toMatchObject({ call, status: 'working' });
  });
});

describe('the Bucket filter - B29', () => {
  it('is no filter when absent or empty', async () => {
    const { boss } = await setup();
    for (const qs of ['', 'bucket=', 'bucket=,']) {
      expect((await boss.get(`/api/admin/leads?${qs}`)).status).toBe(200);
    }
    for (const [opts] of listAdminLeads.mock.calls) {
      expect(opts.bucket).toBeUndefined();
    }
  });

  it('takes several buckets at once, however they are typed, with the other filters', async () => {
    const { boss } = await setup();
    expect((await boss.get('/api/admin/leads?bucket=Antibiotics,weightloss&status=needs_review')).status).toBe(200);
    expect(listAdminLeads.mock.calls[0][0]).toMatchObject({ bucket: ['antibiotics', 'weightloss'], status: 'needs_review' });
  });

  it('names the buckets there are when refusing one', async () => {
    const { boss } = await setup();
    const res = await boss.get('/api/admin/leads?bucket=skincare');
    expect(res.body.message).toBe('Bucket must be one of: antibiotics, weightloss.');
  });

  it('returns every bucket, for the filter - in the order the database lists them', async () => {
    const { boss } = await setup();
    const res = await boss.get('/api/admin/leads');
    expect(res.body.buckets).toEqual(BUCKETS);
  });

  it('refuses a bad filter of another kind before reading anything', async () => {
    const { boss } = await setup();
    expect((await boss.get('/api/admin/leads?status=nonsense&bucket=antibiotics')).status).toBe(400);
    expect(listLeadBuckets).not.toHaveBeenCalled();
  });
});
