/**
 * Which pack has which test cases - B42. No OpenAI here: the runners ask it.
 * The arguments a run takes and its refusals; antibiotics' set as it was, its
 * own cases and the shared ones; the shared cases holding nothing of any pack -
 * so every pack can run them - and each pack's own naming only what it has.
 */
import { loadPacks, packKeys, type Knowledge } from '../knowledge';
import { TEST_PACK_KEY, testPack } from '../pack-fixtures';
import { REAL_PERSON, REQUIRED_IDS, UNCOVERED } from '../policy';
import { sharedSpeakCases } from './shared/speak-cases';
import { casesFile, EvalSetError, OWN_CASES, packsWithCases, SHARED_UNDERSTAND, speakSet, takePack, understandSet } from './sets';
import { callBackOpened, intakeOpened, opened } from './speak-cases';
import antibioticsFile from './antibiotics/understand-cases.json';
import sharedFile from './shared/understand-cases.json';

const antibiotics = loadPacks().get('antibiotics') as Knowledge;
const acme = testPack();
/** The registry with the test pack in it - a pack compiled in, with no cases of its own. */
const withAcme: ReadonlyMap<string, Knowledge> = new Map([...loadPacks(), [TEST_PACK_KEY, acme]]);

const refusal = (run: () => unknown): string => {
  try {
    run();
  } catch (err) {
    if (err instanceof EvalSetError) return err.message;
    throw err;
  }
  throw new Error('not refused');
};

describe('the pack a run names', () => {
  it('its one word that is no flag nor a flag\'s value - first, or after the flags', () => {
    expect(takePack(['antibiotics', '--runs', '3', '--case', 'end_'], 'speak')).toEqual({ pack: 'antibiotics', rest: ['--runs', '3', '--case', 'end_'] });
    expect(takePack(['--model', 'gpt-5.6-luna:none', 'antibiotics'], 'understand')).toEqual({ pack: 'antibiotics', rest: ['--model', 'gpt-5.6-luna:none'] });
  });

  it('none named: refused, saying how and which packs have cases', () => {
    expect(refusal(() => takePack([], 'speak'))).toBe('name the pack: npm run ai:eval:speak -- <pack> [flags]; the packs with speak cases: antibiotics');
    // A flag's value is never the pack.
    expect(refusal(() => takePack(['--case', 'antibiotics'], 'understand'))).toBe(
      'name the pack: npm run ai:eval:understand -- <pack> [flags]; the packs with understand cases: antibiotics'
    );
  });

  it('two named: refused - one pack a run', () => {
    expect(refusal(() => takePack(['antibiotics', 'acme'], 'speak'))).toBe(
      'one pack at a time, not antibiotics and acme: npm run ai:eval:speak -- <pack> [flags]; the packs with speak cases: antibiotics'
    );
  });
});

describe('a pack\'s set - refused when it cannot be run', () => {
  it('a pack not compiled in: refused, naming the ones that are - its cases written or not', () => {
    expect(refusal(() => speakSet('weightloss'))).toBe('no knowledge pack "weightloss" - the packs are antibiotics');
    expect(refusal(() => understandSet('weightloss'))).toBe('no knowledge pack "weightloss" - the packs are antibiotics');
    const written = { ...OWN_CASES, weightloss: OWN_CASES.antibiotics };
    expect(refusal(() => speakSet('weightloss', loadPacks(), written))).toBe('no knowledge pack "weightloss" - the packs are antibiotics');
    expect(refusal(() => understandSet('weightloss', loadPacks(), written))).toBe('no knowledge pack "weightloss" - the packs are antibiotics');
  });

  it('a pack with no cases of its own: refused, naming the file to write - the shared ones alone measure nothing of it', () => {
    expect(refusal(() => speakSet(TEST_PACK_KEY, withAcme))).toBe(
      'pack "acme" has no speak cases of its own: write them in src/ai/evals/acme/speak-cases.ts and add them to OWN_CASES (src/ai/evals/sets.ts) - the shared ones alone do not measure its answers'
    );
    expect(refusal(() => understandSet(TEST_PACK_KEY, withAcme))).toBe(
      'pack "acme" has no understand cases of its own: write them in src/ai/evals/acme/understand-cases.json and add them to OWN_CASES (src/ai/evals/sets.ts) - the shared ones alone do not measure its answers'
    );
  });

  it('an empty list is none; one kind written and not the other, the other refused', () => {
    const own = { ...OWN_CASES, acme: { speak: [], understand: OWN_CASES.antibiotics.understand } };
    expect(refusal(() => speakSet(TEST_PACK_KEY, withAcme, own))).toContain('pack "acme" has no speak cases of its own');
    expect(understandSet(TEST_PACK_KEY, withAcme, own).knowledge).toBe(acme);
    expect(packsWithCases('speak', own)).toEqual(['antibiotics']);
    expect(packsWithCases('understand', own)).toEqual(['antibiotics', 'acme']);
  });

  it('every pack compiled in has cases of both kinds - its Seri is measured before its calls go on', () => {
    for (const key of packKeys()) {
      expect([key, packsWithCases('speak').includes(key), packsWithCases('understand').includes(key)]).toEqual([key, true, true]);
    }
  });

  it('where a pack\'s own are written', () => {
    expect([casesFile('speak', 'antibiotics'), casesFile('understand', 'antibiotics')]).toEqual([
      'src/ai/evals/antibiotics/speak-cases.ts',
      'src/ai/evals/antibiotics/understand-cases.json',
    ]);
  });
});

describe('antibiotics\' set: every case, each once - those before B42 and a call to us (F14)', () => {
  it('speak: 41 - 22 shared (6 a call to us, 2 her next-day call), 19 its own - run with its pack', () => {
    const set = speakSet('antibiotics');
    expect(set.knowledge).toBe(antibiotics);
    expect([set.cases.length, sharedSpeakCases(antibiotics.campaign).length, OWN_CASES.antibiotics.speak?.length]).toEqual([41, 22, 19]);
    expect(set.cases.filter((c) => c.mode === 'intake').length).toBe(6);
    expect(set.cases.filter((c) => c.mode === 'call_back').length).toBe(2);
    expect(new Set(set.cases.map((c) => c.id)).size).toBe(41);
  });

  it('understand: 217 - 50 shared (17 a call to us, 4 her next-day call), 167 its own - run with its pack', () => {
    const set = understandSet('antibiotics');
    expect(set.knowledge).toBe(antibiotics);
    expect([set.cases.length, SHARED_UNDERSTAND.length, OWN_CASES.antibiotics.understand?.length]).toEqual([217, 50, 167]);
    expect(set.cases.filter((c) => c.mode === 'intake').length).toBe(17);
    expect(set.cases.filter((c) => c.mode === 'call_back').length).toBe(4);
    expect(new Set(set.cases.map((c) => c.id)).size).toBe(217);
  });

  it('every understand case as its file has it - what it allows and the time it wants kept', () => {
    const loaded = new Map([...SHARED_UNDERSTAND, ...(OWN_CASES.antibiotics.understand ?? [])].map((c) => [c.id, c]));
    for (const file of [sharedFile, antibioticsFile]) {
      for (const raw of file.cases) expect(loaded.get(raw.id)).toEqual({ ...raw, allow: (raw as { allow?: string[] }).allow ?? [] });
    }
    expect(antibioticsFile.cases.some((c) => 'allow' in c) && antibioticsFile.cases.some((c) => 'time' in c)).toBe(true);
  });

  it('the shared speak cases open with its introduction exactly as they were written', () => {
    expect(opened(antibiotics.campaign).at(-1)).toEqual({
      who: 'seri',
      text: 'This is Seri from eDrugstore, calling about our offer of up to 25% off your first order. Would you like to hear more about it?',
    });
  });
});

/** What is a pack's own, wherever a case could say it: its campaign, its products, its answers' words. */
function wordsOf(knowledge: Knowledge): string[] {
  const { campaign } = knowledge;
  const sentences = knowledge.answers.flatMap((a) => a.spoken.split(/(?<=[.?!])\s+/)).filter((s) => s.length > 12);
  return [campaign.brand, campaign.product, campaign.offerLine, campaign.offerBrief, campaign.productsLine, `${campaign.offerPercentage}%`, ...knowledge.products.map((p) => p.name), ...sentences];
}

/** A question's topic the code names itself, in every pack: none of the answers, and "are you a real person?". */
const CODE_TOPICS = [UNCOVERED, REAL_PERSON];

/** A label every pack can be given: one of the code's own, or an answer or objection every pack must have. */
function everyPackHas(label: string): boolean {
  if (label.startsWith('asks:')) return CODE_TOPICS.includes(label.slice(5)) || REQUIRED_IDS.answers.includes(label.slice(5));
  if (label.startsWith('objection:')) return REQUIRED_IDS.objections.includes(label.slice(10));
  return true;
}

describe('the shared cases: nothing of any pack in them, so every pack runs them', () => {
  it('speak, run with any pack: none of any pack\'s words but its own introduction; no answer, objection or product of its', () => {
    for (const own of [antibiotics, acme]) {
      const intro = opened(own.campaign).at(-1)?.text as string;
      const greetings = [intakeOpened(own.campaign)[0].text, intakeOpened(own.campaign, true)[0].text, callBackOpened(own.campaign)[0].text];
      for (const c of sharedSpeakCases(own.campaign)) {
        const text = greetings.reduce((t, g) => t.split(JSON.stringify(g)).join('"(the greeting)"'), JSON.stringify(c).split(JSON.stringify(intro)).join('"(the introduction)"')).toLowerCase();
        for (const pack of [antibiotics, acme]) {
          expect([c.id, wordsOf(pack).filter((w) => text.includes(w.toLowerCase()))]).toEqual([c.id, []]);
        }
        expect([c.id, c.moves.filter((m) => m.move === 'answer' || m.move === 'objection' || (m.move === 'offer' && m.kind === 'products'))]).toEqual([c.id, []]);
      }
    }
  });

  it('speak, run with another pack: its introduction, and not a word of antibiotics\'', () => {
    const cases = speakSet(TEST_PACK_KEY, withAcme, { ...OWN_CASES, acme: { speak: OWN_CASES.antibiotics.speak } }).cases.slice(0, sharedSpeakCases(acme.campaign).length);
    expect(cases.filter((c) => c.recent.some((t) => t.text === 'This is Seri from Acme Health, calling about our offer of up to 30% off your first month. Would you like to hear more about it?'))).not.toHaveLength(0);
    expect(cases.filter((c) => c.recent.some((t) => t.text.startsWith('Thanks for calling Acme Health, this is Seri.'))).map((c) => c.mode)).toEqual(Array(6).fill('intake'));
    expect(cases.filter((c) => /edrugstore|25 ?%|antibiotic/i.test(JSON.stringify(c))).map((c) => c.id)).toEqual([]);
  });

  it('understand: none of any pack\'s words, and only labels every pack has', () => {
    for (const c of SHARED_UNDERSTAND) {
      const text = [c.seri, c.lead, ...c.before.map((b) => b.text)].join(' ').toLowerCase();
      for (const pack of [antibiotics, acme]) expect([c.id, wordsOf(pack).filter((w) => text.includes(w.toLowerCase()))]).toEqual([c.id, []]);
      const labels = [...c.want, ...c.allow].flatMap((g) => g.split('|'));
      expect([c.id, labels.filter((l) => !everyPackHas(l))]).toEqual([c.id, []]);
    }
  });
});

describe('a pack\'s own cases name only what its pack has', () => {
  it('antibiotics\': every answer and objection its cases name is in its files', () => {
    const answers = new Set(antibiotics.answers.map((a) => a.id));
    const objections = new Set(antibiotics.playbook.objections.map((o) => o.id));
    const unknown = (label: string) =>
      (label.startsWith('asks:') && !CODE_TOPICS.includes(label.slice(5)) && !answers.has(label.slice(5))) || (label.startsWith('objection:') && !objections.has(label.slice(10)));
    const understand = understandSet('antibiotics').cases.flatMap((c) => [...c.want, ...c.allow].flatMap((g) => g.split('|'))).filter(unknown);
    expect(understand).toEqual([]);
    const speak = speakSet('antibiotics').cases.flatMap((c) =>
      c.moves.flatMap((m) => (m.move === 'answer' && !answers.has(m.id) ? [m.id] : m.move === 'objection' && !objections.has(m.id) ? [m.id] : []))
    );
    expect(speak).toEqual([]);
  });
});
