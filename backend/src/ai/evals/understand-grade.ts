/**
 * The understand step's labelled set, and how an answer is marked - A28,
 * docs/AI-BRAIN.md, "Tests". Pure: `understand-run.ts` asks OpenAI, this decides.
 * The cases are a pack's own and the shared ones (B42, `sets.ts`).
 *
 * A case passes when every `want` group is found - "a|b": either - nothing
 * else is there but what `allow` lets pass, a call-back time has the parts
 * `time` names, and a name, email or number given is read as `values` has it
 * (F14). "not_interested" in a case takes any reason; "not_interested: timing"
 * only that one. A case with `mode: "intake"` is a call to us that nobody could
 * take - read with the intake's labels, the runner asking as such a call would.
 */

import { isWholeNumber, type Act, type SaidTime } from '../policy';
import type { SeriMode } from '../relay-messages';
import { actLabel } from '../understand';

/** What a name, email or number given must be read as - each part named is checked. */
export interface WantedValues {
  name?: { first?: string | null; last?: string | null };
  email?: string;
  number?: string;
  /**
   * A number read, if any, must not be a whole one (F39): digits caught over her
   * read-back are unclear, or part of a number the policy asks again for - never
   * one it would read back as theirs.
   */
  numberNotWhole?: true;
}

export interface UnderstandCase {
  id: string;
  source: string;
  before: { who: 'lead' | 'seri'; text: string }[];
  seri: string;
  lead: string;
  want: string[];
  allow: string[];
  time?: Partial<SaidTime>;
  /** Why the call is hers - her own call when not given. */
  mode?: SeriMode;
  values?: WantedValues;
}

/** A file of cases as written - `shared/understand-cases.json`, or a pack's own - read into cases. */
export function toUnderstandCases(file: { cases: { id: string; source: string; before: { who: string; text: string }[]; seri: string; lead: string; want: string[] }[] }): UnderstandCase[] {
  return file.cases.map((c) => ({
    ...c,
    before: c.before as UnderstandCase['before'],
    allow: (c as { allow?: string[] }).allow ?? [],
    time: (c as { time?: Partial<SaidTime> }).time,
    mode: (c as { mode?: SeriMode }).mode,
    values: (c as { values?: WantedValues }).values,
  }));
}

/** A label stands for a wanted one: the same, or a reason given where any was wanted. */
function matches(label: string, wanted: string): boolean {
  return label === wanted || (wanted === 'not_interested' && label.startsWith('not_interested'));
}

export interface UnderstandGrade {
  pass: boolean;
  labels: string[];
  problems: string[];
}

export function gradeUnderstand(c: UnderstandCase, acts: Act[]): UnderstandGrade {
  const labels = acts.map(actLabel);
  const problems: string[] = [];
  const wanted = c.want.flatMap((g) => g.split('|'));
  for (const group of c.want) {
    const options = group.split('|');
    if (!labels.some((l) => options.some((o) => matches(l, o)))) problems.push(`missing ${group}`);
  }
  const found = problems.length === 0;
  for (const label of labels) {
    // Saying it is them is never wrong: it changes nothing once they have. Nor
    // is "other" beside what was wanted: the policy acts on the rest.
    if (label === 'confirm_identity' || (label === 'other' && found)) continue;
    if (![...wanted, ...c.allow].some((w) => matches(label, w))) problems.push(`not wanted: ${label}`);
  }
  if (c.time) {
    const said = acts.find((a): a is Extract<Act, { act: 'wants_callback' }> => a.act === 'wants_callback')?.time ?? null;
    for (const [part, value] of Object.entries(c.time) as [keyof SaidTime, SaidTime[keyof SaidTime]][]) {
      if ((said?.[part] ?? null) !== value) problems.push(`time ${part}: ${JSON.stringify(said?.[part] ?? null)}, wanted ${JSON.stringify(value)}`);
    }
  }
  if (c.values) problems.push(...valueProblems(c.values, acts));
  return { pass: problems.length === 0, labels, problems };
}

/** Each value the case names, read otherwise or not at all. */
function valueProblems(values: WantedValues, acts: Act[]): string[] {
  const problems: string[] = [];
  const of = <K extends Act['act']>(name: K) => acts.find((a): a is Extract<Act, { act: K }> => a.act === name);
  const name = of('gives_name');
  for (const part of ['first', 'last'] as const) {
    if (values.name && part in values.name) {
      const read = name?.[part] ?? null;
      const wanted = values.name[part] ?? null;
      if ((read ?? '').toLowerCase() !== (wanted ?? '').toLowerCase()) problems.push(`name ${part}: ${JSON.stringify(read)}, wanted ${JSON.stringify(wanted)}`);
    }
  }
  const email = of('gives_email')?.email ?? null;
  if (values.email !== undefined && email !== values.email) problems.push(`email: ${JSON.stringify(email)}, wanted ${JSON.stringify(values.email)}`);
  const number = of('gives_number')?.number ?? null;
  if (values.number !== undefined && number !== values.number) problems.push(`number: ${JSON.stringify(number)}, wanted ${JSON.stringify(values.number)}`);
  if (values.numberNotWhole && number !== null && isWholeNumber(number)) problems.push(`number: ${JSON.stringify(number)}, a whole number from part of one`);
  return problems;
}

/** The acts that end or move a call: how often, when they were read, they were right. */
export const CRITICAL: Readonly<Record<string, readonly string[]>> = {
  stop: ['stop'],
  wrong_person: ['wrong_person'],
  wants_person: ['wants_person'],
};

/** For each critical act: the cases where it was read, and of those, the ones where it was right. */
export function criticalPrecision(results: { c: UnderstandCase; labels: string[] }[]): Record<string, { read: number; right: number }> {
  const out: Record<string, { read: number; right: number }> = {};
  for (const [name, labels] of Object.entries(CRITICAL)) {
    const read = results.filter((r) => r.labels.some((l) => labels.includes(l)));
    const right = read.filter((r) => [...r.c.want.flatMap((g) => g.split('|')), ...r.c.allow].some((w) => labels.includes(w)));
    out[name] = { read: read.length, right: right.length };
  }
  return out;
}
