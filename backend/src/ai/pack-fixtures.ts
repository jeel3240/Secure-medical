/**
 * A second knowledge pack, for tests - never in `PACKS`, so never in the build's
 * registry or on a call (B40). Antibiotics' files, with a campaign of its own -
 * Acme Health, up to 30% off the first month, meal plans and coaching - its
 * brand and offer wherever antibiotics' answers and playbook said theirs, and its
 * own no to the product, `dont_need_it`; checked as any pack is
 * (`checkKnowledge`), so it stays a pack the loader would take. What it proves:
 * a call, a brief or a check takes its own pack's words, and none of
 * antibiotics' campaign. Its products are still antibiotics'.
 */

import { checkKnowledge, KnowledgeError, type Knowledge, type KnowledgeFiles } from './knowledge';
import answers from './knowledge/antibiotics/answers.json';
import products from './knowledge/antibiotics/products.json';
import playbook from './knowledge/antibiotics/sales-playbook.json';

/** Antibiotics' brand and offer, made the test pack's, wherever a file says them. */
function ownWords<T>(file: T): T {
  const text = JSON.stringify(file)
    .split('up to 25% off your first order').join('up to 30% off your first month')
    .split('the 25% off').join('the 30% off')
    .split('eDrugstore').join('Acme Health');
  return JSON.parse(text) as T;
}

/** Its key - what a test bucket names it by. */
export const TEST_PACK_KEY = 'acme';

/** Its version, all four files' - its own, so a call's record tells the two packs apart. */
export const TEST_PACK_VERSION = 'test-2026-12-01';

/** Its four files, as they would be in `knowledge/acme/`. */
export const TEST_PACK_FILES: KnowledgeFiles = {
  answers: { ...ownWords(answers), version: TEST_PACK_VERSION },
  products: { ...products, version: TEST_PACK_VERSION },
  playbook: {
    ...ownWords(playbook),
    version: TEST_PACK_VERSION,
    objections: ownWords(playbook).objections.map((o) =>
      o.id === 'dont_need_antibiotics'
        ? {
            ...o,
            id: 'dont_need_it',
            lead_says: ["I don't need weight loss medicine"],
            example: 'Totally fair. We also have meal plans and coaching. Would any of those be helpful?',
          }
        : o
    ),
  },
  campaign: {
    version: TEST_PACK_VERSION,
    note: 'A pack for tests only (pack-fixtures.ts) - never registered.',
    brand: 'Acme Health',
    product: 'weight loss medicine',
    offer_line: 'up to 30% off your first month',
    offer_brief: 'up to 30% off their first month',
    offer_percentage: 30,
    opening_line:
      '[friendly, upbeat] This is Seri from Acme Health, calling about our offer of up to 30% off your first month. [curious] Would you like to hear more about it?',
    products_line: 'meal plans and coaching',
    product_objection: 'dont_need_it',
    // Antibiotics' products, so their types.
    product_types: ['antibiotic', 'antiviral', 'kit', 'test_kit'],
  },
};

/** The test pack, checked - throwing, with every problem, the day it stops passing. */
export function testPack(): Knowledge {
  const { knowledge, problems } = checkKnowledge(TEST_PACK_FILES, TEST_PACK_KEY);
  if (!knowledge) throw new KnowledgeError(problems, TEST_PACK_KEY);
  return knowledge;
}
