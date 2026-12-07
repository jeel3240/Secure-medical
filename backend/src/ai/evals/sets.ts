/**
 * Which pack has which test cases - B42, docs/AI-BRAIN.md, "Tests". A pack's
 * Seri is measured on her own cases before its bucket's calls go on (BUCKETS.md:
 * copy, edit, test, switch on): each pack has its own, in `evals/<pack>/` - those that
 * name its brand, offer, answers or products - and every pack also runs the shared
 * ones, `evals/shared/`, what she does the same on any campaign's call. A run
 * names its pack (`npm run ai:eval:speak -- antibiotics`); a pack with no cases of
 * its own is refused, naming the file to write. Pure but for the registry.
 */

import { loadPacks, type Knowledge } from '../knowledge';
import { SPEAK_CASES as antibioticsSpeak } from './antibiotics/speak-cases';
import antibioticsUnderstand from './antibiotics/understand-cases.json';
import { sharedSpeakCases } from './shared/speak-cases';
import sharedUnderstand from './shared/understand-cases.json';
import type { SpeakCase } from './speak-cases';
import { toUnderstandCases, type UnderstandCase } from './understand-grade';

/** The two test sets, and the command each runs by. */
export type EvalKind = 'speak' | 'understand';

/** A pack's own cases, of each kind. */
export interface OwnCases {
  speak?: readonly SpeakCase[];
  understand?: readonly UnderstandCase[];
}

/**
 * Each pack's own cases, by its key. A pack's are added here, with its folder, by
 * the change that writes its Seri (B49) - before its bucket's calls go on.
 */
export const OWN_CASES: Readonly<Record<string, OwnCases>> = {
  antibiotics: { speak: antibioticsSpeak, understand: toUnderstandCases(antibioticsUnderstand) },
};

/** The understand cases every pack runs, beside its own. */
export const SHARED_UNDERSTAND: readonly UnderstandCase[] = toUnderstandCases(sharedUnderstand);

/** A run that cannot start: no pack named, a pack not compiled in, or one with no cases. Said plainly, no stack. */
export class EvalSetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EvalSetError';
  }
}

/** Where a pack's own cases of a kind are written. */
export const casesFile = (kind: EvalKind, key: string): string =>
  `src/ai/evals/${key}/${kind === 'speak' ? 'speak-cases.ts' : 'understand-cases.json'}`;

/** The packs with cases of a kind - what a run may name. */
export const packsWithCases = (kind: EvalKind, own: Readonly<Record<string, OwnCases>> = OWN_CASES): string[] =>
  Object.keys(own).filter((key) => (own[key][kind]?.length ?? 0) > 0);

/** The pack `key`, and its own cases of `kind` - refused, naming what is missing, when it has none. */
function packAndOwn<K extends EvalKind>(
  kind: K,
  key: string,
  packs: ReadonlyMap<string, Knowledge>,
  own: Readonly<Record<string, OwnCases>>
): { knowledge: Knowledge; own: NonNullable<OwnCases[K]> } {
  const knowledge = packs.get(key);
  if (!knowledge) throw new EvalSetError(`no knowledge pack "${key}" - the packs are ${[...packs.keys()].join(', ')}`);
  const cases = own[key]?.[kind];
  if (!cases || cases.length === 0) {
    throw new EvalSetError(
      `pack "${key}" has no ${kind} cases of its own: write them in ${casesFile(kind, key)} and add them to OWN_CASES (src/ai/evals/sets.ts) - the shared ones alone do not measure its answers`
    );
  }
  return { knowledge, own: cases as NonNullable<OwnCases[K]> };
}

/** A pack's speak run: the pack, and the shared cases - its introduction in them - then its own. */
export function speakSet(
  key: string,
  packs: ReadonlyMap<string, Knowledge> = loadPacks(),
  own: Readonly<Record<string, OwnCases>> = OWN_CASES
): { knowledge: Knowledge; cases: SpeakCase[] } {
  const found = packAndOwn('speak', key, packs, own);
  return { knowledge: found.knowledge, cases: [...sharedSpeakCases(found.knowledge.campaign), ...found.own] };
}

/** A pack's understand run: the pack, and the shared cases, then its own. */
export function understandSet(
  key: string,
  packs: ReadonlyMap<string, Knowledge> = loadPacks(),
  own: Readonly<Record<string, OwnCases>> = OWN_CASES
): { knowledge: Knowledge; cases: UnderstandCase[] } {
  const found = packAndOwn('understand', key, packs, own);
  return { knowledge: found.knowledge, cases: [...SHARED_UNDERSTAND, ...found.own] };
}

/**
 * The pack a run names - its one word that is neither a flag nor a flag's value
 * (every flag takes one: `--model x`, `--runs 3`) - and the rest, for the runner's
 * own flags. None, or two: refused, saying how.
 */
export function takePack(argv: readonly string[], kind: EvalKind, own: Readonly<Record<string, OwnCases>> = OWN_CASES): { pack: string; rest: string[] } {
  const named: string[] = [];
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      rest.push(argv[i], ...(i + 1 < argv.length ? [argv[i + 1]] : []));
      i++;
    } else named.push(argv[i]);
  }
  const usage = `npm run ai:eval:${kind} -- <pack> [flags]; the packs with ${kind} cases: ${packsWithCases(kind, own).join(', ')}`;
  if (named.length === 0) throw new EvalSetError(`name the pack: ${usage}`);
  if (named.length > 1) throw new EvalSetError(`one pack at a time, not ${named.join(' and ')}: ${usage}`);
  return { pack: named[0], rest };
}
