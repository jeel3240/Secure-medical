/**
 * `/api/list-customers` (C22): a list customer's page and a note on it - every
 * signed-in person's. The database is replaced; what the read hides and what a
 * note writes are proved against a real one (`scripts/call-lists-live-check.ts`).
 */
import request from 'supertest';
import { buildApp, seedUser, signIn } from './helpers';

const listCustomerPage = jest.fn();
const addListCustomerNote = jest.fn();
const setListStatus = jest.fn();
const confirmEmail = jest.fn();
const saveDetails = jest.fn();
jest.mock('../../db/list-customers', () => ({
  listCustomerPage: (...args: unknown[]) => listCustomerPage(...args),
  addListCustomerNote: (...args: unknown[]) => addListCustomerNote(...args),
  setListStatus: (...args: unknown[]) => setListStatus(...args),
  confirmEmail: (...args: unknown[]) => confirmEmail(...args),
  saveDetails: (...args: unknown[]) => saveDetails(...args),
}));

const PASSWORD = 'correct-horse-battery';
const PAGE = {
  customer: { id: 40, row: 3, customerId: 'C-3', firstName: 'Test', phone: '+15555550103' },
  list: { id: 7, name: 'December', state: 'calling', bucket: { key: 'antibiotics', name: 'Antibiotics' } },
  form: { state: 'sent', expiresAt: '2027-01-15T17:00:00.000Z' },
  texts: [{ id: 1, at: '2026-12-15T17:00:00.000Z', state: 'sent', body: 'eDrugstore: https://example.com/f/••••' }],
  calls: [],
  details: [],
  notes: [],
  history: [],
};
const NOTE = { id: 5, at: '2026-12-16T09:00:00.000Z', author: 'Maya', body: 'Call after 5' };

beforeEach(() => {
  listCustomerPage.mockReset().mockResolvedValue(PAGE);
  addListCustomerNote.mockReset().mockResolvedValue(NOTE);
  setListStatus.mockReset().mockResolvedValue({ changed: true, blocked: false });
  confirmEmail.mockReset().mockResolvedValue({ email: 'test@example.com', changed: true });
  saveDetails.mockReset().mockResolvedValue({ detailsId: 12, changed: ['phone'] });
});

async function setup() {
  const { app, users } = await buildApp();
  const maya = await seedUser(users, { email: 'maya@example.com', name: 'Maya', password: PASSWORD });
  return { app, mayaId: maya.id, agent: await signIn(app, 'maya@example.com', PASSWORD) };
}

describe('GET /api/list-customers/:id', () => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    expect((await request(app).get('/api/list-customers/40')).status).toBe(401);
    expect(listCustomerPage).not.toHaveBeenCalled();
  });

  it("the customer's page, to an agent - the text's link as read, its code hidden", async () => {
    const { agent } = await setup();
    const res = await agent.get('/api/list-customers/40');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PAGE);
    expect(listCustomerPage).toHaveBeenCalledWith(40);
  });

  it('no such customer: 404; an id that is not one: 404, nothing read', async () => {
    const { agent } = await setup();
    listCustomerPage.mockResolvedValueOnce(null);
    expect((await agent.get('/api/list-customers/40')).status).toBe(404);
    for (const bad of ['x', '0', '-3', '2.5']) {
      expect((await agent.get(`/api/list-customers/${bad}`)).status).toBe(404);
    }
    expect(listCustomerPage).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/list-customers/:id/notes', () => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    expect((await request(app).post('/api/list-customers/40/notes').send({ body: 'Hi' })).status).toBe(401);
    expect(addListCustomerNote).not.toHaveBeenCalled();
  });

  it('a note by an agent: 201 with it - trimmed, with who wrote it', async () => {
    const { agent, mayaId } = await setup();
    const res = await agent.post('/api/list-customers/40/notes').send({ body: '  Call after 5 ' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ note: NOTE });
    expect(addListCustomerNote).toHaveBeenCalledWith(40, mayaId, 'Call after 5');
  });

  it("a note empty, not text, or over 5,000 characters: 400 as a lead's is, nothing saved", async () => {
    const { agent } = await setup();
    const refused = async (body: unknown, error: string) => {
      const res = await agent.post('/api/list-customers/40/notes').send(body as object);
      expect([res.status, res.body.error]).toEqual([400, error]);
    };
    await refused({ body: '   ' }, 'invalid_body');
    await refused({}, 'invalid_body');
    await refused({ body: 12 }, 'invalid_body');
    await refused({ body: 'x'.repeat(5001) }, 'body_too_long');
    expect(addListCustomerNote).not.toHaveBeenCalled();
  });

  it('5,000 characters exactly is a note', async () => {
    const { agent } = await setup();
    expect((await agent.post('/api/list-customers/40/notes').send({ body: 'x'.repeat(5000) })).status).toBe(201);
  });

  it('no such customer: 404; an id that is not one: 404, nothing written', async () => {
    const { agent } = await setup();
    addListCustomerNote.mockResolvedValueOnce(null);
    expect((await agent.post('/api/list-customers/40/notes').send({ body: 'Hi' })).status).toBe(404);
    expect((await agent.post('/api/list-customers/x/notes').send({ body: 'Hi' })).status).toBe(404);
    expect(addListCustomerNote).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/list-customers/:id/status (C24)', () => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    expect((await request(app).post('/api/list-customers/40/status').send({ status: 'sms' })).status).toBe(401);
    expect(setListStatus).not.toHaveBeenCalled();
  });

  it('SMS or Email by an agent: set, with who', async () => {
    const { agent, mayaId } = await setup();
    const res = await agent.post('/api/list-customers/40/status').send({ status: 'email' });
    expect([res.status, res.body]).toEqual([200, { changed: true, blocked: false }]);
    expect(setListStatus).toHaveBeenCalledWith(40, 'email', mayaId);
  });

  it('Remove without confirmRemove: 400 confirm_required, nothing set - with it: set, the number blocked', async () => {
    const { agent, mayaId } = await setup();
    for (const body of [{ status: 'remove' }, { status: 'remove', confirmRemove: 'true' }, { status: 'remove', confirmRemove: 1 }]) {
      const res = await agent.post('/api/list-customers/40/status').send(body);
      expect([res.status, res.body.error]).toEqual([400, 'confirm_required']);
    }
    expect(setListStatus).not.toHaveBeenCalled();
    setListStatus.mockResolvedValueOnce({ changed: true, blocked: true });
    const res = await agent.post('/api/list-customers/40/status').send({ status: 'remove', confirmRemove: true });
    expect([res.status, res.body]).toEqual([200, { changed: true, blocked: true }]);
    expect(setListStatus).toHaveBeenCalledWith(40, 'remove', mayaId);
  });

  it('no status, or one that is not SMS, Email or Remove: 400 invalid_status, nothing set', async () => {
    const { agent } = await setup();
    for (const body of [{}, { status: 'phone' }, { status: 'SMS' }, { status: ['sms'] }]) {
      const res = await agent.post('/api/list-customers/40/status').send(body);
      expect([res.status, res.body.error]).toEqual([400, 'invalid_status']);
    }
    expect(setListStatus).not.toHaveBeenCalled();
  });

  it('no such customer: 404', async () => {
    const { agent } = await setup();
    setListStatus.mockResolvedValueOnce(null);
    expect((await agent.post('/api/list-customers/40/status').send({ status: 'sms' })).status).toBe(404);
    expect((await agent.post('/api/list-customers/x/status').send({ status: 'sms' })).status).toBe(404);
  });
});

describe('POST /api/list-customers/:id/email/confirm (C24)', () => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    expect((await request(app).post('/api/list-customers/40/email/confirm')).status).toBe(401);
  });

  it('the newest email confirmed, with who', async () => {
    const { agent, mayaId } = await setup();
    const res = await agent.post('/api/list-customers/40/email/confirm');
    expect([res.status, res.body]).toEqual([200, { email: 'test@example.com', changed: true }]);
    expect(confirmEmail).toHaveBeenCalledWith(40, mayaId);
  });

  it('no email to confirm: 409 no_email; no such customer: 404', async () => {
    const { agent } = await setup();
    confirmEmail.mockResolvedValueOnce({ refused: 'no_email' });
    const res = await agent.post('/api/list-customers/40/email/confirm');
    expect([res.status, res.body.error]).toEqual([409, 'no_email']);
    confirmEmail.mockResolvedValueOnce(null);
    expect((await agent.post('/api/list-customers/40/email/confirm')).status).toBe(404);
  });
});

describe('POST /api/list-customers/:id/details (C24)', () => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    expect((await request(app).post('/api/list-customers/40/details').send({ phone: '5555550101' })).status).toBe(401);
    expect(saveDetails).not.toHaveBeenCalled();
  });

  it("a rep's details, read as the form's: the phone as E.164, the state in capitals, the ZIP+4 with no dash, blanks none", async () => {
    const { agent, mayaId } = await setup();
    const res = await agent.post('/api/list-customers/40/details').send({
      phone: '(555) 555-0101',
      email: ' new@example.com ',
      street: '1 Test St',
      apt: '',
      city: 'Testville',
      state: 'az',
      zip: '85001-1234',
      contactBy: 'sms',
    });
    expect([res.status, res.body]).toEqual([200, { detailsId: 12, changed: ['phone'] }]);
    expect(saveDetails).toHaveBeenCalledWith(
      40,
      { phone: '+15555550101', email: 'new@example.com', street: '1 Test St', apt: null, city: 'Testville', state: 'AZ', zip: '850011234' },
      mayaId
    );
  });

  it('each bad field named: 400 invalid_details, nothing saved', async () => {
    const { agent } = await setup();
    const res = await agent.post('/api/list-customers/40/details').send({ phone: 'not a phone', email: 'nope', state: 'ZZ', zip: '123', city: 'x'.repeat(201) });
    expect([res.status, res.body.error, res.body.faults]).toEqual([
      400,
      'invalid_details',
      { phone: 'invalid', email: 'invalid', state: 'invalid', zip: 'invalid', city: 'too_long' },
    ]);
    expect(saveDetails).not.toHaveBeenCalled();
  });

  it('nothing given: 400 invalid_details, a version needs something in it', async () => {
    const { agent } = await setup();
    const res = await agent.post('/api/list-customers/40/details').send({ phone: ' ', email: '' });
    expect([res.status, res.body.faults]).toEqual([400, { phone: 'required' }]);
    expect(saveDetails).not.toHaveBeenCalled();
  });

  it('no such customer: 404', async () => {
    const { agent } = await setup();
    saveDetails.mockResolvedValueOnce(null);
    expect((await agent.post('/api/list-customers/40/details').send({ phone: '5555550101' })).status).toBe(404);
  });
});
