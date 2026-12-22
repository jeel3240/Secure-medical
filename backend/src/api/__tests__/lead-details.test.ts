/**
 * `POST /api/leads/:id/details` - a lead's name and email, as the agent holding
 * it types them (E06, PAY-PER-CALL.md "Name and email"). The database layer is
 * mocked; the route's contract is what is under test, and the live check
 * (`scripts/lead-detail-live-check.ts`) the write.
 */
import request from 'supertest';
import { buildApp, seedUser, signIn } from './helpers';
import type { Holding } from '../../db/holder';
import type { SaveLeadDetailsResult } from '../../db/lead-detail';

type SaveArgs = Parameters<typeof import('../../db/lead-detail').saveLeadDetails>;
const saveLeadDetails = jest.fn<Promise<SaveLeadDetailsResult>, SaveArgs>();
jest.mock('../../db/lead-detail', () => ({
  saveLeadDetails: (...a: SaveArgs) => saveLeadDetails(...a),
}));
const holding = jest.fn<Promise<Holding>, [number, number]>();
jest.mock('../../db/holder', () => ({
  holding: (...a: [number, number]) => holding(...a),
}));

const PASSWORD = 'correct-horse-battery';
const SAVED: SaveLeadDetailsResult = {
  ok: true,
  details: { firstName: 'Priya', lastName: null, email: 'priya@example.com' },
  changed: ['firstName', 'email'],
};

beforeEach(() => {
  holding.mockReset().mockResolvedValue({ status: 'mine' });
  saveLeadDetails.mockReset().mockResolvedValue(SAVED);
});

async function setup() {
  const { app, users } = await buildApp();
  await seedUser(users, { email: 'maya@example.com', name: 'Maya', password: PASSWORD });
  const agent = await signIn(app, 'maya@example.com', PASSWORD);
  return { app, agent };
}

describe("a lead's name and email (E06)", () => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    expect((await request(app).post('/api/leads/7/details').send({ firstName: 'Priya' })).status).toBe(401);
    expect(saveLeadDetails).not.toHaveBeenCalled();
  });

  it('saves what was typed, checked, as the signed-in agent - and says what changed', async () => {
    const { agent } = await setup();
    const res = await agent.post('/api/leads/7/details').send({ firstName: ' Priya ', lastName: '', email: 'priya@example.com', agentId: 999 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ details: SAVED.ok && SAVED.details, changed: ['firstName', 'email'] });
    expect(saveLeadDetails).toHaveBeenCalledWith(7, expect.any(Number), { firstName: 'Priya', lastName: null, email: 'priya@example.com' });
    expect(saveLeadDetails.mock.calls[0][1]).not.toBe(999);
  });

  it.each([
    ['not an email', { email: 'priya at example' }, { email: 'invalid' }],
    ['a name too long', { firstName: 'a'.repeat(101) }, { firstName: 'too_long' }],
    ['nothing at all', {}, { firstName: 'invalid' }],
  ])('%s: 400, by field, nothing saved', async (_, body, faults) => {
    const { agent } = await setup();
    const res = await agent.post('/api/leads/7/details').send(body);
    expect([res.status, res.body.error, res.body.faults]).toEqual([400, 'invalid_details', faults]);
    expect(saveLeadDetails).not.toHaveBeenCalled();
  });

  it.each<[string, Holding, number, string]>([
    ['not picked by anyone', { status: 'free' }, 409, 'not_picked'],
    ["someone else's", { status: 'other', holder: 'Sam' }, 409, 'already_claimed'],
    ['no such lead', { status: 'not_found' }, 404, 'not_found'],
  ])('a lead %s: refused before the body is read', async (_, held, status, error) => {
    holding.mockResolvedValue(held);
    const { agent } = await setup();
    const res = await agent.post('/api/leads/7/details').send({ email: 'not an email' });
    expect([res.status, res.body.error]).toEqual([status, error]);
    expect(saveLeadDetails).not.toHaveBeenCalled();
  });

  it('the lead gone by the time it saves: 404', async () => {
    saveLeadDetails.mockResolvedValue({ ok: false, why: 'not_found' });
    const { agent } = await setup();
    expect((await agent.post('/api/leads/7/details').send({ firstName: 'Priya' })).status).toBe(404);
  });
});
