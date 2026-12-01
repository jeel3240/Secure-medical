/**
 * Seri's campaign - B37-B39. Antibiotics' pack gives exactly the words that were
 * written in her code: B37 copied them into the pack, word for word; B38 had speak
 * and understand read them from it - every one of their prompts, 2,709, built
 * before and after and the same byte for byte - and B39 safety and the policy,
 * their verdicts and decisions the same. Another pack's campaign gives its own
 * words, percentage and product no, and none of antibiotics': a lead hears only
 * their bucket's offer.
 */
import { DEFAULT_CALL_HOURS } from '../core/auto-dial';
import { END_REASONS, RELAY_END_REASONS, type Handoff } from './actions';
import { loadKnowledge, type Campaign, type Knowledge } from './knowledge';
import { decide, markSaid, startState, type CallState, type Move, type OpenQuestion, type PolicyContext } from './policy';
import { checkSentence } from './safety';
import { codeLines, moveBrief, replyBrief, speakSystem } from './speak';
import { understandSystem } from './understand';

const knowledge = loadKnowledge();
const { campaign } = knowledge;
const lead = { firstName: 'John', phone: '+14805551234' };
const NOW = new Date('2026-11-11T19:00:00Z');

describe('antibiotics\' pack: the words her code held, exactly', () => {
  const system = speakSystem({ knowledge, lead, now: NOW, hours: DEFAULT_CALL_HOURS });

  it('her persona: who she is', () => {
    expect(system.split('\n')[0]).toBe(
      "You are Seri, eDrugstore's virtual assistant, on a live phone call with someone who signed up on one of eDrugstore's partner sites and asked to be contacted. Every word you write is spoken aloud by a voice as you write it."
    );
  });

  it('the offer, said exactly so', () => {
    expect(system).toContain('\n- Whenever you mention the offer, say "up to 25% off your first order", exactly so.\n');
  });

  it('her introduction said by code', () => {
    expect(codeLines(campaign, [{ move: 'opening' }], '4 8 0')).toEqual([
      '[friendly, upbeat] This is Seri from eDrugstore, calling about our offer of up to 25% off your first order. [curious] Would you like to hear more about it?',
    ]);
  });

  it('her introduction worded by speak', () => {
    expect(moveBrief(campaign, { move: 'opening' }, 'free', null)).toBe(
      "Say who you are - Seri from eDrugstore - and that you're calling about our offer of up to 25% off their first order, then ask if it's something they'd be interested in. The greeting is already said: don't say hello or their name again. Don't say how we got their details."
    );
  });

  it('a virtual assistant', () => {
    expect(moveBrief(campaign, { move: 'virtual' }, 'free', null)).toBe("Say honestly that you're eDrugstore's virtual assistant.");
  });

  it('the other products', () => {
    expect(moveBrief(campaign, { move: 'offer', kind: 'products' }, 'free', null)).toBe(
      'Say we also have at-home STI test kits and other treatments, and ask if any of those would help.'
    );
  });

  it('the offer already heard', () => {
    expect(replyBrief(campaign, [{ move: 'busy' }], startState(), 'free', 'John').split('\n')).toContain(
      "They have already heard the offer - up to 25% off their first order: don't bring it up in this reply (call 135)."
    );
  });

  it('the understand step: the brand, and a no to the product itself', () => {
    const prompt = understandSystem(knowledge);
    expect(prompt.split('\n')[0]).toBe(
      'You read what a caller just said on a sales phone call from Seri, the virtual assistant of eDrugstore, and label it. You never reply to the caller: you only label.'
    );
    expect(prompt).toContain(', product (not antibiotics in particular - "I don\'t need antibiotics right now").\n');
  });

  it('safety lets her say 25%, and no other; both offer lines pass', () => {
    const allowed = Array.from({ length: 100 }, (_, i) => i + 1).filter((n) => checkSentence(`You can get up to ${n}% off your first order.`, campaign.offerPercentage).reason === null);
    expect(allowed).toEqual([25]);
    for (const offer of [campaign.offerLine, campaign.offerBrief]) expect(checkSentence(`It's ${offer}.`, campaign.offerPercentage).reason).toBeNull();
  });

  it('the policy answers its product objection, dont_need_antibiotics, and no other, with the other products', () => {
    expect(campaign.productObjection).toBe('dont_need_antibiotics');
    const context: PolicyContext = { who: 'free', now: NOW, hours: DEFAULT_CALL_HOURS, leadZone: 'America/Phoenix', knowledge };
    const opened = (): CallState => {
      const first = decide(startState(), [{ act: 'confirm_identity' }], context);
      return markSaid(first.state, first.moves);
    };
    const products = { move: 'offer', kind: 'products' };
    for (const { id } of knowledge.playbook.objections) {
      const moves = decide(opened(), [{ act: 'objection', id }], context).moves;
      if (id === campaign.productObjection) expect(moves).toEqual([products]);
      else expect(moves).not.toContainEqual(products);
    }
  });

  it('the product types - the list knowledge.ts held until B37', () => {
    expect(campaign.productTypes).toEqual(['antibiotic', 'antiviral', 'kit', 'test_kit']);
  });
});

describe('another pack: its own campaign, and none of antibiotics\'', () => {
  const OTHER: Campaign = {
    brand: 'Acme Health',
    product: 'weight loss medicine',
    offerLine: 'up to 30% off your first month',
    offerBrief: 'up to 30% off their first month',
    offerPercentage: 30,
    openingLine: '[friendly, upbeat] This is Seri from Acme Health, calling about our offer of up to 30% off your first month. [curious] Would you like to hear more about it?',
    productsLine: 'meal plans and coaching',
    productObjection: 'dont_need_it',
    productTypes: ['medicine'],
  };
  const other: Knowledge = {
    ...knowledge,
    key: 'weightloss',
    campaign: OTHER,
    playbook: {
      ...knowledge.playbook,
      objections: knowledge.playbook.objections.map((o) =>
        o.id === campaign.productObjection ? { ...o, id: 'dont_need_it', leadSays: ["I don't need weight loss medicine"] } : o
      ),
    },
  };
  /** Antibiotics' campaign, however it is written in what she is told. */
  const ANTIBIOTICS = /edrugstore|25 ?%|antibiotic|STI test kits/i;

  const handoffs: Handoff[] = [
    { action: 'transfer_to_agent' },
    { action: 'book_callback', at: '2026-11-12T20:00:00.000Z', timeZone: 'America/New_York', reason: 'Asked.' },
    { action: 'send_link' },
    { action: 'opt_out' },
    ...[...END_REASONS, ...RELAY_END_REASONS].map((reason): Handoff => ({ action: 'end_call', reason })),
  ];
  const opens: OpenQuestion[] = ['identity', 'interest', 'why', 'offer_connect', 'offer_callback', 'offer_link', 'offer_products', 'time', 'confirm', 'anything_else'];
  /** Every move speak is briefed on - an answer and an objection with words of their own, not the pack's. */
  const moves: Move[] = [
    { move: 'opening' },
    { move: 'answer', id: 'price', text: 'It depends.', again: true },
    { move: 'specialist', again: false },
    { move: 'specialist', again: true },
    { move: 'virtual' },
    { move: 'objection', id: 'have_doctor', approach: 'Say that is fine.' },
    { move: 'ask_why' },
    ...(['connect', 'callback', 'link', 'products'] as const).map((kind): Move => ({ move: 'offer', kind })),
    { move: 'busy' },
    { move: 'ask_time', day: 'monday', instead: { asked: 'Sunday', why: 'closed_day' } },
    { move: 'confirm_time', at: '2026-11-12T20:00:00.000Z', zone: 'America/New_York', spoken: 'tomorrow at 3 PM', instead: 'past', asked: 'noon' },
    { move: 'ask_repeat' },
    { move: 'still_here' },
    { move: 'say_again' },
    { move: 'which_next' },
    ...opens.map((open): Move => ({ move: 'return_to', open })),
    { move: 'anything_else' },
    ...handoffs.map((handoff): Move => ({ move: 'end', handoff })),
  ];

  it('every brief: none of antibiotics\' words - its own brand, offer and products where a brief names them', () => {
    for (const m of moves) {
      for (const who of ['free', 'coming', 'nobody'] as const) {
        const brief = replyBrief(OTHER, [m], startState(), who, 'John');
        expect(brief).not.toMatch(ANTIBIOTICS);
        expect(moveBrief(OTHER, m, who, 'John')).not.toMatch(ANTIBIOTICS);
      }
    }
    expect(moveBrief(OTHER, { move: 'opening' }, 'free', null)).toContain('Seri from Acme Health - and that you\'re calling about our offer of up to 30% off their first month,');
    expect(moveBrief(OTHER, { move: 'virtual' }, 'free', null)).toBe("Say honestly that you're Acme Health's virtual assistant.");
    expect(moveBrief(OTHER, { move: 'offer', kind: 'products' }, 'free', null)).toBe('Say we also have meal plans and coaching, and ask if any of those would help.');
    expect(replyBrief(OTHER, [{ move: 'busy' }], startState(), 'free', null)).toContain('They have already heard the offer - up to 30% off their first month:');
  });

  it('her introduction said by code: its own', () => {
    expect(codeLines(OTHER, [{ move: 'opening' }], '4 8 0')).toEqual([OTHER.openingLine]);
  });

  it('her persona: its brand and offer; every line of antibiotics\' left is from the pack\'s own files, not her code', () => {
    const system = speakSystem({ knowledge: other, lead, now: NOW, hours: DEFAULT_CALL_HOURS });
    expect(system.split('\n')[0]).toContain("You are Seri, Acme Health's virtual assistant, on a live phone call with someone who signed up on one of Acme Health's partner sites");
    expect(system).toContain('- Whenever you mention the offer, say "up to 30% off your first month", exactly so.');
    // This test pack borrows antibiotics' rules and products; a real one has its own.
    const fromFiles = new Set([...knowledge.rules, ...knowledge.products.map((p) => `${p.name}: "${p.spokenLine}"`)].map((line) => `- ${line}`));
    expect(system.split('\n').filter((line) => ANTIBIOTICS.test(line) && !fromFiles.has(line))).toEqual([]);
  });

  it('safety: its percentage, never antibiotics\'', () => {
    expect(checkSentence(`It's ${OTHER.offerLine}.`, OTHER.offerPercentage).reason).toBeNull();
    expect(checkSentence(`It's ${campaign.offerLine}.`, OTHER.offerPercentage).reason).toBe('discount');
  });

  it('the policy: its own objection is the no to the product', () => {
    const context: PolicyContext = { who: 'free', now: NOW, hours: DEFAULT_CALL_HOURS, leadZone: 'America/Phoenix', knowledge: other };
    const first = decide(startState(), [{ act: 'confirm_identity' }], context);
    const opened = markSaid(first.state, first.moves);
    expect(decide(opened, [{ act: 'objection', id: 'dont_need_it' }], context).moves).toEqual([{ move: 'offer', kind: 'products' }]);
  });

  it('the understand step: its brand, and its own no to the product', () => {
    const prompt = understandSystem(other);
    expect(prompt.split('\n')[0]).toContain('a sales phone call from Seri, the virtual assistant of Acme Health, and label it.');
    expect(prompt).toContain(', product (not weight loss medicine in particular - "I don\'t need weight loss medicine").\n');
    // What her code writes - all before the pack's own answer topics and objections.
    const written = prompt.slice(0, prompt.indexOf('## Answer topics'));
    expect(written).not.toMatch(ANTIBIOTICS);
  });
});
