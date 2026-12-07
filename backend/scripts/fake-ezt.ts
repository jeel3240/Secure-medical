/**
 * A stand-in for the EZ Texting account, for the live checks that run the real
 * poller (B24): its groups and contacts, and every call the app makes of the
 * client - the read, the groups, the move, the send - answered from them.
 * `install()` puts it in place of the client's functions, as the checks did one
 * call at a time before; nothing reaches EZ Texting.
 *
 * It behaves as the account does (EZTEXTING-API.md): one contact per phone, in
 * any number of groups; the name filter matches a whole group name, whatever its
 * case; a page is newest first; an add creates a contact for a number it lacks;
 * group names are unique and 25 characters at most. A send is kept, not checked
 * against the do-not-call list - that is `sendMessage`'s own, proved elsewhere.
 *
 * And, with `listLag`, its list lags behind a move as the account's does: the
 * contact read alone shows the move at once, the list only after some reads
 * (EZTEXTING-API.md, "The list lags behind a move", B56).
 */
import type { EztContact, EztGroup, EztPage, ListContactsOptions } from '../src/integrations/ezt-client';
import * as eztClientModule from '../src/integrations/ezt-client';

/** A contact as the account keeps it, its groups apart. */
type Person = Omit<EztContact, 'groups'>;

const bare = (phone: string) => phone.replace(/^\+/, '');

export class FakeEzt {
  private names = new Map<string, string>();
  private members = new Map<string, Set<string>>();
  private people = new Map<string, Person>();
  private nextGroup = 1;
  private nextAdded = 0;
  /** An hour before the stand-in was made: each contact added a second after the last. */
  private readonly startedAt = Date.now() - 3_600_000;
  /** Every text sent: to whom, as the app passed the numbers, and what. */
  readonly sent: { to: string[]; message: string }[] = [];
  /** Every read asked for: the group name, once a page. */
  readonly listed: string[] = [];
  /** Every move asked for: the phone as passed, from, to. */
  readonly moves: [string, string, string][] = [];
  /** Thrown by the next move, before anything is changed - once. */
  failNextMove: Error | null = null;
  /** Every contact read alone: the phone as passed. */
  readAlone: string[] = [];
  /**
   * How many reads of the list - of any group, a page each - a move stays out of
   * it: for them the contact is listed with its groups as they were before the
   * move, as the account's list lags a minute or more behind a move while the
   * contact read alone shows it at once (B56). 0, the default, a list that keeps
   * up. Only a move lags - the client's, or the group calls it makes: a contact
   * the partner adds is listed at once, as on the account.
   */
  listLag = 0;
  /** The contacts the list is behind on: their groups before the move, and the reads it stays so. */
  private behind = new Map<string, { groups: EztGroup[]; reads: number }>();

  /** A group of the account's own - made by the client, as a main group is. Its id, `id` when given. */
  group(name: string, id: string = String(46000000000 + this.nextGroup++)): string {
    this.names.set(id, name);
    this.members.set(id, new Set());
    return id;
  }

  /**
   * Adds a number to a group, as the partner does - the contact made first if the
   * account has none, its `createdAt` a second after the last one made, in the
   * past; a contact the account holds keeps its own fields and `createdAt`.
   */
  add(groupId: string, phone: string, over: Partial<Person> = {}): void {
    const n = bare(phone);
    if (!this.people.has(n)) {
      this.people.set(n, {
        phoneNumber: n,
        firstName: 'Lead',
        source: 'API',
        createdAt: new Date(this.startedAt + 1000 * this.nextAdded++).toISOString(),
        optOut: false,
        ...over,
      });
    }
    this.groupOf(groupId).add(n);
  }

  /** Takes a number out of a group, as someone on the account might. */
  remove(groupId: string, phone: string): void {
    this.groupOf(groupId).delete(bare(phone));
  }

  /** The numbers in a group, as E.164, sorted. */
  inGroup(groupId: string): string[] {
    return [...this.groupOf(groupId)].map((n) => `+${n}`).sort();
  }

  /** The id of the group of exactly this name, or undefined. */
  idOf(name: string): string | undefined {
    return [...this.names].find(([, n]) => n === name)?.[0];
  }

  rename(groupId: string, name: string): void {
    this.groupOf(groupId);
    this.names.set(groupId, name);
  }

  deleteGroup(groupId: string): void {
    this.names.delete(groupId);
    this.members.delete(groupId);
  }

  private groupOf(groupId: string): Set<string> {
    const group = this.members.get(groupId);
    if (!group) throw Object.assign(new Error('Contact group not found'), { response: { status: 400, data: { detail: 'Contact group not found' } } });
    return group;
  }

  private groupsOf(n: string): EztGroup[] {
    return [...this.members].filter(([, m]) => m.has(n)).map(([id]) => ({ id, name: this.names.get(id)! }));
  }

  /** A move about to change a contact's groups: the list kept behind it, with `listLag`, from its groups now. */
  private moving(n: string): void {
    if (this.listLag > 0 && !this.behind.has(n)) this.behind.set(n, { groups: this.groupsOf(n), reads: this.listLag });
  }

  // The client's calls --------------------------------------------------------

  listContacts = async (opts: ListContactsOptions): Promise<EztPage<EztContact>> => {
    const { groupName, page = 0, size = 50, source = 'API' } = opts;
    this.listed.push(groupName);
    const all = [...this.people.values()]
      .map((p) => ({ ...p, groups: this.behind.get(p.phoneNumber)?.groups ?? this.groupsOf(p.phoneNumber) }))
      .filter((c) => c.source === source && c.groups.some((g) => g.name.toLowerCase() === groupName.toLowerCase()))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    // Each read brings the list one nearer to the moves it is behind on.
    for (const [n, behind] of this.behind) if (--behind.reads <= 0) this.behind.delete(n);
    const content = all.slice(page * size, (page + 1) * size);
    return { content, last: (page + 1) * size >= all.length, totalElements: all.length, totalPages: Math.ceil(all.length / size) };
  };

  /** One contact read alone: its groups as they are now, the list behind or not. Null for a number the account lacks. */
  readContact = async (phone: string): Promise<EztContact | null> => {
    this.readAlone.push(phone);
    const person = this.people.get(bare(phone));
    return person ? { ...person, groups: this.groupsOf(person.phoneNumber) } : null;
  };

  listGroups = async (): Promise<EztGroup[]> => [...this.names].map(([id, name]) => ({ id, name }));

  createGroup = async (name: string): Promise<string> => {
    if (name.length === 0 || name.length > 25) throw new Error(`createGroup: a group name is 1 to 25 characters - "${name}" is ${name.length}`);
    if (this.idOf(name)) throw Object.assign(new Error('400'), { response: { status: 400, data: { detail: `Contact list with name "${name}" already exists` } } });
    return this.group(name);
  };

  moveContact = async (phone: string, fromGroupId: string, toGroupId: string): Promise<void> => {
    this.moves.push([phone, fromGroupId, toGroupId]);
    const failure = this.failNextMove;
    if (failure) {
      this.failNextMove = null;
      throw failure;
    }
    this.moving(bare(phone));
    this.add(toGroupId, phone);
    this.groupOf(fromGroupId).delete(bare(phone));
  };

  sendMessage = async (toPhones: string[], message: string): Promise<{ id: string }> => {
    this.sent.push({ to: toPhones, message });
    return { id: `fake-${this.sent.length}` };
  };

  /**
   * The account at its HTTP edge, for a script that keeps the client's own code
   * and stands in for axios - the end-to-end script: the contacts read, the
   * groups listed and created, a number added to a group and removed, a
   * contact read alone - a 404 for a number the account lacks (B56). The
   * method, the URL and axios' options as the client passes them; the reply's
   * `data`. Anything else is thrown, so it is noticed.
   */
  async http(method: 'GET' | 'POST' | 'DELETE', url: string, opts: { params?: Record<string, unknown> } = {}, body?: unknown): Promise<{ data: unknown }> {
    const path = new URL(url).pathname.replace(/^\/v1/, '');
    const params = opts.params ?? {};
    const members = path.match(/^\/contact-groups\/([^/]+)\/contacts$/);
    const one = path.match(/^\/contacts\/([^/]+)$/);
    if (method === 'GET' && one) {
      const found = await this.readContact(decodeURIComponent(one[1]));
      if (!found) throw Object.assign(new Error('Request failed with status code 404'), { response: { status: 404, data: { detail: 'Contact not found' } } });
      return { data: found };
    }
    if (method === 'GET' && path === '/contacts') {
      return {
        data: await this.listContacts({
          groupName: String(params['filters[groupName][like]']),
          source: String(params['filters[source][eq]']),
          page: Number(params.page),
          size: Number(params.size),
        }),
      };
    }
    if (method === 'GET' && path === '/contact-groups') {
      const all = await this.listGroups();
      return { data: { content: all, last: true, totalElements: all.length, totalPages: 1 } };
    }
    if (method === 'POST' && path === '/contact-groups') {
      return { data: { id: await this.createGroup(String((body as { name: string }).name)) } };
    }
    if (members && (method === 'POST' || method === 'DELETE')) {
      const groupId = decodeURIComponent(members[1]);
      const number = String(params.phoneNumbers);
      this.moving(number);
      if (method === 'POST') this.add(groupId, number);
      else this.remove(groupId, number);
      return { data: [number] };
    }
    throw new Error(`EZ Texting was asked for something the stand-in does not answer: ${method} ${url}`);
  }

  /** In place of the client's own calls, for everything that imports them. */
  install(): this {
    const client = eztClientModule as unknown as Record<string, unknown>;
    for (const call of ['listContacts', 'readContact', 'listGroups', 'createGroup', 'moveContact', 'sendMessage'] as const) client[call] = this[call];
    return this;
  }
}
