/**
 * Understand (A28): the prompt, the answer's shape, reading it back, and the
 * fast path - without OpenAI. How well OpenAI labels is `npm run ai:eval:understand -- <pack>`.
 */
import { packsWithCases, understandSet } from './evals/sets';
import { criticalPrecision, gradeUnderstand, type UnderstandCase } from './evals/understand-grade';
import { pack } from './knowledge';
import { REAL_PERSON, REQUIRED_IDS, UNCOVERED, type Act } from './policy';
import { actLabel, actLabels, emailAsWritten, fastPath, numberAsWritten, parseActs, understandFormat, understandMessages, understandSystem, UnderstandError, withSpelling, digitsSaid, numberFromWords } from './understand';

const knowledge = pack('antibiotics');

describe('the labels', () => {
  it('the plain acts, a question for every approved answer and the two of our own, and the objections that are not already an act', () => {
    const labels = actLabels(knowledge);
    expect(labels).toContain('stop');
    expect(labels).toContain('machine');
    for (const a of knowledge.answers) expect(labels).toContain(`asks:${a.id}`);
    expect(labels).toContain(`asks:${UNCOVERED}`);
    expect(labels).toContain(`asks:${REAL_PERSON}`);
    expect(labels).toContain('objection:busy');
    expect(labels).not.toContain('objection:not_interested');
    expect(labels).not.toContain('objection:wrong_person');
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('the answer may hold only those - strict', () => {
    const format = understandFormat(knowledge);
    expect(format.json_schema.strict).toBe(true);
    expect(format.json_schema.schema.properties.acts.items.enum).toEqual(actLabels(knowledge));
  });

  it('every label in each pack\'s labelled set - its own and the shared - is one OpenAI can write with that pack and that call (B42, F14): a typo there would fail for ever', () => {
    for (const key of packsWithCases('understand')) {
      const set = understandSet(key);
      for (const c of set.cases) {
        const known = new Set([...actLabels(set.knowledge, c.mode), 'not_interested:closed', 'not_interested:timing', 'not_interested:product']);
        for (const label of [...c.want.flatMap((g) => g.split('|')), ...c.allow]) expect([key, c.id, label, known.has(label)]).toEqual([key, c.id, label, true]);
      }
    }
  });
});

describe('the prompt', () => {
  it('the same first part on every turn, then the turn: what she said, what they said, and what came before', () => {
    const messages = understandMessages(knowledge, {
      said: 'How much is it?',
      seri: "Is that something you'd be interested in?",
      before: [{ who: 'lead', text: 'Yes.' }],
    });
    expect(messages[0]).toEqual({ role: 'system', content: understandSystem(knowledge) });
    expect(messages[1].content).toBe("Earlier:\nCaller: Yes.\n\nSeri just said: Is that something you'd be interested in?\n\nThe caller just said: How much is it?");
  });

  it('names every answer and objection it may label', () => {
    const system = understandSystem(knowledge);
    for (const a of knowledge.answers) expect(system).toContain(`- ${a.id}: `);
    expect(system).toContain('- busy: ');
    expect(system).not.toContain('- not_interested: No');
  });
});

describe('reading the answer back', () => {
  it('each label as its act - the reason with a no, the time with a call back, each once', () => {
    const acts = parseActs(
      JSON.stringify({
        acts: ['not_interested', 'asks:price', 'objection:busy', 'wants_callback', 'asks:price'],
        reason: 'timing',
        time: { day: 'Tomorrow', hour: 2, minute: null, ampm: 'pm' },
      }),
      knowledge
    );
    expect(acts).toEqual([
      { act: 'not_interested', reason: 'timing' },
      { act: 'asks', topic: 'price' },
      { act: 'objection', id: 'busy' },
      { act: 'wants_callback', time: { day: 'tomorrow', hour: 2, minute: null, ampm: 'pm' } },
    ]);
  });

  it('a call back with no day and no hour has no time', () => {
    expect(parseActs(JSON.stringify({ acts: ['wants_callback'], reason: null, time: { day: ' ', hour: null, minute: 5, ampm: null } }), knowledge)).toEqual([
      { act: 'wants_callback', time: null },
    ]);
  });

  it('anything it does not know is an error, never a guess', () => {
    expect(() => parseActs('not json', knowledge)).toThrow(UnderstandError);
    expect(() => parseActs('{"reason":null}', knowledge)).toThrow(UnderstandError);
    expect(() => parseActs('{"acts":["asks:pets"],"reason":null,"time":null}', knowledge)).toThrow(UnderstandError);
  });

  it('an act written back as its label', () => {
    const acts: Act[] = [
      { act: 'asks', topic: 'price' },
      { act: 'objection', id: 'scam' },
      { act: 'not_interested', reason: 'product' },
      { act: 'not_interested', reason: null },
      { act: 'stop' },
    ];
    expect(acts.map(actLabel)).toEqual(['asks:price', 'objection:scam', 'not_interested:product', 'not_interested', 'stop']);
  });
});

describe('the fast path - a bare yes or no to a yes-or-no question, without OpenAI', () => {
  it.each([
    ['Yes.', 'interest', [{ act: 'agrees' }]],
    ['Yeah', 'offer_connect', [{ act: 'agrees' }]],
    ['Uh, yes please.', 'confirm', [{ act: 'agrees' }]],
    ["Yes, ma'am.", 'offer_link', [{ act: 'agrees' }]],
    ['Yes.', 'identity', [{ act: 'confirm_identity' }]],
    ['No.', 'interest', [{ act: 'declines' }]],
    ['No thank you.', 'offer_callback', [{ act: 'declines' }]],
    ['Nope', 'anything_else', [{ act: 'declines' }]],
  ] as const)('%j to %s', (said, open, acts) => {
    expect(fastPath(said, open)).toEqual(acts);
  });

  it.each([
    ['Okay.', 'interest'], // never a yes (call 99)
    ['Yes, but call me tomorrow.', 'interest'],
    ['No. Can you call me tomorrow at two?', 'offer_connect'],
    ['Yes.', 'why'],
    ['Yes.', 'time'],
    ['Yes.', null],
  ] as const)('%j to %s - asked of OpenAI', (said, open) => {
    expect(fastPath(said, open)).toBeNull();
  });
});

describe('marking an answer (evals/understand-grade.ts)', () => {
  const c = (over: Partial<UnderstandCase>): UnderstandCase => ({ id: 'x', source: 'test', before: [], seri: '', lead: '', want: [], allow: [], ...over });

  it('every group found, nothing else - "a|b" either', () => {
    expect(gradeUnderstand(c({ want: ['asks:scam|objection:scam'] }), [{ act: 'objection', id: 'scam' }]).pass).toBe(true);
    expect(gradeUnderstand(c({ want: ['asks:price'] }), [{ act: 'asks', topic: 'shipping' }]).problems).toEqual(['missing asks:price', 'not wanted: asks:shipping']);
  });

  it('a number that must not be whole (F39): unclear passes, part of one passes, a whole one fails', () => {
    const fragment = c({ want: ['unclear|gives_number'], values: { numberNotWhole: true } });
    expect(gradeUnderstand(fragment, [{ act: 'unclear' }]).pass).toBe(true);
    expect(gradeUnderstand(fragment, [{ act: 'gives_number', number: '602555262' }]).pass).toBe(true);
    expect(gradeUnderstand(fragment, [{ act: 'gives_number', number: '+16025553262' }]).problems).toEqual(['number: "+16025553262", a whole number from part of one']);
  });

  it('"not_interested" takes any reason; a reason named takes only that one', () => {
    expect(gradeUnderstand(c({ want: ['not_interested'] }), [{ act: 'not_interested', reason: 'closed' }]).pass).toBe(true);
    expect(gradeUnderstand(c({ want: ['not_interested:timing'] }), [{ act: 'not_interested', reason: 'closed' }]).pass).toBe(false);
  });

  it('saying it is them is never wrong; "other" only beside what was wanted', () => {
    expect(gradeUnderstand(c({ want: ['asks:price'] }), [{ act: 'confirm_identity' }, { act: 'asks', topic: 'price' }, { act: 'other' }]).pass).toBe(true);
    expect(gradeUnderstand(c({ want: ['asks:price'] }), [{ act: 'other' }]).pass).toBe(false);
  });

  it('a call-back time must have the parts named', () => {
    const want = c({ want: ['wants_callback'], time: { day: 'tomorrow', hour: 2 } });
    expect(gradeUnderstand(want, [{ act: 'wants_callback', time: { day: 'tomorrow', hour: 2, minute: null, ampm: 'pm' } }]).pass).toBe(true);
    expect(gradeUnderstand(want, [{ act: 'wants_callback', time: { day: 'tomorrow', hour: 3, minute: null, ampm: null } }]).problems).toEqual(['time hour: 3, wanted 2']);
  });

  it('a name, email or number given must be read as the case has it; a part not named is not checked (F14)', () => {
    const name = c({ want: ['gives_name'], values: { name: { first: 'Ben', last: null } } });
    expect(gradeUnderstand(name, [{ act: 'gives_name', first: 'ben', last: null }]).pass).toBe(true);
    expect(gradeUnderstand(name, [{ act: 'gives_name', first: 'Ben', last: 'Cole' }]).problems).toEqual(['name last: "Cole", wanted null']);
    expect(gradeUnderstand(c({ want: ['gives_name'], values: { name: { first: 'Ana' } } }), [{ act: 'gives_name', first: 'Ana', last: 'Cole' }]).pass).toBe(true);
    const email = c({ want: ['gives_email'], values: { email: 'ben@example.com' } });
    expect(gradeUnderstand(email, [{ act: 'gives_email', email: 'ben@example.com' }]).pass).toBe(true);
    expect(gradeUnderstand(email, [{ act: 'gives_email', email: 'bem@example.com' }]).problems).toEqual(['email: "bem@example.com", wanted "ben@example.com"']);
    expect(gradeUnderstand(c({ want: ['gives_number'], values: { number: '+14805550123' } }), []).problems).toEqual(['missing gives_number', 'number: null, wanted "+14805550123"']);
  });

  it('how often the acts that end or move a call were right when read', () => {
    const results = [
      { c: c({ want: ['stop'] }), labels: ['stop'] },
      { c: c({ want: ['asks:medical_question'] }), labels: ['stop'] },
      { c: c({ want: ['wants_person'] }), labels: ['wants_person'] },
    ];
    expect(criticalPrecision(results)).toEqual({ stop: { read: 2, right: 1 }, wrong_person: { read: 0, right: 0 }, wants_person: { read: 1, right: 1 } });
  });
});

describe('the ids its labels name (B39)', () => {
  it('each one every pack must have - REQUIRED_IDS, the loader refusing a pack without', () => {
    const prompt = understandSystem(knowledge);
    const labels = prompt.slice(0, prompt.indexOf('## Answer topics'));
    const named = [...labels.matchAll(/\b(asks|objection):([a-z_]+)/g)].filter((m) => m[2] !== UNCOVERED && m[2] !== REAL_PERSON);
    expect(named.length).toBeGreaterThan(0);
    for (const [, kind, id] of named) expect(kind === 'asks' ? REQUIRED_IDS.answers : REQUIRED_IDS.objections).toContain(id);
    // Named bare: "who will call them back ... (never customer_service)".
    expect(labels).toMatch(/\bcustomer_service\b/);
    expect(REQUIRED_IDS.answers).toContain('customer_service');
  });
});

describe('a call to us - the intake (F14)', () => {
  const k = pack('antibiotics');
  const answer = (over: Record<string, unknown>) => JSON.stringify({ acts: [], reason: null, time: null, name: null, email: null, number: null, ...over });

  it('its labels only on a call to us; her own calls as before', () => {
    expect(actLabels(k, 'intake')).toEqual(expect.arrayContaining(['gives_name', 'gives_email', 'gives_number']));
    expect(actLabels(k)).not.toContain('gives_name');
    expect(understandSystem(k)).not.toContain('## On this call');
    expect(understandSystem(k, 'intake')).toContain('## On this call');
    expect(understandSystem(k, 'intake')).toContain('a call they made to eDrugstore');
    expect(Object.keys(understandFormat(k).json_schema.schema.properties)).toEqual(['acts', 'reason', 'time']);
    expect(understandFormat(k, 'intake').json_schema.schema.required).toEqual(['acts', 'reason', 'time', 'name', 'email', 'number']);
    expect(understandMessages(k, { said: 'Ben', seri: 'May I have your name?', before: [] }, 'intake')[0].content).toContain('## On this call');
  });

  it('a name, an email, a number - read back with their values', () => {
    expect(parseActs(answer({ acts: ['gives_name'], name: { first: 'Ben', last: 'Cole' } }), k, 'intake')).toEqual([{ act: 'gives_name', first: 'Ben', last: 'Cole' }]);
    expect(parseActs(answer({ acts: ['gives_email'], email: 'Ben at Example dot com' }), k, 'intake')).toEqual([{ act: 'gives_email', email: 'ben@example.com' }]);
    expect(parseActs(answer({ acts: ['gives_number'], number: '(480) 555-0123' }), k, 'intake')).toEqual([{ act: 'gives_number', number: '+14805550123' }]);
  });

  it('a label with no value is dropped, not invented', () => {
    expect(parseActs(answer({ acts: ['gives_email'], email: null }), k, 'intake')).toEqual([]);
    expect(parseActs(answer({ acts: ['gives_name'], name: { first: null, last: null } }), k, 'intake')).toEqual([]);
  });

  it('on her own call, an intake label is one it does not know', () => {
    expect(() => parseActs(answer({ acts: ['gives_name'], name: { first: 'Ben', last: null } }), k)).toThrow(UnderstandError);
  });

  it('an email and a number as written', () => {
    expect(emailAsWritten(' B E N at gmail dot com ')).toBe('ben@gmail.com');
    expect(emailAsWritten('ben@example.com')).toBe('ben@example.com');
    expect(emailAsWritten(42)).toBe('');
    expect(numberAsWritten('1 480 555 0123')).toBe('+14805550123');
    expect(numberAsWritten('480-555-0123')).toBe('+14805550123');
    expect(numberAsWritten('12345')).toBe('12345');
  });

  it('a bare yes or no to her read-backs and her name check, without OpenAI', () => {
    expect(fastPath('Yes.', 'intake_name_check')).toEqual([{ act: 'confirm_identity' }]);
    expect(fastPath('Yes.', 'intake_email_confirm')).toEqual([{ act: 'agrees' }]);
    expect(fastPath('No.', 'intake_number_confirm')).toEqual([{ act: 'declines' }]);
    expect(fastPath('Ben', 'intake_name')).toBeNull();
  });

  it('the labels as written for the record', () => {
    expect(actLabel({ act: 'gives_name', first: 'Ben', last: null })).toBe('gives_name');
    expect(actLabel({ act: 'gives_email', email: 'b@x.com' })).toBe('gives_email');
  });
});

describe('a name as they spelled it (withSpelling, F40, call 1752)', () => {
  const spelled = (first: string | null, last: string | null, said: string) => withSpelling({ first, last }, said);

  it('letters spelled right after a name part replace it - the spelling, not the name as it sounded', () => {
    expect(spelled('Kristin', null, 'Kristin, k r i s t e n.')).toEqual({ first: 'Kristen', last: null });
    expect(spelled('Ben', 'Cole', "Ben Cole. That's Cole, k o h l.")).toEqual({ first: 'Ben', last: 'Kohl' });
    expect(spelled('Jeanne', null, 'Jeanne, j e e n.')).toEqual({ first: 'Jeen', last: null });
    expect(spelled('Al', null, 'Al, a l.')).toEqual({ first: 'Al', last: null });
  });

  it('one part given, spelled from its letter alone: that part; written with dashes too', () => {
    expect(spelled('Kristin', null, 'k-r-i-s-t-e-n')).toEqual({ first: 'Kristen', last: null });
  });

  it('nothing spelled, an email spelled, letters after another word: left as given', () => {
    expect(spelled('Ben', 'Cole', 'Ben Cole')).toEqual({ first: 'Ben', last: 'Cole' });
    expect(spelled('Ben', null, 'Ben, and my email is b e n n at gmail dot com')).toEqual({ first: 'Ben', last: null });
    expect(spelled('Ana', null, "It's Ana. I am a nurse.")).toEqual({ first: 'Ana', last: null });
    expect(spelled('Ben', 'Cole', 'Ben Cole, and the code is x y z.')).toEqual({ first: 'Ben', last: 'Cole' });
  });

  it('parseActs keeps a gives_name as spelled, given the lead\'s words', () => {
    const answer = JSON.stringify({ acts: ['gives_name'], reason: null, time: null, name: { first: 'Kristin', last: null }, email: null, number: null });
    expect(parseActs(answer, knowledge, 'intake', 'Kristin, k r i s t e n.')).toEqual([{ act: 'gives_name', first: 'Kristen', last: null }]);
    expect(parseActs(answer, knowledge, 'intake')).toEqual([{ act: 'gives_name', first: 'Kristin', last: null }]);
  });
});

describe('a number as far as their words bear it out (numberFromWords, F41)', () => {
  it('counts the digits said - words, numerals, "double", "seven hundred"', () => {
    expect(digitsSaid('Six zero two, five five five, three five seven two.')).toBe(10);
    expect(digitsSaid("It's 480-555-0199.")).toBe(10);
    expect(digitsSaid('Five five five, seven hundred, oh two oh four.')).toBe(10);
    expect(digitsSaid('six oh two, double five five, three five seven two')).toBe(10);
    expect(digitsSaid('two six two.')).toBe(3);
  });

  it('ten digits said, the last four, or a part named: as understand wrote it', () => {
    expect(numberFromWords('+16025553572', 'Six zero two, five five five, three five seven two.')).toBe('+16025553572');
    expect(numberFromWords('+16025553572', 'Three five seven two.')).toBe('+16025553572');
    expect(numberFromWords('+16025553572', 'No, the area code is six oh two.')).toBe('+16025553572');
  });

  it('any other few digits: only those - part of a number, never one made whole from the read-back (call 1752)', () => {
    expect(numberFromWords('+16025553262', 'two six two.')).toBe('262');
    expect(numberFromWords('602555262', 'two six two.')).toBe('262');
    expect(numberFromWords('+16025553572', "Yes, that's right.")).toBe('');
  });

  it('no words given: as written', () => {
    expect(numberFromWords('+16025553572', '')).toBe('+16025553572');
  });
});
