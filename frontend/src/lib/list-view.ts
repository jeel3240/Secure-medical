import { CUSTOMER_STATUSES, RESULT_FILTERS, type CustomerStatus, type ResultFilter } from '../api/call-lists';

/**
 * Which of a list's customers its page is showing - the Result, the status, the
 * search, the page - read from and written to the page's address (C21), as
 * `dnc-view.ts` does for Admin > DNC list: open a customer, press Back, and the
 * list's page is where it was. Pure.
 *
 * A default is left out of the address, so the plain page stays `/lists/:id`.
 * Anything unrecognised reads as its default rather than reaching the server.
 */

export interface ListView {
  /** `''` for every result. */
  result: ResultFilter | '';
  /** `''` for every status, none included. */
  status: CustomerStatus | '';
  /** The search as sent to the server - trimmed. */
  q: string;
  page: number;
}

export const DEFAULT_LIST_VIEW: ListView = { result: '', status: '', q: '', page: 1 };

export function readListView(params: URLSearchParams): ListView {
  const result = params.get('result');
  const status = params.get('status');
  const page = Number(params.get('page'));
  return {
    result: (RESULT_FILTERS as readonly string[]).includes(result ?? '') ? (result as ResultFilter) : '',
    status: (CUSTOMER_STATUSES as readonly string[]).includes(status ?? '') ? (status as CustomerStatus) : '',
    q: (params.get('q') ?? '').trim(),
    // The server refuses a page past 100,000; so does this.
    page: Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1,
  };
}

export function writeListView(view: ListView): URLSearchParams {
  const params = new URLSearchParams();
  if (view.result) params.set('result', view.result);
  if (view.status) params.set('status', view.status);
  if (view.q) params.set('q', view.q);
  if (view.page > 1) params.set('page', String(view.page));
  return params;
}
