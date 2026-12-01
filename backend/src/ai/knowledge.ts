/**
 * What Seri knows - docs/AI-AGENT.md section 5, docs/AI-KNOWLEDGE.md: a pack
 * for each bucket (B36), each four JSON files in `knowledge/<key>/`, imported
 * here so the build carries them into `dist/` - the production image holds only
 * what is imported, so a pack is in `PACKS` or it does not exist - checked once,
 * and handed out typed. The fourth, the campaign (B37), is what makes her that
 * bucket's: the brand, the offer, her introduction, the other products.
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
 * here, so the files stay whole, and read by no call. The campaign is read by
 * no call yet either: its words are still in the code that will read it from
 * here - speak and understand (B38), safety and the policy (B39) - and
 * `campaign.test.ts` holds the two the same. docs/AI-KNOWLEDGE.md.
 *
 * Every id the code names - the policy's, and the labels the understand step
 * defines (`REQUIRED_IDS`, policy.ts) - must be in every pack (B39).
 *
 * Two things never get past this file:
 * - **Prices.** `site_price_usd` is in products.json for reference only; a
 *   product here has no field for it.
 * - **An answer not yet confirmed.** One that `needs_confirmation` carries a
 *   `fallback_answer`, and that is all Seri gets of it (`spoken`).
 */

import antibioticsAnswers from './knowledge/antibiotics/answers.json';
import antibioticsCampaign from './knowledge/antibiotics/campaign.json';
import antibioticsProducts from './knowledge/antibiotics/products.json';
import antibioticsPlaybook from './knowledge/antibiotics/sales-playbook.json';
import { REQUIRED_IDS } from './policy';
import { strayBrackets } from './tone';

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

export interface KnowledgeProduct {
  slug: string;
  name: string;
  /** One of its pack's `productTypes` - `antibiotic`, `test_kit`. */
  type: string;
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

/**
 * What makes Seri a bucket's (B37) - `campaign.json`. Antibiotics' values are the
 * words that were in her code, exactly; each reaches a call once the step that
 * used them reads it from here (B38, B39).
 */
export interface Campaign {
  /** The brand she calls for: "eDrugstore" - her persona, the virtual-assistant line, the understand step's prompt. */
  brand: string;
  /** What the offer is for, as a lead names it: "antibiotics" - the understand step's no to the product itself. */
  product: string;
  /** The offer as she says it, word for word: "up to 25% off your first order". */
  offerLine: string;
  /** The same offer as her briefs speak of it: "up to 25% off their first order". */
  offerBrief: string;
  /** The offer's percentage: 25 - the only one the safety check lets her say. */
  offerPercentage: number;
  /** Her introduction, said by code as written, tones and all, once the greeting is answered. */
  openingLine: string;
  /** The other products, offered after a no to the product itself: "at-home STI test kits and other treatments". */
  productsLine: string;
  /** The playbook objection that is a no to the product, not the offer: `dont_need_antibiotics`. */
  productObjection: string;
  /** The types a product of the pack may be - every one some product's. */
  productTypes: string[];
}

export interface Knowledge {
  /** The pack's key - `antibiotics` - its folder, and what a bucket names it by. Saved with every call Seri takes (B36). */
  key: string;
  /** The one version all four files share - saved with every call Seri takes. */
  version: string;
  rules: string[];
  answers: KnowledgeAnswer[];
  products: KnowledgeProduct[];
  playbook: SalesPlaybook;
  campaign: Campaign;
}

/** The files as read - anything at all, until checked. */
export interface KnowledgeFiles {
  answers: unknown;
  products: unknown;
  playbook: unknown;
  campaign: unknown;
}

const STATUSES: readonly AnswerStatus[] = ['approved', 'needs_confirmation'];
const OFFERS: readonly AnswerOffer[] = ['connect', 'callback', 'link'];
/** An id: small letters, digits and underscores - how the understand step writes it. */
const ID = /^[a-z][a-z0-9_]*$/;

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

  /** A campaign line: nothing is filled into it - said as written, or carried into a brief - so no placeholder at all. */
  plain(o: Obj, key: string): string {
    const v = this.text(o, key, '');
    for (const found of v.match(/\{[^}]*\}/g) ?? []) this.problem(key, `holds ${found}, which nothing fills in`);
    return v;
  }

  /** An id, as the understand step and the policy write one. */
  id(o: Obj, key: string): string {
    const v = this.text(o, key, '');
    if (v && !ID.test(v)) this.problem(key, 'must be small letters, digits and underscores');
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
      // One of the campaign's types - checked with the campaign (`campaignFits`).
      type: c.text(p, 'type', where),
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

function checkCampaign(raw: unknown): { version: string; campaign: Campaign; problems: string[] } {
  const c = new FileCheck('campaign.json');
  const empty: Campaign = {
    brand: '',
    product: '',
    offerLine: '',
    offerBrief: '',
    offerPercentage: 0,
    openingLine: '',
    productsLine: '',
    productObjection: '',
    productTypes: [],
  };
  if (!isObj(raw)) return { version: '', campaign: empty, problems: ['campaign.json: is not an object'] };
  const version = c.text(raw, 'version', '');
  const brand = c.plain(raw, 'brand');

  const percentage = raw.offer_percentage;
  const whole = typeof percentage === 'number' && Number.isInteger(percentage) && percentage >= 1 && percentage <= 100;
  if (!whole) c.problem('offer_percentage', 'must be a whole number from 1 to 100');
  // The percentage with "up to" before it: the one way the safety check lets her say an offer.
  const offer = (key: string): string => {
    const v = c.plain(raw, key);
    if (v.trim() && whole && !v.includes(`up to ${percentage}%`)) c.problem(key, `must say "up to ${percentage}%" - the offer's percentage, with "up to" before it`);
    return v;
  };
  const offerLine = offer('offer_line');
  const offerBrief = offer('offer_brief');

  const openingLine = c.plain(raw, 'opening_line');
  for (const bracket of strayBrackets(openingLine)) c.problem('opening_line', `holds ${bracket}, which is not one of her tones`);
  // Said by code when nothing else in the reply needs her words, worded by speak when something does: the same introduction either way.
  if (openingLine.trim() && brand.trim() && !openingLine.includes(`Seri from ${brand}`)) {
    c.problem('opening_line', `must say "Seri from ${brand}" - who speak is told to say she is`);
  }
  if (openingLine.trim() && offerLine.trim() && !openingLine.includes(offerLine)) c.problem('opening_line', `must say the offer as offer_line has it: "${offerLine}"`);

  const types = c.texts(raw, 'product_types', '');
  const seen = new Set<string>();
  types.forEach((type, i) => {
    if (type && !ID.test(type)) c.problem(`product_types[${i}]`, 'must be small letters, digits and underscores');
    c.unique(seen, type, `product_types[${i}]`);
  });

  return {
    version,
    campaign: {
      brand,
      product: c.plain(raw, 'product'),
      offerLine,
      offerBrief,
      offerPercentage: whole ? percentage : 0,
      openingLine,
      productsLine: c.plain(raw, 'products_line'),
      productObjection: c.id(raw, 'product_objection'),
      productTypes: types,
    },
    problems: c.problems,
  };
}

/**
 * The campaign against the pack's other files: each product's type one of its
 * types, and each type some product's; its product objection one of the
 * playbook's. Only what both files have - a field missing is already named.
 */
function campaignFits(campaign: Campaign, products: readonly KnowledgeProduct[], playbook: SalesPlaybook): string[] {
  const problems: string[] = [];
  const types = campaign.productTypes;
  if (types.length > 0) {
    for (const p of products) {
      if (p.type && !types.includes(p.type)) {
        problems.push(`products.json: products[slug=${p.slug}].type must be one of campaign.json's product_types: ${types.join(', ')}`);
      }
    }
    if (products.length > 0) {
      for (const type of types) if (!products.some((p) => p.type === type)) problems.push(`campaign.json: product_types "${type}" is no product's type`);
    }
  }
  const objection = campaign.productObjection;
  if (objection && playbook.objections.length > 0 && !playbook.objections.some((o) => o.id === objection)) {
    problems.push(`campaign.json: product_objection "${objection}" is not an objection in sales-playbook.json`);
  }
  return problems;
}

/**
 * Every id named in code there (`REQUIRED_IDS`, policy.ts - B39): an emergency
 * with no answer to say, or a label the understand step defines that the pack
 * does not offer, would reach a call. Only where the list is there - a list
 * missing is already named.
 */
function requiredIds(answers: readonly KnowledgeAnswer[], playbook: SalesPlaybook): string[] {
  const problems: string[] = [];
  if (answers.length > 0) {
    for (const id of REQUIRED_IDS.answers) {
      if (!answers.some((a) => a.id === id)) problems.push(`answers.json: no answer "${id}" - named in code, so every pack needs it (REQUIRED_IDS, policy.ts)`);
    }
  }
  if (playbook.objections.length > 0) {
    for (const id of REQUIRED_IDS.objections) {
      if (!playbook.objections.some((o) => o.id === id)) {
        problems.push(`sales-playbook.json: no objection "${id}" - named in code, so every pack needs it (REQUIRED_IDS, policy.ts)`);
      }
    }
  }
  return problems;
}

/**
 * Checks the four files together: every problem in every file, not just the
 * first, so one run of the tests lists them all. `knowledge` is null when
 * there is any.
 */
export function checkKnowledge(files: KnowledgeFiles, key = 'antibiotics'): { knowledge: Knowledge | null; problems: string[] } {
  const answers = checkAnswers(files.answers);
  const products = checkProducts(files.products);
  const playbook = checkPlaybook(files.playbook);
  const campaign = checkCampaign(files.campaign);
  const problems = [
    ...answers.problems,
    ...products.problems,
    ...playbook.problems,
    ...campaign.problems,
    ...campaignFits(campaign.campaign, products.products, playbook.playbook),
    ...requiredIds(answers.answers, playbook.playbook),
  ];

  const versions = [answers.version, products.version, playbook.version, campaign.version];
  if (versions.every(Boolean) && new Set(versions).size > 1) {
    problems.push(
      `the four files must share one version: answers.json ${answers.version}, products.json ${products.version}, sales-playbook.json ${playbook.version}, campaign.json ${campaign.version}`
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
      campaign: campaign.campaign,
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

/** A pack in the registry: its key, and its four files as imported. */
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
  {
    key: 'antibiotics',
    files: { answers: antibioticsAnswers, products: antibioticsProducts, playbook: antibioticsPlaybook, campaign: antibioticsCampaign },
  },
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
