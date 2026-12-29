/**
 * The EZ Texting client. First the dnc_list guard on sendMessage: honouring an
 * opt-out is a compliance obligation, so this is the test that matters most in
 * this file - the check lives inside the send path precisely so no caller can
 * forget it. Then groups and moving a contact (B20), checked against the calls
 * proved on the test account (docs/EZTEXTING-API.md, "Groups") - the move's
 * order is the point: add, then remove, so a failure between the two leaves the
 * person in both groups, never in neither. Then a contact read alone (B56). Last,
 * the 429 every call shares.
 */
jest.mock('../config', () => ({
  config: {
    ezt: { username: 'u', password: 'p', sendGroup: 'weightloss', group: 'weightloss', source: 'API' },
  },
}));

const poolQuery = jest.fn();
jest.mock('../db/pool', () => ({ pool: { query: (...a: unknown[]) => poolQuery(...(a as [string])) } }));

const get = jest.fn();
const post = jest.fn();
const del = jest.fn();
jest.mock('axios', () => ({
  __esModule: true,
  default: {
    get: (...a: unknown[]) => get(...(a as [])),
    post: (...a: unknown[]) => post(...(a as [])),
    delete: (...a: unknown[]) => del(...(a as [])),
  },
}));

import {
  BlockedNumberError,
  NoTextPermissionError,
  createGroup,
  EztRateLimitError,
  GROUP_NAME_MAX,
  listContacts,
  listGroups,
  moveContact,
  readContact,
  sendMessage,
} from './ezt-client';

beforeEach(() => {
  for (const fn of [get, post, del, poolQuery]) fn.mockReset();
  post.mockResolvedValue({ data: { id: 'sent-1' } });
});

/** No row in dnc_list for the numbers asked about. */
const notBlocked = () => poolQuery.mockResolvedValue({ rows: [], rowCount: 0 });

describe('sendMessage', () => {
  it('sends when the number is not blocked', async () => {
    notBlocked();

    const result = await sendMessage(['+16025550147'], 'hello');

    expect(result.id).toBe('sent-1');
    expect(post).toHaveBeenCalledTimes(1);
    // The API wants the number without the +.
    expect(post.mock.calls[0][1]).toMatchObject({ toNumbers: ['16025550147'], message: 'hello' });
  });

  it('refuses when the number is on dnc_list, and sends nothing', async () => {
    poolQuery.mockResolvedValue({ rows: [{ phone: '+16025550147' }], rowCount: 1 });

    await expect(sendMessage(['+16025550147'], 'hello')).rejects.toThrow(BlockedNumberError);
    expect(post).not.toHaveBeenCalled();
  });

  it('keeps the blocked numbers off the message, which is logged - on `phones` only (review H1)', async () => {
    poolQuery.mockResolvedValue({ rows: [{ phone: '+16025550147' }], rowCount: 1 });

    const err = await sendMessage(['+16025550147'], 'hello').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BlockedNumberError);
    expect((err as Error).message).toBe('Refusing to send: the number is on dnc_list');
    expect((err as BlockedNumberError).phones).toEqual(['+16025550147']);
  });

  it('refuses the whole send when any recipient is blocked', async () => {
    poolQuery.mockResolvedValue({ rows: [{ phone: '+15550000002' }], rowCount: 1 });

    await expect(sendMessage(['+15550000001', '+15550000002'], 'hi')).rejects.toThrow(
      BlockedNumberError
    );
    expect(post).not.toHaveBeenCalled();
  });

  it('refuses a number with no permission to be texted, and sends nothing (F02)', async () => {
    poolQuery.mockImplementation(async (sql: string) =>
      sql.includes('contact_permissions') ? { rows: [{ phone: '+15550000003' }], rowCount: 1 } : { rows: [], rowCount: 0 }
    );

    const err = await sendMessage(['+15550000003'], 'hello').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NoTextPermissionError);
    expect((err as Error).message).toBe('Refusing to send: the number has no permission to be texted');
    expect((err as NoTextPermissionError).phones).toEqual(['+15550000003']);
    expect(post).not.toHaveBeenCalled();
  });

  it('checks the DNC list, then the permission, before calling the API', async () => {
    const order: string[] = [];
    poolQuery.mockImplementation(async (sql: string) => {
      order.push(sql.includes('contact_permissions') ? 'permission' : 'dnc');
      return { rows: [], rowCount: 0 };
    });
    post.mockImplementation(async () => {
      order.push('post');
      return { data: { id: 'sent-1' } };
    });

    await sendMessage(['+16025550147'], 'hello');

    expect(order).toEqual(['dnc', 'permission', 'post']);
  });

  it('normalises a bare number before comparing, so it cannot slip through', async () => {
    poolQuery.mockResolvedValue({ rows: [], rowCount: 0 });

    await sendMessage(['16025550147'], 'hello');

    // dnc_list stores E.164; querying the bare form would match nothing.
    expect(poolQuery.mock.calls[0][1]).toEqual([['+16025550147']]);
  });

  it('refuses before touching the database when EZT_SEND_GROUP is unset', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { config } = require('../config') as { config: { ezt: { sendGroup: string } } };
    config.ezt.sendGroup = '';

    // Said as what it is: a switch, not a group of numbers allowed (review Q12, 2026-11-23).
    await expect(sendMessage(['+16025550147'], 'hello')).rejects.toThrow(/EZT_SEND_GROUP is not set\. It is the switch/);
    expect(poolQuery).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();

    config.ezt.sendGroup = 'weightloss';
  });
});

const BASE = 'https://a.eztexting.com/v1';
const AUTH = `Basic ${Buffer.from('u:p').toString('base64')}`;

/** An axios failure as axios throws it: the status and headers on `response`. */
const httpError = (status: number, headers: Record<string, unknown> = {}, data: unknown = '') =>
  Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, headers, data } });

const page = (content: { id: string; name: string; contactsCount?: number }[], last: boolean) => ({
  data: { content, last, totalElements: 0, totalPages: 0 },
});

describe('listGroups', () => {
  it('reads every page, 200 a page, until the last - ids and names only', async () => {
    get
      .mockResolvedValueOnce(page([{ id: '1', name: 'weightloss', contactsCount: -173 }], false))
      .mockResolvedValueOnce(page([{ id: '2', name: 'weightloss - sent', contactsCount: 9 }], true));

    expect(await listGroups()).toEqual([
      { id: '1', name: 'weightloss' },
      { id: '2', name: 'weightloss - sent' },
    ]);
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[0][0]).toBe(`${BASE}/contact-groups`);
    expect(get.mock.calls[0][1]).toMatchObject({ headers: { Authorization: AUTH }, timeout: 30_000, params: { size: 200, page: 0 } });
    expect(get.mock.calls[1][1]).toMatchObject({ params: { size: 200, page: 1 } });
  });

  it('stops on an empty page even if it is not marked last', async () => {
    get.mockResolvedValueOnce(page([{ id: '1', name: 'a' }], false)).mockResolvedValueOnce(page([], false));
    expect(await listGroups()).toEqual([{ id: '1', name: 'a' }]);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('gives up, loudly, rather than page for ever', async () => {
    get.mockResolvedValue(page([{ id: '1', name: 'a' }], false));
    await expect(listGroups()).rejects.toThrow(/still not on the last page after 50 pages/);
    expect(get).toHaveBeenCalledTimes(50);
  });
});

describe('createGroup', () => {
  it('posts the name and returns the id', async () => {
    post.mockResolvedValue({ data: { id: '47658723003' } });

    expect(await createGroup('Example group')).toBe('47658723003');
    expect(post).toHaveBeenCalledWith(`${BASE}/contact-groups`, { name: 'Example group' }, { headers: { Authorization: AUTH }, timeout: 30_000 });
  });

  it('sends a note when one is given', async () => {
    post.mockResolvedValue({ data: { id: '9' } });
    await createGroup('x', 'Moved here by the app');
    expect(post.mock.calls[0][1]).toEqual({ name: 'x', note: 'Moved here by the app' });
  });

  it(`refuses a name over ${GROUP_NAME_MAX} characters, or empty, before calling EZ Texting`, async () => {
    await expect(createGroup('Antibiotics - Added to app')).rejects.toThrow(/1 to 25 characters - "Antibiotics - Added to app" is 26/);
    await expect(createGroup('')).rejects.toThrow(/1 to 25 characters/);
    expect(post).not.toHaveBeenCalled();
  });

  it('takes a name of exactly 25 characters', async () => {
    post.mockResolvedValue({ data: { id: '9' } });
    await createGroup('x'.repeat(GROUP_NAME_MAX));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("leaves EZ Texting's refusal of a name already there to the caller", async () => {
    post.mockRejectedValue(httpError(400, {}, { detail: 'Contact list with name "x" already exists' }));
    await expect(createGroup('x')).rejects.toMatchObject({ response: { status: 400 } });
  });
});

describe('moveContact', () => {
  const added = (phone: string) => ({ data: [phone] });

  it('adds to the new group, then removes from the old - the number without its +', async () => {
    const order: string[] = [];
    post.mockImplementation(async () => {
      order.push('add');
      return added('14805550144');
    });
    del.mockImplementation(async () => {
      order.push('remove');
      return { data: ['14805550144'] };
    });

    await moveContact('+14805550144', '100', '200');

    expect(order).toEqual(['add', 'remove']);
    expect(post).toHaveBeenCalledWith(`${BASE}/contact-groups/200/contacts`, null, {
      headers: { Authorization: AUTH },
      timeout: 30_000,
      params: { phoneNumbers: '14805550144' },
    });
    expect(del).toHaveBeenCalledWith(`${BASE}/contact-groups/100/contacts`, {
      headers: { Authorization: AUTH },
      timeout: 30_000,
      params: { phoneNumbers: '14805550144' },
    });
  });

  it('a failed add removes nothing: the person stays in the old group', async () => {
    post.mockRejectedValue(httpError(400, {}, { detail: 'Contact group not found' }));
    await expect(moveContact('+14805550144', '100', '1')).rejects.toMatchObject({ response: { status: 400 } });
    expect(del).not.toHaveBeenCalled();
  });

  it('an add that does not name the number removes nothing', async () => {
    post.mockResolvedValue({ data: [] });
    await expect(moveContact('+14805550144', '100', '200')).rejects.toThrow(/did not name the number as added/);
    expect(del).not.toHaveBeenCalled();
  });

  it('a failed remove is left to the caller: the person is in both groups, and the next read moves them', async () => {
    post.mockResolvedValue(added('14805550144'));
    del.mockRejectedValue(httpError(500));
    await expect(moveContact('+14805550144', '100', '200')).rejects.toMatchObject({ response: { status: 500 } });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('refuses a move to the group it is from', async () => {
    await expect(moveContact('+14805550144', '100', '100')).rejects.toThrow(/the two groups are the same/);
    expect(post).not.toHaveBeenCalled();
  });

  it('puts a group id in the path safely', async () => {
    post.mockResolvedValue(added('14805550144'));
    del.mockResolvedValue({ data: [] });
    await moveContact('14805550144', 'a/b', 'c d');
    expect(post.mock.calls[0][0]).toBe(`${BASE}/contact-groups/c%20d/contacts`);
    expect(del.mock.calls[0][0]).toBe(`${BASE}/contact-groups/a%2Fb/contacts`);
  });
});

describe('readContact', () => {
  it('reads one contact alone by its number, without its + - its groups as they are now', async () => {
    const contact = { phoneNumber: '14805550144', source: 'API', createdAt: '2026-12-05T17:52:15Z', optOut: false, groups: [{ id: '200', name: 'b45 test - In app' }] };
    get.mockResolvedValue({ data: contact });

    expect(await readContact('+14805550144')).toEqual(contact);
    expect(get).toHaveBeenCalledWith(`${BASE}/contacts/14805550144`, { headers: { Authorization: AUTH }, timeout: 30_000 });
  });

  it('null for a number the account holds no contact of - a 404', async () => {
    get.mockRejectedValue(httpError(404, {}, { detail: 'Contact not found' }));
    expect(await readContact('14805550144')).toBeNull();
  });

  it('any other failure is thrown as it came; a 429 as its own error', async () => {
    const refused = httpError(500);
    get.mockRejectedValueOnce(refused);
    await expect(readContact('+14805550144')).rejects.toBe(refused);

    get.mockRejectedValueOnce(httpError(429, {}));
    await expect(readContact('+14805550144')).rejects.toBeInstanceOf(EztRateLimitError);
  });
});

describe('a 429, on every call', () => {
  it('is its own error, with the milliseconds EZ Texting gave', async () => {
    get.mockRejectedValue(httpError(429, { 'x-rate-limit-retry-after-milliseconds': '41250', 'retry-after': '42' }));
    const err = await listGroups().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EztRateLimitError);
    expect((err as EztRateLimitError).retryAfterMs).toBe(41250);
    expect((err as Error).name).toBe('EztRateLimitError');
    expect((err as Error).message).toBe('EZ Texting refused: too many requests - retry in 41250 ms');
  });

  it('falls back to Retry-After, in seconds, then to no wait at all', async () => {
    get.mockRejectedValueOnce(httpError(429, { 'retry-after': '42' }));
    expect(((await listContacts({ groupName: 'weightloss' }).catch((e: unknown) => e)) as EztRateLimitError).retryAfterMs).toBe(42_000);

    get.mockRejectedValueOnce(httpError(429, {}));
    const bare = (await listContacts({ groupName: 'weightloss' }).catch((e: unknown) => e)) as EztRateLimitError;
    expect(bare.retryAfterMs).toBeNull();
    expect(bare.message).toBe('EZ Texting refused: too many requests');
  });

  it('on the move: a 429 on the add removes nothing', async () => {
    post.mockRejectedValue(httpError(429, { 'retry-after': '5' }));
    await expect(moveContact('+14805550144', '100', '200')).rejects.toBeInstanceOf(EztRateLimitError);
    expect(del).not.toHaveBeenCalled();
  });

  it('on a send - it was not sent', async () => {
    poolQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    post.mockRejectedValue(httpError(429, {}));
    await expect(sendMessage(['+16025550147'], 'hi')).rejects.toBeInstanceOf(EztRateLimitError);
  });

  it('any other failure is thrown as it came - a timed-out send keeps its code, so it is still "unconfirmed"', async () => {
    poolQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    const timeout = Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' });
    post.mockRejectedValue(timeout);
    await expect(sendMessage(['+16025550147'], 'hi')).rejects.toBe(timeout);

    const refused = httpError(400);
    get.mockRejectedValue(refused);
    await expect(listContacts({ groupName: 'weightloss' })).rejects.toBe(refused);
  });
});
