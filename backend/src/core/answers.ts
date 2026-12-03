/**
 * Matching a lead's reply to one of the choices of the question they were
 * asked. Pure: no database, no network.
 *
 * The choices, and the words each accepts, come from the flow
 * (`flow_choices`, docs/FLOWS.md) - until 2026-10-05 they were a fixed list
 * here, three per question.
 */

/** A choice as far as matching goes: what the lead types, and the words that mean the same. */
export interface MatchableChoice {
  /** '1', '2', '3'. */
  choice: string;
  /** Accepted as the whole reply, any case: `yes`, `y`, `yeah`. */
  words: readonly string[];
  /** What the screens call it - 'Talk to an agent'. Accepted too: it is the option as the lead read it. */
  label?: string;
}

/**
 * An answer is a number or a few words. Anything longer is a sentence, which
 * is never matched (see matchChoice) - and is not even cleaned up, so a very
 * long message costs nothing to turn down.
 */
const MAX_ANSWER_LENGTH = 80;

/**
 * Lowercase, with everything that is not a letter or a digit turned into a
 * single space, and a leading "option" dropped - so "1.", "(1)", "Option 1",
 * "Yes!", "yes 👍" and "No, thanks" all reach the comparison as a bare answer.
 * Empty for a message too long to be one.
 */
export function normaliseReply(text: string): string {
  const raw = (text ?? '').trim();
  if (raw.length > MAX_ANSWER_LENGTH) return '';
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^option /, '');
}

/** Every worded form of one choice: its accepted words, and its label. */
function wordsOf(c: MatchableChoice): string[] {
  return [...c.words, ...(c.label ? [c.label] : [])].map(normaliseReply).filter(Boolean);
}

/**
 * The choice the reply names, or null if it is anything else.
 *
 * The whole message must be one of the accepted forms:
 *
 * - the number: `2`
 * - one of the choice's words, or its label: `no`, `talk to an agent`
 * - the option as it was printed, number first: `1. Yes`, `2) Talk to an agent
 *   for options & discounts` - the number, then text that begins with a word
 *   of that same choice. `1 no` names two different choices and matches
 *   neither.
 *
 * Matching inside a sentence would read "no, I want to talk first" as No, and
 * "I don't know which one" as "know", so anything else goes to the
 * clarification and then to a person.
 */
export function matchChoice<C extends MatchableChoice>(text: string, choices: readonly C[]): C | null {
  const cleaned = normaliseReply(text);
  if (!cleaned) return null;

  const byNumber = choices.find((c) => c.choice === cleaned);
  if (byNumber) return byNumber;

  const byWord = choices.find((c) => wordsOf(c).includes(cleaned));
  if (byWord) return byWord;

  return (
    choices.find((c) => {
      const prefix = `${c.choice} `;
      if (!cleaned.startsWith(prefix)) return false;
      const rest = cleaned.slice(prefix.length);
      return wordsOf(c).some((word) => rest === word || rest.startsWith(`${word} `));
    }) ?? null
  );
}

// Opt-out detection for SMS deliberately lives in api/webhooks.ts, not here.
// It is already built there and the state machine is told the outcome via
// `reply.optOut`, so there is only ever one keyword list. The automated call's
// stop words are its bucket's own (`buckets.opt_out_words`, B50) and are
// matched below.

// --- A stop heard on the automated call (A11, docs/AI-AGENT.md) ---------------

/** A phrase longer than this is not a stop word. */
const MAX_SPOKEN_LENGTH = 300;

/**
 * Lowercase words, with everything that is not a letter or a digit a single
 * space - the same cleaning `normaliseReply` does, so "Don't text me!" and the
 * stored phrase "don't text" both become `don t text`. Empty when there is
 * nothing, or when it is too long to be a stop word.
 */
export function normaliseSpeech(text: string | null | undefined): string {
  const raw = (text ?? '').trim();
  if (!raw || raw.length > MAX_SPOKEN_LENGTH) return '';
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Which phrases occur in the sentence, longest first, each word used once - so
 * a longer phrase is found before a word inside it.
 */
function phrasesFound<T>(words: readonly string[], phrases: readonly { tokens: string[]; owner: T }[]): Set<T> {
  const used = words.map(() => false);
  const found = new Set<T>();
  const longestFirst = [...phrases].sort((a, b) => b.tokens.length - a.tokens.length);
  for (const { tokens, owner } of longestFirst) {
    for (let i = 0; i + tokens.length <= words.length; i++) {
      const fits = tokens.every((t, k) => words[i + k] === t && !used[i + k]);
      if (!fits) continue;
      tokens.forEach((_, k) => (used[i + k] = true));
      found.add(owner);
    }
  }
  return found;
}

const toPhrases = <T>(list: readonly string[], owner: T) =>
  list
    .map(normaliseSpeech)
    .filter(Boolean)
    .map((p) => ({ tokens: p.split(' '), owner }));

/** Said around a one-word stop without making it anything else: "stop it", "no, stop", "just stop, please". */
const AROUND_A_STOP = new Set(['please', 'just', 'it', 'now', 'ok', 'okay', 'no']);

/**
 * Whether the lead asked to stop, somewhere in what they said - the relay's
 * own check on every turn Seri hears, whatever she would answer (A11,
 * AI-AGENT.md section 2): the bucket's stop words (B50), read for a
 * conversation: a phrase -
 * "stop calling", "remove me" - counts anywhere in it; a single word - "stop",
 * "unsubscribe" - only said on its own, since "do I need to stop my other
 * medicine?" is a question for her, not a stop. Seri herself catches every
 * other way of asking. No length limit: a turn may be long.
 */
export function saysStop(said: string, optOutWords: readonly string[]): boolean {
  const spoken = said.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!spoken) return false;
  const words = spoken.split(' ');
  const phrases = toPhrases(optOutWords, 'stop');
  if (phrasesFound(words, phrases.filter((p) => p.tokens.length > 1)).size > 0) return true;
  const rest = [...new Set(words.filter((w) => !AROUND_A_STOP.has(w)))];
  return rest.length === 1 && phrases.some((p) => p.tokens.length === 1 && p.tokens[0] === rest[0]);
}
