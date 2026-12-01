/**
 * Antibiotics' campaign (B37) is the words in Seri's code, word for word: each
 * value, put back in the sentence it came from, gives exactly what the code
 * builds today. Written before speak, understand, safety and the policy read the
 * campaign (B38, B39), so moving the words is proved to change nothing - and
 * after, the same sentences built from the pack hold them to it.
 */
import { DEFAULT_CALL_HOURS } from '../core/auto-dial';
import { loadKnowledge } from './knowledge';
import { decide, markSaid, startState, type CallState, type PolicyContext } from './policy';
import { checkSentence } from './safety';
import { codeLines, moveBrief, OPENING_LINE, replyBrief, speakSystem } from './speak';
import { understandSystem } from './understand';

const knowledge = loadKnowledge();
const { campaign } = knowledge;
const setup = { knowledge, lead: { firstName: 'John', phone: '+14805551234' }, now: new Date('2026-11-11T19:00:00Z'), hours: DEFAULT_CALL_HOURS };

describe('speak', () => {
  const system = speakSystem(setup);

  it('her persona: the brand, twice', () => {
    expect(system.split('\n')[0]).toBe(
      `You are Seri, ${campaign.brand}'s virtual assistant, on a live phone call with someone who signed up on one of ${campaign.brand}'s partner sites and asked to be contacted. Every word you write is spoken aloud by a voice as you write it.`
    );
  });

  it('the offer, said exactly so - the offer line', () => {
    expect(system).toContain(`\n- Whenever you mention the offer, say "${campaign.offerLine}", exactly so.\n`);
  });

  it('her introduction said by code - the opening line', () => {
    expect(OPENING_LINE).toBe(campaign.openingLine);
    expect(codeLines([{ move: 'opening' }], '4 8 0')).toEqual([campaign.openingLine]);
  });

  it('her introduction worded by speak - the brand and the offer as a brief speaks of it', () => {
    expect(moveBrief({ move: 'opening' }, 'free', null)).toBe(
      `Say who you are - Seri from ${campaign.brand} - and that you're calling about our offer of ${campaign.offerBrief}, then ask if it's something they'd be interested in. The greeting is already said: don't say hello or their name again. Don't say how we got their details.`
    );
  });

  it('a virtual assistant - the brand', () => {
    expect(moveBrief({ move: 'virtual' }, 'free', null)).toBe(`Say honestly that you're ${campaign.brand}'s virtual assistant.`);
  });

  it('the other products - the products line', () => {
    expect(moveBrief({ move: 'offer', kind: 'products' }, 'free', null)).toBe(
      `Say we also have ${campaign.productsLine}, and ask if any of those would help.`
    );
  });

  it('the offer already heard - the offer as a brief speaks of it', () => {
    expect(replyBrief([{ move: 'busy' }], startState(), 'free', 'John').split('\n')).toContain(
      `They have already heard the offer - ${campaign.offerBrief}: don't bring it up in this reply (call 135).`
    );
  });
});

describe('understand', () => {
  const system = understandSystem(knowledge);
  const productNo = knowledge.playbook.objections.find((o) => o.id === campaign.productObjection);

  it('her prompt: the brand', () => {
    expect(system.split('\n')[0]).toBe(
      `You read what a caller just said on a sales phone call from Seri, the virtual assistant of ${campaign.brand}, and label it. You never reply to the caller: you only label.`
    );
  });

  it('a no to the product itself - the product, and how the product objection is said', () => {
    expect(productNo?.leadSays).toHaveLength(1);
    expect(system).toContain(`, product (not ${campaign.product} in particular - "${productNo?.leadSays[0]}").\n`);
  });
});

describe('safety', () => {
  it('lets her say the offer\'s percentage, and no other', () => {
    const allowed = Array.from({ length: 100 }, (_, i) => i + 1).filter((n) => checkSentence(`You can get up to ${n}% off your first order.`).reason === null);
    expect(allowed).toEqual([campaign.offerPercentage]);
  });

  it('the offer lines pass as written', () => {
    for (const offer of [campaign.offerLine, campaign.offerBrief]) expect(checkSentence(`It's ${offer}.`).reason).toBeNull();
  });
});

describe('the policy', () => {
  const context: PolicyContext = { who: 'free', now: setup.now, hours: DEFAULT_CALL_HOURS, leadZone: 'America/Phoenix', knowledge };
  const opened = (): CallState => {
    const first = decide(startState(), [{ act: 'confirm_identity' }], context);
    return markSaid(first.state, first.moves);
  };

  it('the product objection is the no to the product: the other products offered', () => {
    expect(decide(opened(), [{ act: 'objection', id: campaign.productObjection }], context).moves).toEqual([{ move: 'offer', kind: 'products' }]);
  });

  it('and no other objection is', () => {
    for (const { id } of knowledge.playbook.objections.filter((o) => o.id !== campaign.productObjection)) {
      expect(decide(opened(), [{ act: 'objection', id }], context).moves).not.toContainEqual({ move: 'offer', kind: 'products' });
    }
  });
});

describe('the loader', () => {
  it('the product types - the list knowledge.ts held until B37', () => {
    expect(campaign.productTypes).toEqual(['antibiotic', 'antiviral', 'kit', 'test_kit']);
  });
});
