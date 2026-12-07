/**
 * Local testing only: proves the EZ Texting client's group calls (B20) on the
 * test account - `listGroups`, `createGroup`, `moveContact` - before anything
 * relies on them. docs/EZTEXTING-API.md, "Groups", holds what it found.
 *
 *   docker compose exec api npm run dev:ezt-groups
 *
 * or, with no stack running - no worker polling the account meanwhile:
 *
 *   cd backend && node --env-file=../.env -r ts-node/register/transpile-only scripts/dev-ezt-groups.ts
 *
 * It makes everything it touches and deletes it all at the end, even when a
 * check fails: two new groups named `zzb20-...` - no poller reads them, as
 * every contacts query names its own group - and one made-up contact,
 * +1 480 555 0144, which it first checks is not on the account. Nothing is
 * texted. It never touches a group or a contact it did not make: the account
 * also holds production's group.
 *
 * About twenty-five requests of the account's 200 a minute, shared with
 * everything else that calls it - so it is never run in a loop, and it does not
 * push the account into a 429 to see one: `X-Rate-Limit-Remaining`, on every
 * reply, shows the limit, and a 429 stops production's calls too.
 *
 * Refuses in production, as every dev script does.
 */
import axios from 'axios';
import { config } from '../src/config';
import { check, failureCount, verdict } from './check';
import { createGroup, GROUP_NAME_MAX, listContacts, listGroups, moveContact, toE164 } from '../src/integrations/ezt-client';

const BASE = 'https://a.eztexting.com/v1';
const PHONE = '14805550144';
const NOTE = 'B20 test - deleted at the end';

const auth = { Authorization: `Basic ${Buffer.from(`${config.ezt.username}:${config.ezt.password}`).toString('base64')}` };

/** `X-Rate-Limit-Remaining` from the last reply, whoever made the call - the client too. */
let remaining: string | undefined;
axios.interceptors.response.use(
  (res) => {
    remaining = res.headers['x-rate-limit-remaining'];
    return res;
  },
  (err) => {
    remaining = err?.response?.headers?.['x-rate-limit-remaining'] ?? remaining;
    return Promise.reject(err);
  }
);

/** A call the client does not make - the test's own set-up, read-backs and clean-up. Never throws. */
async function raw(method: 'get' | 'post' | 'delete', path: string, body?: unknown): Promise<{ status: number; data: unknown }> {
  try {
    const res = await axios.request({ method, url: BASE + path, data: body, headers: auth, timeout: 30_000 });
    return { status: res.status, data: res.data };
  } catch (err) {
    const res = (err as { response?: { status: number; data: unknown } }).response;
    if (!res) throw err;
    return { status: res.status, data: res.data };
  }
}

/** The contact as the test compares it: everything a move must leave alone, and its groups by name. */
async function contact(): Promise<Record<string, unknown> | number> {
  const { status, data } = await raw('get', `/contacts/${PHONE}`);
  if (status !== 200) return status;
  const c = data as Record<string, unknown> & { groups?: { name: string }[] };
  const { firstName, lastName, email, note, source, createdAt, optOut } = c;
  return { firstName, lastName, email, note, source, createdAt, optOut, groups: (c.groups ?? []).map((g) => g.name).sort() };
}

/** What a failed call came back as: its status and EZ Texting's words, or the error's message. */
async function failure(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return 'no error';
  } catch (err) {
    const res = (err as { response?: { status: number; data?: { detail?: string } } }).response;
    return res ? `${res.status} ${res.data?.detail ?? ''}`.trim() : (err as Error).message;
  }
}

async function main(): Promise<number> {
  if (process.env.NODE_ENV === 'production') {
    console.error('Refusing: this is for local testing, never production.');
    return 1;
  }
  if ((await raw('get', `/contacts/${PHONE}`)).status !== 404) {
    console.error(`Refusing: +${PHONE} is already a contact on the account - it is not ours to move or delete.`);
    return 1;
  }

  const tag = `zzb20-${Date.now().toString(36).slice(-5)}`;
  const made: { groups: string[]; contact: boolean } = { groups: [], contact: false };
  try {
    console.log('\nlistGroups');
    const first = (await raw('get', '/contact-groups?page=0&size=10')).data as { totalElements: number };
    const groups = await listGroups();
    check(`every group, all pages: ${groups.length}, as EZ Texting counts them`, groups.length, first.totalElements);
    check('each once, by id and name only', new Set(groups.map((g) => g.id)).size === groups.length && groups.every((g) => Object.keys(g).join() === 'id,name'), true);

    console.log('\ncreateGroup');
    const from = await createGroup(`${tag} from`, NOTE);
    made.groups.push(from);
    const to = await createGroup(`${tag} to`, NOTE);
    made.groups.push(to);
    const listed = (await listGroups()).filter((g) => g.name.startsWith(tag));
    check('two groups made, found by name', listed.map((g) => g.name).sort(), [`${tag} from`, `${tag} to`]);
    check('with their note', ((await raw('get', '/contact-groups?page=0&size=200')).data as { content: { id: string; note?: string }[] }).content.find((g) => g.id === from)?.note, NOTE);
    const before = remaining;
    check(`a name over ${GROUP_NAME_MAX} characters refused before any request`, await failure(() => createGroup('Antibiotics - Added to app')), 'createGroup: a group name is 1 to 25 characters - "Antibiotics - Added to app" is 26');
    check('...so no request went', remaining, before);
    const long = await raw('post', '/contact-groups', { name: `${tag}`.padEnd(GROUP_NAME_MAX + 1, 'x') });
    if (long.status === 201) made.groups.push((long.data as { id: string }).id);
    check(`and by EZ Texting itself, should the client's check ever go: ${GROUP_NAME_MAX + 1} characters`, [long.status, (long.data as { detail?: string }).detail], [400, 'size must be between 1 and 25']);
    check('a name already on the account is refused', await failure(() => createGroup(`${tag} from`)), `400 Contact list with name "${tag} from" already exists`);

    console.log('\nmoveContact');
    const created = await raw('post', '/contacts', {
      phoneNumber: PHONE,
      firstName: 'Testy',
      lastName: 'Mover',
      email: 'testy@example.com',
      note: 'b20 note',
      groupIdsAdd: [from],
    });
    made.contact = created.status === 201;
    check('a made-up contact in the "from" group, the partner\'s way', created.status, 201);
    const was = await contact();
    check('read back: in "from" only', (was as { groups: string[] }).groups, [`${tag} from`]);

    const beforeMove = Number(remaining);
    await moveContact(toE164(PHONE), from, to);
    const afterMove = Number(remaining);
    const now = await contact();
    check('moved: in "to" only', (now as { groups: string[] }).groups, [`${tag} to`]);
    check('its name, email, note, source, createdAt and opt-out unchanged', { ...(now as object), groups: null }, { ...(was as object), groups: null });
    console.log(`       a move took ${beforeMove - afterMove} requests (X-Rate-Limit-Remaining ${beforeMove} to ${afterMove})`);
    const inTo = await listContacts({ groupName: `${tag} to`, source: 'API', size: 10 });
    const inFrom = await listContacts({ groupName: `${tag} from`, source: 'API', size: 10 });
    check("the poller's own query: in \"to\", not in \"from\"", [inTo.content.map((c) => c.phoneNumber), inFrom.content.length], [[PHONE], 0]);

    check('moved again, as a retry would: no error', await failure(() => moveContact(toE164(PHONE), from, to)), 'no error');
    check('...still in "to" only', ((await contact()) as { groups: string[] }).groups, [`${tag} to`]);

    check('a move to a group that is not there fails on the add', await failure(() => moveContact(toE164(PHONE), to, '1')), '400 Contact group not found');
    check('...and removes nothing: still in "to"', ((await contact()) as { groups: string[] }).groups, [`${tag} to`]);
  } finally {
    console.log('\nclean up');
    if (made.contact) await raw('delete', `/contacts/${PHONE}`);
    for (const id of made.groups) await raw('delete', `/contact-groups/${id}`);
    check('the contact is gone', (await raw('get', `/contacts/${PHONE}`)).status, 404);
    check('no zzb20 group left', (await listGroups()).filter((g) => g.name.startsWith(tag)).length, 0);
    console.log(`       X-Rate-Limit-Remaining at the end: ${remaining} of the minute's 200`);
  }

  console.log(verdict());
  return failureCount() === 0 ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
