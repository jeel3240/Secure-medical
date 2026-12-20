/**
 * A call list's states, and how a person moves it - C08, docs/CALL-LISTS.md, "A
 * list's life". Pure: no database.
 *
 * A list is uploaded a draft; started, it is calling; paused and resumed; a draft
 * can instead be cancelled. It becomes done by itself, once nobody is left to
 * call (C11) - never by a person.
 *
 * Also the names a list's customers are read by - why a row was set aside, the
 * statuses, the Result filter (C21) - here so a route can check a filter without
 * loading the database module.
 */

import { LIST_RESULTS, type ListResult } from './list-tries';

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

/** Why a row is never called, in the order the upload checks (`CALL-LISTS.md`, "Set aside"). */
export const SET_ASIDE_REASONS = ['dnc', 'bad_number', 'duplicate', 'already_lead', 'other_list'] as const;
export type SetAsideReason = (typeof SET_ASIDE_REASONS)[number];

/** How a customer wants to hear from the client (`list_customers_status_known`). */
export const CUSTOMER_STATUSES = ['sms', 'email', 'remove'] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

/**
 * What a list's customers can be filtered by as their Result (C21): still to call
 * - not set aside, no result yet - a result, or a reason set aside. The names
 * never clash: a reason set aside is `dnc`, the result `stopped_dnc`.
 */
export const RESULT_FILTERS = ['to_call', ...LIST_RESULTS, ...SET_ASIDE_REASONS] as const;
export type ResultFilter = (typeof RESULT_FILTERS)[number];

/** Whether a Result filter names a reason set aside, rather than a result or to call. */
export function isSetAside(filter: ResultFilter): filter is SetAsideReason {
  return (SET_ASIDE_REASONS as readonly string[]).includes(filter);
}

/** A list's customers, a page at a time (C21). */
export const CUSTOMERS_PAGE_SIZE = 50;

/** Each result, as the results file writes it (`CALL-LISTS.md`, "The results"). */
const RESULT_WORDS: Record<ListResult, string> = {
  reached: 'reached',
  form_sent: 'form sent',
  form_filled: 'form filled',
  not_reached: 'not reached',
  stopped_dnc: 'stopped · DNC',
  stopped_lead: 'stopped · became a lead',
};

/** Each reason a row was set aside, as the results file writes it. */
const SET_ASIDE_WORDS: Record<SetAsideReason, string> = {
  dnc: 'set aside · DNC',
  bad_number: 'set aside · bad number',
  duplicate: 'set aside · duplicate',
  already_lead: 'set aside · already a lead',
  other_list: 'set aside · in another list',
};

/** A customer's Result in the results file: the reason set aside, else the result, else to call (C25). */
export function resultWord(result: ListResult | null, setAside: SetAsideReason | null): string {
  if (setAside) return SET_ASIDE_WORDS[setAside];
  return result ? RESULT_WORDS[result] : 'to call';
}

/** Each status, as the results file writes it. */
export const STATUS_WORDS: Record<CustomerStatus, string> = { sms: 'SMS', email: 'Email', remove: 'Remove from list' };
