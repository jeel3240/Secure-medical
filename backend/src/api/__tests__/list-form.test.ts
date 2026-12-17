/**
 * `/api/form` - a list customer's form (C18), docs/CALL-LISTS.md, "The form". The
 * database layer is mocked: what each route accepts and refuses with no session,
 * what it hands the database, and that its answer holds nothing but the form's
 * fields are under test. What `formFor` and `saveFormAnswers` read and write is
 * proved by scripts/call-lists-live-check.ts.
 */
import request from 'supertest';
import * as logModule from '../../lib/log';
import { FORM_MAX_REQUESTS } from '../list-form';
import { buildApp } from './helpers';

const formFor = jest.fn();
const saveFormAnswers = jest.fn();
jest.mock('../../db/list-form', () => ({
  formFor: (...args: unknown[]) => formFor(...args),
  saveFormAnswers: (...args: unknown[]) => saveFormAnswers(...args),
}));

const CODE = 'AbCdEfGhIjKlMnOpQrStUv';
const EXPIRES = new Date('2027-01-15T18:00:00.000Z');
const SHOWN = { phone: '+15555550101', email: null, street: null, apt: null, city: null, state: null, zip: null, contactBy: null };

beforeEach(() => {
  formFor.mockReset().mockResolvedValue({ kind: 'open', expiresAt: EXPIRES, full: false, emailHint: 't•••@example.com', knowledgeKey: 'antibiotics', shown: SHOWN });
  saveFormAnswers.mockReset().mockResolvedValue({ kind: 'saved', listCustomerId: 9, detailsId: 31 });
});

describe('GET /api/form/:code', () => {
  it('needs no session: the form, with the phone we called and the email hinted', async () => {
    const { app } = await buildApp();
    const res = await request(app).get(`/api/form/${CODE}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...SHOWN, emailHint: 't•••@example.com', brand: 'eDrugstore', expiresAt: EXPIRES.toISOString(), full: false });
    expect(formFor).toHaveBeenCalledWith(CODE);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('the form\'s fields and nothing more - never a first name, the file\'s email or a rep\'s details, whatever the database hands back', async () => {
    formFor.mockResolvedValue({
      kind: 'open',
      expiresAt: EXPIRES,
      full: true,
      emailHint: 'm•••@gmail.com',
      shown: { ...SHOWN, firstName: 'Maria', fileEmail: 'maria.k@gmail.com', repEmail: 'rep.typed@gmail.com' },
      firstName: 'Maria',
      email: 'maria.k@gmail.com',
    });
    const { app } = await buildApp();
    const res = await request(app).get(`/api/form/${CODE}`);
    expect(Object.keys(res.body).sort()).toEqual(
      ['apt', 'brand', 'city', 'contactBy', 'email', 'emailHint', 'expiresAt', 'full', 'phone', 'state', 'street', 'zip'].sort()
    );
    expect(JSON.stringify(res.body)).not.toMatch(/Maria|maria\.k|rep\.typed/);
    expect(res.body.full).toBe(true);
  });

  it("the brand is the list's bucket's - the client's name the customer heard, never the app's; none without a pack (C19)", async () => {
    const { app } = await buildApp();
    formFor.mockResolvedValueOnce({ kind: 'open', expiresAt: EXPIRES, full: false, emailHint: null, knowledgeKey: null, shown: SHOWN });
    expect((await request(app).get(`/api/form/${CODE}`)).body.brand).toBeNull();
    formFor.mockResolvedValueOnce({ kind: 'open', expiresAt: EXPIRES, full: false, emailHint: null, knowledgeKey: 'not_compiled_in', shown: SHOWN });
    expect((await request(app).get(`/api/form/${CODE}`)).body.brand).toBeNull();
    const res = await request(app).get(`/api/form/${CODE}`);
    expect(res.body.brand).toBe('eDrugstore');
    expect(JSON.stringify(res.body)).not.toMatch(/SM Call Center|Secure Medical/);
  });

  it('a code not shaped as one: 404 link_not_valid, with no query', async () => {
    const { app } = await buildApp();
    for (const bad of ['short', `${CODE}x`, `${CODE.slice(1)}=`, `${CODE.slice(1)}.`]) {
      const res = await request(app).get(`/api/form/${bad}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('link_not_valid');
    }
    expect(formFor).not.toHaveBeenCalled();
  });

  it('a code that is no one\'s: 404; past its month: 410 link_expired', async () => {
    const { app } = await buildApp();
    formFor.mockResolvedValueOnce({ kind: 'unknown' });
    expect((await request(app).get(`/api/form/${CODE}`)).body.error).toBe('link_not_valid');
    formFor.mockResolvedValueOnce({ kind: 'expired' });
    const expired = await request(app).get(`/api/form/${CODE}`);
    expect([expired.status, expired.body.error]).toEqual([410, 'link_expired']);
  });
});

describe('POST /api/form/:code', () => {
  const answers = { contactBy: 'email', phone: '(555) 555-0101', email: ' test@example.com ', state: 'az', zip: '85004-1234' };

  it('needs no session: saved, the answers checked before the database sees them', async () => {
    const { app } = await buildApp();
    const res = await request(app).post(`/api/form/${CODE}`).send(answers);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ saved: true });
    expect(saveFormAnswers).toHaveBeenCalledWith(CODE, {
      contactBy: 'email',
      phone: '+15555550101',
      email: 'test@example.com',
      street: null,
      apt: null,
      city: null,
      state: 'AZ',
      zip: '850041234',
    });
  });

  it('answers that cannot be saved: 400 invalid_answers with each field\'s fault, nothing saved', async () => {
    const { app } = await buildApp();
    const res = await request(app).post(`/api/form/${CODE}`).send({ contactBy: 'sms', zip: '8500' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'invalid_answers', faults: { phone: 'required', zip: 'invalid' } });
    expect(saveFormAnswers).not.toHaveBeenCalled();
  });

  it('a code not shaped as one: 404 before the answers are read or anything saved', async () => {
    const { app } = await buildApp();
    const res = await request(app).post('/api/form/not-a-code').send({});
    expect([res.status, res.body.error]).toEqual([404, 'link_not_valid']);
    expect(saveFormAnswers).not.toHaveBeenCalled();
  });

  it('no one\'s: 404; past its month: 410; its 20 taken: 409 too_many - lasting, unlike the limiter', async () => {
    const { app } = await buildApp();
    const send = () => request(app).post(`/api/form/${CODE}`).send(answers);
    saveFormAnswers.mockResolvedValueOnce({ kind: 'unknown' });
    expect([(await send()).status]).toEqual([404]);
    saveFormAnswers.mockResolvedValueOnce({ kind: 'expired', listCustomerId: 9 });
    const late = await send();
    expect([late.status, late.body.error]).toEqual([410, 'link_expired']);
    saveFormAnswers.mockResolvedValueOnce({ kind: 'too_many', listCustomerId: 9 });
    const twentyFirst = await send();
    expect([twentyFirst.status, twentyFirst.body.error]).toEqual([409, 'too_many']);
  });

  it('not JSON: 400, nothing saved', async () => {
    const { app } = await buildApp();
    const res = await request(app).post(`/api/form/${CODE}`).set('Content-Type', 'application/json').send('{"contactBy":');
    expect([res.status, res.body.error]).toEqual([400, 'invalid_json']);
    expect(saveFormAnswers).not.toHaveBeenCalled();
  });
});

describe('what the form logs', () => {
  it('saved and refused, by the customer\'s id - never the code; an unhandled error\'s path with the code hidden', async () => {
    const logged: unknown[] = [];
    const info = jest.spyOn(logModule.log, 'info').mockImplementation((event, fields) => void logged.push({ event, ...fields }));
    const error = jest.spyOn(logModule.log, 'error').mockImplementation((event, fields) => void logged.push({ event, ...fields }));
    const { app } = await buildApp();
    await request(app).post(`/api/form/${CODE}`).send({ contactBy: 'sms', phone: '5555550101' });
    saveFormAnswers.mockResolvedValueOnce({ kind: 'too_many', listCustomerId: 9 });
    await request(app).post(`/api/form/${CODE}`).send({ contactBy: 'sms', phone: '5555550101' });
    await request(app).post(`/api/form/${CODE}`).send({ contactBy: 'sms' });
    formFor.mockRejectedValueOnce(new Error('database down'));
    expect((await request(app).get(`/api/form/${CODE}`)).status).toBe(500);
    info.mockRestore();
    error.mockRestore();

    expect(logged).toEqual([
      { event: 'list_form.saved', listCustomerId: 9, detailsId: 31 },
      { event: 'list_form.refused', reason: 'too_many', listCustomerId: 9 },
      { event: 'list_form.refused', reason: 'invalid', fields: ['phone'] },
      expect.objectContaining({ event: 'http.unhandled', path: '/api/form/:code' }),
    ]);
    expect(JSON.stringify(logged)).not.toContain(CODE);
  });
});

describe('the limiter', () => {
  it(`${FORM_MAX_REQUESTS} requests from an address in its window, then 429 too_many_requests - opening and sending alike`, async () => {
    const { app } = await buildApp();
    for (let i = 0; i < FORM_MAX_REQUESTS; i++) {
      const res = i % 2 === 0 ? await request(app).get(`/api/form/${CODE}`) : await request(app).post(`/api/form/${CODE}`).send({ contactBy: 'sms', phone: '5555550101' });
      expect(res.status).toBe(200);
    }
    const res = await request(app).get(`/api/form/${CODE}`);
    expect([res.status, res.body.error]).toEqual([429, 'too_many_requests']);
    expect(formFor).toHaveBeenCalledTimes(FORM_MAX_REQUESTS / 2);
  });
});
