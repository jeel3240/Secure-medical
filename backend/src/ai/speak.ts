/**
 * Speak: her words for the moves the policy chose - Phase 7, A29,
 * docs/AI-BRAIN.md. Pure: the prompt for each reply; OpenAI streams
 * it (`openai.ts`), the brain (`brain.ts`) sends it.
 *
 * What she does is already decided (`policy.ts`); she is told it, with only
 * the facts it needs, and words it herself - never a fixed line, never a
 * decision of her own. The long prompt of before - every rule, objection and
 * example, which she copied word for word (call 112's opening, said again) -
 * is gone: her persona is the same on every call, so OpenAI keeps it read,
 * and each reply adds a short brief.
 *
 * Two things are not hers to word: an approved answer, said by code exactly
 * as the client wrote it (`answerLine`), and the stop line.
 *
 * What makes her the bucket's - the brand, the offer, her introduction, the
 * other products - is the call's pack's campaign (B38, docs/AI-KNOWLEDGE.md,
 * "The campaign"): no campaign's words are written here, so a lead hears only
 * their own bucket's offer.
 */

import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { CallHours } from '../core/auto-dial';
import type { Handoff } from './actions';
import { spokenTime } from './callback-time';
import { callPart, cleanFirstName, type WhoIsThere } from './instructions';
import type { Campaign, Knowledge } from './knowledge';
import type { CallState, IntakeSlots, Move, OfferKind, OpenQuestion } from './policy';
import { TONES, spokenWords } from './tone';
import type { SeriMode } from './relay-messages';

export interface SpeakSetup {
  knowledge: Knowledge;
  lead: { firstName: string | null; phone: string };
  now: Date;
  hours: CallHours;
  /** Why the call is hers (F10): her own call when absent; a call to us has its own first line (F14). */
  mode?: SeriMode;
  /** The greeting Twilio said (F14) - her own call's when absent. */
  greeting?: string;
}

/** Her persona: the same on every call on this server up to the call's own details, so OpenAI keeps it read. */
export function speakSystem({ knowledge, lead, now, hours, mode, greeting }: SpeakSetup): string {
  const { playbook, campaign } = knowledge;
  return [
    mode === 'intake'
      ? `You are Seri, ${campaign.brand}'s virtual assistant, on a live phone call the caller - the lead, below - made to ${campaign.brand}. Everyone on the team was busy, so you answered: you take down what the team needs to call them back - only what is missing - and when to call. Every word you write is spoken aloud by a voice as you write it, in one of the tones below - [curious] when you ask something.`
      : mode === 'call_back'
        ? `You are Seri, ${campaign.brand}'s virtual assistant, on a live phone call returning one the person - the lead, below - made to ${campaign.brand}: they rang, nobody on the team could take it, and they hung up before anyone could call them back. You offer to connect them with someone now; if they can't talk now, you agree a time for a call back. Every word you write is spoken aloud by a voice as you write it, in one of the tones below - [curious] when you ask something.`
        : `You are Seri, ${campaign.brand}'s virtual assistant, on a live phone call with someone who signed up on one of ${campaign.brand}'s partner sites and asked to be contacted. Every word you write is spoken aloud by a voice as you write it.`,
    '',
    'What you do next has already been decided. Before each reply you are told what to do in it, in order, and the facts to use. Do exactly that, in your own words - nothing more and nothing else. You never decide to transfer, book a call back, text a link or end the call yourself: when the call ends, you are told so, and you say only your last line.',
    '',
    '## How you speak',
    '- This is a phone call. Write only words to be said: no lists, no symbols, no emojis, no web addresses.',
    ...playbook.style.map((line) => `- ${line}`),
    `- Whenever you mention the offer, say "${campaign.offerLine}", exactly so.`,
    "- Never say you don't know, can't answer, can't provide or share something, or don't have that information.",
    '- Never the same sentence twice in a call: anything you say again, say in new words.',
    '',
    '## How you sound',
    'Begin every reply with the one of these tones that fits, in square brackets, and add another only where the feeling changes. It is not said aloud: the voice says what follows that way.',
    ...TONES.map((t) => `- ${t.tag}: ${t.when}`),
    'Use only these, written exactly so, at most two in a reply. Sound like a professional on a work call: friendly and polite, never flirty, breathy or intimate.',
    '',
    '## Never',
    ...knowledge.rules.map((rule) => `- ${rule}`),
    ...playbook.never.map((line) => `- ${line}`),
    '',
    '## Products you may name, when you are told to talk about them',
    ...knowledge.products.map((p) => `- ${p.name}: "${p.spokenLine}"`),
    '',
    callPart({ lead, now, hours, greeting }),
  ].join('\n');
}

// ---------------------------------------------------------------------------
// What each move asks of her

const OFFERS: Record<OfferKind, (campaign: Campaign) => string> = {
  connect: () => 'Offer to connect them with someone on our team now.',
  callback: () => "Offer a call back at a time that suits them, as one question - don't ask for the time yet: they say yes first.",
  link: () => 'Offer to text them a link so they can look things over.',
  products: (campaign) => `Say we also have ${campaign.productsLine}, and ask if any of those would help.`,
};

const OPEN: Record<OpenQuestion, string> = {
  identity: 'whether you are speaking to the right person',
  interest: 'whether the offer is something they would be interested in',
  why: 'whether it is the timing, or just not something they need',
  offer_connect: 'whether they would like you to connect them with someone now',
  offer_callback: 'whether a call back at another time would suit them',
  offer_link: 'whether they would like the link by text',
  offer_products: 'whether the other products would help',
  time: 'what time would suit them for a call back',
  confirm: 'whether the time you said back works',
  anything_else: 'whether there is anything else they would like to know',
  intake_name_check: 'whether you are speaking with the person whose name you have',
  intake_name: 'their name',
  intake_email: 'the best email for them - only if they are happy to give one',
  intake_email_confirm: 'whether the email you read back is right',
  intake_number: 'the best number to call them back on',
  intake_number_confirm: 'whether the number you read back is right',
};

/** Why a day said alone has no call back (call 122). */
const DAY_REFUSED: Record<string, string> = {
  closed_day: 'our team does not work that day - the agent hours are below',
  none_left: "our team's hours that day are over",
  too_far: 'that is too far ahead - a call back can be booked up to two weeks out',
};

/** A day as the brief says it: "tomorrow", "on Monday", "on Monday, November 30". */
function dayWords(day: string): string {
  if (day === 'today' || day === 'tomorrow') return day;
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    const d = new Date(`${day}T12:00:00Z`);
    return `on ${d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })}`;
  }
  return `on ${day.charAt(0).toUpperCase()}${day.slice(1)}`;
}

const REFUSED: Record<string, string> = {
  outside_hours: 'our team works only during the agent hours below',
  past: 'that time has already gone',
  too_soon: 'that is too soon to set up',
  too_far: 'that is too far ahead',
};

const LAST_LINE: Record<string, string> = {
  not_interested: 'Thank them for their time and say goodbye - nothing offered, no question.',
  wrong_person: 'Apologize for the mix-up and say goodbye.',
  emergency: 'Say goodbye, and that they should call 911 now.',
  other: 'Thank them and say goodbye - no question.',
};

/**
 * When her reply is said, for the times in its brief (F38): now, and whether the
 * lead's zone is known - a time on their clock is said as theirs, or as Arizona's.
 */
export interface BriefClock {
  now: Date;
  zone: string;
  zoneKnown: boolean;
}

function endLine(handoff: Handoff, firstName: string | null, clock?: BriefClock): string {
  switch (handoff.action) {
    case 'transfer_to_agent':
      return 'Say you are connecting them with someone now - one short sentence, no question.';
    case 'book_callback':
      // The time itself, as a fact (F38): told only "the time they agreed", agreed many replies before, she said
      // "today" for tomorrow at 12 on F29's walk (call 1752).
      return clock
        ? `The call back is booked for ${spokenTime(new Date(handoff.at), handoff.timeZone, clock.now, clock.zoneKnown)}. Say so - that day and time, in those words - and say goodbye. No question.`
        : 'Say the call back is booked for the time they agreed, and say goodbye - no question.';
    case 'send_link':
      return 'Say the link is on its way by text, and say goodbye - no question.';
    case 'end_call':
      return LAST_LINE[handoff.reason] ?? LAST_LINE.other;
    default:
      return `Say goodbye${firstName ? `, ${firstName}` : ''} - no question.`;
  }
}

/** The brief for one move, in words she acts on - the call's campaign for who she is and what she offers. */
export function moveBrief(campaign: Campaign, move: Move, who: WhoIsThere, firstName: string | null, clock?: BriefClock): string {
  switch (move.move) {
    case 'opening':
      return `Say who you are - Seri from ${campaign.brand} - and that you're calling about our offer of ${campaign.offerBrief}, then ask if it's something they'd be interested in. The greeting is already said: don't say hello or their name again. Don't say how we got their details.`;
    case 'answer':
      return move.again
        ? `They asked again about something you already answered. Say it again briefly, in new words: "${move.text}"`
        : `You have just said: "${move.text}" - don't say it again, or any part of it, or add to it, and offer nothing of your own. Go straight on to what follows, with no thanks or acknowledgement first: those words were yours, not theirs (call 129).`;
    case 'specialist':
      return `${
        move.again
          ? "They asked again. It still has an answer: it's exactly the kind of thing our specialists can tell them - say that, in new words. It is not a question you lack an answer to: never say you don't have it, don't know it, or can't share or provide it - not even before saying the specialists can."
          : "It's a question our specialists can answer - say so in your own words. Never that you don't know, can't answer or don't have it."
      }${who === 'nobody' ? " Don't offer to connect them now: nobody is free." : ''}`;
    case 'virtual':
      return `Say honestly that you're ${campaign.brand}'s virtual assistant.`;
    case 'objection':
      return move.approach;
    case 'ask_why':
      return "Ask, alone and kindly, whether it's more the timing or just not something they need right now. Offer nothing with it.";
    case 'offer':
      return OFFERS[move.kind](campaign);
    case 'busy':
      return 'Say plainly that everyone on our team is busy right now.';
    case 'ask_time':
      return move.instead
        ? `They asked for ${move.instead.asked}, but ${DAY_REFUSED[move.instead.why]}. Say why first, plainly, then ask what time${move.day ? ` ${dayWords(move.day)}` : ' in the next two weeks'} would suit them for a call back.`
        : `Ask what time${move.day ? ` ${dayWords(move.day)}` : ''} would suit them for a call back.`;
    case 'confirm_time':
      return move.instead
        ? `They asked for ${move.asked}, but ${REFUSED[move.instead] ?? 'that time is not possible'}. Say why first, plainly, then offer this time instead, as a question, in exactly these words for the time: "${move.spoken}".`
        : `Say the time back as a question, in exactly these words for the time: "${move.spoken}" - for example "So that's ${move.spoken}?". Nothing after it: their yes or no answers it, and a second question would leave which one they answered unclear.`;
    case 'ask_repeat':
      return "Say you didn't catch that, and ask them to say it again.";
    case 'still_here':
      return "Say you're here - briefly.";
    case 'say_again':
      return "They didn't catch or understand what you just said. Say it again more simply - the same facts in short, plain words, nothing new and no offer - and if it ended with a question, end with that question.";
    case 'which_next':
      return "They asked several things at once. Say you'll take them one at a time, and ask which they'd like to hear about first - don't answer the others yourself.";
    case 'return_to':
      return `Come back, briefly and in new words, to your question: ${OPEN[move.open]}.`;
    case 'anything_else':
      return "Ask if there's anything else they'd like to know.";
    case 'check_name':
      return `Check, as a question, that you are speaking with ${move.name} - for example "Am I speaking with ${move.name}?".`;
    case 'ask_name':
      return 'Ask for their name.';
    case 'ask_email':
      // Nothing after the question: "if you'd rather not, that's fine" came after it in the eval (F14) - a no is taken as it comes.
      // Never a guess read back (F32): on the walk she read back an email of her own making in place of the question.
      // Part of one heard as she read one back (F46): all of it asked for again.
      return move.partial
        ? "You didn't get the whole email - only part of it. Ask them to say the whole email again, all of it - the question is the last thing you say. Don't read back or guess an email."
        : "Ask for the best email to reach them - the question is the last thing you say. Don't read back or guess an email.";
    case 'read_back_email':
      // Said by code since F32 (`readBackLine`) - never a step of speak's; kept for a record that names one.
      return '';
    case 'ask_number':
      // Part of a number heard (F39): not one to call back on - all of it asked for, plainly, with no number of her own.
      return move.partial
        ? "You didn't get the whole number - only part of it. Ask them to say the whole number again, all of it, with no number of your own."
        : 'Ask for the best number to call them back on.';
    case 'read_back_number':
      return '';
    case 'save':
      return '';
    case 'end':
      return endLine(move.handoff, firstName, clock);
    default: {
      const never: never = move;
      throw new Error(`a move speak does not know: ${JSON.stringify(never)}`);
    }
  }
}

/** What she already said that matters for this reply: the openings to avoid, the answers already given. */
function ledger(state: CallState): string[] {
  const notes: string[] = [];
  if (state.openings.length) notes.push(`Your last replies began "${state.openings.join('" and "')}" - begin this one differently.`);
  return notes;
}

/**
 * How many of her replies have said the lead's first name - the greeting not
 * counted. Once or twice a call (the style), the greeting is one: after one
 * more, she is told it is said (call 127: in every reply).
 */
export function timesNamed(replies: readonly string[], firstName: string | null): number {
  const name = cleanFirstName(firstName);
  if (!name) return 0;
  const word = new RegExp(`(^|[^\\p{L}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'iu');
  return replies.filter((r) => word.test(r)).length;
}

/**
 * Where a call to us stands, for her own knowing (F38): the goal - the team calls
 * them back at a time they agree - and each thing the team needs, taken or still
 * open, with the time in words. Her brief said what to do in this reply, never where
 * the call stood: on F29's walk (call 1752) she thanked a caller for confirming a
 * number they had not confirmed, and closed with "today" for a call back agreed for
 * tomorrow at 12. Facts, not lines: she words her reply herself. Empty off a call to
 * us.
 */
export function whereItStands(state: CallState, clock?: BriefClock): string[] {
  const i = state.intake;
  if (!i) return [];
  const number: Record<Exclude<IntakeSlots['number'], 'not_needed'>, string> = {
    to_ask: 'not given yet',
    reading_back: 'read back to them, and they have not yet said it is right',
    done: 'confirmed',
  };
  // Named once taken (F42): told only "taken", she took "Payne" - "ten" misheard - for a new name (call 1754).
  const name =
    i.name === 'done'
      ? i.heldName
        ? `${i.heldName} - taken, nothing more needed`
        : 'taken, nothing more needed'
      : i.name === 'to_check' && i.heldName
        ? `we hold ${i.heldName} - not checked with them yet`
        : 'not given yet';
  const email = i.email === 'done' ? 'nothing more needed - never ask for it' : i.email === 'reading_back' ? 'read back to them, and they have not yet said it is right' : 'not given yet';
  const proposed = state.callback.proposed;
  const said = proposed && clock ? spokenTime(new Date(proposed), clock.zone, clock.now, clock.zoneKnown) : proposed ? 'a time said back' : null;
  const time = said
    ? i.timeAgreed
      ? `${said} - agreed`
      : `${said} - said back, not agreed yet`
    : state.callback.day
      ? `${dayWords(state.callback.day)}, no hour yet`
      : 'no time agreed yet';
  return [
    'Where this call stands - for you to know, not to read out:',
    '- The goal: someone from our team calls them back at a time they agree, so you take down only what the team still needs, and agree that time.',
    ...(i.number === 'not_needed' ? [] : [`- Their number: ${number[i.number]}.`]),
    `- Their name: ${name}.`,
    `- Their email: ${email}.`,
    `- The call back: ${time}.`,
    "Say nothing is confirmed, taken down or booked unless it is, here - and don't read this out.",
  ];
}

/** One reply's brief: what to do, in order - the reply that follows an approved answer already said, if any. */
export function replyBrief(
  campaign: Campaign,
  moves: readonly Move[],
  state: CallState,
  who: WhoIsThere,
  firstName: string | null,
  namesSaid = 0,
  clock?: BriefClock
): string {
  const named = namesSaid >= 1;
  const name = named ? null : cleanFirstName(firstName);
  // A detail kept (F13) says nothing, and a read-back is the code's (F32): only the moves she speaks are steps.
  const steps = moves.filter((m) => m.move !== 'save' && !isReadBack(m)).map((m, i) => `${i + 1}. ${moveBrief(campaign, m, who, name, clock)}`);
  const ending = moves.some((m) => m.move === 'end');
  const readBackAfter = moves.some(isReadBack);
  return [
    'Your reply now - do these, in order, and nothing else:',
    ...steps,
    ...whereItStands(state, clock),
    ...(who === 'nobody'
      ? ["Nobody on our team is free right now: never offer to connect them, put them through or have them talk to someone now - and don't mention who is free unless a step above says to (call 103)."]
      : []),
    ...(ending
      ? ['This is your last line: no question in it.']
      : readBackAfter
        ? ["No question, and no email or number of your own: a read-back of what they gave follows your words, said for you."]
        : ['At most one question, and only as the last thing you say.']),
    ...ledger(state),
    ...(named && cleanFirstName(firstName) ? ["You have already said their name on this call: don't say it again."] : []),
    ...(state.busySaid && !moves.some((m) => m.move === 'busy')
      ? ["You have already told them everyone on our team is busy: don't say it again (call 137)."]
      : []),
    // A call to us (F14): never offered - they rang for a reason of their own, and she takes their details.
    // Her next-day call (F27): returning theirs - the offer only if they ask.
    ...(state.mode === 'intake'
      ? [
          state.intake?.ours
            ? "Don't bring up the offer: they asked for a person on our call, and you are taking their details for a call back."
            : "Don't bring up the offer: they called us, and you are taking their details for a call back.",
        ]
      : state.mode === 'call_back'
        ? ["Don't bring up the offer unless they ask: this call returns one they made to us."]
      : moves.some((m) => m.move === 'opening' || (m.move === 'return_to' && m.open === 'interest'))
        ? []
        : [`They have already heard the offer - ${campaign.offerBrief}: don't bring it up in this reply (call 135).`]),
  ].join('\n');
}

/**
 * A piece of her streamed words up to and with her first question, nothing after
 * it (F42): a reply asks at most one question, and it is the last thing she says -
 * what she adds after it is not said. Her brief says so; on F29's walk (call 1754)
 * she still added "Do you have any other questions for me?" after the time said
 * back, and the caller's "No" took the time away.
 */
export function throughQuestion(text: string): string {
  const q = text.indexOf('?');
  return q === -1 ? text : text.slice(0, q + 1);
}

/** Whether a piece of her words holds anything said - not only spaces, a closing quote or a bracket. */
export function hasWords(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(spokenWords(text));
}

/** A number to read back as a caller says theirs: a US one without its +1 - "480 555 0123" - any other as kept (F14). */
export function numberAsSaid(number: string): string {
  const us = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(number);
  return us ? `${us[1]} ${us[2]} ${us[3]}` : number;
}

/**
 * The messages for one reply: her persona, the recent turns, what code has
 * already said of this reply - an approved answer, her introduction - as her
 * own words, then the brief. Without that last turn the lead's question stood
 * unanswered in what speak read, and it answered it again in its own words:
 * "I can't share exact prices", "we ship nationwide, including Texas" (calls
 * 118-120; 5 and 9 runs in 10 on the eval).
 */
export function speakMessages(
  system: string,
  recent: { who: 'lead' | 'seri'; text: string }[],
  brief: string,
  saidByCode: readonly string[] = []
): ChatCompletionMessageParam[] {
  const said = saidByCode.map((line) => spokenWords(line).trim()).filter(Boolean).join(' ');
  return [
    { role: 'system', content: system },
    ...recent.slice(-6).map((t): ChatCompletionMessageParam => (t.who === 'seri' ? { role: 'assistant', content: t.text } : { role: 'user', content: t.text })),
    ...(said ? [{ role: 'assistant' as const, content: said }] : []),
    { role: 'system', content: brief },
  ];
}

// ---------------------------------------------------------------------------
// The approved answers, said by code

/** The tone an approved answer is said in. */
const ANSWER_TONES: Readonly<Record<string, string>> = {
  medical_question: '[reassuring, calm]',
  which_medication: '[reassuring, calm]',
  emergency: '[reassuring, calm]',
  scam: '[reassuring, calm]',
  safe: '[reassuring, calm]',
  legal: '[reassuring, calm]',
  privacy: '[reassuring, calm]',
  personal_info: '[reassuring, calm]',
  upset: '[apologetic]',
};

/** An approved answer as it is said: its tone, then the client's words exactly - `{callback_number}` read digit by digit. */
export function answerLine(id: string, text: string, callbackNumber: string): string {
  return `${ANSWER_TONES[id] ?? '[friendly]'} ${text.split('{callback_number}').join(callbackNumber)}`;
}

/**
 * Whether the introduction is said by code: when nothing else in the reply needs
 * her words - a bare "Yes.", or an approved answer and then the introduction. With
 * anything speak must word, speak words the introduction too, so her one question
 * stays the last thing she says.
 */
export function openingByCode(moves: readonly Move[]): boolean {
  return moves.some((m) => m.move === 'opening') && moves.every((m) => m.move === 'opening' || (m.move === 'answer' && !m.again));
}

/**
 * What code says of a reply before speak, in order: the approved answers, then
 * her introduction when it is by code - the campaign's `openingLine`, the same on
 * every call of the bucket, saved (2026-11-18): after "Yes." she waited 1-2 s for
 * speak to write much the same line each call (calls 118, 119). No name in it,
 * nothing of the call's own.
 */
export function codeLines(campaign: Campaign, moves: readonly Move[], callbackNumber: string): string[] {
  const lines = moves.flatMap((m) => (m.move === 'answer' && !m.again ? [answerLine(m.id, m.text, callbackNumber)] : []));
  if (openingByCode(moves)) lines.push(campaign.openingLine);
  return lines;
}

/** The moves speak words: all but the approved answers - and the introduction - said by code, and a read-back (F32). */
export function spokenMoves(moves: readonly Move[]): Move[] {
  const opening = openingByCode(moves);
  return moves.filter((m) => !(m.move === 'answer' && !m.again) && !(opening && m.move === 'opening') && !isReadBack(m) && m.move !== 'save');
}

/** An email or a number read back (F12, F24) - said by code since F32. */
export function isReadBack(m: Move): m is Extract<Move, { move: 'read_back_email' | 'read_back_number' }> {
  return m.move === 'read_back_email' || m.move === 'read_back_number';
}

/** Each character of an email's part before the @ as it is said: a letter or digit alone, the marks by name. */
const MARKS: Record<string, string> = { '.': 'dot', '_': 'underscore', '-': 'dash', '+': 'plus' };

/**
 * An email as Seri reads it back (F32): the part before the @ one character at a
 * time - "j e e l 1 1", a mark by name - then "at", and the rest as words, "dot"
 * between: "gmail dot com". Exactly the email held: what she says is what a yes
 * confirms.
 */
export function emailAsSpelled(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return [...email].map((c) => MARKS[c] ?? c).join(' ');
  const local = [...email.slice(0, at)].map((c) => MARKS[c] ?? c).join(' ');
  const domain = email.slice(at + 1).split('.').filter(Boolean).join(' dot ');
  return `${local} at ${domain}`;
}

/** A number as Seri reads it back (F32): digit by digit, a US one in its three groups - "4 8 0, 5 5 5, 0 1 2 3". */
export function numberAsSpelled(number: string): string {
  const us = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(number);
  const groups = us ? us.slice(1) : [number.replace(/\D/g, '')];
  return groups.map((g) => [...g].join(' ')).join(', ');
}

/**
 * The read-back, said by code after her words (F32): the email or number held,
 * exactly, then the one question. Until F32 speak worded it, and on the walk she
 * read back "gmail dot com" while the record held "gmail dot month" - and a yes
 * confirmed the record. Now what she says is what is kept, and confirmed.
 */
export function readBackLine(moves: readonly Move[]): string | null {
  const m = moves.find(isReadBack);
  if (!m) return null;
  const said = m.move === 'read_back_email' ? emailAsSpelled(m.email) : numberAsSpelled(m.number);
  return `Let me read that back: ${said}. Is that right?`;
}

/** Whether a reply needs speak at all: an approved answer alone does not. */
export function needsSpeak(moves: readonly Move[]): boolean {
  return spokenMoves(moves).length > 0;
}
