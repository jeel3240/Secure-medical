import { queueTag, type QueueFacts } from './queue-tags';

const facts = (over: Partial<QueueFacts> = {}): QueueFacts => ({
  conversationStatus: 'completed',
  holder: null,
  hasUnreadInbound: false,
  ...over,
});

describe('what an agent sees against a lead', () => {
  it('flags a call from the lead that nobody answered', () => {
    expect(queueTag(facts({ missedCall: true }))).toEqual({ kind: 'missed_call' });
  });

  it('a missed call outranks an unread text and a callback, but not someone working the lead', () => {
    const nextCallback = { agentId: 21, agentName: 'Maya Chen', at: '2026-09-29T03:13:00.000Z' };
    expect(queueTag(facts({ missedCall: true, hasUnreadInbound: true, nextCallback }))?.kind).toBe('missed_call');
    expect(queueTag(facts({ missedCall: true, holder: { id: 7, name: 'Michael' } }))?.kind).toBe('working');
  });

  it('names whose callback it is, and when', () => {
    const nextCallback = { agentId: 21, agentName: 'Maya Chen', at: '2026-09-29T03:13:00.000Z' };
    expect(queueTag(facts({ nextCallback }))).toEqual({ kind: 'callback', ...nextCallback });
  });

  it('a callback outranks needing review, but not someone working it or an unread reply', () => {
    const nextCallback = { agentId: 21, agentName: 'Maya Chen', at: '2026-09-29T03:13:00.000Z' };
    expect(queueTag(facts({ nextCallback, conversationStatus: 'review' }))?.kind).toBe('callback');
    expect(queueTag(facts({ nextCallback, hasUnreadInbound: true }))?.kind).toBe('inbound_reply');
    expect(queueTag(facts({ nextCallback, holder: { id: 7, name: 'Michael' } }))?.kind).toBe('working');
  });

  it('names the agent holding the lead, with their id to match on', () => {
    expect(queueTag(facts({ holder: { id: 7, name: 'Michael' } }))).toEqual({
      kind: 'working',
      agentId: 7,
      agentName: 'Michael',
    });
  });

  it('flags an unread reply', () => {
    expect(queueTag(facts({ hasUnreadInbound: true }))).toEqual({ kind: 'inbound_reply' });
  });

  it('flags replies nobody could parse', () => {
    expect(queueTag(facts({ conversationStatus: 'review' }))).toEqual({ kind: 'needs_review' });
  });

  it('says nothing about a lead that is simply waiting to be picked up', () => {
    // No New, Attempted or Callback: that history is the working agent's to
    // remember, not the home page's to repeat - Jeel, 2026-09-28.
    expect(queueTag(facts())).toBeNull();
  });

  it('says nothing about an open conversation - partway leads are not in the queue at all', () => {
    expect(queueTag(facts({ conversationStatus: 'open' }))).toBeNull();
  });
});

describe('when several could apply, the most urgent wins', () => {
  it('a lead someone is working says so, whatever else is true', () => {
    expect(
      queueTag(facts({ holder: { id: 7, name: 'Michael' }, hasUnreadInbound: true, conversationStatus: 'review' }))
    ).toMatchObject({ kind: 'working' });
  });

  it('an unread reply outranks needing review', () => {
    expect(queueTag(facts({ hasUnreadInbound: true, conversationStatus: 'review' }))).toMatchObject({
      kind: 'inbound_reply',
    });
  });

  it('a lead who asked to hear from a rep says so - it is why a low score is here at all', () => {
    expect(queueTag(facts({ wantsContact: true }))).toEqual({ kind: 'wants_call' });
  });

  it('but a text of theirs, or a booked callback, comes first', () => {
    expect(queueTag(facts({ wantsContact: true, hasUnreadInbound: true }))).toMatchObject({ kind: 'inbound_reply' });
    const nextCallback = { agentId: 21, agentName: 'Maya Chen', at: '2026-10-06T15:00:00.000Z' };
    expect(queueTag(facts({ wantsContact: true, nextCallback }))).toMatchObject({ kind: 'callback' });
  });
});

describe('a "yes" on the robot\'s call that nobody took - T22', () => {
  it('wants a call, in the words of a lead who asked for a rep: it is what they said yes to', () => {
    expect(queueTag(facts({ missedYes: true, conversationStatus: 'open' }))).toEqual({ kind: 'wants_call' });
  });

  it('outranks a text waiting to be read and a booked callback - they were told an agent would call back', () => {
    const nextCallback = { agentId: 21, agentName: 'Maya Chen', at: '2026-10-24T15:00:00.000Z' };
    expect(queueTag(facts({ missedYes: true, hasUnreadInbound: true }))?.kind).toBe('wants_call');
    expect(queueTag(facts({ missedYes: true, nextCallback }))?.kind).toBe('wants_call');
    expect(queueTag(facts({ missedYes: true, conversationStatus: 'review' }))?.kind).toBe('wants_call');
  });

  it('but not someone working the lead, nor a call of theirs nobody answered', () => {
    expect(queueTag(facts({ missedYes: true, holder: { id: 7, name: 'Michael' } }))?.kind).toBe('working');
    expect(queueTag(facts({ missedYes: true, missedCall: true }))?.kind).toBe('missed_call');
  });
});

describe('a call back Seri booked (A16)', () => {
  const at = '2026-11-13T22:00:00.000Z';

  it('nobody\'s yet: a callback with no name - the first agent to pick the lead up takes it', () => {
    expect(queueTag(facts({ nextCallback: { agentId: null, agentName: null, at } }))).toEqual({ kind: 'callback', at });
  });

  it('due: a callback, marked due, named once someone has it', () => {
    expect(queueTag(facts({ dueCallback: { agentId: null, agentName: null, at } }))).toEqual({ kind: 'callback', at, due: true });
    expect(queueTag(facts({ dueCallback: { agentId: 21, agentName: 'Maya Chen', at } }))).toEqual({
      kind: 'callback',
      agentId: 21,
      agentName: 'Maya Chen',
      at,
      due: true,
    });
  });

  it('due, it outranks an unread text and another callback - the lead was promised a call then', () => {
    const dueCallback = { agentId: null, agentName: null, at };
    const nextCallback = { agentId: 21, agentName: 'Maya Chen', at: '2026-11-13T21:00:00.000Z' };
    expect(queueTag(facts({ dueCallback, hasUnreadInbound: true, nextCallback }))).toEqual({ kind: 'callback', at, due: true });
  });

  it('but not someone working the lead, a missed call, or a missed "yes"', () => {
    const dueCallback = { agentId: null, agentName: null, at };
    expect(queueTag(facts({ dueCallback, holder: { id: 7, name: 'Michael' } }))?.kind).toBe('working');
    expect(queueTag(facts({ dueCallback, missedCall: true }))?.kind).toBe('missed_call');
    expect(queueTag(facts({ dueCallback, missedYes: true }))?.kind).toBe('wants_call');
  });
});

describe('held for a second bucket - B28, BUCKETS.md decision 1', () => {
  it('Needs review · 2 buckets - partway through the first bucket\'s questions, in the queue for this alone', () => {
    expect(queueTag(facts({ twoBuckets: true, conversationStatus: 'open' }))).toEqual({ kind: 'two_buckets' });
  });

  it('above replies nobody understood - both need a person to look, and this one says why the person is here', () => {
    expect(queueTag(facts({ twoBuckets: true, conversationStatus: 'review' }))).toEqual({ kind: 'two_buckets' });
  });

  it('below everything else: someone working them, a call or text of theirs, a callback, a request for a rep', () => {
    const at = '2026-12-01T15:00:00.000Z';
    expect(queueTag(facts({ twoBuckets: true, holder: { id: 7, name: 'Michael' } }))?.kind).toBe('working');
    expect(queueTag(facts({ twoBuckets: true, missedCall: true }))?.kind).toBe('missed_call');
    expect(queueTag(facts({ twoBuckets: true, missedYes: true }))?.kind).toBe('wants_call');
    expect(queueTag(facts({ twoBuckets: true, dueCallback: { agentId: null, agentName: null, at } }))).toEqual({ kind: 'callback', at, due: true });
    expect(queueTag(facts({ twoBuckets: true, hasUnreadInbound: true }))?.kind).toBe('inbound_reply');
    expect(queueTag(facts({ twoBuckets: true, nextCallback: { agentId: 21, agentName: 'Maya Chen', at } }))?.kind).toBe('callback');
    expect(queueTag(facts({ twoBuckets: true, wantsContact: true }))?.kind).toBe('wants_call');
  });

  it('not held: nothing to say for it', () => {
    expect(queueTag(facts({ twoBuckets: false, conversationStatus: 'open' }))).toBeNull();
  });
});

describe('a call to us nobody took, and a time given to Seri (F16)', () => {
  const at = '2026-12-29T17:00:00.000Z';

  it('Wants a call, with the time they gave', () => {
    expect(queueTag(facts({ missedCall: true, wantsCall: { at, due: false } }))).toEqual({ kind: 'wants_call', at });
  });

  it('marked due once the time has come - bold, first in the queue', () => {
    expect(queueTag(facts({ missedCall: true, wantsCall: { at, due: true } }))).toEqual({ kind: 'wants_call', at, due: true });
  });

  it('in place of Missed call, and above a due callback, a missed "yes" and an unread text', () => {
    const dueCallback = { agentId: null, agentName: null, at };
    expect(queueTag(facts({ missedCall: true, wantsCall: { at, due: true }, dueCallback, missedYes: true, hasUnreadInbound: true }))).toEqual({
      kind: 'wants_call',
      at,
      due: true,
    });
  });

  it('but not someone working the lead', () => {
    expect(queueTag(facts({ missedCall: true, wantsCall: { at, due: false }, holder: { id: 7, name: 'Michael' } }))?.kind).toBe('working');
  });

  it('got back to - no missed call left: her call back reads as one', () => {
    const nextCallback = { agentId: null, agentName: null, at };
    expect(queueTag(facts({ wantsCall: { at, due: false }, nextCallback }))).toEqual({ kind: 'callback', at });
  });

  it('a missed call she did not answer, with no time given: Missed call, as before', () => {
    expect(queueTag(facts({ missedCall: true, wantsCall: null }))).toEqual({ kind: 'missed_call' });
  });
});
