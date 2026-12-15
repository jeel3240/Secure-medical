/**
 * `/api/call-lists` - docs/CALL-LISTS.md. The database layer is mocked: who may
 * use it, what each route accepts and refuses, and what it hands the database
 * are under test. The SQL is proved by scripts/call-lists-live-check.ts.
 */
import request from 'supertest';
import { DEFAULT_LIST_LINES, linkLength } from '../../core/list-lines';
import { SEGMENT_LIMIT } from '../../core/messages';
import type { TwilioSettings } from '../../twilio-settings';
import { buildApp, seedUser, signIn } from './helpers';

const changeLines = jest.fn();
jest.mock('../../db/call-lists', () => ({
  changeLines: (...args: unknown[]) => changeLines(...args),
}));
jest.mock('../../db/pool', () => ({ pool: { name: 'the pool' } }));

const PASSWORD = 'correct-horse-battery';

beforeEach(() => {
  changeLines.mockReset().mockResolvedValue({ changed: ['message'] });
});

async function setup(opts: Parameters<typeof buildApp>[0] = {}) {
  const { app, users } = await buildApp(opts);
  const maya = await seedUser(users, { email: 'maya@example.com', name: 'Maya', password: PASSWORD });
  await seedUser(users, { email: 'boss@example.com', name: 'Boss', role: 'superadmin', password: PASSWORD });
  return {
    app,
    mayaId: maya.id,
    agent: await signIn(app, 'maya@example.com', PASSWORD),
    admin: await signIn(app, 'boss@example.com', PASSWORD),
  };
}

const good = { lines: { ...DEFAULT_LIST_LINES, message: '  Hello from {caller_name}.  ' }, callerName: '  Test caller ' };

describe('PUT /api/call-lists/:id/lines', () => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    expect((await request(app).put('/api/call-lists/7/lines').send(good)).status).toBe(401);
    expect(changeLines).not.toHaveBeenCalled();
  });

  it('an agent changes them - every signed-in person may (Jeel, 2026-12-14); each trimmed, with who did it', async () => {
    const { agent, mayaId } = await setup();
    const res = await agent.put('/api/call-lists/7/lines').send(good);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ changed: ['message'] });
    expect(changeLines).toHaveBeenCalledWith(7, { ...DEFAULT_LIST_LINES, message: 'Hello from {caller_name}.' }, 'Test caller', mayaId);
  });

  it('a superadmin too', async () => {
    const { admin } = await setup();
    expect((await admin.put('/api/call-lists/7/lines').send(good)).status).toBe(200);
  });

  it('lines that cannot be saved: 400 invalid_lines, naming the line and the fault, nothing saved', async () => {
    const { agent } = await setup();
    const res = await agent.put('/api/call-lists/7/lines').send({ ...good, lines: { ...good.lines, ask: 'Press 1 now.' } });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'invalid_lines', line: 'ask', fault: 'ask_keys' });
    expect(changeLines).not.toHaveBeenCalled();
  });

  it('a line left out is an empty one', async () => {
    const { agent } = await setup();
    const { goodbye: _left, ...rest } = DEFAULT_LIST_LINES;
    const res = await agent.put('/api/call-lists/7/lines').send({ ...good, lines: rest });
    expect(res.body).toMatchObject({ error: 'invalid_lines', line: 'goodbye', fault: 'empty' });
  });

  it('the form text measured with this server\'s address: fits one, refused with a longer one', async () => {
    const base = 'https://app.example.com';
    const fits = { ...good, lines: { ...good.lines, formText: `${'x'.repeat(SEGMENT_LIMIT - linkLength(base))}{link}` } };
    // Only its address is read here.
    const twilio = { publicUrl: base } as TwilioSettings;
    const here = await setup({ twilio });
    expect((await here.agent.put('/api/call-lists/7/lines').send(fits)).status).toBe(200);
    const longer = await setup({ twilio: { ...twilio, publicUrl: `${base}x` } });
    expect((await longer.agent.put('/api/call-lists/7/lines').send(fits)).body).toMatchObject({ fault: 'form_text_too_long' });
  });

  it('a caller\'s name empty or over 50 characters: 400 invalid_caller_name', async () => {
    const { agent } = await setup();
    for (const callerName of ['   ', 'x'.repeat(51), undefined]) {
      const res = await agent.put('/api/call-lists/7/lines').send({ ...good, callerName });
      expect([res.status, res.body.error]).toEqual([400, 'invalid_caller_name']);
    }
    expect(changeLines).not.toHaveBeenCalled();
  });

  it('no such list: 404', async () => {
    const { agent } = await setup();
    changeLines.mockResolvedValue(null);
    expect((await agent.put('/api/call-lists/99/lines').send(good)).status).toBe(404);
  });

  it('an id that is not one: 404, nothing asked', async () => {
    const { agent } = await setup();
    for (const id of ['abc', '0', '-1', '1.5']) {
      expect((await agent.put(`/api/call-lists/${id}/lines`).send(good)).status).toBe(404);
    }
    expect(changeLines).not.toHaveBeenCalled();
  });
});
