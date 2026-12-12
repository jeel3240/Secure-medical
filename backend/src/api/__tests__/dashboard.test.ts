/**
 * `GET /api/dashboard` - docs/DASHBOARD.md. The database layer is mocked: who
 * may see it, the period and zone it is asked for, and whose "Me" it is are
 * under test. The SQL is proved by scripts/dashboard-live-check.ts.
 */
import request from 'supertest';
import { buildApp, seedUser, signIn } from './helpers';

const getDashboard = jest.fn();
jest.mock('../../db/dashboard', () => ({
  getDashboard: (viewer: unknown, period: unknown, tz: unknown) => getDashboard(viewer, period, tz),
}));
jest.mock('../../db/pool', () => ({ pool: { name: 'the pool' } }));

const PASSWORD = 'correct-horse-battery';

beforeEach(() => {
  getDashboard.mockReset().mockResolvedValue({ period: 'today', agents: [] });
});

async function setup() {
  const { app, users } = await buildApp();
  const maya = await seedUser(users, { email: 'maya@example.com', name: 'Maya', password: PASSWORD });
  const boss = await seedUser(users, { email: 'boss@example.com', name: 'Boss', role: 'superadmin', password: PASSWORD });
  await seedUser(users, { email: 'new@example.com', name: 'New', password: PASSWORD, mustChangePassword: true });
  return {
    app,
    mayaId: maya.id,
    bossId: boss.id,
    agent: await signIn(app, 'maya@example.com', PASSWORD),
    admin: await signIn(app, 'boss@example.com', PASSWORD),
    newcomer: await signIn(app, 'new@example.com', PASSWORD),
  };
}

describe('who sees the dashboard', () => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    expect((await request(app).get('/api/dashboard')).status).toBe(401);
    expect(getDashboard).not.toHaveBeenCalled();
  });

  it('lets an agent in - every signed-in person sees it (Jeel, 2026-12-12)', async () => {
    const { agent } = await setup();
    expect((await agent.get('/api/dashboard')).status).toBe(200);
  });

  it('lets a superadmin in', async () => {
    const { admin } = await setup();
    expect((await admin.get('/api/dashboard')).status).toBe(200);
  });

  it('waits for a new password first, as every screen does', async () => {
    const { newcomer } = await setup();
    const res = await newcomer.get('/api/dashboard');
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('password_change_required');
    expect(getDashboard).not.toHaveBeenCalled();
  });

  it.each(['post', 'put', 'patch', 'delete'] as const)('has no %s: it only reads', async (method) => {
    const { admin } = await setup();
    expect((await admin[method]('/api/dashboard').send({})).status).toBe(404);
  });
});

describe('what it is asked for', () => {
  it("is the viewer's own: Me is whoever asks", async () => {
    const { agent, admin, mayaId, bossId } = await setup();
    await agent.get('/api/dashboard');
    expect(getDashboard).toHaveBeenLastCalledWith({ id: mayaId }, 'today', undefined);
    await admin.get('/api/dashboard');
    expect(getDashboard).toHaveBeenLastCalledWith({ id: bossId }, 'today', undefined);
  });

  it('cannot be asked for someone else', async () => {
    const { agent, mayaId, bossId } = await setup();
    await agent.get(`/api/dashboard?agentId=${bossId}&userId=${bossId}`);
    expect(getDashboard).toHaveBeenLastCalledWith({ id: mayaId }, 'today', undefined);
  });

  it.each(['today', '7d', '30d'])('accepts period=%s', async (period) => {
    const { agent } = await setup();
    expect((await agent.get(`/api/dashboard?period=${period}`)).status).toBe(200);
    expect(getDashboard.mock.calls[0][1]).toBe(period);
  });

  it('passes the viewer\'s time zone on, for "today" and the days of the chart', async () => {
    const { agent } = await setup();
    await agent.get('/api/dashboard?tz=America/Phoenix');
    expect(getDashboard.mock.calls[0][2]).toBe('America/Phoenix');
  });

  it('rejects an unknown period', async () => {
    const { agent } = await setup();
    const res = await agent.get('/api/dashboard?period=all-time');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_period');
    expect(getDashboard).not.toHaveBeenCalled();
  });

  it('rejects a time zone that is not one', async () => {
    const { agent } = await setup();
    const res = await agent.get("/api/dashboard?tz=UTC'; DROP TABLE leads;--");
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_tz');
    expect(getDashboard).not.toHaveBeenCalled();
  });
});
