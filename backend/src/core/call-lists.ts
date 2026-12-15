/**
 * A call list's states, and how a person moves it - C08, docs/CALL-LISTS.md, "A
 * list's life". Pure: no database.
 *
 * A list is uploaded a draft; started, it is calling; paused and resumed; a draft
 * can instead be cancelled. It becomes done by itself, once nobody is left to
 * call (C11) - never by a person.
 */

/** A list's states (`call_lists_state_known`). */
export const LIST_STATES = ['draft', 'calling', 'paused', 'done', 'cancelled'] as const;
export type ListState = (typeof LIST_STATES)[number];

/** What a person can do to a list. */
export const LIST_ACTIONS = ['start', 'pause', 'resume', 'cancel'] as const;
export type ListAction = (typeof LIST_ACTIONS)[number];

/** Each action, the one state it moves a list from, and to. */
const MOVES: Record<ListAction, { from: ListState; to: ListState }> = {
  start: { from: 'draft', to: 'calling' },
  pause: { from: 'calling', to: 'paused' },
  resume: { from: 'paused', to: 'calling' },
  cancel: { from: 'draft', to: 'cancelled' },
};

/** The state `action` moves a list in `state` to - or `wrong_state`, from any other. */
export function nextListState(state: ListState, action: ListAction): ListState | 'wrong_state' {
  const move = MOVES[action];
  return state === move.from ? move.to : 'wrong_state';
}

/** Whether `action` needs list calls switched on (`call_lists_on`): starting and resuming place calls. */
export function needsListsOn(action: ListAction): boolean {
  return action === 'start' || action === 'resume';
}
