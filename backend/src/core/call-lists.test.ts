import { LIST_ACTIONS, LIST_STATES, needsListsOn, nextListState } from './call-lists';

describe('nextListState: every state with every action', () => {
  const expected: Record<string, Record<string, string>> = {
    draft: { start: 'calling', pause: 'wrong_state', resume: 'wrong_state', cancel: 'cancelled' },
    calling: { start: 'wrong_state', pause: 'paused', resume: 'wrong_state', cancel: 'wrong_state' },
    paused: { start: 'wrong_state', pause: 'wrong_state', resume: 'calling', cancel: 'wrong_state' },
    done: { start: 'wrong_state', pause: 'wrong_state', resume: 'wrong_state', cancel: 'wrong_state' },
    cancelled: { start: 'wrong_state', pause: 'wrong_state', resume: 'wrong_state', cancel: 'wrong_state' },
  };

  for (const state of LIST_STATES) {
    for (const action of LIST_ACTIONS) {
      it(`${state}, ${action}: ${expected[state][action]}`, () => {
        expect(nextListState(state, action)).toBe(expected[state][action]);
      });
    }
  }

  it('a list is never done by a person: no action leads there', () => {
    expect(LIST_STATES.flatMap((s) => LIST_ACTIONS.map((a) => nextListState(s, a)))).not.toContain('done');
  });
});

describe('needsListsOn', () => {
  it('starting and resuming place calls; pausing and cancelling never need the switch', () => {
    expect(LIST_ACTIONS.map((a) => [a, needsListsOn(a)])).toEqual([
      ['start', true],
      ['pause', false],
      ['resume', true],
      ['cancel', false],
    ]);
  });
});
