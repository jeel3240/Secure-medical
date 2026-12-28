/**
 * Understand: what the lead just said - Phase 7, A28, docs/AI-AGENT.md section
 * 12. Pure: the prompt, the answer's shape and reading it back; OpenAI is asked
 * in `openai.ts`, and the decision is the policy's (`policy.ts`).
 *
 * A small job, so a small fast model does it (A24: `gpt-5.4-mini`, 0.71 s):
 * each act a short label - "asks:shipping", "objection:busy", "stop" - because
 * every word OpenAI writes is time the lead waits. The first part of the
 * prompt - what each act means, the answer ids, the objection ids - is the same
 * on every call and every turn, so OpenAI keeps it read.
 *
 * A bare "yes" or "no" to a yes-or-no question of hers needs no OpenAI at all
 * (`fastPath`) - 39 of A21's 103 real lead lines (A24).
 *
 * The brand and the product a lead may turn down are the pack's campaign (B38),
 * as every answer and objection id already is.
 */

import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { Knowledge } from './knowledge';
import { REAL_PERSON, UNCOVERED, type Act, type NoReason, type OpenQuestion, type SaidTime } from './policy';
import type { SeriMode } from './relay-messages';

/** The acts that take no topic. */
const PLAIN_ACTS = [
  'confirm_identity',
  'interested',
  'not_interested',
  'not_now',
  'wants_person',
  'wants_callback',
  'wants_link',
  'agrees',
  'declines',
  'emergency',
  'wrong_person',
  'stop',
  'unclear',
  'checking_line',
  'repeat',
  'backchannel',
  'machine',
  'other',
] as const;

/** On a call to us (F14): what fills the intake's slots - a name, an email, a number - each with its value. */
const INTAKE_ACTS = ['gives_name', 'gives_email', 'gives_number'] as const;

/** Objections that are already a plain act - offered once, as the act, so there is one way to write each. */
const OBJECTIONS_AS_ACTS = new Set(['not_interested', 'wrong_person']);

/** Every label the answer may hold: the plain acts, "asks:<topic>", "objection:<id>" - and on a call to us, the intake's (F14). */
export function actLabels(knowledge: Knowledge, mode: SeriMode = 'sales'): string[] {
  return [
    ...PLAIN_ACTS,
    ...(mode === 'intake' ? INTAKE_ACTS : []),
    ...[...knowledge.answers.map((a) => a.id), UNCOVERED, REAL_PERSON].map((t) => `asks:${t}`),
    ...objectionIds(knowledge).map((id) => `objection:${id}`),
  ];
}

function objectionIds(knowledge: Knowledge): string[] {
  return knowledge.playbook.objections.map((o) => o.id).filter((id) => !OBJECTIONS_AS_ACTS.has(id));
}

/** How the policy's acts are written as labels - for the test set and the record (A31). */
export function actLabel(act: Act): string {
  if (act.act === 'asks') return `asks:${act.topic}`;
  if (act.act === 'objection') return `objection:${act.id}`;
  if (act.act === 'not_interested' && act.reason) return `not_interested:${act.reason}`;
  return act.act;
}

// ---------------------------------------------------------------------------
// The prompt

/**
 * How a lead says no to the product itself, not the offer: the first way the
 * playbook has the campaign's product objection said.
 */
function productNo(knowledge: Knowledge): string {
  const objection = knowledge.playbook.objections.find((o) => o.id === knowledge.campaign.productObjection);
  // The loader holds it there (`campaignFits`, knowledge.ts), and a pack comes from nowhere else.
  if (!objection) throw new Error(`the campaign's product objection "${knowledge.campaign.productObjection}" is not in the playbook`);
  return objection.leadSays[0];
}

/** On a call to us (F14): how the intake's acts are labelled, and what the other labels mean there. */
const INTAKE_LABELS = [
  '',
  '## On this call',
  'Nobody on the team was free to take this person - they rang us, or asked for someone on our call - so Seri is taking their details for a call back: their name, an email, and when to call.',
  '- gives_name: they say their name ("It\'s Ben", "Ben Cole", "This is Ben speaking") - fill `name` with the first and last name as said, null for one not said. A name spelled out letter by letter is part of gives_name, not unclear.',
  '- gives_email: they say an email, spoken or spelled ("ben at example dot com", "b e n at gmail dot com"), or a corrected one ("No, it\'s ...") - or correct part of the one Seri just read back ("Dot com.", "No, gmail, not hotmail", "two e\'s") - fill `email` with the whole email, as corrected: the one she read back with their correction made. Write it as an address: lower case, no spaces, "at" as @ and "dot" as a full stop. Words said one after another with no "dot" between them are written together ("ben cole at example dot com" is bencole@example.com): never add a dot, dash or underscore they did not say. A name inside an email is not gives_name.',
  '- gives_number: they say a phone number to call them back on - fill `number` with its digits, the whole number. Or they correct one part of the number Seri just read back - fill `number` with the whole number as corrected: the one she read back with that part changed. Which part is clear only when they say it ("No, the area code is six zero two", "three five seven two at the end") or give exactly four digits, the last four ("Three five seven two." when she read back 3 2 6 2). Any other few digits - often the end of what they said, caught over her read-back - are not gives_number: unclear.',
  '- confirm_identity: "Yes, that\'s me" when Seri asks "Am I speaking with Ana?". "No" is declines; "No, this is her husband" is wrong_person; "No, this is her husband, Mark" is wrong_person and gives_name with his name.',
  '- agrees / declines: yes or no to the email or number Seri read back. "I\'d rather not" to an email is declines.',
];

/** The first part: the same on every call of a pack, so OpenAI keeps it read - a call to us has its own (F14). */
export function understandSystem(knowledge: Knowledge, mode: SeriMode = 'sales'): string {
  const { campaign } = knowledge;
  return [
    mode === 'intake'
      ? `You read what a caller just said on a call they made to ${campaign.brand}, answered by Seri, its virtual assistant, and label it. You never reply to the caller: you only label.`
      : mode === 'call_back'
        ? `You read what someone just said on a call from Seri, the virtual assistant of ${campaign.brand}, returning a call they made to ${campaign.brand} that nobody could take, and label it. You never reply to them: you only label.`
        : `You read what a caller just said on a sales phone call from Seri, the virtual assistant of ${campaign.brand}, and label it. You never reply to the caller: you only label.`,
    '',
    'Label only what the caller just said - the earlier lines are there to show what they are answering, not to be labelled again. Return every act in it, in the order said, each with exactly one label from the list, each label once. Most lines are one act.',
    "Their words reach you as speech turned into text, and are sometimes misheard. Read them as they were most likely meant, using what Seri had just said; a line that still makes no sense where it comes is \"unclear\" - never guess what it meant.",
    '',
    '## The labels',
    '- confirm_identity: they say they are the person Seri asked for ("Yes", "Speaking", "This is John").',
    "- interested: they want the offer (\"Yes, I'm interested\", \"I'd like to order\").",
    `- not_interested: they turn the offer down - with \`reason\`: closed (a plain no, "I'm not interested", "I don't need it"), timing (now is a bad time, but maybe later - "Just the timing" when Seri asked whether it was the timing), product (not ${campaign.product} in particular - "${productNo(knowledge)}").`,
    '- not_now: "Not right now", "Maybe later" - not now, without turning it down for good. Wanting to look or decide on their own first ("I want to look myself", "Let me check it out first") is objection:think_about_it, not not_now.',
    '- wants_person: they ask to talk to a person on our team, or to be put through now ("Now is good", "Put me through"). "I want to talk with you" said to Seri herself is not wants_person - they want to keep talking to her, not to be put through: declines.',
    '- wants_callback: they ask to be called later, or give a time for it - even a time alone ("Twelve PM.", "So twelve PM?", "Tomorrow at two"). Fill `time` with the parts they said: day as said ("today" - "tonight" is today - "tomorrow", a weekday like "monday", or a date as YYYY-MM-DD), hour 1-12 or 0-23, minute, am or pm; null for any part they did not say. Never work out a part they did not say.',
    "- wants_link: they ask for the link or a text (\"Just text me the link\", \"Can you text me the details?\").",
    "- agrees / declines: yes or no to the question Seri just asked. To \"Is that something you'd be interested in?\", \"Yes\" is agrees. \"That's all\", \"I'm good\" to an offer is declines. \"I don't want to talk\", \"I don't want a call\" - to an offer of a call back or a person, or to \"When would be a good time?\" - is declines, never wants_callback or wants_person.",
    '- asks:<topic>: a question - always asks, never other. The topic is the answer below that answers it; "asks:uncovered" when none of them answers it - who runs the company ("Who is your CEO?"), who the person calling them back will be and their name (never customer_service), and anything we may not sell or do (medicine for a pet, another payment method) are uncovered; "asks:real_person" for "Are you a real person?" or "Are you a robot?". A question about their own health, symptoms, a dose, side effects or which medicine to take is asks:medical_question or asks:which_medication. Asking for a bigger discount is asks:offer.',
    '- asks:upset: the caller is upset, annoyed or complaining - about the calls, an order, anything - even with no question.',
    '- asks:personal_info: the caller starts giving personal details - a date of birth, an address, a card number.',
    "- objection:<id>: one of the objections below - a reason not to go on, said as a statement (\"I'm busy\", \"I already have a doctor\").",
    '- emergency: a medical emergency happening now.',
    "- wrong_person: only when they say plainly that Seri has the wrong person or the wrong number (\"There's no John here\", \"This is his wife\").",
    '- stop: they ask not to be called again, in any words ("Stop calling me", "Remove me from your list", "Unsubscribe", "Yes, remove it"). A question with the word stop in it - "Do I need to stop my medicine?" - is a question, not a stop.',
    "- unclear: you cannot make out what they meant - a name or words that do not fit what was just said, after they already said who they are, were most likely misheard.",
    '- checking_line: "Hello?", "Are you there?" - checking that someone is on the line.',
    '- repeat: they ask Seri to say it again, or say they did not hear or understand what she said ("Can you repeat that?", "Say that again", "I didn\'t get that", "I don\'t understand"). A new question beside it is asks as well.',
    '- backchannel: "Okay", "Uh huh", "Hmm", "Mm-hmm" on their own - listening, not a yes to anything.',
    '- machine: a voicemail greeting or menu ("Please leave a message after the tone", "To review your message, press 1").',
    '- other: anything else.',
    ...(mode === 'intake' ? INTAKE_LABELS : []),
    '',
    '## Answer topics',
    ...knowledge.answers.map((a) => `- ${a.id}: ${a.questions.slice(0, 3).join(' / ')}`),
    '',
    '## Objections',
    ...knowledge.playbook.objections.filter((o) => !OBJECTIONS_AS_ACTS.has(o.id)).map((o) => `- ${o.id}: ${o.leadSays.join(' / ')}`),
  ].join('\n');
}

export interface UnderstandInput {
  /** What the lead just said. */
  said: string;
  /** What Seri said last - the question they may be answering. */
  seri: string;
  /** A few turns before that, oldest first. */
  before: { who: 'lead' | 'seri'; text: string }[];
}

export function understandMessages(knowledge: Knowledge, input: UnderstandInput, mode: SeriMode = 'sales'): ChatCompletionMessageParam[] {
  const line = (t: { who: 'lead' | 'seri'; text: string }) => `${t.who === 'seri' ? 'Seri' : 'Caller'}: ${t.text}`;
  const earlier = input.before.length ? `Earlier:\n${input.before.map(line).join('\n')}\n\n` : '';
  return [
    { role: 'system', content: understandSystem(knowledge, mode) },
    { role: 'user', content: `${earlier}Seri just said: ${input.seri}\n\nThe caller just said: ${input.said}` },
  ];
}

/** The answer's shape - strict, so it always reads back; on a call to us with the intake's values (F14). */
export function understandFormat(knowledge: Knowledge, mode: SeriMode = 'sales') {
  const intake = mode === 'intake';
  return {
    type: 'json_schema' as const,
    json_schema: {
      name: 'acts',
      strict: true,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['acts', 'reason', 'time', ...(intake ? ['name', 'email', 'number'] : [])],
        properties: {
          ...(intake
            ? {
                name: {
                  anyOf: [
                    { type: 'null' },
                    {
                      type: 'object',
                      additionalProperties: false,
                      required: ['first', 'last'],
                      properties: { first: { type: ['string', 'null'] }, last: { type: ['string', 'null'] } },
                    },
                  ],
                },
                email: { type: ['string', 'null'] },
                number: { type: ['string', 'null'] },
              }
            : {}),
          acts: { type: 'array', items: { type: 'string', enum: actLabels(knowledge, mode) } },
          reason: { type: ['string', 'null'], enum: ['closed', 'timing', 'product', null] },
          time: {
            anyOf: [
              { type: 'null' },
              {
                type: 'object',
                additionalProperties: false,
                required: ['day', 'hour', 'minute', 'ampm'],
                properties: {
                  day: { type: ['string', 'null'] },
                  hour: { type: ['integer', 'null'] },
                  minute: { type: ['integer', 'null'] },
                  ampm: { type: ['string', 'null'], enum: ['am', 'pm', null] },
                },
              },
            ],
          },
        },
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Reading the answer back

export class UnderstandError extends Error {
  constructor(what: string) {
    super(`the understand answer could not be read: ${what}`);
    this.name = 'UnderstandError';
  }
}

/** The acts in OpenAI's answer. Throws `UnderstandError` on anything it does not know. */
/**
 * The acts in understand's answer. `said`, the lead's words: a name they spelled
 * out is kept as spelled (`withSpelling`, F40).
 */
export function parseActs(answer: string, knowledge: Knowledge, mode: SeriMode = 'sales', said = ''): Act[] {
  let raw: unknown;
  try {
    raw = JSON.parse(answer);
  } catch {
    throw new UnderstandError('not JSON');
  }
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as { acts?: unknown }).acts)) throw new UnderstandError('no acts');
  const { acts, reason, time, name, email, number } = raw as {
    acts: unknown[];
    reason?: unknown;
    time?: unknown;
    name?: unknown;
    email?: unknown;
    number?: unknown;
  };
  const labels = new Set(actLabels(knowledge, mode));
  const noReason: NoReason | null = reason === 'closed' || reason === 'timing' || reason === 'product' ? reason : null;
  return [...new Set(acts)].map((label): Act => {
    if (typeof label !== 'string' || !labels.has(label)) throw new UnderstandError(`an unknown label ${JSON.stringify(label)}`);
    if (label.startsWith('asks:')) return { act: 'asks', topic: label.slice(5) };
    if (label.startsWith('objection:')) return { act: 'objection', id: label.slice(10) };
    if (label === 'not_interested') return { act: 'not_interested', reason: noReason };
    if (label === 'wants_callback') return { act: 'wants_callback', time: saidTime(time) };
    if (label === 'gives_name') return { act: 'gives_name', ...withSpelling(saidName(name), said) };
    if (label === 'gives_email') return { act: 'gives_email', email: emailAsWritten(email) };
    if (label === 'gives_number') return { act: 'gives_number', number: numberFromWords(numberAsWritten(number), said) };
    return { act: label } as Act;
  }).filter((a) => (a.act === 'gives_email' ? a.email !== '' : a.act === 'gives_number' ? a.number !== '' : a.act !== 'gives_name' || a.first !== null || a.last !== null));
}

/** A name as said: first and last, trimmed, each null when not said. */
function saidName(raw: unknown): { first: string | null; last: string | null } {
  const part = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : null);
  if (typeof raw !== 'object' || raw === null) return { first: null, last: null };
  const n = raw as Record<string, unknown>;
  return { first: part(n.first), last: part(n.last) };
}

const DIGIT_WORD = /\b(?:zero|oh|o|one|two|three|four|five|six|seven|eight|nine|double|triple|hundred|thousand)\b|\d/gi;
const PART_NAMED = /\b(?:area code|first|middle|last|end|start|beginning|begins|ends)\b/i;

/** How many digits their words say: each digit, word or numeral; "double five" two, "seven hundred" three. */
export function digitsSaid(said: string): number {
  let n = 0;
  for (const [word] of said.matchAll(DIGIT_WORD)) {
    const w = word.toLowerCase();
    // "double" and "triple" repeat the digit after them; "hundred" and "thousand" are its zeros.
    n += w === 'triple' || w === 'hundred' ? 2 : w === 'thousand' ? 3 : 1;
  }
  return n;
}

/**
 * The number understand wrote, as far as their words bear it out (F41): fewer than
 * ten digits said is part of a number. The model may make it whole from the number
 * read back only where the part is clear - they named it ("the area code is ...",
 * "... at the end") or said exactly four digits, the last four; otherwise only the
 * digits they said are kept - part of a number, which the policy asks again for
 * (`isWholeNumber`). In the eval "two six two" over a read-back came back two times
 * in fifteen as a whole number with it merged in: the walk's wrong number. No words
 * (a test, a replay): as written.
 */
export function numberFromWords(number: string, said: string): string {
  if (!said.trim()) return number;
  const n = digitsSaid(said);
  if (n >= 10 || n === 4 || PART_NAMED.test(said)) return number;
  const digits = number.replace(/\D/g, '');
  return n > 0 ? digits.slice(-n) : '';
}

/** Two or more single letters in a row, said apart - "k r i s t e n", "k-o-h-l". */
const SPELLED = /(?<![\p{L}'])\p{L}(?:[\s,.-]+\p{L}(?![\p{L}']))+/gu;

/**
 * A name as they spelled it (F40): letters spelled out right after a name part
 * replace it - "Kristin, k r i s t e n" is Kristen, "Ben Cole. That's Cole, k o h l"
 * is Ben Kohl - the spelling, not the name as it sounded. On F29's walk (call 1752)
 * "Jeanne, j e e n" was kept as Jeanne; told to take the spelling, the model still
 * kept the name as heard in most runs - it is told words are sometimes misheard. One
 * part given and spelled starting with its letter, that part. Letters followed by
 * "at" are an email's, not a name's.
 */
export function withSpelling(name: { first: string | null; last: string | null }, said: string): { first: string | null; last: string | null } {
  const out = { ...name };
  for (const match of said.matchAll(SPELLED)) {
    const letters = match[0].replace(/[^\p{L}]/gu, '');
    if (letters.length < 2) continue;
    const after = said.slice((match.index ?? 0) + match[0].length);
    if (/^\s*(at\b|@)/i.test(after)) continue;
    const spelled = letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase();
    const before = said.slice(0, match.index).match(/(\p{L}[\p{L}'-]*)[^\p{L}]*$/u)?.[1]?.toLowerCase();
    const parts = (['first', 'last'] as const).filter((p) => out[p] !== null);
    const named = parts.find((p) => out[p]!.toLowerCase() === before);
    const only = parts.length === 1 && out[parts[0]]!.charAt(0).toLowerCase() === letters.charAt(0).toLowerCase() ? parts[0] : undefined;
    const part = named ?? only;
    if (part) out[part] = spelled;
  }
  return out;
}

/**
 * An email as an address, however the model wrote it: lower case, no spaces, " at "
 * as @ and " dot " as a full stop - "Ben at Example dot com" is "ben@example.com".
 * Empty when there is none.
 */
export function emailAsWritten(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+at\s+/g, '@')
    .replace(/\s+dot\s+/g, '.')
    .replace(/\s+/g, '')
    .slice(0, 200);
}

/** A phone number as E.164 when it is a US one - "480 555 0123" is "+14805550123" - else its digits. Empty when there is none. */
export function numberAsWritten(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return digits.slice(0, 20);
}

function saidTime(raw: unknown): SaidTime | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const t = raw as Record<string, unknown>;
  const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : null);
  const time: SaidTime = {
    day: typeof t.day === 'string' && t.day.trim() ? t.day.trim().toLowerCase() : null,
    hour: int(t.hour),
    minute: int(t.minute),
    ampm: t.ampm === 'am' || t.ampm === 'pm' ? t.ampm : null,
  };
  return time.day === null && time.hour === null ? null : time;
}

// ---------------------------------------------------------------------------
// The fast path

/** Her questions a bare "yes" or "no" answers - the intake's read-backs and name check among them (F14). */
const YES_NO_QUESTIONS: ReadonlySet<OpenQuestion> = new Set([
  'identity',
  'intake_name_check',
  'intake_email_confirm',
  'intake_number_confirm',
  'interest',
  'offer_connect',
  'offer_callback',
  'offer_link',
  'offer_products',
  'confirm',
  'anything_else',
]);

const LEAD_IN = String.raw`(?:(?:uh|um|oh|well|so|ah)[,.!]?\s+)*`;
const AFTER = String.raw`(?:[,.!]?\s+(?:please|ma'am|sir|thanks|thank you))?`;
const BARE_YES = new RegExp(String.raw`^${LEAD_IN}(?:yes|yeah|yep|yup|yes it is|yes i am|correct|sure|that's right)${AFTER}[.!]?$`, 'i');
const BARE_NO = new RegExp(String.raw`^${LEAD_IN}(?:no|nope|nah|no thanks|no thank you)${AFTER}[.!]?$`, 'i');

/**
 * A bare "yes" or "no" to a yes-or-no question of hers, read without OpenAI.
 * Null for anything else - "Okay" above all, which is never a yes (call 99).
 */
export function fastPath(said: string, open: OpenQuestion | null): Act[] | null {
  if (!open || !YES_NO_QUESTIONS.has(open)) return null;
  const words = said.trim().replace(/[’]/g, "'");
  if (BARE_YES.test(words)) return [open === 'identity' || open === 'intake_name_check' ? { act: 'confirm_identity' } : { act: 'agrees' }];
  if (BARE_NO.test(words)) return [{ act: 'declines' }];
  return null;
}
