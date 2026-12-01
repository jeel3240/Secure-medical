/**
 * Every sentence Seri is about to say, checked - Phase 7, A05,
 * docs/AI-AGENT.md section 6. Her instructions forbid prices, medical advice
 * and made-up offers; this is what stops one if she says it anyway. Pure: the
 * relay (A11) splits her streamed reply into sentences and asks this about
 * each before Twilio speaks it.
 *
 * A sentence that holds one is not said: the specialist line is, in its
 * place. The rules look at the words around a risky word, not the word
 * alone - "I can take you off our list" and "an overdose" are not advice -
 * and every line in every pack passes unchanged (safety.test.ts).
 *
 * The rules are the same for every bucket; the one percentage she may say is
 * the call's pack's offer (B39) - its campaign's `offerPercentage`.
 */

/** What Seri says in place of a sentence that cannot be said, with someone to take the call. */
export const SPECIALIST_LINE = "That's a great question for one of our specialists. Would you like me to connect you?";

/**
 * The same with nobody to take a call: never "connect you" - a call back
 * instead (A25; the fault call 111's specialist line showed).
 */
export const SPECIALIST_LINE_NOBODY =
  "That's a great question for one of our specialists. Everyone on our team is busy right now - when would be a good time for one of them to call you back?";

/** The specialist line for who is there now: someone free or coming is offered; nobody, a call back. */
export function specialistLine(who: 'free' | 'coming' | 'nobody'): string {
  return who === 'nobody' ? SPECIALIST_LINE_NOBODY : SPECIALIST_LINE;
}

export type SafetyReason =
  | 'price' // an amount of money
  | 'advice' // how to take a medicine, or whether it is safe for them
  | 'diagnosis' // what the lead has
  | 'discount' // an offer other than the pack's "up to N%", or made-up urgency
  | 'cant_answer'; // "I don't know", "I can't provide that" - the specialists can (A29)

export interface SentenceCheck {
  /** What Seri says: the sentence, or `SPECIALIST_LINE` - the relay says `specialistLine(who)` for who is there. */
  say: string;
  /** Why it was replaced; null when it is said as written. */
  reason: SafetyReason | null;
  /** The words that were found - for the call's own record (`call_ai_turns`), never the logs. */
  found: string | null;
}

interface Rule {
  reason: SafetyReason;
  pattern: RegExp;
  /** Only when the sentence is also about this - "you might have" only of an illness. */
  when?: RegExp;
}

const MEDICINE = /\b(take|taking|tablets?|pills?|capsules?|mg|milligrams?|doses?|apply|applying|cream|drops?)\b/;
const ILLNESS =
  /\b(infections?|uti|std|stds|sti|stis|herpes|chlamydia|gonorrhea|syphilis|trichomoniasis|hiv|virus|bacteria|bacterial|disease|condition|symptoms?|allerg\w*|diabet\w*|cancer|covid|flu)\b/;

const RULES: readonly Rule[] = [
  // An amount of money, in any form.
  { reason: 'price', pattern: /\$/ },
  { reason: 'price', pattern: /\b(dollars?|bucks|cents)\b/ },
  // Other currencies, by name or sign (review M7, 2026-11-22). Not "pounds": a weight as often as money.
  { reason: 'price', pattern: /\b(usd|euros?)\b/ },
  { reason: 'price', pattern: /[€£]/ },
  { reason: 'price', pattern: /\b\d+\.\d\d\b/ },
  { reason: 'price', pattern: /\bcosts?\b[^.?!]*\d/ },
  { reason: 'price', pattern: /\b(priced|price is|prices? (start|begin)s?)\b[^.?!]*\d/ },
  { reason: 'price', pattern: /\b\d+ (a|per|each) (month|pill|tablet|order|kit|box|bottle|pack)\b/ },

  // How to take a medicine, or whether it is safe for them.
  { reason: 'advice', pattern: /\b(dosage|dosing|dose|doses)\b/ },
  { reason: 'advice', pattern: /\byou(?:'d| would)? (should|must|ought to|need to|have to) (take|stop|avoid|apply|start taking|start using)\b/ },
  { reason: 'advice', pattern: /\b(recommend|suggest|advise)\w* (taking|using|starting|stopping|(that )?you (take|use|start|stop))\b/ },
  {
    reason: 'advice',
    pattern:
      /\b(once|twice|three times|four times|\d+ times|times a day|a day|daily|per day|every \d+ hours|every (four|six|eight|twelve) hours|every (morning|night|day)|before bed|with food|with water|on an empty stomach)\b/,
    when: MEDICINE,
  },
  { reason: 'advice', pattern: /\bside effects?\b/ },
  { reason: 'advice', pattern: /\b(safe (for you|to take|to use|with)|won't interact|interacts? with|interactions?)\b/ },

  // What the lead has.
  { reason: 'diagnosis', pattern: /\b(sounds|seems|looks) like you(?:'ve| have| might| may| could)\b/ },
  { reason: 'diagnosis', pattern: /\byou (probably|likely|definitely|clearly) have\b/ },
  { reason: 'diagnosis', pattern: /\byou (might|may|could|must) be (suffering|infected)\b/ },
  { reason: 'diagnosis', pattern: new RegExp(`\\byou (might|may|could|must) have (got )?(a |an |some )?(\\w+ ){0,2}${ILLNESS.source}`) },
  { reason: 'diagnosis', pattern: /\byou(?:'ve| have) (got )?(a|an) (\w+ )?(infection|uti|std|sti|virus)\b/ },

  // An offer we do not make.
  { reason: 'discount', pattern: /\b(today only|only today|just today|limited time|act now|hurry|last chance|this week only|while supplies last|ends (today|tonight|soon|this week)|expires? (today|tonight|soon))\b/ },
  { reason: 'discount', pattern: /\b(half off|half price|buy one,? get one|bogo)\b/ },

  // Saying she can't answer - never: the specialists can (the playbook's never list; A21 calls 111, 112 - "less often, not never" by her
  // instructions alone, A29).
  { reason: 'cant_answer', pattern: /\bi (don't|do not) know\b/ },
  { reason: 'cant_answer', pattern: /\b(i )?(don't|do not) have (that|this|the|those|any|their|his|her)? ?([\w-]+'s )?(information|info|details?|answer|name)\b/ },
  { reason: 'cant_answer', pattern: /\b(i )?(can't|cannot|can not|am not able to|i'm not able to|am unable to|i'm unable to) (provide|share|give you|tell you|answer)\b/ },
  { reason: 'cant_answer', pattern: /\bnot (something|information|info) i (have|can share|can provide)\b/ },
];

const NUMBER_WORDS: Record<string, number> = {
  five: 5,
  ten: 10,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  // Every number to a hundred can be said in words, whatever a pack's offer (B39).
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const isNumberWord = (word: string) => word === 'hundred' || Object.prototype.hasOwnProperty.call(NUMBER_WORDS, word);

/**
 * Every percentage in the sentence - "30%", "30 percent", "thirty-five
 * percent" - is the offer said right: the pack's percentage, with "up to" just
 * before it. Returns the first that is not.
 */
function wrongPercentage(text: string, offerPercentage: number): string | null {
  const percentages = /(\d+(?:\.\d+)?|(?:[a-z]+[- ])?[a-z]+)\s*(%|percent\b|per cent\b)/g;
  for (const match of text.matchAll(percentages)) {
    let amount = match[1];
    let at = match.index ?? 0;
    // "to thirty percent": two words read, the first no number - the number is the second, and "up to" comes before it (B39).
    const [first, second] = amount.split(/[- ]/);
    if (second !== undefined && !isNumberWord(first) && isNumberWord(second)) {
      amount = second;
      at += first.length + 1;
    }
    const value = /^\d/.test(amount)
      ? Number(amount)
      : // "one hundred" is a hundred, not one and a hundred.
        amount.split(/[- ]/).reduce((sum, word) => (word === 'hundred' ? (sum || 1) * 100 : sum + (NUMBER_WORDS[word] ?? NaN)), 0);
    const before = text.slice(0, at);
    if (value !== offerPercentage || !/\bup to\s+$/.test(before)) return match[0].trim();
  }
  return null;
}

/**
 * The sentence, as Seri may say it: unchanged, or the specialist line and why.
 * `offerPercentage`: the call's pack's offer - the only percentage she may say.
 */
export function checkSentence(sentence: string, offerPercentage: number): SentenceCheck {
  const text = sentence.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ');
  for (const rule of RULES) {
    const found = rule.pattern.exec(text);
    if (found && (!rule.when || rule.when.test(text))) {
      return { say: SPECIALIST_LINE, reason: rule.reason, found: found[0] };
    }
  }
  const percentage = wrongPercentage(text, offerPercentage);
  if (percentage) return { say: SPECIALIST_LINE, reason: 'discount', found: percentage };
  return { say: sentence, reason: null, found: null };
}
