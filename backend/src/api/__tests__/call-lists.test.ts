/**
 * `/api/call-lists` - docs/CALL-LISTS.md. The database layer is mocked: who may
 * use it, what each route accepts and refuses, and what it hands the database
 * are under test. The SQL is proved by scripts/call-lists-live-check.ts.
 */
import request from 'supertest';
import { DEFAULT_LIST_LINES, linkLength } from '../../core/list-lines';
import { SEGMENT_LIMIT } from '../../core/messages';
import type { TwilioSettings } from '../../twilio-settings';
import { resultsDisposition } from '../call-lists';
import { ALL_RESULT_COLUMNS } from '../../core/call-list-file';
import { buildApp, seedUser, signIn } from './helpers';

const changeLines = jest.fn();
const createList = jest.fn();
const listSummary = jest.fn();
const lists = jest.fn();
const moveList = jest.fn();
const readListWords = jest.fn();
const listCustomers = jest.fn();
const listResults = jest.fn();
jest.mock('../../db/call-lists', () => ({
  listResults: (...args: unknown[]) => listResults(...args),
  readListWords: (...args: unknown[]) => readListWords(...args),
  listCustomers: (...args: unknown[]) => listCustomers(...args),
  moveList: (...args: unknown[]) => moveList(...args),
  changeLines: (...args: unknown[]) => changeLines(...args),
  createList: (...args: unknown[]) => createList(...args),
  listSummary: (...args: unknown[]) => listSummary(...args),
  lists: (...args: unknown[]) => lists(...args),
}));
const bucketByKey = jest.fn();
const listBuckets = jest.fn();
jest.mock('../../db/buckets', () => ({
  bucketByKey: (...args: unknown[]) => bucketByKey(...args),
  listBuckets: (...args: unknown[]) => listBuckets(...args),
}));
const readCallListsOn = jest.fn();
jest.mock('../../db/call-script', () => ({ readCallListsOn: (...args: unknown[]) => readCallListsOn(...args) }));
jest.mock('../../db/pool', () => ({ pool: { name: 'the pool' } }));

const PASSWORD = 'correct-horse-battery';
const SUMMARY = { id: 12, name: 'December', rows: 2, toCall: 2 };
const PAGE = {
  customers: [
    {
      id: 40,
      row: 1,
      customerId: 'C-1',
      firstName: 'Test',
      phone: '+15555550101',
      phoneGiven: '555-555-0101',
      tries: 2,
      result: null,
      setAside: null,
      status: null,
    },
  ],
  total: 1,
  page: 1,
  pageSize: 50,
};

beforeEach(() => {
  changeLines.mockReset().mockResolvedValue({ changed: ['message'] });
  createList.mockReset().mockResolvedValue(12);
  listSummary.mockReset().mockResolvedValue(SUMMARY);
  lists.mockReset().mockResolvedValue([SUMMARY]);
  moveList.mockReset().mockResolvedValue({ ok: true, from: 'draft', to: 'calling', setAside: 0 });
  bucketByKey.mockReset().mockImplementation(async (_q: unknown, key: string) => (key === 'antibiotics' ? 1 : null));
  readCallListsOn.mockReset().mockResolvedValue(false);
  readListWords.mockReset().mockResolvedValue({ lines: DEFAULT_LIST_LINES, callerName: 'Test caller' });
  listCustomers.mockReset().mockResolvedValue(PAGE);
  listResults.mockReset().mockResolvedValue({
    name: 'December customers',
    header: ['Customer ID', 'Phone', 'Result'],
    rows: [
      ['C-1', '(555) 555-0101', 'reached'],
      ['C-2', '=1+1', 'to call'],
    ],
  });
  listBuckets.mockReset().mockResolvedValue([
    { id: 1, key: 'antibiotics', name: 'Antibiotics', textsOn: true, callsOn: true, packed: true },
    { id: 2, key: 'weightloss', name: 'Weight loss', textsOn: false, callsOn: false, packed: false },
  ]);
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

const good = { lines: { ...DEFAULT_LIST_LINES, message: '  Hello from {caller_name}.  ' } };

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
    expect(changeLines).toHaveBeenCalledWith(7, { ...DEFAULT_LIST_LINES, message: 'Hello from {caller_name}.' }, mayaId);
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

  it('a caller\'s name sent is not taken: every list\'s is Seri\'s (Jeel, 2026-12-16)', async () => {
    const { agent, mayaId } = await setup();
    const res = await agent.put('/api/call-lists/7/lines').send({ ...good, callerName: 'Chris' });
    expect(res.status).toBe(200);
    expect(changeLines).toHaveBeenCalledWith(7, { ...DEFAULT_LIST_LINES, message: 'Hello from {caller_name}.' }, mayaId);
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

describe('POST /api/call-lists - the upload (C07)', () => {
  const FILE = 'Customer ID,First Name,Email,Phone,Product\nC-1,Ann,ann@example.com,(555) 555-0101,Amoxicillin\nC-2,Bo,,555.555.0102,\n';
  const query = 'name=%20December%20&bucket=antibiotics&fileName=december.csv';
  const upload = (agent: Awaited<ReturnType<typeof setup>>['agent'], q = query, body = FILE, type = 'text/csv') =>
    agent.post(`/api/call-lists?${q}`).set('Content-Type', type).send(body);

  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    expect((await request(app).post(`/api/call-lists?${query}`).set('Content-Type', 'text/csv').send(FILE)).status).toBe(401);
    expect(createList).not.toHaveBeenCalled();
  });

  it('an agent uploads a file: 201 with its summary, every row read and handed over with who did it', async () => {
    const { agent, mayaId } = await setup();
    const res = await upload(agent);
    expect(res.status).toBe(201);
    expect(res.body).toEqual(SUMMARY);
    expect(createList).toHaveBeenCalledWith({
      name: 'December',
      bucketId: 1,
      callerName: 'Seri',
      fileName: 'december.csv',
      by: mayaId,
      rows: [
        { line: 1, customerId: 'C-1', firstName: 'Ann', email: 'ann@example.com', phoneGiven: '(555) 555-0101', phone: '+15555550101', product: 'Amoxicillin' },
        { line: 2, customerId: 'C-2', firstName: 'Bo', email: null, phoneGiven: '555.555.0102', phone: '+15555550102', product: null },
      ],
    });
    expect(listSummary).toHaveBeenCalledWith(12);
  });

  it('a file saved as plain text or by Excel is read too', async () => {
    const { agent } = await setup();
    expect((await upload(agent, query, FILE, 'text/plain')).status).toBe(201);
    expect((await upload(agent, query, FILE, 'application/vnd.ms-excel')).status).toBe(201);
  });

  it('a file fault: 400 with its code and line, nothing stored', async () => {
    const { agent } = await setup();
    const unclosed = await upload(agent, query, 'First Name,Phone\nAnn,5555550101\n"Bo,5555550102');
    expect([unclosed.status, unclosed.body.error, unclosed.body.line]).toEqual([400, 'not_csv', 2]);
    const noPhone = await upload(agent, query, 'First Name,Mobile\nAnn,5555550101');
    expect([noPhone.status, noPhone.body.error, noPhone.body.line]).toEqual([400, 'no_phone_column', undefined]);
    expect(createList).not.toHaveBeenCalled();
  });

  it('not a text file at all: not_csv', async () => {
    const { agent } = await setup();
    const res = await upload(agent, query, '{"a":1}', 'application/json');
    expect([res.status, res.body.error]).toEqual([400, 'not_csv']);
  });

  it('an unknown bucket, or none: 400 unknown_bucket', async () => {
    const { agent } = await setup();
    expect((await upload(agent, query.replace('antibiotics', 'nope'))).body.error).toBe('unknown_bucket');
    expect((await upload(agent, query.replace('&bucket=antibiotics', ''))).body.error).toBe('unknown_bucket');
    expect(createList).not.toHaveBeenCalled();
  });

  it('a list name empty or over 100 characters: 400 invalid_name', async () => {
    const { agent } = await setup();
    expect((await upload(agent, query.replace('name=%20December%20', 'name=%20%20'))).body.error).toBe('invalid_name');
    expect((await upload(agent, query.replace('name=%20December%20', `name=${'x'.repeat(101)}`))).body.error).toBe('invalid_name');
  });

  it("a caller's name is not asked for: Seri's, whatever is sent (Jeel, 2026-12-16)", async () => {
    const { agent } = await setup();
    expect((await upload(agent, `${query}&callerName=Chris`)).status).toBe(201);
    expect(createList).toHaveBeenCalledWith(expect.objectContaining({ callerName: 'Seri' }));
  });

  it('a file over 20 MB: 413, nothing read', async () => {
    const { agent } = await setup();
    const big = `First Name,Phone\n${'Ann,5555550101\n'.repeat(Math.ceil((20 * 1024 * 1024) / 15) + 10)}`;
    const res = await upload(agent, query, big);
    expect([res.status, res.body.error]).toEqual([413, 'too_large']);
    expect(createList).not.toHaveBeenCalled();
  });
});

describe('GET /api/call-lists and /:id (C07)', () => {
  it('every list, and whether list calls are on - to anyone signed in', async () => {
    const { agent, app } = await setup();
    expect((await request(app).get('/api/call-lists')).status).toBe(401);
    const res = await agent.get('/api/call-lists');
    expect([res.status, res.body]).toEqual([200, { lists: [SUMMARY], listsOn: false }]);
  });

  it('one list; 404 for none or an id that is not one', async () => {
    const { agent } = await setup();
    expect((await agent.get('/api/call-lists/12')).body).toEqual(SUMMARY);
    listSummary.mockResolvedValue(null);
    expect((await agent.get('/api/call-lists/99')).status).toBe(404);
    expect((await agent.get('/api/call-lists/abc')).status).toBe(404);
  });
});

describe('POST /api/call-lists/:id/start, /pause, /resume, /cancel (C08)', () => {
  it.each(['start', 'pause', 'resume', 'cancel'])('%s: anyone signed in, with who did it - the list back', async (action) => {
    const { agent, app, mayaId } = await setup();
    expect((await request(app).post(`/api/call-lists/12/${action}`)).status).toBe(401);
    const res = await agent.post(`/api/call-lists/12/${action}`);
    expect([res.status, res.body]).toEqual([200, SUMMARY]);
    expect(moveList).toHaveBeenCalledWith(12, action, mayaId);
  });

  it('from the wrong state: 409 wrong_state', async () => {
    const { agent } = await setup();
    moveList.mockResolvedValue({ ok: false, reason: 'wrong_state' });
    const res = await agent.post('/api/call-lists/12/pause');
    expect([res.status, res.body.error]).toEqual([409, 'wrong_state']);
  });

  it('list calls off on this server: 409 lists_off', async () => {
    const { agent } = await setup();
    moveList.mockResolvedValue({ ok: false, reason: 'lists_off' });
    const res = await agent.post('/api/call-lists/12/start');
    expect([res.status, res.body.error]).toEqual([409, 'lists_off']);
  });

  it('no such list, or an id that is not one: 404', async () => {
    const { agent } = await setup();
    moveList.mockResolvedValue({ ok: false, reason: 'not_found' });
    expect((await agent.post('/api/call-lists/99/start')).status).toBe(404);
    moveList.mockClear();
    expect((await agent.post('/api/call-lists/abc/start')).status).toBe(404);
    expect(moveList).not.toHaveBeenCalled();
  });

  it('no other action', async () => {
    const { agent } = await setup();
    expect((await agent.post('/api/call-lists/12/finish')).status).toBe(404);
  });
});

describe('GET /api/call-lists/buckets (C20)', () => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    expect((await request(app).get('/api/call-lists/buckets')).status).toBe(401);
    expect(listBuckets).not.toHaveBeenCalled();
  });

  it("every bucket's key and name for an agent - the upload's picker; nothing of its switches", async () => {
    const { agent } = await setup();
    const res = await agent.get('/api/call-lists/buckets');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { key: 'antibiotics', name: 'Antibiotics' },
      { key: 'weightloss', name: 'Weight loss' },
    ]);
  });

  it('is not taken for a list called "buckets"', async () => {
    const { agent } = await setup();
    await agent.get('/api/call-lists/buckets');
    expect(listSummary).not.toHaveBeenCalled();
  });
});

describe('GET /api/call-lists/:id/lines (C20)', () => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    expect((await request(app).get('/api/call-lists/7/lines')).status).toBe(401);
  });

  it("a list's lines, to edit - no caller's name: not changed there", async () => {
    const { agent } = await setup();
    const res = await agent.get('/api/call-lists/7/lines');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ lines: DEFAULT_LIST_LINES });
    expect(readListWords).toHaveBeenCalledWith({ name: 'the pool' }, 7);
  });

  it('no such list: 404, as an id that is no list', async () => {
    const { agent } = await setup();
    readListWords.mockResolvedValueOnce(null);
    expect((await agent.get('/api/call-lists/7/lines')).status).toBe(404);
    expect((await agent.get('/api/call-lists/x/lines')).status).toBe(404);
  });
});

describe('GET /api/call-lists/:id/customers (C21)', () => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    expect((await request(app).get('/api/call-lists/7/customers')).status).toBe(401);
    expect(listCustomers).not.toHaveBeenCalled();
  });

  it("a list's first page of customers, to an agent: every customer, nothing filtered", async () => {
    const { agent } = await setup();
    const res = await agent.get('/api/call-lists/7/customers');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PAGE);
    expect(listCustomers).toHaveBeenCalledWith(7, { page: 1, result: undefined, status: undefined, q: undefined });
  });

  it('a page, a result, a status and a search, handed over as asked - the search trimmed', async () => {
    const { agent } = await setup();
    await agent.get('/api/call-lists/7/customers').query({ page: '3', result: 'form_sent', status: 'email', q: '  C-10 ' });
    expect(listCustomers).toHaveBeenLastCalledWith(7, { page: 3, result: 'form_sent', status: 'email', q: 'C-10' });
  });

  it('to call, and each reason set aside, are results to filter by too', async () => {
    const { agent } = await setup();
    for (const result of ['to_call', 'dnc', 'bad_number', 'duplicate', 'already_lead', 'other_list', 'stopped_lead']) {
      expect((await agent.get('/api/call-lists/7/customers').query({ result })).status).toBe(200);
      expect(listCustomers).toHaveBeenLastCalledWith(7, expect.objectContaining({ result }));
    }
  });

  it('an empty filter is no filter', async () => {
    const { agent } = await setup();
    await agent.get('/api/call-lists/7/customers?result=&status=&q=&page=');
    expect(listCustomers).toHaveBeenLastCalledWith(7, { page: 1, result: undefined, status: undefined, q: undefined });
  });

  it('an unknown result or status, one given twice, or a page that is not one: 400, nothing read', async () => {
    const { agent } = await setup();
    const refused = async (query: string, error: string) => {
      const res = await agent.get(`/api/call-lists/7/customers?${query}`);
      expect([res.status, res.body.error]).toEqual([400, error]);
    };
    await refused('result=answered', 'invalid_result');
    await refused('result=Reached', 'invalid_result');
    await refused('result=reached&result=dnc', 'invalid_result');
    await refused('status=phone', 'invalid_status');
    await refused('status=sms&status=email', 'invalid_status');
    await refused('q=a&q=b', 'invalid_q');
    await refused('page=0', 'invalid_page');
    await refused('page=2.5', 'invalid_page');
    expect(listCustomers).not.toHaveBeenCalled();
  });

  it('no such list: 404; an id that is not one: 404, nothing read', async () => {
    const { agent } = await setup();
    listCustomers.mockResolvedValueOnce(null);
    expect((await agent.get('/api/call-lists/7/customers')).status).toBe(404);
    expect((await agent.get('/api/call-lists/x/customers')).status).toBe(404);
    expect(listCustomers).toHaveBeenCalledTimes(1);
  });
});

describe('GET /api/call-lists/:id/results.csv (C25)', () => {
  it('turns away anyone not signed in', async () => {
    const { app } = await setup();
    expect((await request(app).get('/api/call-lists/7/results.csv')).status).toBe(401);
    expect(listResults).not.toHaveBeenCalled();
  });

  it('an agent downloads it: a CSV attachment named for the list, every row, the download recorded with who', async () => {
    const { agent, mayaId } = await setup();
    const res = await agent.get('/api/call-lists/7/results.csv');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="December customers results.csv"; filename*=UTF-8''December%20customers%20results.csv`
    );
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.text).toBe("﻿Customer ID,Phone,Result\r\nC-1,(555) 555-0101,reached\r\nC-2,'=1+1,to call\r\n");
    expect(listResults).toHaveBeenCalledWith(7, mayaId, ALL_RESULT_COLUMNS);
  });

  it('some columns (C30): the keys asked for, in the file\'s order, whatever order they came in', async () => {
    const { agent, mayaId } = await setup();
    const res = await agent.get('/api/call-lists/7/results.csv?columns=result,customer_id,on_dnc');
    expect(res.status).toBe(200);
    expect(listResults).toHaveBeenCalledWith(7, mayaId, ['customer_id', 'result', 'on_dnc']);
  });

  it('columns that are not the file\'s, none, or asked twice: 400 invalid_columns, nothing read or recorded', async () => {
    const { agent } = await setup();
    for (const query of ['columns=customer_id,salary', 'columns=', 'columns=,', 'columns=result&columns=tries']) {
      const res = await agent.get(`/api/call-lists/7/results.csv?${query}`);
      expect([query, res.status, res.body.error]).toEqual([query, 400, 'invalid_columns']);
    }
    expect(listResults).not.toHaveBeenCalled();
  });

  it('no such list: 404; an id that is not one: 404, nothing read', async () => {
    const { agent } = await setup();
    listResults.mockResolvedValueOnce(null);
    expect((await agent.get('/api/call-lists/7/results.csv')).status).toBe(404);
    expect((await agent.get('/api/call-lists/x/results.csv')).status).toBe(404);
    expect(listResults).toHaveBeenCalledTimes(1);
  });

  it("a list's name with other letters: plain in filename, as it is in filename*", () => {
    expect(resultsDisposition('Liste d\'été / "2026"')).toBe(
      `attachment; filename="Liste d__t_ _ _2026_ results.csv"; filename*=UTF-8''Liste%20d%27%C3%A9t%C3%A9%20%2F%20%222026%22%20results.csv`
    );
  });
});
