/**
 * Setting a disposition, and the confirmation the DNC one requires.
 * The database layer is mocked; the route contract is what is under test.
 * The transaction and the block itself are proved by
 * scripts/dispositions-live-check.ts.
 */
import request from 'supertest';
import { buildApp, seedUser, signIn } from './helpers';
import type { SetDispositionResult } from '../../db/dispositions';
import type { Holding } from '../../db/holder';

// The route calls one of setDisposition's two forms - a Closed with its reason, a DNC with none.
type SetArgs = [leadId: number, agentId: number, value: 'closed' | 'dnc', reason?: string];
const setDisposition = jest.fn<Promise<SetDispositionResult>, SetArgs>();
jest.mock('../../db/dispositions', () => ({
  setDisposition: (...a: SetArgs) => setDisposition(...a),
}));

// Every write on a lead now checks the caller holds it first. These tests are
// about the route itself, so the caller holds the lead unless a test says
// otherwise; holder-guard.test.ts covers the refusals.
const holding = jest.fn<Promise<Holding>, [number, number]>();
jest.mock('../../db/holder', () => ({
  holding: (...a: [number, number]) => holding(...a),
}));
beforeEach(() => {
  holding.mockReset();
  holding.mockResolvedValue({ status: 'mine' });
});

const PASSWORD = 'correct-horse-battery';

const A_DISPOSITION = {
  id: 1,
  leadId: 7,
  agentId: 1,
  agentName: 'Maya',
  value: 'closed' as const,
  reason: 'sold' as const,
  conversationId: 12,
  createdAt: '2026-09-26T10:00:00.000Z',
  blockedNumber: false,
  released: true,
};

beforeEach(() => {
  setDisposition.mockReset();
  setDisposition.mockResolvedValue({ ok: true, disposition: A_DISPOSITION });
});

async function setup() {
  const { app, users } = await buildApp();
  await seedUser(users, { email: 'maya@example.com', name: 'Maya', password: PASSWORD });
  const agent = await signIn(app, 'maya@example.com', PASSWORD);
  return { app, agent };
}

describe('setting a disposition', () => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    const res = await request(app).post('/api/leads/7/dispositions').send({ value: 'closed', reason: 'sold' });

    expect(res.status).toBe(401);
    expect(setDisposition).not.toHaveBeenCalled();
  });

  it('records it against the caller', async () => {
    const { agent } = await setup();
    const res = await agent.post('/api/leads/7/dispositions').send({ value: 'closed', reason: 'sold' });

    expect(res.status).toBe(201);
    expect(res.body.disposition).toEqual(A_DISPOSITION);
    const [leadId, , value] = setDisposition.mock.calls[0];
    expect(leadId).toBe(7);
    expect(value).toBe('closed');
  });

  it('accepts closed without a confirmation', async () => {
    const { agent } = await setup();
    expect((await agent.post('/api/leads/7/dispositions').send({ value: 'closed', reason: 'sold' })).status).toBe(201);
  });

  it('accepts a value in any case, with padding', async () => {
    const { agent } = await setup();
    const res = await agent.post('/api/leads/7/dispositions').send({ value: '  Closed ', reason: 'sold' });

    expect(res.status).toBe(201);
    expect(setDisposition.mock.calls[0][2]).toBe('closed');
  });

  it.each([
    ['missing', {}],
    ['empty', { value: '' }],
    ['not in the list', { value: 'maybe_later' }],
    // Retired 2026-09-28: old rows keep them, new writes may not.
    ...['sold', 'interested', 'callback_set', 'no_answer', 'voicemail', 'not_interested', 'wrong_number'].map(
      (value) => [`retired: ${value}`, { value }] as [string, object]
    ),
    ['not a string', { value: 3 }],
  ])('rejects a value that is %s', async (_label, payload) => {
    const { agent } = await setup();
    const res = await agent.post('/api/leads/7/dispositions').send(payload);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_disposition');
    expect(setDisposition).not.toHaveBeenCalled();
  });

  it('answers 404 for a lead that does not exist', async () => {
    const { agent } = await setup();
    setDisposition.mockResolvedValue({ ok: false, reason: 'lead_not_found' });

    expect((await agent.post('/api/leads/999/dispositions').send({ value: 'closed', reason: 'sold' })).status).toBe(404);
  });

  it('is append-only: the same value twice is two rows, not an error', async () => {
    const { agent } = await setup();

    expect((await agent.post('/api/leads/7/dispositions').send({ value: 'closed', reason: 'sold' })).status).toBe(201);
    expect((await agent.post('/api/leads/7/dispositions').send({ value: 'closed', reason: 'sold' })).status).toBe(201);
    expect(setDisposition).toHaveBeenCalledTimes(2);
  });
});

describe('why it was closed - B04', () => {
  it('is saved with the outcome', async () => {
    const { agent } = await setup();
    const res = await agent.post('/api/leads/7/dispositions').send({ value: 'closed', reason: 'sold' });

    expect(res.status).toBe(201);
    expect(setDisposition.mock.calls[0]).toEqual([7, expect.any(Number), 'closed', 'sold']);
  });

  it.each([['not_interested'], ['wrong_number'], ['  Wrong_Number ']])('takes %j', async (reason) => {
    const { agent } = await setup();
    expect((await agent.post('/api/leads/7/dispositions').send({ value: 'closed', reason })).status).toBe(201);
    expect(setDisposition.mock.calls[0][3]).toBe(reason.trim().toLowerCase());
  });

  it.each([
    ['absent', { value: 'closed' }],
    ['null', { value: 'closed', reason: null }],
    ['empty', { value: 'closed', reason: '' }],
    ['blank', { value: 'closed', reason: '   ' }],
  ])('is required since B52: a Closed with it %s is refused, nothing saved', async (_label, payload) => {
    const { agent } = await setup();
    const res = await agent.post('/api/leads/7/dispositions').send(payload);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('reason_required');
    expect(res.body.message).toBe('Say why it was closed: Sold, Not interested or Wrong number.');
    expect(setDisposition).not.toHaveBeenCalled();
  });

  it.each([
    ['not one of the three', { value: 'closed', reason: 'moved_away' }],
    ['not a string', { value: 'closed', reason: 1 }],
    ['given with DNC', { value: 'dnc', confirmDnc: true, reason: 'wrong_number' }],
  ])('is refused when it is %s', async (_label, payload) => {
    const { agent } = await setup();
    const res = await agent.post('/api/leads/7/dispositions').send(payload);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_reason');
    expect(setDisposition).not.toHaveBeenCalled();
  });

  it('is left out of DNC: none given, none saved', async () => {
    const { agent } = await setup();
    setDisposition.mockResolvedValue({ ok: true, disposition: { ...A_DISPOSITION, value: 'dnc', reason: null, blockedNumber: true } });

    expect((await agent.post('/api/leads/7/dispositions').send({ value: 'dnc', confirmDnc: true })).status).toBe(201);
    expect(setDisposition.mock.calls[0]).toEqual([7, expect.any(Number), 'dnc']);
  });

  it('DNC still needs none: an empty one is none, not an error', async () => {
    const { agent } = await setup();
    setDisposition.mockResolvedValue({ ok: true, disposition: { ...A_DISPOSITION, value: 'dnc', reason: null, blockedNumber: true } });

    expect((await agent.post('/api/leads/7/dispositions').send({ value: 'dnc', confirmDnc: true, reason: '' })).status).toBe(201);
  });
});

describe('the DNC disposition', () => {
  it('is refused without an explicit confirmation', async () => {
    const { agent } = await setup();
    const res = await agent.post('/api/leads/7/dispositions').send({ value: 'dnc' });

    // A mis-click must not block a number that only a START can unblock.
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('confirm_required');
    expect(setDisposition).not.toHaveBeenCalled();
  });

  it.each([
    ['false', false],
    ['a truthy string', 'yes'],
    ['1', 1],
  ])('is refused when confirmDnc is %s', async (_label, confirmDnc) => {
    const { agent } = await setup();
    const res = await agent.post('/api/leads/7/dispositions').send({ value: 'dnc', confirmDnc });

    expect(res.status).toBe(400);
    expect(setDisposition).not.toHaveBeenCalled();
  });

  it('goes through when confirmed', async () => {
    const { agent } = await setup();
    setDisposition.mockResolvedValue({
      ok: true,
      disposition: { ...A_DISPOSITION, value: 'dnc', blockedNumber: true },
    });

    const res = await agent.post('/api/leads/7/dispositions').send({ value: 'dnc', confirmDnc: true });

    expect(res.status).toBe(201);
    // The screen shows a different confirmation when the number was blocked.
    expect(res.body.disposition.blockedNumber).toBe(true);
  });

  it('needs no confirmation for Closed', async () => {
    const { agent } = await setup();
    const res = await agent.post('/api/leads/7/dispositions').send({ value: 'closed', reason: 'sold' });

    expect(res.status).toBe(201);
  });
});
