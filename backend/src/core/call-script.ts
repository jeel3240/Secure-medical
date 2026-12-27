/**
 * What an automated call does around Seri's words - pure. docs/AUTO-CALLS.md.
 *
 * Its bucket's lines (`CallLines`), how it ended (`CallResult`), a "yes" put
 * through to a person (`planTransfer` and the hold that follows), and what
 * answering-machine detection decided (`onVerdict`). No database and no Twilio
 * here, so every path is tested on its own; the webhooks say what this decides.
 *
 * The robot's script - its steps, its answers and what followed each - lived
 * here until B54, when every call became Seri's: `git revert` of B54's commit
 * brings it back (AUTO-CALL-SCRIPT.md).
 */

/**
 * A call's lines that are its bucket's (`buckets`, migrations 035 and 036, B50,
 * B53) - what a call says outside Seri's own words.
 */
export interface CallLines {
  /** The voice Twilio says every line in. */
  voice: string;
  /** Any of these heard on the call: stop, and block the number. */
  optOutWords: readonly string[];
  /** Said on a stop, before the call ends. */
  optOutBody: string;
  /** Left after the beep. `{callback_number}` is read out digit by digit. */
  voicemailBody: string;
  /** Left after the beep on Seri's next-day call (F28): `{first_name}`, `{called_day}`, `{callback_number}`. */
  callBackVoicemailBody: string;
  /** Texted on a "yes" to the link. */
  linkText: string;
  /** Nobody took a "yes", and nobody is about to be free. */
  busyBody: string;
  /** Nobody took a "yes" yet, but someone is on a call, or writing the note of one. */
  holdBody: string;
  /** The lead's place, first in line - "You are next." (T16) */
  holdNextBody: string;
  /** The lead's place further back: `{place}` is the number - "You are number {place} in line." */
  holdPlaceBody: string;
}

/** What a "yes" nobody can take now says - the bucket's (B53). */
export type HoldLines = Pick<CallLines, 'holdBody' | 'busyBody'>;

/**
 * How an automated call ended - `calls.script_result`, migration 014; the
 * robot's script wrote it until B54, Seri's calls write it now. Kept in step
 * with that column's check.
 */
export type CallResult =
  | 'transferred'
  | 'transfer_missed'
  | 'link_sent'
  | 'not_interested'
  | 'opted_out'
  | 'no_response'
  | 'voicemail_left'
  | 'hung_up'
  | 'unanswered'
  | 'callback_booked';

/** What the call does next. `say` is spoken in order, before anything else. */
export type CallAction =
  /** A "yes": say the line, then ring people - `planTransfer` (T15a). How it ends is decided there. */
  | { kind: 'transfer'; say: string[] }
  /** Say the lines and hang up, with how the call ended. */
  | { kind: 'end'; say: string[]; result: CallResult };

/** The call ending: its lines said, then hung up. */
export type EndAction = Extract<CallAction, { kind: 'end' }>;

/** A "yes" that is to reach a person, before who rings is known - `planTransfer`. */
export type TransferAction = Extract<CallAction, { kind: 'transfer' }>;

/** At most this many people ring at once - Twilio's limit on `<Client>`s in one `<Dial>`. */
export const MAX_RUNG_AT_ONCE = 10;

/** What a "yes" to a transfer becomes once who is free is known - `planTransfer`. */
export type TransferPlan =
  /**
   * Say the lines, then ring these people together; the first to accept takes
   * the lead. `holderFirst`: the one person rung is the lead's own agent, and
   * everyone else free is rung next if they do not take it (`planAfterHolder`).
   */
  | { kind: 'ring'; say: string[]; agentIds: number[]; holderFirst: boolean }
  /** Say the lines, then wait on hold: someone who takes transfers is on a call, or just off one (T16, T17). */
  | { kind: 'hold'; say: string[] }
  | EndAction;

/**
 * What a "yes" to a transfer becomes - AUTO-CALL-TRANSFER.md "The transfer".
 *
 * - **The lead's own agent is free** - `holder`, the agent holding the lead,
 *   among `free`: the line, then they ring alone first, as the lead's own
 *   agent (T15b). Not free, they are not waited for.
 * - **Nobody free**: the line, then - when someone who takes transfers is on a
 *   call or writing the note of one (`onCall`, `someoneOnOrJustOffCall`) - on
 *   hold (T16, T17); otherwise the busy line,
 *   `transfer_missed`, so an agent calls the lead back (T22 puts them first in
 *   the queue). `planNobodyTook`.
 * - **Otherwise** the line, then the free people rung together, at most
 *   `MAX_RUNG_AT_ONCE`, in the order given (T15a). Who takes it, or that
 *   nobody did, is decided when the ringing ends.
 *
 * A machine never gets here: its verdict hands the call to the voicemail
 * message, and no answer is taken after that (T18, `onVerdict`); a "machine"
 * verdict Twilio got wrong is ignored, so a person's yes still rings.
 */
export function planTransfer(
  lines: HoldLines,
  transfer: TransferAction,
  opts: { free: readonly number[]; holder: number | null; onCall: boolean }
): TransferPlan {
  if (opts.holder !== null && opts.free.includes(opts.holder)) {
    return { kind: 'ring', say: [...transfer.say], agentIds: [opts.holder], holderFirst: true };
  }
  if (opts.free.length === 0) return planNobodyTook(lines, { say: transfer.say, onCall: opts.onCall });
  return { kind: 'ring', say: [...transfer.say], agentIds: opts.free.slice(0, MAX_RUNG_AT_ONCE), holderFirst: false };
}

/**
 * A "yes" nobody can take now - nobody free, or nobody took the ring - T16,
 * AUTO-CALL-TRANSFER.md "The hold line": `say`, then on hold while someone who takes
 * transfers is on a call, or writing the note of one that just ended
 * (`onCall`, `someoneOnOrJustOffCall` - T17), and so will be free soon;
 * otherwise the busy line - nobody is coming.
 */
export function planNobodyTook(
  lines: HoldLines,
  opts: { say?: readonly string[]; onCall: boolean }
): Extract<TransferPlan, { kind: 'hold' | 'end' }> {
  const say = [...(opts.say ?? [])];
  if (opts.onCall) return { kind: 'hold', say: [...say, lines.holdBody] };
  return { kind: 'end', say: [...say, lines.busyBody], result: 'transfer_missed' };
}

/**
 * Whether a lead waiting on hold waits on - T16, T17: while someone may yet
 * take them (`someoneComing` - never offered this lead, and on a call, just
 * off one, free, or being offered another), and for at most `maxSeconds` (the
 * safety stop).
 * Otherwise the busy line.
 */
export function holdGoesOn(opts: { waitedSeconds: number; maxSeconds: number; someoneComing: boolean }): boolean {
  return opts.someoneComing && opts.waitedSeconds < opts.maxSeconds;
}

/** A lead waiting on hold, as an offer is chosen - `pickOffer`. */
export interface WaitingLead {
  callId: number;
  /** Everyone this lead has been offered to already, however it ended. */
  offeredTo: readonly number[];
  /** Ringing someone right now. */
  offerLive: boolean;
}

/**
 * Who a waiting lead rings now - T17, AUTO-CALL-TRANSFER.md "The hold line": the lead
 * who has waited longest (`waiting` in that order), not already ringing
 * someone, rings the first free person (`free` in order) never offered that
 * lead - or only `only`, the person who has just come free. Null when there is
 * no such pair.
 */
export function pickOffer(
  waiting: readonly WaitingLead[],
  free: readonly number[],
  only: number | null = null
): { callId: number; agentId: number } | null {
  const people = only === null ? free : free.filter((id) => id === only);
  for (const lead of waiting) {
    if (lead.offerLive) continue;
    const agentId = people.find((id) => !lead.offeredTo.includes(id));
    if (agentId !== undefined) return { callId: lead.callId, agentId };
  }
  return null;
}

/** The lead's place in line, as said on hold - 1 is "You are next." (T16). */
export function placeLine(lines: Pick<CallLines, 'holdNextBody' | 'holdPlaceBody'>, place: number): string {
  return place <= 1 ? lines.holdNextBody : lines.holdPlaceBody.replace('{place}', String(place));
}

/**
 * The lead's own agent, rung alone first, let the transfer ring out - T15b:
 * everyone else free is rung together, at once, with nothing said first - the
 * lead has been listening to it ring. Not the agent who just let it ring.
 * Nobody else free: on hold or the busy line, as `planNobodyTook`.
 */
export function planAfterHolder(
  lines: HoldLines,
  opts: { free: readonly number[]; holder: number; onCall: boolean }
): TransferPlan {
  const others = opts.free.filter((id) => id !== opts.holder);
  if (others.length === 0) return planNobodyTook(lines, { onCall: opts.onCall });
  return { kind: 'ring', say: [], agentIds: others.slice(0, MAX_RUNG_AT_ONCE), holderFirst: false };
}

/**
 * Who let a transfer's ring run out - T15c, AUTO-CALL-TRANSFER.md "Who is free":
 * their "Taking calls" switch goes off. Decided once the ringing is over, from
 * how the whole ring ended (`dialStatus`, Twilio's `DialCallStatus`):
 *
 * - **Taken, or the lead hung up while it rang**: nobody - the ring was not
 *   left to run out. (`hungUp`: the lead's call had ended by then.)
 * - **Every ring declined** (`busy`) or it failed: nobody - declining is a
 *   person who is there.
 * - **It ran out** (`no-answer`): one person rung - the lead's own agent,
 *   alone - is that person. Several: those whose own ring ran out, from
 *   `rings` (how each person's ring ended, by agent); not who declined. Not
 *   known, nobody.
 *
 * A person's own ring cannot decide it alone: Twilio reports a ring cut short
 * by someone else answering exactly as one that ran out - `no-answer` both,
 * found on a real call, 2026-10-20.
 */
export function rangOut(opts: {
  dialStatus: string;
  hungUp: boolean;
  rung: readonly number[];
  rings: ReadonlyMap<number, string> | null;
}): number[] {
  if (opts.hungUp || opts.dialStatus !== 'no-answer') return [];
  if (opts.rung.length === 1) return [...opts.rung];
  return opts.rung.filter((agentId) => opts.rings?.get(agentId) === 'no-answer');
}

/**
 * Twilio's verdict on who answered, as an automated call reads it - T18,
 * AUTO-CALLS.md "Voicemail". `beep`: a machine whose greeting has ended and
 * whose beep was heard (`machine_end_beep`). `machine`: a machine, but no beep
 * heard (`machine_end_silence`, `machine_end_other` - Twilio giving up after
 * its 30 seconds - or `machine_start`). `fax`. `person`: a person, or Twilio
 * not sure (`human`, `unknown`). Null for anything else.
 */
export type MachineVerdict = 'beep' | 'machine' | 'fax' | 'person';

export function machineVerdict(raw: unknown): MachineVerdict | null {
  if (raw === 'machine_end_beep') return 'beep';
  if (typeof raw === 'string' && raw.startsWith('machine')) return 'machine';
  if (raw === 'fax') return 'fax';
  if (raw === 'human' || raw === 'unknown') return 'person';
  return null;
}

/** The call as the verdict arrives - what `onVerdict` reads. */
export interface VerdictCall {
  /** The call has its result already, or is over. */
  ended: boolean;
  /** A person took the transfer and is on the call. */
  agentTook: boolean;
  /** A key was pressed while Seri talked - any key. Only a person presses keys. */
  keyPressed: boolean;
  /** The lead said anything to Seri. */
  answered: boolean;
}

/** What a verdict does: the voicemail message, hanging up on a fax, or nothing. */
export type VerdictAction = 'voicemail' | 'hang_up' | 'carry_on';

/**
 * What Twilio's verdict does to a live automated call - T18, AUTO-CALLS.md
 * "Voicemail". Twilio is sometimes wrong: on a real transfer it called a
 * person who had said "Yes." a machine (call 24, `machine_end_other` after 30
 * seconds). And a greeting is sometimes heard as an answer - "Sorry, no one is
 * available" holds a "no". So the beep decides (Jeel, 2026-10-23):
 *
 * - **A person, or not sure**: the call carries on.
 * - **A person is on the call** - a key was pressed, or someone took the
 *   transfer: whatever Twilio says, it carries on.
 * - **The call has its result**, or is over: nothing to leave.
 * - **A beep heard**: the voicemail message - even after an "answer", which
 *   was the greeting talking. It stops a transfer still ringing, or a hold.
 * - **A machine, no beep heard**: the message only if the lead has answered
 *   nothing; after an answer, it carries on. A fax is hung up on, likewise.
 */
export function onVerdict(verdict: MachineVerdict, call: VerdictCall): VerdictAction {
  if (verdict === 'person' || call.ended || call.agentTook || call.keyPressed) return 'carry_on';
  if (verdict === 'beep') return 'voicemail';
  if (call.answered) return 'carry_on';
  return verdict === 'fax' ? 'hang_up' : 'voicemail';
}

/**
 * The voicemail message as said: `{callback_number}` - our number, E.164 -
 * read out as `spokenNumber` reads it.
 */
export function voicemailLine(lines: Pick<CallLines, 'voicemailBody'>, callbackNumber: string): string {
  return lines.voicemailBody.split('{callback_number}').join(spokenNumber(callbackNumber));
}

/**
 * Seri's next-day voicemail as written for the person (F28), before the number is
 * filled in (`voicemailLine`): `{first_name}` - "Hi Ana," or, with none, "Hi," -
 * and `{called_day}`, "yesterday" or "on Friday" (`dayWords`). `firstName` as it may
 * be said, already made fit (`cleanFirstName`).
 */
export function callBackVoicemailBody(body: string, person: { firstName: string | null; calledDay: string }): string {
  const named = person.firstName ? body.split('{first_name}').join(person.firstName) : body.split(' {first_name}').join('').split('{first_name}').join('');
  return named.split('{called_day}').join(person.calledDay);
}

/**
 * A phone number written to be read out digit by digit, in its groups:
 * "+14804708259" -> "4 8 0, 4 7 0, 8 2 5 9". A number that is not a US one is
 * read digit by digit, whole. The voicemail message uses it, and Seri's
 * answers (ai/instructions.ts).
 */
export function spokenNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  const spaced = (part: string) => part.split('').join(' ');
  return national.length === 10
    ? [national.slice(0, 3), national.slice(3, 6), national.slice(6)].map(spaced).join(', ')
    : spaced(national);
}
