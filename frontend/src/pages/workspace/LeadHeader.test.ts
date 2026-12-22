import { describe, expect, it } from 'vitest';
import type { LeadDetail } from '../../api/workspace';
import { formatDay, formatTime } from '../../lib/format';
import { aiCallbackLabel, questionsLabel } from './LeadHeader';
import { sourceLabel } from '../../lib/source';

const convo = (over: Partial<NonNullable<LeadDetail['conversation']>>): LeadDetail['conversation'] => ({
  id: 1,
  status: 'open',
  step: 1,
  question: null,
  score: 0,
  tier: null,
  expiresAt: null,
  agentTookOverAt: null,
  phoneTookOverAt: null,
  flow: 'antibiotics',
  endOutcome: null,
  ...over,
});

describe('the header in words', () => {
  it('names the source plainly', () => {
    expect(sourceLabel('WEBINTERFACE')).toBe('Web interface');
    expect(sourceLabel('API')).toBe('API');
    expect(sourceLabel('CORE-G-27')).toBe('CORE-G-27');
    expect(sourceLabel(null)).toBeNull();
  });

  it.each<[string, LeadDetail['conversation'], string]>([
    ['on a question', convo({ step: 20, question: 'Q2' }), 'On Q2'],
    // The offers question: a sub-question of the first.
    ['said No, on the sub-question', convo({ step: 11, question: 'Q1-a' }), 'On Q1-a'],
    ['went quiet on it', convo({ status: 'expired', step: 11, question: 'Q1-a' }), 'Stopped at Q1-a'],
    // The position is an order, not a question number: no name, no made-up one.
    ['a row whose question cannot be found', convo({ step: 20 }), 'Open'],
    ['the same, gone quiet', convo({ status: 'expired', step: 20 }), 'Stopped'],
    ['finished', convo({ status: 'completed', step: 3 }), 'Completed'],
    ['said No, asked for offers', convo({ status: 'completed', step: 4, endOutcome: 'offers' }), 'Offers only'],
    ['said No, asked for a rep', convo({ status: 'completed', step: 4, endOutcome: 'wants_contact' }), 'Wants a call'],
    ['said No, then no thanks', convo({ status: 'completed', step: 4, endOutcome: 'declined' }), 'Not interested'],
    ['went quiet', convo({ status: 'expired', step: 20, question: 'Q2' }), 'Stopped at Q2'],
    ['unclear replies', convo({ status: 'review', step: 10, question: 'Q1' }), 'Needs review at Q1'],
    ['an agent took over', convo({ step: 10, question: 'Q1', agentTookOverAt: '2026-09-29T02:39:50Z' }), 'Agent took over at Q1'],
    ['a phone call stopped them - 2d', convo({ step: 10, question: 'Q1', phoneTookOverAt: '2026-10-27T19:20:00Z' }), 'Stopped at Q1 by a call'],
    ['an agent texted first: the agent says it', convo({ step: 10, question: 'Q1', agentTookOverAt: '2026-10-27T19:00:00Z', phoneTookOverAt: '2026-10-27T19:20:00Z' }), 'Agent took over at Q1'],
    ['blocked on arrival', convo({ status: 'suppressed' }), 'Not sent - blocked'],
    ['rang us, someone we did not know - never asked (E02)', convo({ status: 'called_in', step: null }), 'Called in'],
    ['no conversation', null, 'Not started'],
  ])('questions: %s', (_, conversation, label) => {
    expect(questionsLabel(conversation)).toBe(label);
  });
});

describe('the call back Seri booked (A15)', () => {
  const at = '2026-11-13T22:00:00.000Z';
  const when = `${formatDay(new Date(at))} ${formatTime(new Date(at))}`;

  it('when, in the viewer\'s own time, and her line for whoever calls', () => {
    expect(aiCallbackLabel({ at, note: 'Wants to order antibiotics', agentName: null })).toBe(
      `Callback booked · ${when} · Wants to order antibiotics`
    );
  });

  it('whose it is, once an agent has it', () => {
    expect(aiCallbackLabel({ at, note: 'Wants to order', agentName: 'Maya' })).toBe(`Callback booked · ${when} · Maya · Wants to order`);
  });

  it('no line: the time alone', () => {
    expect(aiCallbackLabel({ at, note: null, agentName: null })).toBe(`Callback booked · ${when}`);
  });
});
