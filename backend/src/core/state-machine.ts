/**
 * The SMS qualification flow. Pure: no database, no network, so every branch is
 * unit-testable. STATE-MACHINE.md is the authority for the behaviour here and
 * wins over the mockup where they differ.
 *
 * **It runs any flow** - Jeel, 2026-10-05, docs/FLOWS.md. Until then it knew
 * one script: three questions, three choices each. A flow is now data - its
 * questions, each question's choices, and for each choice the reply, the
 * points and where the lead goes next - and this module only follows it. A
 * flow with two questions or five, with a branch or without, is the same code.
 *
 * The caller (api/reply-flow.ts) loads the lead's newest conversation and its
 * flow, calls `step`, saves the result, then sends whatever `send` holds.
 */

import { matchChoice } from './answers';

/**
 * `called_in` (E02): begun by someone we did not know ringing us (E08) - no
 * question, never texted. Like the other statuses but `open`, final for the
 * questions: a reply to it needs a person (rule 2).
 */
export type ConversationStatus = 'open' | 'completed' | 'expired' | 'suppressed' | 'review' | 'called_in';

/**
 * How a flow ended, from the choice that ended it:
 * - `completed`: the questions are answered. Agents call, by tier.
 * - `offers`: wants offers only. Not for agents.
 * - `wants_contact`: asked to hear from a rep. Agents call.
 * - `declined`: wants neither offers nor a rep. Not for agents.
 */
export type Ending = 'completed' | 'offers' | 'wants_contact' | 'declined';

/**
 * The endings that leave nothing for an agent to do: the lead finished the
 * questions and asked for no call. The queue leaves them out (`db/queue.ts`).
 */
export const NOT_FOR_AGENTS: readonly Ending[] = ['offers', 'declined'];

export interface FlowChoice {
  /** What the lead types: '1'. */
  choice: string;
  /** What the screens show: 'Talk to an agent'. */
  label: string;
  words: readonly string[];
  points: number;
  /** Sent on this answer, in front of the next question when there is one. */
  reply: string | null;
  /** Where the lead goes next; null when this choice ends the flow. */
  nextQuestionId: number | null;
  ending: Ending | null;
}

export interface FlowQuestion {
  id: number;
  /** 'q1', 'q1-a'. */
  key: string;
  /** Display order; the lowest is the first question. */
  position: number;
  /** As the lead reads it. May contain {first_name}. */
  body: string;
  /** Sent when the reply is none of the choices. */
  clarifyBody: string;
  /** What the screens call this answer. */
  heading: string;
  choices: readonly FlowChoice[];
}

export interface Flow {
  id: number;
  key: string;
  /** Awarded once, on the first reply of any kind. */
  respondedPoints: number;
  /** Awarded when the flow ends `completed`. */
  completedPoints: number;
  /** Sent after too many unclear replies, when a person takes over. */
  reviewBody: string;
  questions: readonly FlowQuestion[];
}

export interface Conversation {
  status: ConversationStatus;
  /** The current question's position, for screens that say "On Q2". */
  step: number | null;
  /**
   * The question the lead is on - or, once it has expired or gone to review,
   * the one they stopped at. Null once the questions are finished.
   */
  currentQuestionId: number | null;
  invalidCount: number;
  score: number;
  tier: string | null;
  endOutcome: Ending | null;
  /**
   * When an agent sent the first manual SMS, or null. Set by the agent SMS
   * endpoint, never by this module. Once it is set the questions stop - rule
   * 2b. A timestamp rather than a flag because the timeline shows the moment
   * the handoff happened.
   */
  agentTookOverAt?: Date | string | null;
  /**
   * When a phone call stopped the questions, or null - rule 2d: the lead
   * answered the robot's call, or rang us. Worked out by the caller from the
   * calls (`phoneTookOverAtSql`), never by this module.
   */
  phoneTookOverAt?: Date | string | null;
}

export interface Reply {
  text: string;
  /** From the webhook: the payload flag, or an opt-out keyword. */
  optOut: boolean;
}

/** One row of `tiers`. */
export interface Tier {
  name: string;
  minScore: number;
  maxScore: number;
}

export interface Rules {
  flow: Flow;
  tiers: Tier[];
  /** `settings.max_invalid_before_review`, seeded 1. */
  maxInvalidBeforeReview: number;
}

/** An answer this reply gave: what the caller writes to `conversation_answers`. */
export interface GivenAnswer {
  questionId: number;
  questionKey: string;
  position: number;
  heading: string;
  choice: string;
  label: string;
  points: number;
}

export interface StepResult {
  conversation: Conversation;
  /**
   * What to send, in order, as one text: a choice's reply and then the next
   * question, or a clarification alone. Templates - the caller fills in
   * {first_name}. Empty when nothing is sent.
   */
  send: string[];
  /** The caller adds the phone to `dnc_list`. */
  blockNumber: boolean;
  /**
   * The reply is not something the questions can handle, so a person has to
   * read it: the caller sets `leads.has_unread_inbound`, which is what the
   * queue shows as Inbound reply. True only for rules 2, 2b and 2d - a message
   * after the conversation ended, to an agent who took it over, or after a
   * phone call took it over - and for a conversation on no question its flow
   * has. An answer,
   * an unclear reply and an opt-out are all handled here, and flagging them
   * made every responder read as an inbound reply. Jeel, 2026-09-28.
   */
  needsPerson: boolean;
  /** The answer this reply gave, or null when it gave none. */
  answer: GivenAnswer | null;
}

/**
 * The tier whose range contains the score. A score of 0 means no reply yet and
 * carries no tier.
 */
export function tierFor(rules: Pick<Rules, 'tiers'>, score: number): string | null {
  if (score <= 0) return null;
  return rules.tiers.find((t) => score >= t.minScore && score <= t.maxScore)?.name ?? null;
}

/**
 * True once any reply has been scored. Used to award `respondedPoints` exactly
 * once, however many replies arrive: on the first reply the score is still 0.
 */
function hasRespondedBefore(c: Conversation): boolean {
  return c.score > 0;
}

function withScore(c: Conversation, rules: Rules, score: number): Conversation {
  return { ...c, score, tier: tierFor(rules, score) };
}

const nothing = (conversation: Conversation, over: Partial<StepResult> = {}): StepResult => ({
  conversation,
  send: [],
  blockNumber: false,
  needsPerson: false,
  answer: null,
  ...over,
});

/**
 * Applies one inbound reply.
 *
 * The order of the checks is the order in STATE-MACHINE.md, "What a reply
 * does": opt-out first whatever the status, then a conversation that is not
 * open, then a valid answer, then anything else.
 */
export function step(conversation: Conversation, reply: Reply, rules: Rules): StepResult {
  // 1. Opt-out, any status. The number is blocked whatever the conversation was
  // doing. Nothing is sent: EZ Texting sends the unsubscribe confirmation
  // itself, and a second one from us would reach the lead as a duplicate.
  if (reply.optOut) {
    return nothing(
      conversation.status === 'open'
        ? { ...conversation, status: 'suppressed', currentQuestionId: null }
        : conversation,
      { blockNumber: true }
    );
  }

  // 2. Not open. completed, review, expired, suppressed and called_in are final for that
  // conversation: the caller stores the message and flags the lead, and a
  // person picks it up.
  if (conversation.status !== 'open') {
    return nothing(conversation, { needsPerson: true });
  }

  // 2b. An agent has taken the conversation over - Jeel, 2026-09-23. Once an
  // agent has sent a manual SMS the questions stop: the lead is answering the
  // agent, not us, and an automated question landing on top of that reads as a
  // broken system. The reply is stored and the lead is flagged unread by the
  // caller, exactly as in rule 2; nothing is scored and nothing is sent. The
  // score earned so far is kept as it stands.
  //
  // Below rule 1 deliberately: an opt-out can never depend on whether an agent
  // happened to text first.
  if (conversation.agentTookOverAt) {
    return nothing(conversation, { needsPerson: true });
  }

  // 2d. A phone call has taken it over - Jeel, 2026-10-27. The lead answered
  // the automated call - yes, no, the link - or rang our number. They have
  // spoken to us, or tried to: a "thanks" to the link text, or "call me at 3"
  // to the missed-call text, was read as an answer to Q1 and got "Sorry,
  // please reply 1 for Yes or 2 for No." As in 2b: stored, flagged for a
  // person, nothing scored or sent. Below rule 1, like 2b.
  if (conversation.phoneTookOverAt) {
    return nothing(conversation, { needsPerson: true });
  }

  const { flow } = rules;
  const question = flow.questions.find((q) => q.id === conversation.currentQuestionId);
  // An open conversation with no question it could be on - a flow edited from
  // under it. Nothing here can answer the lead, so a person does.
  if (!question) {
    return nothing(conversation, { needsPerson: true });
  }

  // Responding at all earns points, valid answer or not, but only once.
  const respondedAward = hasRespondedBefore(conversation) ? 0 : flow.respondedPoints;
  const chosen = matchChoice(reply.text, question.choices);

  // 4. Unclear: the reply is none of this question's choices.
  if (chosen === null) {
    const scored = withScore(conversation, rules, conversation.score + respondedAward);

    if (scored.invalidCount < rules.maxInvalidBeforeReview) {
      return nothing(
        { ...scored, invalidCount: scored.invalidCount + 1 },
        { send: [question.clarifyBody] }
      );
    }

    // Not flagged: the review status is what brings this lead to a person, and
    // Inbound reply would outrank Needs review and hide why. The question stays
    // on the conversation: it is where they got stuck.
    return nothing({ ...scored, status: 'review' }, { send: [flow.reviewBody] });
  }

  // 3. A valid answer. Record it, reset the unclear count - a lead who fumbles
  // one question then answers it should not carry that into the next - and add
  // the answer's points.
  const answer: GivenAnswer = {
    questionId: question.id,
    questionKey: question.key,
    position: question.position,
    heading: question.heading,
    choice: chosen.choice,
    label: chosen.label,
    points: chosen.points,
  };
  const scoreAfterAnswer = conversation.score + respondedAward + chosen.points;
  const reply_ = chosen.reply ? [chosen.reply] : [];

  const next = flow.questions.find((q) => q.id === chosen.nextQuestionId);

  // The choice names a question this flow cannot take the lead to: one it
  // does not have, or one at or before this one, which would ask it again and
  // score it twice. The rows are wrong, not the lead - their answer stands and
  // is kept - but nothing sensible can be asked next, so a person follows up.
  // The database refuses most such rows (012_flows.sql); this is for the rest.
  if (chosen.nextQuestionId !== null && (!next || next.position <= question.position)) {
    return {
      conversation: withScore({ ...conversation, invalidCount: 0, status: 'review' }, rules, scoreAfterAnswer),
      send: [flow.reviewBody],
      blockNumber: false,
      needsPerson: false,
      answer,
    };
  }

  if (next) {
    return {
      conversation: withScore(
        { ...conversation, invalidCount: 0, currentQuestionId: next.id, step: next.position },
        rules,
        scoreAfterAnswer
      ),
      // The reply and the next question go out as one text, so they cannot
      // arrive out of order.
      send: [...reply_, next.body],
      blockNumber: false,
      needsPerson: false,
      answer,
    };
  }

  // The choice ends the flow.
  const ending: Ending = chosen.ending ?? 'completed';
  const finished = withScore(
    { ...conversation, invalidCount: 0, status: 'completed', currentQuestionId: null, endOutcome: ending },
    rules,
    scoreAfterAnswer + (ending === 'completed' ? flow.completedPoints : 0)
  );
  return { conversation: finished, send: reply_, blockNumber: false, needsPerson: false, answer };
}
