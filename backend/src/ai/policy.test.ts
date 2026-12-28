/**
 * What Seri does next (A27) - every path of the playbook, and every
 * structural failure of A21's real calls 86-112, decided the same way every
 * time.
 */
import { DEFAULT_CALL_HOURS } from '../core/auto-dial';
import { pack, type Knowledge } from './knowledge';
import type { WhoIsThere } from './instructions';
import {
  afterRefusal,
  asks,
  decide,
  isWholeNumber,
  markOpening,
  markSaid,
  REAL_PERSON,
  resolveTime,
  startCallBack,
  startIntake,
  startState,
  UNCOVERED,
  wrapUpDue,
  type Act,
  type CallState,
  type Move,
  type PolicyContext,
  dateAhead,
  withNumberHolds,
} from './policy';

const knowledge = pack('antibiotics');
/** Wednesday 2026-11-11, noon in Arizona - the answer test set's "now". */
const WEDNESDAY_NOON = new Date('2026-11-11T19:00:00Z');
/** Friday 2026-11-13, 4:39 PM in Arizona - call 93. */
const FRIDAY_AFTERNOON = new Date('2026-11-13T23:39:00Z');

const context = (who: WhoIsThere = 'free', now = WEDNESDAY_NOON, leadZone = 'America/Phoenix'): PolicyContext => ({
  who,
  now,
  hours: DEFAULT_CALL_HOURS,
  leadZone,
  knowledge,
});

const yes: Act = { act: 'agrees' };
const no: Act = { act: 'declines' };
const asking = (topic: string): Act => ({ act: 'asks', topic });

/** One turn: the lead's acts, her moves - all of them said. */
function turn(state: CallState, acts: Act[], ctx = context()): { state: CallState; moves: Move[] } {
  const decision = decide(state, acts, ctx);
  return { state: markSaid(decision.state, decision.moves), moves: decision.moves };
}

/** A call that has had its opening: the lead said "yes" to the greeting. */
function opened(ctx = context()): CallState {
  return turn(startState(), [{ act: 'confirm_identity' }], ctx).state;
}

const names = (moves: Move[]) =>
  moves.map((m) => {
    if (m.move === 'offer') return `offer:${m.kind}`;
    if (m.move === 'answer') return `answer:${m.id}${m.again ? ':again' : ''}`;
    if (m.move === 'end') return `end:${m.handoff.action}${'reason' in m.handoff ? `:${m.handoff.reason}` : ''}`;
    if (m.move === 'return_to') return `return_to:${m.open}`;
    if (m.move === 'objection') return `objection:${m.id}`;
    if (m.move === 'specialist') return `specialist${m.again ? ':again' : ''}`;
    return m.move;
  });

describe('the time said back, cut off before the time (review M4)', () => {
  it('a yes says it again - never books a time they did not hear; said again, it is heard', () => {
    const asked = turn(opened(), [{ act: 'wants_callback', time: { day: 'tomorrow', hour: 2, minute: null, ampm: null } }]).state;
    const unheard: CallState = { ...asked, callback: { ...asked.callback, unheard: true } };
    const again = turn(unheard, [{ act: 'agrees' }]);
    expect(names(again.moves)).toEqual(['confirm_time']);
    expect(again.moves[0]).toMatchObject({ at: asked.callback.proposed });
    expect(again.state.callback.unheard).toBeUndefined();
    expect(names(turn(again.state, [{ act: 'agrees' }]).moves)).toEqual(['end:book_callback:Asked for a call back.']);
  });

  it('a no to it: the time is dropped, and asked for afresh', () => {
    const asked = turn(opened(), [{ act: 'wants_callback', time: { day: 'tomorrow', hour: 2, minute: null, ampm: null } }]).state;
    const no = turn({ ...asked, callback: { ...asked.callback, unheard: true } }, [{ act: 'declines' }]);
    expect(names(no.moves)).toEqual(['ask_time']);
    expect(no.state.callback).toEqual({ day: null, proposed: null });
  });
});

describe('"I\'m busy" to the greeting (review M5)', () => {
  it('a call back asked for - never the whole opening to someone who has no time', () => {
    const { moves } = turn(startState(), [{ act: 'confirm_identity' }, { act: 'objection', id: 'busy' }]);
    expect(names(moves)).toEqual(['ask_time']);
  });
});

describe('the opening - once, at the start', () => {
  it.each<[string, Act[]]>([
    ['"Yes."', [{ act: 'confirm_identity' }]],
    ['"Yes" as a yes to the greeting', [yes]],
    ['"Hello?" - they did not hear it', [{ act: 'checking_line' }]],
    ['"Who is this?"', [asking('who_we_are')]],
    ['"What is this about?"', [asking('why_calling')]],
    ['"Okay."', [{ act: 'backchannel' }]],
  ])('%s → who she is, the offer, and whether they are interested', (_, acts) => {
    expect(names(turn(startState(), acts).moves)).toEqual(['opening']);
  });

  it('a question the opening does not answer is answered first, then the opening', () => {
    expect(names(turn(startState(), [asking('how_got_number')]).moves)).toEqual(['answer:how_got_number', 'opening']);
  });

  it('is never said again (call 112: "Hello. Hello." two and a half minutes in) - she is here, and asks her question again', () => {
    let state = opened();
    state = turn(state, [asking('shipping')]).state;
    const { moves } = turn(state, [{ act: 'checking_line' }]);
    expect(names(moves)).toEqual(['still_here', 'return_to:interest']);
    expect(moves.some((m) => m.move === 'opening')).toBe(false);
  });

  it('"Yes" to the greeting is not interest in the offer (call 91)', () => {
    const state = opened(context('nobody'));
    expect(state.interest).toBe('unknown');
    expect(state.open).toBe('interest');
  });

  it('asking for a person straight away is answered as asked', () => {
    expect(names(turn(startState(), [{ act: 'wants_person' }]).moves)).toEqual(['end:transfer_to_agent']);
  });
});

describe('the wrong person - only said plainly, and only before they said it is them', () => {
  it('"No" to "Is this John?" ends the call', () => {
    expect(names(turn(startState(), [no]).moves)).toEqual(['end:end_call:wrong_person']);
  });

  it('"Wrong number" before they said it is them ends the call', () => {
    expect(names(turn(startState(), [{ act: 'wrong_person' }]).moves)).toEqual(['end:end_call:wrong_person']);
  });

  it('after they said it is them, a line like that was misheard (call 109, "Is this is Kim.") - asked again, never ended', () => {
    const { moves } = turn(opened(), [{ act: 'wrong_person' }]);
    expect(names(moves)).toEqual(['ask_repeat']);
  });
});

describe('a yes', () => {
  it('with someone free: an offer to connect, then a yes to it puts them through', () => {
    const first = turn(opened(), [{ act: 'interested' }]);
    expect(names(first.moves)).toEqual(['offer:connect']);
    const { moves } = turn(first.state, [yes]);
    expect(names(moves)).toEqual(['end:transfer_to_agent']);
  });

  it('with someone coming: put through all the same - the hold line waits for them', () => {
    const ctx = context('coming');
    const { state } = turn(opened(ctx), [{ act: 'interested' }], ctx);
    expect(names(turn(state, [yes], ctx).moves)).toEqual(['end:transfer_to_agent']);
  });

  it('with nobody: busy, said plainly, and when would suit - never "connect you now" (calls 92, 93)', () => {
    const ctx = context('nobody');
    const { state, moves } = turn(opened(ctx), [{ act: 'interested' }], ctx);
    expect(names(moves)).toEqual(['busy', 'ask_time']);
    // Busy is said once.
    const again = turn(state, [{ act: 'wants_person' }], ctx);
    expect(names(again.moves)).toEqual(['ask_time']);
  });

  it('the person turned down, interest shown: a call back instead, not a goodbye', () => {
    const { state } = turn(opened(), [{ act: 'interested' }]);
    expect(names(turn(state, [no]).moves)).toEqual(['offer:callback']);
  });

  it('a yes to an offer to connect after nobody came free: busy, and when would suit', () => {
    const { state } = turn(opened(), [{ act: 'interested' }]);
    expect(names(turn(state, [yes], context('nobody')).moves)).toEqual(['busy', 'ask_time']);
  });
});

describe('a no', () => {
  it('the first: why, asked alone - nothing offered with it (call 99)', () => {
    expect(names(turn(opened(), [{ act: 'not_interested', reason: null }]).moves)).toEqual(['ask_why']);
  });

  it('another no to the why is the second: the call ends, nothing more offered (call 99)', () => {
    const { state } = turn(opened(), [{ act: 'not_interested', reason: null }]);
    expect(names(turn(state, [{ act: 'not_interested', reason: 'closed' }]).moves)).toEqual(['end:end_call:not_interested']);
  });

  it('the timing, after the why: one offer, a call back; a no to it ends the call', () => {
    const why = turn(opened(), [no]).state;
    const { state, moves } = turn(why, [{ act: 'not_interested', reason: 'timing' }]);
    expect(names(moves)).toEqual(['offer:callback']);
    expect(names(turn(state, [no]).moves)).toEqual(['end:end_call:not_interested']);
  });

  it('"Not right now." - the timing: a call back offered, and nothing about who is busy (call 103)', () => {
    const ctx = context('nobody');
    const { moves } = turn(opened(ctx), [{ act: 'not_now' }], ctx);
    expect(names(moves)).toEqual(['offer:callback']);
    expect(moves.some((m) => m.move === 'busy')).toBe(false);
  });

  it('"I don\'t need antibiotics": the other products, once; a no to them ends the call (call 101)', () => {
    const offered = turn(opened(), [{ act: 'objection', id: 'dont_need_antibiotics' }]);
    expect(names(offered.moves)).toEqual(['offer:products']);
    expect(names(turn(offered.state, [no]).moves)).toEqual(['end:end_call:not_interested']);
  });

  it('a yes to the other products is interest', () => {
    const { state } = turn(opened(), [{ act: 'objection', id: 'dont_need_antibiotics' }]);
    const after = turn(state, [yes]);
    expect(after.state.interest).toBe('yes');
    expect(names(after.moves)).toEqual(['offer:connect']);
  });
});

describe('"okay" is never a yes (call 99)', () => {
  it('said to her question: the question again, briefly - interest still unknown', () => {
    const { state, moves } = turn(opened(), [{ act: 'backchannel' }]);
    expect(names(moves)).toEqual(['return_to:interest']);
    expect(state.interest).toBe('unknown');
  });

  it('twice in a row: she does not ask it a third time - she listens', () => {
    const { state } = turn(opened(), [{ act: 'backchannel' }]);
    expect(turn(state, [{ act: 'backchannel' }]).moves).toEqual([]);
  });
});

describe('questions', () => {
  it('an approved answer is said word for word, then the offer it leads to - a person with someone free', () => {
    const { moves } = turn(opened(), [asking('price')]);
    expect(moves[0]).toEqual({ move: 'answer', id: 'price', text: 'Prices depend on the medication and quantity.', again: false });
    expect(names(moves)).toEqual(['answer:price', 'return_to:interest']);
  });

  it('with her question answered, the answer\'s own offer follows - and with nobody free, never a person (calls 111, 112)', () => {
    const ctx = context('nobody');
    const { state } = turn(opened(ctx), [{ act: 'not_now' }], ctx);
    // The call back declined is not offered again, nor a person with nobody there; the price asked with the no is
    // answered and the call goes on - a no said with a question is not a clear one (call 137) - and "no" to "anything else?" ends it.
    const declined = turn(state, [{ act: 'declines' }, asking('price')], ctx);
    expect(names(declined.moves)).toEqual(['answer:price', 'anything_else']);
    expect(names(turn(declined.state, [no], ctx).moves)).toEqual(['end:end_call:other']);
    const answered = turn(turn(opened(ctx), [{ act: 'backchannel' }], ctx).state, [asking('price')], ctx);
    expect(names(answered.moves)).toEqual(['answer:price', 'offer:callback']);
  });

  it('asked again: briefly, in her words - not the same sentence twice', () => {
    let { state } = turn(opened(), [asking('shipping')]);
    const { moves } = turn(state, [asking('shipping')]);
    expect(names(moves)[0]).toBe('answer:shipping:again');
    state = markSaid(state, moves);
    expect(state.answered.shipping).toBe(2);
  });

  it('a question no answer covers: our specialists can tell them - asked again, the same in new words, never "I can\'t provide that" (call 111)', () => {
    const ctx = context('nobody');
    let { state, moves } = turn(opened(ctx), [asking(UNCOVERED)], ctx);
    expect(names(moves)).toEqual(['specialist', 'return_to:interest']);
    ({ state, moves } = turn(state, [asking(UNCOVERED)], ctx));
    expect(names(moves)).toEqual(['specialist:again', 'offer:callback']);
    expect(moves.some((m) => m.move === 'offer' && m.kind === 'connect')).toBe(false);
    expect(state.wantsSpecialist).toBe(true);
  });

  it('a person is offered once: a question after it is answered, the offer not made again (call 90)', () => {
    let { state, moves } = turn(opened(), [{ act: 'backchannel' }]);
    ({ state, moves } = turn(state, [asking(UNCOVERED)]));
    expect(names(moves)).toEqual(['specialist', 'offer:connect']);
    ({ state, moves } = turn(state, [asking('price')]));
    expect(names(moves)).toEqual(['answer:price', 'return_to:offer_connect']);
    ({ moves } = turn(state, [asking('shipping')]));
    expect(names(moves)).toEqual(['answer:shipping', 'anything_else']);
    expect(moves.some((m) => m.move === 'offer')).toBe(false);
  });

  it('her open question is come back to once every few side questions, not after every other one (calls 94, 135)', () => {
    let state = opened();
    const said: string[][] = [];
    for (const topic of ['price', 'shipping', 'ship_where', 'scam', 'need_prescription', 'how_it_works', 'payment']) {
      const t = turn(state, [asking(topic)]);
      state = t.state;
      said.push(names(t.moves).slice(1));
    }
    // Call 135's seven questions: her question twice, not four times; "anything else?" never two replies running.
    expect(said).toEqual([['return_to:interest'], ['anything_else'], [], ['anything_else'], ['return_to:interest'], ['anything_else'], []]);
  });

  it('two questions at once: both answered, then one question', () => {
    const { moves } = turn(opened(), [asking('price'), asking('states')]);
    expect(names(moves)).toEqual(['answer:price', 'answer:states', 'return_to:interest']);
  });

  it('"Are you a real person?" - her virtual assistant answer, then a person offered', () => {
    let { state } = turn(opened(), [{ act: 'backchannel' }]);
    const { moves } = turn(state, [asking(REAL_PERSON)]);
    expect(names(moves)).toEqual(['virtual', 'offer:connect']);
    state = markSaid(state, moves);
  });

  it('"Anything else?" - "No": with interest shown, a person; with none shown, the offer again; after a no, goodbye', () => {
    const asked = (ctx = context()) => {
      let state = opened(ctx);
      state = { ...state, open: 'anything_else', askedAnythingElse: true };
      return state;
    };
    expect(names(turn({ ...asked(), interest: 'yes' }, [no]).moves)).toEqual(['offer:connect']);
    expect(names(turn(asked(), [no]).moves)).toEqual(['return_to:interest']);
    expect(names(turn({ ...asked(), interest: 'no', offers: { ...asked().offers, connect: { made: 1, answer: 'no' } } }, [no]).moves)).toEqual([
      'end:end_call:other',
    ]);
  });
});

describe('objections', () => {
  it('the client\'s own answers are said word for word - the scam answer, the pharmacy, how we got their number', () => {
    expect(names(turn(opened(), [{ act: 'objection', id: 'scam' }]).moves)).toEqual(['answer:scam', 'return_to:interest']);
    expect(names(turn(opened(), [{ act: 'objection', id: 'too_expensive' }]).moves)[0]).toBe('answer:cheaper_pharmacy');
    expect(names(turn(opened(), [{ act: 'objection', id: 'never_signed_up' }]).moves)[0]).toBe('answer:how_got_number');
  });

  it('"I already have a doctor" - worded from its approach', () => {
    expect(names(turn(opened(), [{ act: 'objection', id: 'have_doctor' }]).moves)).toEqual(['objection:have_doctor', 'return_to:interest']);
  });

  it('the approach comes from the playbook file, so changing the file changes what she is told (review Q1)', () => {
    const [move] = turn(opened(), [{ act: 'objection', id: 'have_doctor' }]).moves;
    expect(move).toEqual({ move: 'objection', id: 'have_doctor', approach: knowledge.playbook.objections.find((o) => o.id === 'have_doctor')?.approach });
    // The words speak was given in code until 2026-11-23, unchanged.
    expect(move).toMatchObject({
      approach: "They already have a doctor: say that's great, and that a lot of our customers use us alongside their doctor, because it's quick and ships to their home.",
    });
  });

  it('every objection is handled: an approved answer the files hold, worded from the playbook, or routed', () => {
    for (const { id } of knowledge.playbook.objections) {
      const moves = turn(opened(), [{ act: 'objection', id }]).moves;
      expect([id, moves.length > 0]).toEqual([id, true]);
    }
  });

  it('"I\'m busy" - when would suit; "I need to think about it" - the link', () => {
    expect(names(turn(opened(), [{ act: 'objection', id: 'busy' }]).moves)).toEqual(['ask_time']);
    expect(names(turn(opened(), [{ act: 'objection', id: 'think_about_it' }]).moves)).toEqual(['offer:link']);
  });

  it('"Not interested" said as the objection is a no', () => {
    expect(names(turn(opened(), [{ act: 'objection', id: 'not_interested' }]).moves)).toEqual(['ask_why']);
  });
});

describe('a call back - the time worked out by code, said back, booked only after a yes', () => {
  const lead = (now = WEDNESDAY_NOON) => context('nobody', now);

  it('a lead whose area code tells nothing: said back and booked as Arizona time, never "your time" (review H11)', () => {
    const ctx = { ...lead(), leadZoneKnown: false };
    const { moves } = turn(opened(ctx), [{ act: 'wants_callback', time: { day: 'tomorrow', hour: 2, minute: null, ampm: 'pm' } }], ctx);
    expect(moves).toEqual([expect.objectContaining({ move: 'confirm_time', zone: 'America/Phoenix', spoken: 'tomorrow at 2 PM Arizona time' })]);
  });

  it('"Call me tomorrow" - what time tomorrow; "two" - said back; "yes" - booked for that time', () => {
    const ctx = lead();
    let { state, moves } = turn(opened(ctx), [{ act: 'wants_callback', time: { day: 'tomorrow', hour: null, minute: null, ampm: null } }], ctx);
    expect(moves).toEqual([{ move: 'ask_time', day: 'tomorrow' }]);
    ({ state, moves } = turn(state, [{ act: 'wants_callback', time: { day: null, hour: 2, minute: null, ampm: null } }], ctx));
    expect(moves).toEqual([
      {
        move: 'confirm_time',
        at: '2026-11-12T21:00:00.000Z',
        zone: 'America/Phoenix',
        spoken: 'tomorrow at 2 PM your time',
        instead: null,
        asked: null,
      },
    ]);
    ({ moves } = turn(state, [yes], ctx));
    expect(moves).toEqual([
      {
        move: 'end',
        handoff: { action: 'book_callback', at: '2026-11-12T21:00:00.000Z', timeZone: 'America/Phoenix', reason: 'Asked for a call back.' },
      },
    ]);
  });

  it('"How about Sunday?" - a day the team does not work: refused at once, and what time on Monday asked; "noon" - Monday at 12 said back (call 122)', () => {
    const ctx = lead();
    const day = (d: string | null, hour: number | null = null) => ({ act: 'wants_callback' as const, time: { day: d, hour, minute: null, ampm: null } });
    let { state, moves } = turn(opened(ctx), [day('sunday')], ctx);
    expect(moves).toEqual([{ move: 'ask_time', day: 'monday', instead: { asked: 'Sunday', why: 'closed_day' } }]);
    ({ state, moves } = turn(state, [day(null, 12)], ctx));
    expect(moves).toMatchObject([{ move: 'confirm_time', at: '2026-11-16T19:00:00.000Z', spoken: 'Monday at 12 PM your time', instead: null }]);
  });

  it('"later today" after the hours are over: refused - what time tomorrow; a working day with time left is asked as before', () => {
    const evening = lead(new Date('2026-11-12T01:00:00Z')); // Wednesday 6 PM in Arizona
    const today = { act: 'wants_callback' as const, time: { day: 'today', hour: null, minute: null, ampm: null } };
    expect(turn(opened(evening), [today], evening).moves).toEqual([{ move: 'ask_time', day: 'tomorrow', instead: { asked: 'today', why: 'none_left' } }]);
    const noon = lead();
    expect(turn(opened(noon), [today], noon).moves).toEqual([{ move: 'ask_time', day: 'today' }]);
  });

  it('Saturday asked on a Friday evening: Monday is next - a day word the next time said is read against', () => {
    const friday = lead(new Date('2026-11-14T01:00:00Z')); // Friday 6 PM in Arizona
    const saturday = { act: 'wants_callback' as const, time: { day: 'saturday', hour: null, minute: null, ampm: null } };
    const { state, moves } = turn(opened(friday), [saturday], friday);
    // Asked on a Friday, Saturday is "tomorrow" - as she would say it.
    expect(moves).toEqual([{ move: 'ask_time', day: 'monday', instead: { asked: 'tomorrow', why: 'closed_day' } }]);
    expect(state.callback.day).toBe('monday');
  });

  it('never booked without being said back first (call 92): a time given goes to "So that\'s...?"', () => {
    const ctx = lead();
    const { moves } = turn(opened(ctx), [{ act: 'wants_callback', time: { day: 'tomorrow', hour: 12, minute: null, ampm: 'pm' } }], ctx);
    expect(names(moves)).toEqual(['confirm_time']);
    expect(moves.some((m) => m.move === 'end')).toBe(false);
  });

  it('"Tomorrow at two" on a Friday - a Saturday: the nearest time that can be booked, Monday at 2, offered instead (call 93)', () => {
    const ctx = lead(FRIDAY_AFTERNOON);
    const { moves } = turn(opened(ctx), [{ act: 'wants_callback', time: { day: 'tomorrow', hour: 2, minute: null, ampm: 'pm' } }], ctx);
    expect(moves[0]).toMatchObject({ move: 'confirm_time', instead: 'outside_hours', spoken: 'Monday at 2 PM your time', asked: 'tomorrow at 2 PM your time' });
  });

  it('8 PM - outside the hours: the next opening offered instead', () => {
    const ctx = lead();
    const { moves } = turn(opened(ctx), [{ act: 'wants_callback', time: { day: null, hour: 8, minute: null, ampm: 'pm' } }], ctx);
    expect(moves[0]).toMatchObject({ move: 'confirm_time', instead: 'outside_hours', spoken: 'tomorrow at 11 AM your time' });
  });

  it('a yes to the time said back read as asking for the call back again: booked all the same', () => {
    const ctx = lead();
    const { state } = turn(opened(ctx), [{ act: 'wants_callback', time: { day: 'tomorrow', hour: 3, minute: null, ampm: 'pm' } }], ctx);
    expect(turn(state, [{ act: 'wants_callback', time: null }], ctx).moves).toMatchObject([{ move: 'end', handoff: { action: 'book_callback', at: '2026-11-12T22:00:00.000Z' } }]);
  });

  it('"When would suit?" - "I don\'t want to talk": a no to the call back - with a no before it, the call ends (call 127)', () => {
    const offered = turn(opened(), [{ act: 'not_now' }]).state;
    const asked = turn(offered, [yes]);
    expect(names(asked.moves)).toEqual(['ask_time']);
    expect(names(turn(asked.state, [no]).moves)).toEqual(['end:end_call:not_interested']);
  });

  it('"When would suit?" - "No" with interest shown and nobody free: the link instead, once', () => {
    const ctx = context('nobody');
    const asked = turn(opened(ctx), [{ act: 'interested' }], ctx);
    expect(names(asked.moves)).toEqual(['busy', 'ask_time']);
    const { state, moves } = turn(asked.state, [no], ctx);
    expect(names(moves)).toEqual(['offer:link']);
    expect(names(turn(state, [no], ctx).moves)).toEqual(['end:end_call:not_interested']);
  });

  it('a no to the time said back: when would suit, asked again', () => {
    const ctx = lead();
    const { state } = turn(opened(ctx), [{ act: 'wants_callback', time: { day: 'tomorrow', hour: 3, minute: null, ampm: 'pm' } }], ctx);
    const after = turn(state, [no], ctx);
    expect(names(after.moves)).toEqual(['ask_time']);
    expect(after.state.callback.proposed).toBeNull();
  });

  it('in the lead\'s own zone: 2 PM New York time is 12 PM in Arizona', () => {
    const ctx = context('nobody', WEDNESDAY_NOON, 'America/New_York');
    const { moves } = turn(opened(ctx), [{ act: 'wants_callback', time: { day: 'tomorrow', hour: 2, minute: null, ampm: 'pm' } }], ctx);
    expect(moves[0]).toMatchObject({ move: 'confirm_time', at: '2026-11-12T19:00:00.000Z', zone: 'America/New_York', instead: null });
  });

  it('a question about their health: the approved answer, then a person offered first - with nobody there, a call back (call 130)', () => {
    for (const topic of ['medical_question', 'which_medication']) {
      expect(names(turn(opened(), [asking(topic)]).moves)).toEqual([`answer:${topic}`, 'offer:connect']);
      const ctx = context('nobody');
      expect(names(turn(opened(ctx), [asking(topic)], ctx).moves)).toEqual([`answer:${topic}`, 'offer:callback']);
    }
    // A yes to it is a yes to the person - put through.
    const { state } = turn(opened(), [asking('medical_question')]);
    expect(names(turn(state, [yes]).moves)).toEqual(['end:transfer_to_agent']);
  });

  it('the reason booked with it comes from the record: a specialist\'s question', () => {
    const ctx = lead();
    let state = turn(opened(ctx), [asking('medical_question')], ctx).state;
    state = turn(state, [{ act: 'wants_callback', time: { day: 'tomorrow', hour: 3, minute: null, ampm: 'pm' } }], ctx).state;
    const { moves } = turn(state, [yes], ctx);
    expect(moves[0]).toMatchObject({ move: 'end', handoff: { action: 'book_callback', reason: 'Has a question for a specialist.' } });
  });
});

describe('the link', () => {
  it('asked for: sent, the call ends', () => {
    expect(names(turn(opened(), [{ act: 'wants_link' }]).moves)).toEqual(['end:send_link']);
  });

  it('a yes to her offer of it: sent', () => {
    const { state } = turn(opened(), [{ act: 'objection', id: 'think_about_it' }]);
    expect(names(turn(state, [yes]).moves)).toEqual(['end:send_link']);
  });

  it('"I want to look myself" after the why - read as not now as well: the link, not a call back; a yes sends it (call 127)', () => {
    const why = turn(opened(), [no]).state;
    const { state, moves } = turn(why, [{ act: 'not_now' }, { act: 'objection', id: 'think_about_it' }]);
    expect(names(moves)).toEqual(['offer:link']);
    expect(names(turn(state, [yes]).moves)).toEqual(['end:send_link']);
  });

  it('offering it is not sending it: no action until they say yes (call 89)', () => {
    const { moves } = turn(opened(), [{ act: 'objection', id: 'think_about_it' }]);
    expect(moves.some((m) => m.move === 'end')).toBe(false);
  });
});

describe('a confused lead (calls 136, 137)', () => {
  it('"Can you repeat your answer?", "I don\'t understand": what she said, again, more simply', () => {
    const { state } = turn(opened(), [asking('products_overview')]);
    expect(names(turn(state, [{ act: 'repeat' }]).moves)).toEqual(['say_again']);
  });

  it('a question beside it is answered - that is what they want to hear', () => {
    const { state } = turn(opened(), [asking('products_overview')]);
    expect(names(turn(state, [{ act: 'repeat' }, asking('antibiotics')]).moves)).toEqual(['answer:antibiotics', 'anything_else']);
  });

  it('six questions at once: two answered, then which next - the rest never answered unasked (call 136)', () => {
    const acts = ['who_we_are', 'products_overview', 'shipping', 'antibiotics'].map(asking);
    const { state, moves } = turn(opened(), acts);
    expect(names(moves)).toEqual(['answer:who_we_are', 'answer:products_overview', 'which_next']);
    expect(state.open).toBe('anything_else');
  });

  it('a no said with a question is not a clear no: the question answered, the call goes on (call 137)', () => {
    const ctx = context('nobody');
    // Interest shown, nobody free: a call back, turned down - the link instead; then "No. First... do you ship outside the USA?"
    let state = turn(opened(ctx), [{ act: 'interested' }], ctx).state;
    state = turn(state, [no], ctx).state;
    const { state: after, moves } = turn(state, [no, asking('ship_where')], ctx);
    expect(names(moves)).toEqual(['answer:ship_where', 'anything_else']);
    // The no is on the record: one more ends the call.
    expect(names(turn(after, [{ act: 'not_interested', reason: 'closed' }], ctx).moves)).toEqual(['end:end_call:not_interested']);
  });
});

describe('misheard lines', () => {
  it('once: asked to say it again; twice: a simpler choice, the link; three times: goodbye', () => {
    let { state, moves } = turn(opened(), [{ act: 'unclear' }]);
    expect(names(moves)).toEqual(['ask_repeat']);
    ({ state, moves } = turn(state, [{ act: 'unclear' }]));
    expect(names(moves)).toEqual(['offer:link']);
    ({ moves } = turn(state, [{ act: 'unclear' }]));
    expect(names(moves)).toEqual(['end:end_call:other']);
  });

  it('a line understood puts it right', () => {
    let { state } = turn(opened(), [{ act: 'unclear' }]);
    state = turn(state, [asking('shipping')]).state;
    expect(state.misheard).toBe(0);
  });
});

describe('first, whatever else was said', () => {
  it('a stop: opted out, at once', () => {
    expect(names(turn(opened(), [asking('price'), { act: 'stop' }]).moves)).toEqual(['end:opt_out']);
  });

  it('an emergency: the emergency answer, then the end', () => {
    expect(names(turn(opened(), [{ act: 'emergency' }]).moves)).toEqual(['answer:emergency', 'end:end_call:emergency']);
  });

  it('a voicemail greeting: she says nothing, and listens on - the beep decides (A18, A23)', () => {
    expect(turn(opened(), [{ act: 'machine' }]).moves).toEqual([]);
  });
});

describe('the three minutes', () => {
  it('the closing offer with her next reply - a person with someone free, a call back with nobody; then an ending', () => {
    let state = wrapUpDue(turn(opened(), [{ act: 'backchannel' }]).state);
    let moves: Move[];
    ({ state, moves } = turn(state, [asking('shipping')]));
    expect(names(moves)).toEqual(['answer:shipping', 'offer:connect']);
    expect(state.wrapUp).toBe('offered');
    ({ moves } = turn(state, [{ act: 'other' }]));
    expect(names(moves)).toEqual(['end:end_call:other']);

    const nobody = context('nobody');
    const due = wrapUpDue(turn(opened(nobody), [{ act: 'backchannel' }], nobody).state);
    expect(names(turn(due, [{ act: 'other' }], nobody).moves)).toEqual(['offer:callback']);
  });
});

describe('the shape of a reply', () => {
  it('at most one question, and last; an ending asks nothing', () => {
    for (const acts of [[asking('price'), asking('shipping'), asking('states')], [{ act: 'emergency' } as Act], [{ act: 'interested' } as Act]]) {
      const { moves } = turn(opened(), acts);
      expect(moves.filter(asks).length).toBeLessThanOrEqual(1);
      const question = moves.findIndex(asks);
      if (question >= 0) expect(question).toBe(moves.length - 1);
      if (moves.some((m) => m.move === 'end')) expect(moves.some(asks)).toBe(false);
    }
  });
});

describe('what she said', () => {
  it('talked over: only the moves the lead heard count - an offer cut off was never made', () => {
    const decision = decide(opened(), [asking(UNCOVERED)], context());
    expect(names(decision.moves)).toEqual(['specialist', 'return_to:interest']);
    const heard = markSaid(decision.state, decision.moves.slice(0, 1));
    expect(heard.specialist).toBe(1);
    expect(heard.returned).toBe(false);
  });

  it('how her last two replies began, kept for the next', () => {
    let state = markOpening(startState(), 'Totally fair, John.');
    state = markOpening(state, 'Great - I can help.');
    state = markOpening(state, 'Sure thing.');
    expect(state.openings).toEqual(['Great -', 'Sure thing']);
  });
});

describe('resolveTime - a time said on the lead\'s clock', () => {
  const zone = 'America/Phoenix';
  it.each<[string, Parameters<typeof resolveTime>[0], string]>([
    ['"two" - the afternoon', { day: 'tomorrow', hour: 2, minute: null, ampm: null }, '2026-11-12T21:00:00.000Z'],
    ['"nine" - the morning', { day: 'tomorrow', hour: 9, minute: null, ampm: null }, '2026-11-12T16:00:00.000Z'],
    ['"twelve" - noon', { day: 'tomorrow', hour: 12, minute: null, ampm: null }, '2026-11-12T19:00:00.000Z'],
    ['"3:30 PM today"', { day: 'today', hour: 3, minute: 30, ampm: 'pm' }, '2026-11-11T22:30:00.000Z'],
    ['"Monday at 11"', { day: 'monday', hour: 11, minute: null, ampm: 'am' }, '2026-11-16T18:00:00.000Z'],
    ['"Wednesday at 3" on a Wednesday at noon - today', { day: 'wednesday', hour: 3, minute: null, ampm: 'pm' }, '2026-11-11T22:00:00.000Z'],
    ['"Wednesday at 10 AM" on a Wednesday at noon - next week', { day: 'wednesday', hour: 10, minute: null, ampm: 'am' }, '2026-11-18T17:00:00.000Z'],
    ['no day, a time still ahead - today', { day: null, hour: 4, minute: null, ampm: 'pm' }, '2026-11-11T23:00:00.000Z'],
    ['no day, a time gone - tomorrow', { day: null, hour: 10, minute: null, ampm: 'am' }, '2026-11-12T17:00:00.000Z'],
    ['a date', { day: '2026-11-19', hour: 1, minute: null, ampm: 'pm' }, '2026-11-19T20:00:00.000Z'],
  ])('%s', (_, said, iso) => {
    expect(resolveTime(said, zone, WEDNESDAY_NOON)?.toISOString()).toBe(iso);
  });

  it('a date before today is the next to come (F33): "January tenth" said in December is next January\'s', () => {
    const lateDecember = new Date('2026-12-27T19:00:00Z');
    expect(resolveTime({ day: '2026-01-10', hour: 10, minute: null, ampm: 'am' }, zone, lateDecember)?.toISOString()).toBe('2027-01-10T17:00:00.000Z');
    expect(dateAhead('2026-01-10', '2026-12-27')).toBe('2027-01-10');
    // Last year's, as a model might write it: this year's when still ahead.
    expect(dateAhead('2025-12-30', '2026-12-27')).toBe('2026-12-30');
    expect(dateAhead('2026-12-27', '2026-12-27')).toBe('2026-12-27');
    expect(dateAhead('2027-03-01', '2026-12-27')).toBe('2027-03-01');
  });

  it('a day alone before today (F33): the next one to come is the day checked - not "no time left" on last year\'s', () => {
    const lateDecember = new Date('2026-12-27T19:00:00Z');
    const dayAlone = (day: string) =>
      turn(startIntake({ firstName: 'Ana', email: 'ana@example.com' }, true), [{ act: 'wants_callback', time: { day, hour: null, minute: null, ampm: null } }], {
        ...context('nobody'),
        now: lateDecember,
      }).moves.find((m) => m.move === 'ask_time');
    // January 5th: a Tuesday next year - its time asked, no refusal.
    expect(dayAlone('2026-01-05')).toEqual({ move: 'ask_time', day: '2026-01-05' });
    // January 2nd: last year a Friday, next year a Saturday - refused as a closed day, so next year's was the one checked.
    expect(dayAlone('2026-01-02')).toEqual({ move: 'ask_time', day: '2027-01-04', instead: { asked: 'Saturday', why: 'closed_day' } });
  });

  it('nothing it can read: null', () => {
    expect(resolveTime({ day: 'someday', hour: 2, minute: null, ampm: null }, zone, WEDNESDAY_NOON)).toBeNull();
    expect(resolveTime({ day: 'tomorrow', hour: null, minute: null, ampm: null }, zone, WEDNESDAY_NOON)).toBeNull();
    expect(resolveTime({ day: 'tomorrow', hour: 2, minute: 75, ampm: null }, zone, WEDNESDAY_NOON)).toBeNull();
  });
});

describe('the edges', () => {
  it('the closing offer with a person and a call back both turned down: the link', () => {
    const base = opened();
    const state = wrapUpDue({
      ...base,
      offers: { ...base.offers, connect: { made: 1, answer: 'no' }, callback: { made: 1, answer: 'no' } },
      returned: true,
    });
    expect(names(turn(state, [{ act: 'other' }]).moves)).toEqual(['offer:link']);
  });

  it('a no with the why already asked, and no door left open: goodbye', () => {
    const state = { ...opened(), whyAsked: true };
    expect(names(turn(state, [{ act: 'not_interested', reason: null }]).moves)).toEqual(['end:end_call:not_interested']);
  });

  it('a day it cannot read: when would suit, asked again', () => {
    const ctx = context('nobody');
    const { moves, state } = turn(opened(ctx), [{ act: 'wants_callback', time: { day: 'someday', hour: 2, minute: null, ampm: null } }], ctx);
    expect(moves).toEqual([{ move: 'ask_time', day: null }]);
    expect(state.callback.day).toBeNull();
  });

  it('hours that allow no call back at all: the link instead - and with the link turned down, goodbye', () => {
    const ctx = { ...context('nobody'), hours: { ...DEFAULT_CALL_HOURS, days: new Set<never>() } };
    const said = { act: 'wants_callback' as const, time: { day: 'tomorrow', hour: 2, minute: null, ampm: null } };
    expect(names(turn(opened(ctx), [said], ctx).moves)).toEqual(['offer:link']);
    const base = opened(ctx);
    const noLink = { ...base, offers: { ...base.offers, link: { made: 1, answer: 'no' as const } } };
    expect(names(turn(noLink, [said], ctx).moves)).toEqual(['end:end_call:other']);
  });

  it('"I need to think about it" with the link already turned down: answered and carried on, not offered again', () => {
    const base = opened();
    const state = { ...base, offers: { ...base.offers, link: { made: 1, answer: 'no' as const } } };
    const { moves } = turn(state, [{ act: 'objection', id: 'think_about_it' }]);
    expect(moves.some((m) => m.move === 'offer' && m.kind === 'link')).toBe(false);
  });

  it('nothing understood but other words: one question to go on with', () => {
    expect(names(turn(opened(), [{ act: 'other' }]).moves)).toEqual(['return_to:interest']);
  });
});

describe('a no to the product itself is the pack\'s own objection (B39)', () => {
  const other: Knowledge = {
    ...knowledge,
    campaign: { ...knowledge.campaign, productObjection: 'dont_need_it' },
    playbook: {
      ...knowledge.playbook,
      objections: knowledge.playbook.objections.map((o) => (o.id === 'dont_need_antibiotics' ? { ...o, id: 'dont_need_it' } : o)),
    },
  };
  const ctx: PolicyContext = { ...context(), knowledge: other };

  it('its product objection: the other products offered, as antibiotics\' is', () => {
    expect(names(turn(opened(ctx), [{ act: 'objection', id: 'dont_need_it' }], ctx).moves)).toEqual(['offer:products']);
    expect(names(turn(opened(), [{ act: 'objection', id: 'dont_need_antibiotics' }]).moves)).toEqual(['offer:products']);
  });

  it('then a no to those ends the call, as for antibiotics', () => {
    const offered = turn(opened(ctx), [{ act: 'objection', id: 'dont_need_it' }], ctx);
    expect(names(turn(offered.state, [{ act: 'declines' }], ctx).moves)).toEqual(['end:end_call:not_interested']);
  });

  it('antibiotics\' objection is nothing to it', () => {
    expect(names(turn(opened(ctx), [{ act: 'objection', id: 'dont_need_antibiotics' }], ctx).moves)).not.toContain('offer:products');
  });
});

describe('her next-day call (F27)', () => {
  /** What she does, ends named by their action. */
  const did = (moves: Move[]) => moves.map((m) => (m.move === 'end' ? `end:${m.handoff.action}` : m.move === 'offer' ? `offer:${m.kind}` : m.move));
  const tomorrowAt2: Act = { act: 'wants_callback', time: { day: 'tomorrow', hour: 2, minute: null, ampm: 'pm' } };

  it('starts with her question open: shall she connect them - they are theirs, interested', () => {
    const s = startCallBack();
    expect([s.mode, s.open, s.identity, s.interest, s.offers.connect.made]).toEqual(['call_back', 'offer_connect', true, 'yes', 1]);
  });

  it('a yes, someone free: the transfer', () => {
    expect(did(turn(startCallBack(), [yes], context('free')).moves)).toEqual(['end:transfer_to_agent']);
  });

  it('a yes, someone only coming: the transfer too - her own call\'s hold line waits for them', () => {
    expect(did(turn(startCallBack(), [yes], context('coming')).moves)).toEqual(['end:transfer_to_agent']);
  });

  it('a yes, nobody at all: everyone busy, and a time asked', () => {
    expect(did(turn(startCallBack(), [yes], context('nobody')).moves)).toEqual(['busy', 'ask_time']);
  });

  it('a no: a call back offered - a time; then booked, its reason the call back', () => {
    const offered = turn(startCallBack(), [no], context('free'));
    expect(did(offered.moves)).toEqual(['offer:callback']);
    const timed = turn(offered.state, [tomorrowAt2], context('free'));
    expect(did(timed.moves)).toEqual(['confirm_time']);
    const booked = turn(timed.state, [yes], context('free'));
    expect(did(booked.moves)).toEqual(['end:book_callback']);
    expect(booked.moves[0]).toMatchObject({ handoff: { reason: 'Called us; we called back - wants a call back.' } });
  });

  it('a stop: the number blocked', () => {
    expect(did(turn(startCallBack(), [{ act: 'stop' }], context('free')).moves)).toEqual(['end:opt_out']);
  });
});

describe('a call to us - the intake (F12)', () => {
  // A call to us is hers because nobody is free: nobody, unless a test says otherwise.
  const intakeTurn = (state: CallState, acts: Act[], ctx = context('nobody')) => turn(state, acts, ctx);
  /** What she says, with each detail she keeps named `save:<field>`. */
  const said = (moves: Move[]) =>
    moves.map((m) => {
      if (m.move === 'save') return `save:${m.detail.field}${m.detail.confirmed ? ':confirmed' : ''}`;
      if (m.move === 'end') return `end:${m.handoff.action}${'reason' in m.handoff && m.handoff.action !== 'book_callback' ? `:${m.handoff.reason}` : ''}`;
      if (m.move === 'return_to') return `return_to:${m.open}`;
      return m.move;
    });
  const tomorrowAt2: Act = { act: 'wants_callback', time: { day: 'tomorrow', hour: 2, minute: null, ampm: 'pm' } };

  it('a lead we hold a name and an email for: the name checked, then only the time', () => {
    const start = startIntake({ firstName: 'Ana', email: 'ana@example.com' });
    expect(start.open).toBe('intake_name_check');
    const checked = intakeTurn(start, [{ act: 'confirm_identity' }]);
    expect(said(checked.moves)).toEqual(['ask_time']);
    const timed = intakeTurn(checked.state, [tomorrowAt2]);
    expect(said(timed.moves)).toEqual(['confirm_time']);
    const booked = intakeTurn(timed.state, [yes]);
    expect(said(booked.moves)).toEqual(['end:book_callback']);
    expect(booked.moves[0]).toMatchObject({ handoff: { reason: 'Called us; nobody was free - wants a call back.' } });
  });

  it('a call we placed (F31) - a list customer\'s 1, her own call\'s yes nobody took: the reason says they asked for a person on our call', () => {
    const start = startIntake({ firstName: 'Ana', email: 'ana@example.com' }, false, true);
    expect([start.open, start.intake?.ours]).toEqual(['intake_name_check', true]);
    const checked = intakeTurn(start, [{ act: 'confirm_identity' }]);
    const timed = intakeTurn(checked.state, [tomorrowAt2]);
    const booked = intakeTurn(timed.state, [yes]);
    expect(booked.moves[0]).toMatchObject({ handoff: { action: 'book_callback', reason: 'Asked for a person on our call; nobody was free - wants a call back.' } });
    // A call to us keeps its own; and the record of one started before F31 has no `ours`: a call to us's words.
    expect(startIntake({ firstName: 'Ana', email: null }).intake?.ours).toBeUndefined();
  });

  it('a new caller: the name, the email read back and kept, then the time', () => {
    const start = startIntake({ firstName: null, email: null });
    expect(start.open).toBe('intake_name');
    const named = intakeTurn(start, [{ act: 'gives_name', first: 'Ben', last: 'Cole' }]);
    expect(said(named.moves)).toEqual(['save:first_name', 'save:last_name', 'ask_email']);
    // Held from now, so her brief names whom she is speaking with (F42, call 1754).
    expect(named.state.intake?.heldName).toBe('Ben');
    const emailed = intakeTurn(named.state, [{ act: 'gives_email', email: 'ben@example.com' }]);
    expect(said(emailed.moves)).toEqual(['save:email', 'read_back_email']);
    expect(emailed.moves.find((m) => m.move === 'read_back_email')).toMatchObject({ email: 'ben@example.com' });
    const confirmed = intakeTurn(emailed.state, [yes]);
    expect(said(confirmed.moves)).toEqual(['save:email:confirmed', 'ask_time']);
    const timed = intakeTurn(confirmed.state, [tomorrowAt2]);
    const booked = intakeTurn(timed.state, [yes]);
    expect(said(booked.moves)).toEqual(['end:book_callback']);
  });

  it('an email read back and denied: asked again', () => {
    const named = intakeTurn(startIntake({ firstName: null, email: null }), [{ act: 'gives_name', first: 'Ben', last: null }]).state;
    const emailed = intakeTurn(named, [{ act: 'gives_email', email: 'ben@exmaple.com' }]).state;
    expect(said(intakeTurn(emailed, [no]).moves)).toEqual(['ask_email']);
  });

  it('"I\'d rather not" give an email: on to the time', () => {
    const named = intakeTurn(startIntake({ firstName: null, email: null }), [{ act: 'gives_name', first: 'Ben', last: null }]).state;
    expect(said(intakeTurn(named, [no]).moves)).toEqual(['ask_time']);
  });

  it('"no, this isn\'t Ana": their name asked, never the call ended', () => {
    const start = startIntake({ firstName: 'Ana', email: 'ana@example.com' });
    expect(said(intakeTurn(start, [{ act: 'wrong_person' }]).moves)).toEqual(['ask_name']);
    expect(said(intakeTurn(start, [no]).moves)).toEqual(['ask_name']);
  });

  it('a time outside the agents\' hours: the nearest that can be booked, said back', () => {
    const checked = intakeTurn(startIntake({ firstName: 'Ana', email: 'ana@example.com' }), [yes]).state;
    const late = intakeTurn(checked, [{ act: 'wants_callback', time: { day: 'tomorrow', hour: 9, minute: null, ampm: 'pm' } }]);
    const back = late.moves.find((m) => m.move === 'confirm_time');
    expect(back && back.move === 'confirm_time' && back.instead).not.toBeNull();
  });

  it('the time agreed early: the details still taken, then the call back booked', () => {
    const start = startIntake({ firstName: null, email: null });
    const timed = intakeTurn(start, [tomorrowAt2]);
    expect(said(timed.moves)).toEqual(['confirm_time']);
    const agreed = intakeTurn(timed.state, [yes]);
    expect(said(agreed.moves)).toEqual(['ask_name']);
    const named = intakeTurn(agreed.state, [{ act: 'gives_name', first: 'Cy', last: null }]);
    expect(said(named.moves)).toEqual(['save:first_name', 'ask_email']);
    const noEmail = intakeTurn(named.state, [no]);
    expect(said(noEmail.moves)).toEqual(['end:book_callback']);
  });

  it('a question about the offer is answered, then her question again', () => {
    const start = startIntake({ firstName: 'Ana', email: 'ana@example.com' });
    const asked = intakeTurn(start, [asking('offer')]);
    expect(said(asked.moves)).toEqual(['answer', 'check_name']);
  });

  it('asking for a person with nobody free: told so once, and on', () => {
    const checked = intakeTurn(startIntake({ firstName: 'Ana', email: 'ana@example.com' }), [yes], context('nobody')).state;
    const first = intakeTurn(checked, [{ act: 'wants_person' }], context('nobody'));
    expect(said(first.moves)).toEqual(['busy', 'ask_time']);
    expect(said(intakeTurn(first.state, [{ act: 'wants_person' }], context('nobody')).moves)).toEqual(['ask_time']);
  });

  it('a stop: the number blocked, as on her own calls', () => {
    expect(said(intakeTurn(startIntake({ firstName: 'Ana', email: null }), [{ act: 'stop' }]).moves)).toEqual(['end:opt_out']);
  });

  it('a hidden number: the number asked first, read back, kept', () => {
    const start = startIntake({ firstName: null, email: null, numberNeeded: true });
    expect(start.open).toBe('intake_number');
    const given = intakeTurn(start, [{ act: 'gives_number', number: '+15555550123' }]);
    expect(said(given.moves)).toEqual(['save:callback_number', 'read_back_number']);
    expect(said(intakeTurn(given.state, [no]).moves)).toEqual(['ask_number']);
    expect(said(intakeTurn(given.state, [yes]).moves)).toEqual(['save:callback_number:confirmed', 'ask_name']);
  });

  it('part of a number - over her read-back or first - is never kept: the whole number asked again (F39, call 1752)', () => {
    const start = startIntake({ firstName: null, email: null, numberNeeded: true });
    const given = intakeTurn(start, [{ act: 'gives_number', number: '+16025553262' }]);
    const part = intakeTurn(given.state, [{ act: 'gives_number', number: '3572' }]);
    expect(part.moves).toEqual([{ move: 'ask_number', partial: true }]);
    expect(part.state.intake).toMatchObject({ number: 'reading_back', numberHeard: '+16025553262' });
    const again = intakeTurn(part.state, [{ act: 'gives_number', number: '+16025553572' }]);
    expect(said(again.moves)).toEqual(['save:callback_number', 'read_back_number']);
    expect(said(intakeTurn(again.state, [yes]).moves)).toEqual(['save:callback_number:confirmed', 'ask_name']);
    expect(intakeTurn(start, [{ act: 'gives_number', number: '0123' }]).moves).toEqual([{ move: 'ask_number', partial: true }]);
  });

  it('a whole number: a US one, +1 and ten digits - fewer, more, or another country\'s is not (isWholeNumber, F39, F41)', () => {
    expect(isWholeNumber('+16025553572')).toBe(true);
    expect(['3572', '602555262', '6025553572', '+1602555357', '60255535726262', '447700900123', ''].map(isWholeNumber)).toEqual(Array(7).fill(false));
  });

  it('a hidden number that is someone we hold (F34): once confirmed, their name checked and an email we hold not asked', () => {
    const given = intakeTurn(startIntake({ firstName: null, email: null, numberNeeded: true }), [{ act: 'gives_number', number: '+15555550123' }]);
    const known = withNumberHolds(given.state, { firstName: 'Ana', email: true });
    const confirmed = intakeTurn(known, [yes]);
    expect(said(confirmed.moves)).toEqual(['save:callback_number:confirmed', 'check_name']);
    expect(confirmed.moves.at(-1)).toEqual({ move: 'check_name', name: 'Ana' });
    // Ana: on to the time - her email not asked.
    expect(said(intakeTurn(confirmed.state, [{ act: 'confirm_identity' }]).moves)).toEqual(['ask_time']);
    // Someone we hold with no name and no email: asked both, as before.
    expect(said(intakeTurn(withNumberHolds(given.state, { firstName: null, email: false }), [yes]).moves)).toEqual(['save:callback_number:confirmed', 'ask_name']);
    // Nobody we hold, or a no to the number read back: as before.
    expect(said(intakeTurn(withNumberHolds(given.state, null), [yes]).moves)).toEqual(['save:callback_number:confirmed', 'ask_name']);
    expect(said(intakeTurn(known, [no]).moves)).toEqual(['ask_number']);
  });

  it('someone else on a number we hold (F44, call 1756): the email we hold is not theirs - asked for', () => {
    const given = intakeTurn(startIntake({ firstName: null, email: null, numberNeeded: true }), [{ act: 'gives_number', number: '+15555550142' }]);
    const checking = intakeTurn(withNumberHolds(given.state, { firstName: 'Ana', email: true }), [yes]).state;
    // "No. It's Ben." - his name kept, his email asked: the one we hold is Ana's.
    const ben = intakeTurn(checking, [no, { act: 'gives_name', first: 'Ben', last: null }]);
    expect(said(ben.moves)).toEqual(['save:first_name', 'ask_email']);
    expect(ben.state.intake).toMatchObject({ name: 'done', heldName: 'Ben', email: 'to_ask' });
    // A different name alone, the same.
    expect(said(intakeTurn(checking, [{ act: 'gives_name', first: 'Ben', last: null }]).moves)).toEqual(['save:first_name', 'ask_email']);
    // "No, that's not me": their name asked, then their email.
    const notMe = intakeTurn(checking, [{ act: 'wrong_person' }]);
    expect(said(notMe.moves)).toEqual(['ask_name']);
    expect(said(intakeTurn(notMe.state, [{ act: 'gives_name', first: 'Ben', last: null }]).moves)).toEqual(['save:first_name', 'ask_email']);
    // Ana herself - "Yes, it's ana" - her email still not asked.
    expect(said(intakeTurn(checking, [yes, { act: 'gives_name', first: 'ana', last: null }]).moves)).toEqual(['save:first_name', 'ask_time']);
    // From a number we hold, not hidden: the same.
    expect(said(intakeTurn(startIntake({ firstName: 'Ana', email: 'ana@example.com' }), [no, { act: 'gives_name', first: 'Ben', last: null }]).moves)).toEqual(['save:first_name', 'ask_email']);
  });

  it('only a whole email (F46, call 1764): part of one while they give it - nothing said, their next words read with it', () => {
    const asking = intakeTurn(startIntake({ firstName: null, email: null }), [{ act: 'gives_name', first: 'Ben', last: null }]).state;
    expect(asking.intake?.email).toBe('to_ask');
    // "It's b e n c o l e." - the part before the @: no move at all, so she says nothing and the state stays.
    const part = intakeTurn(asking, [{ act: 'gives_email', email: 'bencole' }]);
    expect(part.moves).toEqual([]);
    // The whole one: read back as before.
    expect(said(intakeTurn(asking, [{ act: 'gives_email', email: 'bencole11@gmail.com' }]).moves)).toEqual(['save:email', 'read_back_email']);
    // Part of one as she reads one back: the whole asked for again, nothing kept.
    const reading = intakeTurn(asking, [{ act: 'gives_email', email: 'bencole@gmail.com' }]).state;
    const fragment = intakeTurn(reading, [{ act: 'gives_email', email: 'gmail' }]);
    expect(said(fragment.moves)).toEqual(['ask_email']);
    expect(fragment.moves.at(-1)).toEqual({ move: 'ask_email', partial: true });
    expect(fragment.state.intake).toMatchObject({ email: 'to_ask', emailHeard: null });
  });

  it('three lines she cannot make out: a goodbye', () => {
    let s = startIntake({ firstName: 'Ana', email: null });
    const unclear: Act = { act: 'unclear' };
    expect(said(intakeTurn(s, [unclear]).moves)).toEqual(['ask_repeat']);
    s = intakeTurn(s, [unclear]).state;
    s = intakeTurn(s, [unclear]).state;
    expect(said(intakeTurn(s, [unclear]).moves)).toEqual(['end:end_call:other']);
  });

  describe('someone free while she takes the details (F21)', () => {
    const named = () => intakeTurn(startIntake({ firstName: null, email: null }), [{ act: 'gives_name', first: 'Ben', last: null }], context('free'));

    it('someone free: a person offered, in place of her next question - once', () => {
      const offered = named();
      expect(said(offered.moves)).toEqual(['save:first_name', 'offer']);
      expect(offered.moves.at(-1)).toMatchObject({ move: 'offer', kind: 'connect' });
      const declined = intakeTurn(offered.state, [no], context('free'));
      expect(said(declined.moves)).toEqual(['ask_email']);
      const emailed = intakeTurn(declined.state, [{ act: 'gives_email', email: 'ben@example.com' }], context('free'));
      expect(said(intakeTurn(emailed.state, [yes], context('free')).moves)).toEqual(['save:email:confirmed', 'ask_time']);
    });

    it('someone only coming: no offer - a call to us has no hold line', () => {
      expect(said(intakeTurn(startIntake({ firstName: null, email: null }), [{ act: 'gives_name', first: 'Ben', last: null }], context('coming')).moves)).toEqual([
        'save:first_name',
        'ask_email',
      ]);
    });

    it('a yes: the transfer', () => {
      expect(said(intakeTurn(named().state, [yes], context('free')).moves)).toEqual(['end:transfer_to_agent']);
    });

    it('asking for a person with someone free: the transfer, offered or not', () => {
      const checked = intakeTurn(startIntake({ firstName: 'Ana', email: 'ana@example.com' }), [yes]).state;
      expect(said(intakeTurn(checked, [{ act: 'wants_person' }], context('free')).moves)).toEqual(['end:transfer_to_agent']);
    });

    it('a yes, but nobody free by then: told so, and on with the details', () => {
      expect(said(intakeTurn(named().state, [yes], context('nobody')).moves)).toEqual(['busy', 'ask_email']);
    });

    it('nothing left but the booking: booked, nothing offered', () => {
      const timed = intakeTurn(startIntake({ firstName: 'Ana', email: 'ana@example.com' }), [yes]).state;
      const asked = intakeTurn(timed, [tomorrowAt2]).state;
      expect(said(intakeTurn(asked, [yes], context('free')).moves)).toEqual(['end:book_callback']);
    });
  });

  it('her comeback with a name held (F23): not checked again - the time open, an email still missing asked after it', () => {
    const back = startIntake({ firstName: 'Ana', email: null }, true);
    expect([back.open, back.intake?.name]).toEqual(['time', 'done']);
    const timed = intakeTurn(back, [tomorrowAt2]);
    const agreed = intakeTurn(timed.state, [yes]);
    expect(said(agreed.moves)).toEqual(['ask_email']);
    expect(startIntake({ firstName: null, email: null }, true).open).toBe('intake_name');
  });

  it('her own calls are not intakes: the record starts as before', () => {
    expect(startState().mode).toBeUndefined();
    expect(startState().intake).toBeUndefined();
  });
});

describe('her reply after the call refused the action chosen (afterRefusal, F37)', () => {
  const agreed = (): CallState => {
    const s = startIntake({ firstName: 'Ben', email: 'ben@example.com' });
    s.intake!.name = 'done';
    s.intake!.timeAgreed = true;
    s.callback.proposed = '2026-11-12T21:00:00.000Z';
    return s;
  };

  it('a refused booking: the time said back to confirm, agreed afresh - its yes books it, a no asks again', () => {
    const { state, moves } = afterRefusal(agreed(), 'book_callback', context('nobody'));
    expect(moves).toEqual([
      { move: 'confirm_time', at: '2026-11-12T21:00:00.000Z', zone: 'America/Phoenix', spoken: 'tomorrow at 2 PM your time', instead: null, asked: null },
    ]);
    expect(state.intake?.timeAgreed).toBe(false);
    const heard = markSaid(state, moves);
    expect(decide(heard, [{ act: 'agrees' }], context('nobody')).moves).toEqual([
      expect.objectContaining({ move: 'end', handoff: expect.objectContaining({ action: 'book_callback', at: '2026-11-12T21:00:00.000Z' }) }),
    ]);
    expect(decide(heard, [{ act: 'declines' }], context('nobody')).moves).toEqual([{ move: 'ask_time', day: null }]);
  });

  it('a refused booking with no time said back: the time asked', () => {
    const s = agreed();
    s.callback.proposed = null;
    expect(afterRefusal(s, 'book_callback', context('nobody')).moves).toEqual([{ move: 'ask_time', day: null }]);
  });

  it('a refused transfer: everyone busy - once - and the time asked', () => {
    expect(afterRefusal(startState(), 'transfer_to_agent', context('nobody')).moves).toEqual([{ move: 'busy' }, { move: 'ask_time', day: null }]);
    const said = { ...startState(), busySaid: true };
    expect(afterRefusal(said, 'transfer_to_agent', context('nobody')).moves).toEqual([{ move: 'ask_time', day: null }]);
  });

  it('anything else: her open question again, or that she is here', () => {
    expect(afterRefusal({ ...startState(), open: 'time' }, 'end_call', context()).moves).toEqual([{ move: 'return_to', open: 'time' }]);
    expect(afterRefusal({ ...startState(), open: null }, 'unknown', context()).moves).toEqual([{ move: 'still_here' }]);
  });
});
