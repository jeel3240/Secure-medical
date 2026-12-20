/**
 * The form's text (C17) with the database and EZ Texting replaced: what is under
 * test is the order - the row before the send, nothing sent without it - and what
 * each of EZ Texting's answers leads to. The SQL itself, every row and every
 * customer, is proved against Postgres by `scripts/list-calls-live-check.ts`.
 */
import { sendFormText, type FormTextSend } from './list-texts';

const statements: string[] = [];
let failWhen: RegExp | null = null;
let customer: { list_customer_id: number; list_id: number; phone: string | null; form_code: string | null } | null;
let insertedId: number | null;

const run = async (text: string, values: unknown[] = []) => {
  const sql = text.replace(/\s+/g, ' ').trim();
  statements.push(sql);
  if (failWhen?.test(sql)) throw new Error('database unavailable');
  if (/FROM calls c JOIN list_customers lc .*key_pressed = '2'/.test(sql)) return { rows: customer ? [customer] : [], rowCount: 1 };
  if (/^INSERT INTO list_texts/.test(sql)) return { rows: insertedId === null ? [] : [{ id: insertedId, values }], rowCount: insertedId === null ? 0 : 1 };
  if (/FOR UPDATE OF c, lc/.test(sql)) {
    return { rows: [{ list_customer_id: 9, list_id: 3, settled: false, tried_at: new Date(), tries: 0, result: 'form_sent' }], rowCount: 1 };
  }
  return { rows: [], rowCount: 1 };
};
jest.mock('./pool', () => ({ pool: { query: (text: string, values?: unknown[]) => run(text, values) } }));
const stopListCustomer = jest.fn(async () => true);
jest.mock('./list-dial', () => ({
  inTransaction: (fn: (q: unknown) => Promise<unknown>) => fn({ query: (text: string, values?: unknown[]) => run(text, values) }),
  stopListCustomer: (...a: unknown[]) => stopListCustomer(...(a as [])),
}));
jest.mock('./call-lists', () => ({
  readListWords: async () => ({
    callerName: 'Test caller',
    lines: { formText: 'eDrugstore: please update your contact details here: {link}' },
  }),
}));
jest.mock('./call-script', () => ({
  readListCallTries: async () => 5,
  readCallHours: async () => ({ startMinute: 660, endMinute: 1080, timeZone: 'America/Phoenix', days: new Set(['mon']), waitMinutes: 60 }),
}));
// The real client is never reached: every send below is the test's own.
jest.mock('../integrations/ezt-client', () => ({ sendMessage: () => Promise.reject(new Error('the real sendMessage was called')) }));

const CODE = 'A'.repeat(22);
const BASE = 'https://app.example.com';

beforeEach(() => {
  statements.length = 0;
  failWhen = null;
  customer = { list_customer_id: 9, list_id: 3, phone: '+15555550901', form_code: CODE };
  insertedId = 77;
  stopListCustomer.mockClear();
});

const sending = (answer: () => Promise<{ id: string }>) => {
  const order: string[] = [];
  const send: FormTextSend = jest.fn(async (phones: string[], body: string) => {
    order.push(`send after ${statements.length} statement(s): ${phones.join()} | ${body}`);
    return answer();
  });
  return { send, order };
};

describe('sendFormText', () => {
  it('sent: the row first, then the text - the link filled in - then sent with its record', async () => {
    const { send, order } = sending(async () => ({ id: 'EZT-1' }));
    expect(await sendFormText(42, { formBase: BASE, send })).toBe('sent');
    expect(order).toEqual([`send after 2 statement(s): +15555550901 | eDrugstore: please update your contact details here: ${BASE}/f/${CODE}`]);
    expect(statements[1]).toMatch(/^INSERT INTO list_texts .* ON CONFLICT \(list_customer_id\) WHERE state <> 'failed' DO NOTHING/);
    expect(statements[2]).toMatch(/SET state = 'sent', ezt_message_id = \$2/);
    expect(statements[3]).toMatch(/INSERT INTO activity_log/);
  });

  it('a text standing already - a second 2: nothing sent', async () => {
    insertedId = null;
    const { send } = sending(async () => ({ id: 'EZT-2' }));
    expect(await sendFormText(42, { formBase: BASE, send })).toBe('not_sent');
    expect(send).not.toHaveBeenCalled();
  });

  it('the row cannot be written: nothing sent, and nothing thrown', async () => {
    failWhen = /^INSERT INTO list_texts/;
    const { send } = sending(async () => ({ id: 'EZT-3' }));
    expect(await sendFormText(42, { formBase: BASE, send })).toBe('not_sent');
    expect(send).not.toHaveBeenCalled();
  });

  it('no code or no phone on the customer: nothing sent', async () => {
    const { send } = sending(async () => ({ id: 'EZT-4' }));
    customer = { list_customer_id: 9, list_id: 3, phone: '+15555550901', form_code: null };
    expect(await sendFormText(42, { formBase: BASE, send })).toBe('not_sent');
    customer = null;
    expect(await sendFormText(42, { formBase: BASE, send })).toBe('not_sent');
    expect(send).not.toHaveBeenCalled();
  });

  it('no answer in time: left sending - it may have gone - counted as sent, unconfirmed', async () => {
    const { send } = sending(() => Promise.reject(Object.assign(new Error('timeout'), { code: 'ECONNABORTED' })));
    expect(await sendFormText(42, { formBase: BASE, send })).toBe('unconfirmed');
    expect(statements.some((sql) => /UPDATE list_texts/.test(sql))).toBe(false);
    expect(statements.at(-1)).toMatch(/INSERT INTO activity_log/);
  });

  it('a blocked number: blocked, and the customer stopped - Form sent too', async () => {
    const { send } = sending(() => Promise.reject(Object.assign(new Error('blocked'), { name: 'BlockedNumberError' })));
    expect(await sendFormText(42, { formBase: BASE, send })).toBe('blocked');
    expect(statements).toContainEqual(expect.stringMatching(/SET state = 'blocked'/));
    expect(stopListCustomer).toHaveBeenCalledWith(expect.anything(), 9, 'dnc', { formSent: true });
  });

  it('refused: failed, the call and customer locked first, Form sent taken back, recorded', async () => {
    const { send } = sending(() => Promise.reject(Object.assign(new Error('refused'), { response: { status: 400, data: 'bad' } })));
    expect(await sendFormText(42, { formBase: BASE, send })).toBe('failed');
    const after = statements.slice(2);
    expect(after[0]).toMatch(/FOR UPDATE OF c, lc/);
    expect(after[1]).toMatch(/SET state = 'failed'/);
    expect(after[2]).toMatch(/UPDATE list_customers SET result = NULL/);
    expect(after[3]).toMatch(/INSERT INTO activity_log/);
  });

  it('the answer cannot be kept: nothing thrown - the text went', async () => {
    failWhen = /SET state = 'sent'/;
    const { send } = sending(async () => ({ id: 'EZT-5' }));
    expect(await sendFormText(42, { formBase: BASE, send })).toBe('sent');
  });
});
