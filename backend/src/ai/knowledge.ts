/**
 * What Seri knows - docs/AI-AGENT.md section 5, docs/AI-KNOWLEDGE.md: a pack
 * for each bucket (B36), each three JSON files in `knowledge/<key>/`, imported
 * here so the build carries them into `dist/` - the production image holds only
 * what is imported, so a pack is in `PACKS` or it does not exist - checked once,
 * and handed out typed.
 *
 * A broken pack must never reach a live call (decision 7, 2026-11-27).
 * `api/index.ts` loads every pack at start-up and refuses to start on any
 * problem, each named by pack, file and field; the files are in the repo, so the
 * tests (knowledge.test.ts) find it first. A bucket names its pack
 * (`buckets.knowledge_key`), and the API refuses to start when one names a pack
 * not here.
 *
 * What a call reads (review Q1, 2026-11-23): the rules; each answer's id,
 * questions, words and offers; each product's name and spoken line; the
 * playbook's style, never list, objection ids and what leads say, and the
 * approach of an objection she words herself. The rest - an answer's topic
 * and source, a product's type, Rx flag and URL, the objections'
 * examples, the closing questions and `learning` - is kept for people: checked
 * here, so the files stay whole, and read by no call. docs/AI-AGENT.md
 * section 5.
 *
 * Two things never get past this file:
 * - **Prices.** `site_price_usd` is in products.json for reference only; a
 *   product here has no field for it.
 * - **An answer not yet confirmed.** One that `needs_confirmation` carries a
 *   `fallback_answer`, and that is all Seri gets of it (`spoken`).
 */

import antibioticsAnswers from './knowledge/antibiotics/answers.json';
import antibioticsProducts from './knowledge/antibiotics/products.json';
import antibioticsPlaybook from './knowledge/antibiotics/sales-playbook.json';

export type AnswerStatus = 'approved' | 'needs_confirmation';

/**
 * What an approved answer leads to, kept out of its words (A26): a person
 * now, a call back, or the link. Which one Seri makes depends on who can take
 * the call and what she already offered - an answer's own "I can connect you
 * now" was said with nobody free.
 */
export type AnswerOffer = 'connect' | 'callback' | 'link';

export interface KnowledgeAnswer {
  id: string;
  topic: string;
  /** How a lead might ask it - examples, not words to match. */
  questions: string[];
  /** What Seri may say: the answer once approved, its `fallback_answer` until then. */
  spoken: string;
  /** What it leads to, offered after it - none for most. */
  offers: AnswerOffer[];
  status: AnswerStatus;
  source: string;
}

export type ProductType = 'antibiotic' | 'antiviral' | 'kit' | 'test_kit';

export interface KnowledgeProduct {
  slug: string;
  name: string;
  type: ProductType;
  rxRequired: boolean;
  spokenLine: string;
  url: string;
}

export interface Objection {
  /** How the understand step names it (A26, A28): "scam", "busy". */
  id: string;
  leadSays: string[];
  approach: string;
  example: string;
}

export interface SalesPlaybook {
  style: string[];
  objections: Objection[];
  closing: { situation: string; ask: string }[];
  never: string[];
  learning: string;
}

export interface Knowledge {
  /** The pack's key - `antibiotics` - its folder, and what a bucket names it by. Saved with every call Seri takes (B36). */
  key: string;
  /** The one version all three files share - saved with every call Seri takes. */
  version: string;
  rules: string[];
  answers: KnowledgeAnswer[];
  products: KnowledgeProduct[];
  playbook: SalesPlaybook;
}

/** The files as read - anything at all, until checked. */
export interface KnowledgeFiles {
  answers: unknown;
  products: unknown;
  playbook: unknown;
}

const STATUSES: readonly AnswerStatus[] = ['approved', 'needs_confirmation'];
const OFFERS: readonly AnswerOffer[] = ['connect', 'callback', 'link'];
/** An id: small letters, digits and underscores - how the understand step writes it. */
const ID = /^[a-z][a-z0-9_]*$/;
const PRODUCT_TYPES: readonly ProductType[] = ['antibiotic', 'antiviral', 'kit', 'test_kit'];

/** The only placeholder a spoken line may hold: the number the call came from, filled in by A04. */
const ALLOWED_PLACEHOLDERS = new Set(['{callback_number}']);

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Collects every problem in one file, each with the file's name and the field's path. */
class FileCheck {
  readonly problems: string[] = [];
  constructor(private readonly file: string) {}

  problem(where: string, what: string): void {
    this.problems.push(`${this.file}: ${where} ${what}`);
  }

  text(o: Obj, key: string, where: string): string {
    const path = where ? `${where}.${key}` : key;
    const v = o[key];
    if (typeof v !== 'string') {
      this.problem(path, 'is missing');
      return '';
    }
    if (v.trim() === '') this.problem(path, 'is empty');
    return v;
  }

  /** A line Seri may say: a text, with no placeholder but the allowed one. */
  spoken(o: Obj, key: string, where: string): string {
    const v = this.text(o, key, where);
    for (const found of v.match(/\{[^}]*\}/g) ?? []) {
      if (!ALLOWED_PLACEHOLDERS.has(found)) this.problem(`${where}.${key}`, `holds ${found}, which nothing fills in`);
    }
    return v;
  }

  texts(o: Obj, key: string, where: string): string[] {
    const path = where ? `${where}.${key}` : key;
    const v = o[key];
    if (!Array.isArray(v) || v.length === 0) {
      this.problem(path, 'is missing or empty');
      return [];
    }
    v.forEach((item, i) => {
      if (typeof item !== 'string' || item.trim() === '') this.problem(`${path}[${i}]`, 'is empty');
    });
    return v.filter((item): item is string => typeof item === 'string');
  }

  list(o: Obj, key: string): Obj[] {
    const v = o[key];
    if (!Array.isArray(v) || v.length === 0) {
      this.problem(key, 'is missing or empty');
      return [];
    }
    v.forEach((item, i) => {
      if (!isObj(item)) this.problem(`${key}[${i}]`, 'is not an object');
    });
    return v.filter(isObj);
  }

  oneOf<T extends string>(o: Obj, key: string, where: string, allowed: readonly T[]): T {
    const v = this.text(o, key, where);
    if (v && !(allowed as readonly string[]).includes(v)) this.problem(`${where}.${key}`, `must be one of ${allowed.join(', ')}`);
    return v as T;
  }

  unique(seen: Set<string>, value: string, where: string): void {
    if (value && seen.has(value)) this.problem(where, `repeats "${value}"`);
    seen.add(value);
  }
}

function checkAnswers(raw: unknown): { version: string; rules: string[]; answers: KnowledgeAnswer[]; problems: string[] } {
  const c = new FileCheck('answers.json');
  if (!isObj(raw)) return { version: '', rules: [], answers: [], problems: ['answers.json: is not an object'] };
  const version = c.text(raw, 'version', '');
  const rules = c.texts(raw, 'rules', '');
  const ids = new Set<string>();
  const answers = c.list(raw, 'answers').map((a, i): KnowledgeAnswer => {
    const id = c.text(a, 'id', `answers[${i}]`);
    const where = id ? `answers[id=${id}]` : `answers[${i}]`;
    c.unique(ids, id, `${where}.id`);
    const status = c.oneOf(a, 'status', where, STATUSES);
    const answer = c.spoken(a, 'answer', where);
    const fallback = status === 'needs_confirmation' ? c.spoken(a, 'fallback_answer', where) : '';
    return {
      id,
      topic: c.text(a, 'topic', where),
      questions: c.texts(a, 'questions', where),
      spoken: status === 'needs_confirmation' ? fallback : answer,
      offers: answerOffers(c, a, where),
      status,
      source: c.text(a, 'source', where),
    };
  });
  return { version, rules, answers, problems: c.problems };
}

/** An answer's `offers`: none, or each of `OFFERS` at most once. */
function answerOffers(c: FileCheck, a: Obj, where: string): AnswerOffer[] {
  if (a.offers === undefined) return [];
  if (!Array.isArray(a.offers)) {
    c.problem(`${where}.offers`, 'must be a list');
    return [];
  }
  const seen = new Set<string>();
  return a.offers.filter((offer, i): offer is AnswerOffer => {
    if (!OFFERS.includes(offer as AnswerOffer)) {
      c.problem(`${where}.offers[${i}]`, `must be one of ${OFFERS.join(', ')}`);
      return false;
    }
    if (seen.has(offer)) {
      c.problem(`${where}.offers[${i}]`, `${offer} is listed twice`);
      return false;
    }
    seen.add(offer);
    return true;
  });
}

/** An objection's `id`: there, written as an id, and used once. */
function objectionId(c: FileCheck, o: Obj, i: number, ids: Set<string>): string {
  const id = c.text(o, 'id', `objections[${i}]`);
  if (id && !ID.test(id)) c.problem(`objections[${i}].id`, 'must be small letters, digits and underscores');
  c.unique(ids, id, `objections[${i}].id`);
  return id;
}

function checkProducts(raw: unknown): { version: string; products: KnowledgeProduct[]; problems: string[] } {
  const c = new FileCheck('products.json');
  if (!isObj(raw)) return { version: '', products: [], problems: ['products.json: is not an object'] };
  const version = c.text(raw, 'version', '');
  const slugs = new Set<string>();
  const products = c.list(raw, 'products').map((p, i): KnowledgeProduct => {
    const slug = c.text(p, 'slug', `products[${i}]`);
    const where = slug ? `products[slug=${slug}]` : `products[${i}]`;
    c.unique(slugs, slug, `${where}.slug`);
    const url = c.text(p, 'url', where);
    if (url && !url.startsWith('https://')) c.problem(`${where}.url`, 'must start with https://');
    return {
      slug,
      name: c.text(p, 'name', where),
      type: c.oneOf(p, 'type', where, PRODUCT_TYPES),
      rxRequired: c.oneOf(p, 'rx_required', where, ['yes', 'no']) === 'yes',
      spokenLine: c.spoken(p, 'spoken_line', where),
      url,
    };
  });
  return { version, products, problems: c.problems };
}

function checkPlaybook(raw: unknown): { version: string; playbook: SalesPlaybook; problems: string[] } {
  const c = new FileCheck('sales-playbook.json');
  const empty: SalesPlaybook = { style: [], objections: [], closing: [], never: [], learning: '' };
  if (!isObj(raw)) return { version: '', playbook: empty, problems: ['sales-playbook.json: is not an object'] };
  const version = c.text(raw, 'version', '');
  const objectionIds = new Set<string>();
  const playbook: SalesPlaybook = {
    style: c.texts(raw, 'style', ''),
    objections: c.list(raw, 'objections').map((o, i) => ({
      id: objectionId(c, o, i, objectionIds),
      leadSays: c.texts(o, 'lead_says', `objections[${i}]`),
      approach: c.text(o, 'approach', `objections[${i}]`),
      example: c.spoken(o, 'example', `objections[${i}]`),
    })),
    closing: c.list(raw, 'closing').map((o, i) => ({
      situation: c.text(o, 'situation', `closing[${i}]`),
      ask: c.spoken(o, 'ask', `closing[${i}]`),
    })),
    never: c.texts(raw, 'never', ''),
    learning: c.text(raw, 'learning', ''),
  };
  return { version, playbook, problems: c.problems };
}

/**
 * Checks the three files together: every problem in every file, not just the
 * first, so one run of the tests lists them all. `knowledge` is null when
 * there is any.
 */
export function checkKnowledge(files: KnowledgeFiles, key = 'antibiotics'): { knowledge: Knowledge | null; problems: string[] } {
  const answers = checkAnswers(files.answers);
  const products = checkProducts(files.products);
  const playbook = checkPlaybook(files.playbook);
  const problems = [...answers.problems, ...products.problems, ...playbook.problems];

  const versions = [answers.version, products.version, playbook.version];
  if (versions.every(Boolean) && new Set(versions).size > 1) {
    problems.push(
      `the three files must share one version: answers.json ${answers.version}, products.json ${products.version}, sales-playbook.json ${playbook.version}`
    );
  }
  if (problems.length > 0) return { knowledge: null, problems };

  return {
    knowledge: {
      key,
      version: answers.version,
      rules: answers.rules,
      answers: answers.answers,
      products: products.products,
      playbook: playbook.playbook,
    },
    problems: [],
  };
}

export class KnowledgeError extends Error {
  constructor(
    readonly problems: string[],
    /** The pack they are in - null for a problem with the registry itself. */
    readonly pack: string | null = null
  ) {
    super(`Seri's knowledge ${pack === null ? 'packs are' : `pack "${pack}" is`} broken: ${problems.join('; ')}`);
    this.name = 'KnowledgeError';
  }
}

/** A pack in the registry: its key, and its three files as imported. */
export interface PackFiles {
  key: string;
  files: KnowledgeFiles;
}

/**
 * Every pack compiled in, by key - the registry (B36). A bucket's
 * `knowledge_key` names one of these; a pack is added here, with its folder, by
 * the change that adds its bucket's Seri (B49).
 */
export const PACKS: readonly PackFiles[] = [
  { key: 'antibiotics', files: { answers: antibioticsAnswers, products: antibioticsProducts, playbook: antibioticsPlaybook } },
];

/** A pack's key: small letters, digits and underscores, as a bucket's is written. */
const PACK_KEY = /^[a-z][a-z0-9_]*$/;

/**
 * Checks every pack in `packs`, in order, and returns them by key. Throws
 * `KnowledgeError` on the first broken one, naming it and every problem in it;
 * and on a key used twice, or not written as a key - the registry's own mistake.
 */
export function checkPacks(packs: readonly PackFiles[]): ReadonlyMap<string, Knowledge> {
  const checked = new Map<string, Knowledge>();
  for (const { key, files } of packs) {
    if (!PACK_KEY.test(key)) throw new KnowledgeError([`"${key}" is not a pack key: small letters, digits and underscores`]);
    if (checked.has(key)) throw new KnowledgeError([`"${key}" is in the registry twice`]);
    const { knowledge, problems } = checkKnowledge(files, key);
    if (!knowledge) throw new KnowledgeError(problems, key);
    checked.set(key, knowledge);
  }
  return checked;
}

let loaded: ReadonlyMap<string, Knowledge> | null = null;

/** Every pack, checked the first time and kept. Throws `KnowledgeError` naming the broken pack and its every problem. */
export function loadPacks(): ReadonlyMap<string, Knowledge> {
  loaded ??= checkPacks(PACKS);
  return loaded;
}

/** The keys of every pack compiled in. */
export function packKeys(): string[] {
  return PACKS.map((p) => p.key);
}

/** The pack `key`, checked. Throws when there is none: a key is checked against the registry at start-up. */
export function pack(key: string): Knowledge {
  const found = loadPacks().get(key);
  if (!found) throw new Error(`no knowledge pack "${key}" - the packs are ${packKeys().join(', ')}`);
  return found;
}

/**
 * The pack every call of Seri's uses until each gets its bucket's (B40):
 * antibiotics', the one there is.
 */
export function loadKnowledge(): Knowledge {
  return pack('antibiotics');
}

/**
 * The buckets whose pack is not compiled in - `buckets` the bucket and the key
 * it names, `keys` the registry's. The API refuses to start with any (B36):
 * a call in such a bucket would find no pack.
 */
export function unknownPacks<T extends { bucketId: number; knowledgeKey: string }>(buckets: readonly T[], keys: readonly string[]): T[] {
  return buckets.filter((b) => !keys.includes(b.knowledgeKey));
}
