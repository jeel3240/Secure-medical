/**
 * Seri's knowledge files - A03, docs/AI-AGENT.md section 5. The real files
 * must load; and every way a file can be broken must be refused, by file and
 * field, before it reaches a call. `api/index.ts` refuses to start on the same
 * check.
 */
import answersFile from './knowledge/antibiotics/answers.json';
import campaignFile from './knowledge/antibiotics/campaign.json';
import productsFile from './knowledge/antibiotics/products.json';
import playbookFile from './knowledge/antibiotics/sales-playbook.json';
import { REQUIRED_IDS } from './policy';
import { checkKnowledge, checkPacks, KnowledgeError, loadPacks, pack, packKeys, PACKS, unknownPacks, type KnowledgeFiles } from './knowledge';
import { TEST_PACK_KEY, TEST_PACK_VERSION, testPack } from './pack-fixtures';

/** Fresh copies of the real files, to break one thing in. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const copies = (): { answers: any; products: any; playbook: any; campaign: any } =>
  JSON.parse(JSON.stringify({ answers: answersFile, products: productsFile, playbook: playbookFile, campaign: campaignFile }));

const problemsOf = (files: KnowledgeFiles) => {
  const result = checkKnowledge(files, 'antibiotics');
  expect(result.knowledge).toBeNull();
  return result.problems;
};

const answerAt = (files: ReturnType<typeof copies>, id: string) =>
  files.answers.answers.find((a: { id: string }) => a.id === id);

describe('the real files', () => {
  const knowledge = pack('antibiotics');

  it('load, at one version', () => {
    expect(knowledge.version).toBe('approved-2026-11-23');
  });

  it('hold what the design says: 10 rules, 37 answers, 30 products, 9 objections, 3 closing questions', () => {
    expect(knowledge.rules).toHaveLength(10);
    expect(knowledge.answers).toHaveLength(37);
    expect(knowledge.products).toHaveLength(30);
    expect(knowledge.playbook.objections).toHaveLength(9);
    expect(knowledge.playbook.closing).toHaveLength(3);
  });

  it('carry no price at all - the typed products have no field for one', () => {
    const text = JSON.stringify(knowledge);
    expect(text).not.toMatch(/site_price/);
    expect(text).not.toMatch(/\d\.\d\d\b/);
    expect(text).not.toMatch(/\$/);
    expect(Object.keys(knowledge.products[0]).sort()).toEqual(['name', 'rxRequired', 'slug', 'spokenLine', 'type', 'url']);
  });

  it('give Seri only the fallback of an answer not yet confirmed - medical_web', () => {
    const open = knowledge.answers.filter((a) => a.status === 'needs_confirmation');
    expect(open.map((a) => a.id)).toEqual(['medical_web']);
    expect(open[0].spoken).toBe("We're calling on behalf of eDrugstore.");
    expect(JSON.stringify(knowledge)).not.toMatch(/Medical Web is the name on our phone line/);
  });

  it('keep the call-back number as a placeholder, filled in by the instructions', () => {
    expect(knowledge.answers.find((a) => a.id === 'customer_service')?.spoken).toBe(
      'You can call us back at this number, {callback_number}.'
    );
  });

  it('is checked once and kept', () => {
    expect(pack('antibiotics')).toBe(knowledge);
    expect(loadPacks()).toBe(loadPacks());
  });
});

describe('a broken file is refused, by file and field', () => {
  it('a missing field, in each of the three files', () => {
    const files = copies();
    delete answerAt(files, 'price').answer;
    delete files.products.products[0].spoken_line;
    delete files.playbook.objections[2].example;
    expect(problemsOf(files)).toEqual([
      'answers.json: answers[id=price].answer is missing',
      'products.json: products[slug=amoxicillin-clavulanate-potass].spoken_line is missing',
      'sales-playbook.json: objections[2].example is missing',
    ]);
  });

  it('an empty answer, rule or question', () => {
    const files = copies();
    answerAt(files, 'offer').answer = '  ';
    files.answers.rules[3] = '';
    answerAt(files, 'scam').questions = [];
    expect(problemsOf(files)).toEqual([
      'answers.json: rules[3] is empty',
      'answers.json: answers[id=offer].answer is empty',
      'answers.json: answers[id=scam].questions is missing or empty',
    ]);
  });

  it('versions that differ', () => {
    const files = copies();
    files.products.version = 'approved-2026-11-14';
    expect(problemsOf(files)).toEqual([
      'the four files must share one version: answers.json approved-2026-11-23, products.json approved-2026-11-14, sales-playbook.json approved-2026-11-23, campaign.json approved-2026-11-23',
    ]);
  });

  it('a missing version', () => {
    const files = copies();
    delete files.playbook.version;
    expect(problemsOf(files)).toEqual(['sales-playbook.json: version is missing']);
  });

  it('an answer not yet confirmed with no fallback to say', () => {
    const files = copies();
    delete answerAt(files, 'medical_web').fallback_answer;
    expect(problemsOf(files)).toEqual(['answers.json: answers[id=medical_web].fallback_answer is missing']);
  });

  it('a placeholder nothing fills in - in an answer, a product, the playbook', () => {
    const files = copies();
    answerAt(files, 'price').answer = 'It is {price} today.';
    files.products.products[1].spoken_line = 'Ask {agent_name} about it.';
    files.playbook.closing[0].ask = 'Shall I connect you, {first_name}?';
    expect(problemsOf(files)).toEqual([
      'answers.json: answers[id=price].answer holds {price}, which nothing fills in',
      'products.json: products[slug=sulfamethoxazole-trimethoprim].spoken_line holds {agent_name}, which nothing fills in',
      'sales-playbook.json: closing[0].ask holds {first_name}, which nothing fills in',
    ]);
  });

  it('an id or a product used twice', () => {
    const files = copies();
    answerAt(files, 'scam').id = 'price';
    files.products.products[2].slug = files.products.products[0].slug;
    expect(problemsOf(files)).toEqual([
      'answers.json: answers[id=price].id repeats "price"',
      'products.json: products[slug=amoxicillin-clavulanate-potass].slug repeats "amoxicillin-clavulanate-potass"',
      // The answer renamed was one the code names (B39).
      'answers.json: no answer "scam" - named in code, so every pack needs it (REQUIRED_IDS, policy.ts)',
    ]);
  });

  it('an answer\'s offers: known ones, each once (A26)', () => {
    const files = copies();
    answerAt(files, 'price').offers = ['connect', 'email', 'connect'];
    answerAt(files, 'offer').offers = 'link';
    expect(problemsOf(files)).toEqual([
      'answers.json: answers[id=offer].offers must be a list',
      'answers.json: answers[id=price].offers[1] must be one of connect, callback, link',
      'answers.json: answers[id=price].offers[2] connect is listed twice',
    ]);
  });

  it('an objection\'s id: there, written as an id, and used once (A26)', () => {
    const files = copies();
    delete files.playbook.objections[0].id;
    files.playbook.objections[1].id = 'Too Expensive';
    files.playbook.objections[3].id = files.playbook.objections[2].id;
    expect(problemsOf(files)).toEqual([
      'sales-playbook.json: objections[0].id is missing',
      'sales-playbook.json: objections[1].id must be small letters, digits and underscores',
      'sales-playbook.json: objections[3].id repeats "scam"',
      // The objections renamed were ones the code names (B39).
      'sales-playbook.json: no objection "too_expensive" - named in code, so every pack needs it (REQUIRED_IDS, policy.ts)',
      'sales-playbook.json: no objection "busy" - named in code, so every pack needs it (REQUIRED_IDS, policy.ts)',
    ]);
  });

  it('a value that is not one of the allowed ones', () => {
    const files = copies();
    answerAt(files, 'offer').status = 'draft';
    files.products.products[0].rx_required = 'maybe';
    files.products.products[0].type = 'vitamin';
    files.products.products[0].url = 'http://www.edrugstore.com/';
    expect(problemsOf(files)).toEqual([
      'answers.json: answers[id=offer].status must be one of approved, needs_confirmation',
      'products.json: products[slug=amoxicillin-clavulanate-potass].url must start with https://',
      'products.json: products[slug=amoxicillin-clavulanate-potass].rx_required must be one of yes, no',
      // The type against the campaign's own list (B37), once every file is read.
      "products.json: products[slug=amoxicillin-clavulanate-potass].type must be one of campaign.json's product_types: antibiotic, antiviral, kit, test_kit",
    ]);
  });

  it('a whole file missing, or not an object', () => {
    const files = copies();
    expect(problemsOf({ ...files, products: undefined })).toEqual(['products.json: is not an object']);
    expect(problemsOf({ ...files, answers: [] })).toEqual(['answers.json: is not an object']);
    expect(problemsOf({ ...files, playbook: { ...files.playbook, objections: [] } })).toEqual([
      'sales-playbook.json: objections is missing or empty',
    ]);
  });

  it('the error names the pack and every problem', () => {
    const err = new KnowledgeError(['answers.json: answers[id=price].answer is missing', 'products.json: version is missing'], 'antibiotics');
    expect(err.message).toBe(
      'Seri\'s knowledge pack "antibiotics" is broken: answers.json: answers[id=price].answer is missing; products.json: version is missing'
    );
    expect(err.pack).toBe('antibiotics');
  });
});

describe('the packs - one per bucket (B36)', () => {
  const good: KnowledgeFiles = { answers: answersFile, products: productsFile, playbook: playbookFile, campaign: campaignFile };

  it('every pack compiled in passes, each with its key', () => {
    const packs = loadPacks();
    expect([...packs.keys()]).toEqual(PACKS.map((p) => p.key));
    for (const [key, knowledge] of packs) expect(knowledge.key).toBe(key);
    expect(packKeys()).toEqual(['antibiotics']);
  });

  it('a pack by its key: the one checked, kept', () => {
    expect(pack('antibiotics')).toBe(loadPacks().get('antibiotics'));
    expect(pack('antibiotics').key).toBe('antibiotics');
  });

  it('the test pack (pack-fixtures.ts, B40): one the loader takes, in no registry - no bucket can name it', () => {
    const acme = testPack();
    expect([acme.key, acme.version, acme.campaign.brand, acme.campaign.offerPercentage]).toEqual([TEST_PACK_KEY, TEST_PACK_VERSION, 'Acme Health', 30]);
    expect(acme.version).not.toBe(pack('antibiotics').version);
    expect(packKeys()).not.toContain(TEST_PACK_KEY);
    expect(() => pack(TEST_PACK_KEY)).toThrow(`no knowledge pack "${TEST_PACK_KEY}"`);
  });

  it('a pack that is not there: an error naming the ones that are', () => {
    expect(() => pack('weightloss')).toThrow('no knowledge pack "weightloss" - the packs are antibiotics');
  });

  it('a broken pack is refused, by name, with every problem - the ones before it passing', () => {
    const broken = { ...good, products: { ...(productsFile as object), version: '' } };
    let err: unknown;
    try {
      checkPacks([{ key: 'antibiotics', files: good }, { key: 'weightloss', files: broken }]);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(KnowledgeError);
    expect((err as KnowledgeError).pack).toBe('weightloss');
    expect((err as KnowledgeError).problems).toEqual(['products.json: version is empty']);
  });

  it('each pack checked under its own key', () => {
    const packs = checkPacks([{ key: 'antibiotics', files: good }, { key: 'weightloss', files: good }]);
    expect([...packs.values()].map((k) => k.key)).toEqual(['antibiotics', 'weightloss']);
  });

  it('a key twice, or not written as a key: refused - the registry\'s own mistake', () => {
    expect(() => checkPacks([{ key: 'antibiotics', files: good }, { key: 'antibiotics', files: good }])).toThrow('"antibiotics" is in the registry twice');
    expect(() => checkPacks([{ key: 'Weight Loss', files: good }])).toThrow('"Weight Loss" is not a pack key');
  });

  it('a bucket whose pack is not compiled in - the start refused for it alone', () => {
    const buckets = [
      { bucketId: 1, knowledgeKey: 'antibiotics' },
      { bucketId: 2, knowledgeKey: 'weightloss' },
    ];
    expect(unknownPacks(buckets, ['antibiotics'])).toEqual([{ bucketId: 2, knowledgeKey: 'weightloss' }]);
    expect(unknownPacks(buckets, ['antibiotics', 'weightloss'])).toEqual([]);
    expect(unknownPacks([], ['antibiotics'])).toEqual([]);
  });
});

describe('the campaign - what makes her the bucket\'s (B37)', () => {
  it('antibiotics\' loads with the pack, at its version', () => {
    const { campaign } = pack('antibiotics');
    expect(campaign.brand).toBe('eDrugstore');
    expect(campaign.offerPercentage).toBe(25);
    expect(campaign.productObjection).toBe('dont_need_antibiotics');
    expect(campaignFile.version).toBe(pack('antibiotics').version);
  });

  it('every field there and not empty', () => {
    const files = copies();
    for (const key of ['brand', 'product', 'offer_line', 'offer_brief', 'opening_line', 'products_line', 'product_objection']) delete files.campaign[key];
    files.campaign.product_types = [];
    delete files.campaign.offer_percentage;
    expect(problemsOf(files)).toEqual([
      'campaign.json: brand is missing',
      'campaign.json: offer_percentage must be a whole number from 1 to 100',
      'campaign.json: offer_line is missing',
      'campaign.json: offer_brief is missing',
      'campaign.json: opening_line is missing',
      'campaign.json: product_types is missing or empty',
      'campaign.json: product is missing',
      'campaign.json: products_line is missing',
      'campaign.json: product_objection is missing',
    ]);
    // Blank, a field is named once - not again by the checks that compare it with another.
    files.campaign = { ...copies().campaign, brand: ' ', offer_line: ' ', opening_line: '  ', products_line: '' };
    expect(problemsOf(files)).toEqual([
      'campaign.json: brand is empty',
      'campaign.json: offer_line is empty',
      'campaign.json: opening_line is empty',
      'campaign.json: products_line is empty',
    ]);
  });

  it.each([0, 101, 25.5, '25', null])('a percentage that is not a whole number from 1 to 100: %j', (value) => {
    const files = copies();
    files.campaign.offer_percentage = value;
    expect(problemsOf(files)).toEqual(['campaign.json: offer_percentage must be a whole number from 1 to 100']);
  });

  it('each offer line says the percentage, with "up to" before it - as the safety check lets her say it', () => {
    const files = copies();
    files.campaign.offer_brief = '25% off their first order';
    expect(problemsOf(files)).toEqual(['campaign.json: offer_brief must say "up to 25%" - the offer\'s percentage, with "up to" before it']);
    files.campaign = { ...copies().campaign, offer_percentage: 30 };
    expect(problemsOf(files)).toEqual([
      'campaign.json: offer_line must say "up to 30%" - the offer\'s percentage, with "up to" before it',
      'campaign.json: offer_brief must say "up to 30%" - the offer\'s percentage, with "up to" before it',
    ]);
  });

  it('the opening line: her tones only, who she is, the offer as the offer line says it', () => {
    const files = copies();
    files.campaign.opening_line = '[excited] This is Seri with eDrugstore, calling about up to 25% off. [curious] Interested?';
    expect(problemsOf(files)).toEqual([
      'campaign.json: opening_line holds [excited], which is not one of her tones',
      'campaign.json: opening_line must say "Seri from eDrugstore" - who speak is told to say she is',
      'campaign.json: opening_line must say the offer as offer_line has it: "up to 25% off your first order"',
    ]);
  });

  it('a placeholder nothing fills in - the opening is said as written, the rest go into her briefs', () => {
    const files = copies();
    files.campaign.opening_line = files.campaign.opening_line.replace('This is', 'Hi {first_name}, this is');
    files.campaign.products_line = 'kits for {callback_number}';
    expect(problemsOf(files)).toEqual([
      'campaign.json: opening_line holds {first_name}, which nothing fills in',
      'campaign.json: products_line holds {callback_number}, which nothing fills in',
    ]);
  });

  it('the product types match the products: each product\'s type listed, each type some product\'s', () => {
    const files = copies();
    files.campaign.product_types = ['antibiotic', 'antiviral', 'kit', 'vitamin'];
    expect(problemsOf(files)).toEqual([
      ...files.products.products
        .filter((p: { type: string }) => p.type === 'test_kit')
        .map((p: { slug: string }) => `products.json: products[slug=${p.slug}].type must be one of campaign.json's product_types: antibiotic, antiviral, kit, vitamin`),
      'campaign.json: product_types "vitamin" is no product\'s type',
    ]);
  });

  it('a product type written twice, or not as an id', () => {
    const files = copies();
    files.campaign.product_types = ['antibiotic', 'antiviral', 'kit', 'test_kit', 'kit', 'Test Kit'];
    expect(problemsOf(files)).toEqual([
      'campaign.json: product_types[4] repeats "kit"',
      'campaign.json: product_types[5] must be small letters, digits and underscores',
      'campaign.json: product_types "Test Kit" is no product\'s type',
    ]);
  });

  it('the product objection: one of the playbook\'s, written as an id', () => {
    const files = copies();
    files.campaign.product_objection = 'dont_need_vitamins';
    expect(problemsOf(files)).toEqual(['campaign.json: product_objection "dont_need_vitamins" is not an objection in sales-playbook.json']);
    files.campaign.product_objection = 'Dont Need';
    expect(problemsOf(files)).toEqual([
      'campaign.json: product_objection must be small letters, digits and underscores',
      'campaign.json: product_objection "Dont Need" is not an objection in sales-playbook.json',
    ]);
  });

  it('its version the pack\'s', () => {
    const files = copies();
    files.campaign.version = 'approved-2026-11-30';
    expect(problemsOf(files)).toEqual([
      'the four files must share one version: answers.json approved-2026-11-23, products.json approved-2026-11-23, sales-playbook.json approved-2026-11-23, campaign.json approved-2026-11-30',
    ]);
    delete files.campaign.version;
    expect(problemsOf(files)).toEqual(['campaign.json: version is missing']);
  });

  it('missing, or not an object', () => {
    const files = copies();
    expect(problemsOf({ ...files, campaign: undefined })).toEqual(['campaign.json: is not an object']);
    expect(problemsOf({ ...files, campaign: [] })).toEqual(['campaign.json: is not an object']);
  });
});

describe('the ids named in code - every pack has them (B39)', () => {
  it('antibiotics\' has every one', () => {
    const knowledge = pack('antibiotics');
    expect(REQUIRED_IDS.answers.filter((id) => !knowledge.answers.some((a) => a.id === id))).toEqual([]);
    expect(REQUIRED_IDS.objections.filter((id) => !knowledge.playbook.objections.some((o) => o.id === id))).toEqual([]);
  });

  it('the policy\'s and the understand step\'s, each once', () => {
    expect([...REQUIRED_IDS.answers].sort()).toEqual(
      ['cheaper_pharmacy', 'customer_service', 'emergency', 'how_got_number', 'medical_question', 'offer', 'personal_info', 'scam', 'upset', 'which_medication'].sort()
    );
    expect([...REQUIRED_IDS.objections].sort()).toEqual(['busy', 'have_doctor', 'never_signed_up', 'scam', 'think_about_it', 'too_expensive'].sort());
  });

  it.each(REQUIRED_IDS.answers)('a pack with no answer "%s": refused, naming it', (id) => {
    const files = copies();
    files.answers.answers = files.answers.answers.filter((a: { id: string }) => a.id !== id);
    expect(problemsOf(files)).toEqual([`answers.json: no answer "${id}" - named in code, so every pack needs it (REQUIRED_IDS, policy.ts)`]);
  });

  it.each(REQUIRED_IDS.objections)('a pack with no objection "%s": refused, naming it', (id) => {
    const files = copies();
    files.playbook.objections = files.playbook.objections.filter((o: { id: string }) => o.id !== id);
    expect(problemsOf(files)).toEqual([`sales-playbook.json: no objection "${id}" - named in code, so every pack needs it (REQUIRED_IDS, policy.ts)`]);
  });

  it('the ids the code does not name may go - an answer, an objection', () => {
    const files = copies();
    files.answers.answers = files.answers.answers.filter((a: { id: string }) => a.id !== 'shipping');
    files.playbook.objections = files.playbook.objections.filter((o: { id: string }) => o.id !== 'not_interested');
    expect(checkKnowledge(files, 'antibiotics').problems).toEqual([]);
  });
});
