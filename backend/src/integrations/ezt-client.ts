/**
 * The EZ Texting client: contacts read by group, texts sent, groups listed and
 * created, a contact moved between groups. How each call behaves, with the test
 * behind it, is docs/EZTEXTING-API.md.
 */
import axios from 'axios';
import { config } from '../config';
import { GROUP_NAME_MAX } from '../core/bucket-groups';

/**
 * The longest group name EZ Texting accepts: a longer one is a 400, "size must
 * be between 1 and 25" (EZTEXTING-API.md, "Groups", 2026-12-02). Kept with the
 * buckets' group rules (`core/bucket-groups.ts`), which build a name from it.
 */
export { GROUP_NAME_MAX };

const BASE_URL = 'https://a.eztexting.com/v1';

/**
 * How long a call to EZ Texting may take. Without a limit a connection that
 * hangs is waited on for ever: the worker - one loop for the poll, the retries
 * and the expiry sweep - stops without an error, and a webhook holds its reply.
 * Generous, because a send that is cut off may still have gone out
 * (`db/outbound.ts`, "unconfirmed").
 */
const TIMEOUT_MS = 30_000;

// size outside this set returns 400 - for contacts and for groups alike.
const ALLOWED_PAGE_SIZES = [10, 20, 50, 100, 200];

/**
 * A stop for `listGroups`' paging: 10,000 groups at 200 a page. The account
 * holds about forty; past this, `last` is not being honoured and the loop
 * would never end.
 */
const MAX_GROUP_PAGES = 50;

export interface EztGroup {
  id: string;
  name: string;
  note?: string;
  contactsCount?: number;
}

// Shape confirmed against the live account. Note there is no contact id
// field: phoneNumber is the only stable identity.
export interface EztContact {
  phoneNumber: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  note?: string;
  source: string;
  values?: Record<string, unknown>;
  createdAt: string;
  optOut: boolean;
  groups: EztGroup[];
}

export interface EztPage<T> {
  content: T[];
  last: boolean;
  totalElements: number;
  totalPages: number;
}

export interface ListContactsOptions {
  groupName: string;
  page?: number;
  size?: number;
  source?: string;
}

export interface SendMessageResult {
  id: string;
}

const authHeader = () => {
  const raw = `${config.ezt.username}:${config.ezt.password}`;
  return `Basic ${Buffer.from(raw).toString('base64')}`;
};

/** What every call sends: Basic auth and the timeout. */
const requestOptions = () => ({ headers: { Authorization: authHeader() }, timeout: TIMEOUT_MS });

/**
 * Raised for a 429: the account's requests for the minute are spent - 200 a
 * minute, for the whole account, in a fixed window (EZTEXTING-API.md, "Rate
 * limit"). Its own type so a caller can stop for the cycle and go on next time,
 * rather than count every call after it as failed. `retryAfterMs` is EZ
 * Texting's own wait, when it gave one.
 */
export class EztRateLimitError extends Error {
  constructor(readonly retryAfterMs: number | null) {
    super(`EZ Texting refused: too many requests${retryAfterMs === null ? '' : ` - retry in ${retryAfterMs} ms`}`);
    this.name = 'EztRateLimitError';
  }
}

/** The wait a 429 names: its milliseconds header, else `Retry-After` in seconds. */
function retryAfterMs(headers: Record<string, unknown> | undefined): number | null {
  const read = (key: string): number | null => {
    const value = headers?.[key];
    const n = value === undefined || value === null || value === '' ? NaN : Number(value);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  const ms = read('x-rate-limit-retry-after-milliseconds');
  if (ms !== null) return ms;
  const seconds = read('retry-after');
  return seconds === null ? null : seconds * 1000;
}

/**
 * One call to EZ Texting, its body returned. A 429 becomes `EztRateLimitError`;
 * every other failure is thrown as it came, so a timed-out send is still told
 * from a refused one by its code (`db/outbound.ts`, `isUnconfirmed`).
 */
async function ezt<T>(request: () => Promise<{ data: T }>): Promise<T> {
  try {
    return (await request()).data;
  } catch (err) {
    const response = (err as { response?: { status?: number; headers?: Record<string, unknown> } } | null)?.response;
    if (response?.status === 429) throw new EztRateLimitError(retryAfterMs(response.headers));
    throw err;
  }
}

export async function listContacts(options: ListContactsOptions): Promise<EztPage<EztContact>> {
  const { groupName, page = 0, size = 50, source = 'API' } = options;

  if (!groupName) {
    throw new Error('listContacts requires a groupName: the account holds real contacts');
  }
  if (!ALLOWED_PAGE_SIZES.includes(size)) {
    throw new Error(`size must be one of ${ALLOWED_PAGE_SIZES.join(', ')}`);
  }

  return ezt(() =>
    axios.get<EztPage<EztContact>>(`${BASE_URL}/contacts`, {
      ...requestOptions(),
      params: {
        'filters[groupName][like]': groupName,
        'filters[source][eq]': source,
        sort: 'createdAt,desc',
        size,
        page,
      },
    })
  );
}

/**
 * Every group on the account, by id and name - all pages, 200 a page. The
 * groups' `contactsCount` is left out: the account shows one below zero, so it
 * is not a count to trust.
 */
export async function listGroups(): Promise<EztGroup[]> {
  const groups: EztGroup[] = [];
  for (let page = 0; page < MAX_GROUP_PAGES; page++) {
    const data = await ezt(() =>
      axios.get<EztPage<EztGroup>>(`${BASE_URL}/contact-groups`, { ...requestOptions(), params: { size: 200, page } })
    );
    groups.push(...data.content.map(({ id, name }) => ({ id, name })));
    if (data.last || data.content.length === 0) return groups;
  }
  throw new Error(`listGroups: still not on the last page after ${MAX_GROUP_PAGES} pages`);
}

/**
 * Creates a group, returning its id. A name over `GROUP_NAME_MAX` is refused
 * here, before EZ Texting's 400; a name already on the account is refused by
 * EZ Texting ("Contact list with name ... already exists"), so two groups never
 * share a name. `note` is the group's note, kept with it.
 */
export async function createGroup(name: string, note?: string): Promise<string> {
  if (name.length === 0 || name.length > GROUP_NAME_MAX) {
    throw new Error(`createGroup: a group name is 1 to ${GROUP_NAME_MAX} characters - "${name}" is ${name.length}`);
  }
  const body = note === undefined ? { name } : { name, note };
  const data = await ezt(() => axios.post<{ id: string }>(`${BASE_URL}/contact-groups`, body, requestOptions()));
  return data.id;
}

/**
 * Moves a contact from one group to the other through the group endpoints -
 * never `POST /v1/contacts`, which writes the whole contact. **The add comes
 * first**, and the remove only once EZ Texting has named the number as added:
 * a failure in between leaves the person in both groups, where the next read
 * finds them and moves them again - never in neither. Both steps are safe to
 * repeat: adding someone already in a group, or removing someone not in it, is a
 * 200 (EZTEXTING-API.md, "Groups").
 *
 * The add would create a contact for a number the account does not hold, so
 * `phone` is one just read from `fromGroupId`. E.164 or bare, as elsewhere.
 */
export async function moveContact(phone: string, fromGroupId: string, toGroupId: string): Promise<void> {
  if (fromGroupId === toGroupId) {
    throw new Error('moveContact: the two groups are the same');
  }
  const number = fromE164(phone);
  const options = { ...requestOptions(), params: { phoneNumbers: number } };

  const added = await ezt(() =>
    axios.post<string[]>(`${BASE_URL}/contact-groups/${encodeURIComponent(toGroupId)}/contacts`, null, options)
  );
  if (!Array.isArray(added) || !added.includes(number)) {
    throw new Error('moveContact: EZ Texting did not name the number as added, so it was left in its group');
  }
  await ezt(() => axios.delete<string[]>(`${BASE_URL}/contact-groups/${encodeURIComponent(fromGroupId)}/contacts`, options));
}

/**
 * One contact read alone, by its number - `GET /v1/contacts/{phone}` - its groups
 * as they are now. **The contacts list is not**: it lags behind a move by a
 * minute or more, listing a contact in the group it was just moved out of, while
 * this read shows the move at once (EZTEXTING-API.md, "The list lags behind a
 * move", B56) - so the poller reads each person alone before taking them in.
 * Null when the account holds no contact of that number, a 404. E.164 or bare,
 * as elsewhere.
 */
export async function readContact(phone: string): Promise<EztContact | null> {
  const number = fromE164(phone);
  try {
    return await ezt(() => axios.get<EztContact>(`${BASE_URL}/contacts/${encodeURIComponent(number)}`, requestOptions()));
  } catch (err) {
    if ((err as { response?: { status?: number } } | null)?.response?.status === 404) return null;
    throw err;
  }
}

/**
 * The contact's group with this id, if it is in it - how the poller confirms a
 * contact listed for a group's name is really in that group (B24): the name
 * filter is EZ Texting's `like`, and a name can change, an id never.
 */
export function groupWithId(contact: EztContact, groupId: string): EztGroup | undefined {
  return (contact.groups ?? []).find((group) => String(group.id) === groupId);
}

/** Contacts come back without a leading +; E.164 for our own storage. */
export function toE164(phoneNumber: string): string {
  return `+${phoneNumber}`;
}

/** ...and the send endpoint wants them without the + again. */
export function fromE164(phone: string): string {
  return phone.replace(/^\+/, '');
}

/**
 * Raised when a send is refused because the number has opted out. The numbers
 * are on `phones`, never in the message: every `sms.failed` line logs the
 * message (`errText`), and a number there reached the logs (review H1,
 * 2026-11-22).
 */
export class BlockedNumberError extends Error {
  constructor(readonly phones: string[]) {
    super(`Refusing to send: ${phones.length === 1 ? 'the number is' : `${phones.length} numbers are`} on dnc_list`);
    this.name = 'BlockedNumberError';
  }
}

/**
 * Raised when a send is refused because a number has no permission to be texted
 * (F01, F02; docs/PERMISSIONS.md): only a lead from EZ Texting, or a list
 * customer who pressed 2, may be texted. As with `BlockedNumberError`, the numbers
 * are on `phones`, never in the message.
 */
export class NoTextPermissionError extends Error {
  constructor(readonly phones: string[]) {
    super(`Refusing to send: ${phones.length === 1 ? 'the number has' : `${phones.length} numbers have`} no permission to be texted`);
    this.name = 'NoTextPermissionError';
  }
}

/**
 * The numbers among these with no permission to be texted - no `text` grant in
 * `contact_permissions` - read immediately before sending, after the DNC check.
 * Lazily loaded, as `blockedAmong`.
 */
async function unpermittedAmong(phones: string[]): Promise<string[]> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { pool } = require('../db/pool') as typeof import('../db/pool');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { mayTextSql } = require('../db/permissions') as typeof import('../db/permissions');
  const normalised = phones.map((p) => (p.startsWith('+') ? p : toE164(p)));
  const { rows } = await pool.query(`SELECT p AS phone FROM unnest($1::text[]) AS p WHERE NOT ${mayTextSql('p')}`, [normalised]);
  return rows.map((r: { phone: string }) => r.phone);
}

/**
 * The opted-out numbers among these, read immediately before sending.
 *
 * Loaded lazily so this module stays importable without a database - it is
 * otherwise a pure HTTP client, and its own tests do not need one.
 */
async function blockedAmong(phones: string[]): Promise<string[]> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { pool } = require('../db/pool') as typeof import('../db/pool');

  // dnc_list stores E.164. Callers pass E.164 today, but comparing a bare
  // number against a stored +1... would silently match nothing and send to a
  // blocked phone, so normalise rather than trust.
  const normalised = phones.map((p) => (p.startsWith('+') ? p : toE164(p)));

  const { rows } = await pool.query(
    'SELECT phone FROM dnc_list WHERE phone = ANY($1::text[]) AND released_at IS NULL',
    [normalised]
  );
  return rows.map((r: { phone: string }) => r.phone);
}

/**
 * Sends one SMS to one or more numbers.
 *
 * Checks `dnc_list` immediately before sending, every time, then that every number
 * may be texted (F02). The poller checks
 * before it creates a lead, which covers the opener, but that leaves the gap
 * this closes: a reply in the flow going out minutes after a STOP that arrived
 * from somewhere else. Honouring an opt-out is a compliance obligation, not a
 * nicety, so the check lives here where no caller can forget it.
 */
export async function sendMessage(toPhones: string[], message: string): Promise<SendMessageResult> {
  if (!config.ezt.sendGroup) {
    throw new Error(
      'Refusing to send: EZT_SEND_GROUP is not set. It is the switch that lets this server send ' +
        'texts - any value turns sending on (docs/ENVIRONMENT.md, EZT_SEND_GROUP).'
    );
  }

  const blocked = await blockedAmong(toPhones);
  if (blocked.length > 0) {
    throw new BlockedNumberError(blocked);
  }
  // Only a phone with a text permission is texted (F02, docs/PERMISSIONS.md) - here,
  // beside the DNC check, so no caller can forget it.
  const unpermitted = await unpermittedAmong(toPhones);
  if (unpermitted.length > 0) {
    throw new NoTextPermissionError(unpermitted);
  }

  return ezt(() =>
    axios.post<SendMessageResult>(`${BASE_URL}/messages`, { toNumbers: toPhones.map(fromE164), message }, requestOptions())
  );
}
