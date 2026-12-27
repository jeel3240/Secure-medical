/**
 * Uploaded call lists - `/api/call-lists`, docs/CALL-LISTS.md (C07-C09, C20, C21) -
 * and one list customer's page, `/api/list-customers` (C22).
 * Every signed-in person's: anyone uploads, starts and pauses a list.
 */
import axios from 'axios';
import { api } from './client';
import type { FormFault, FormField } from './list-form';
import type { SeriPart } from './workspace';

/** Mirrors `ListState` in backend/src/core/call-lists.ts. */
export type ListState = 'draft' | 'calling' | 'paused' | 'done' | 'cancelled';

/** Mirrors `ListAction` in backend/src/core/call-lists.ts. */
export type ListAction = 'start' | 'pause' | 'resume' | 'cancel';

/** Mirrors `SET_ASIDE_REASONS` in backend/src/core/call-lists.ts, in its order. */
export const SET_ASIDE_REASONS = ['dnc', 'bad_number', 'duplicate', 'already_lead', 'other_list'] as const;
export type SetAsideReason = (typeof SET_ASIDE_REASONS)[number];

/** Mirrors `LIST_RESULTS` in backend/src/core/list-tries.ts, in its order. */
export const LIST_RESULTS = ['reached', 'form_sent', 'form_filled', 'not_reached', 'stopped_dnc', 'stopped_lead'] as const;
export type ListResult = (typeof LIST_RESULTS)[number];

/** Mirrors `CUSTOMER_STATUSES` in backend/src/core/call-lists.ts. */
export const CUSTOMER_STATUSES = ['sms', 'email', 'remove'] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

/** Mirrors `RESULT_FILTERS` in backend/src/core/call-lists.ts: to call, a result, or a reason set aside. */
export const RESULT_FILTERS = ['to_call', ...LIST_RESULTS, ...SET_ASIDE_REASONS] as const;
export type ResultFilter = (typeof RESULT_FILTERS)[number];

/** Mirrors `ListSummary` in backend/src/db/call-lists.ts. */
export interface ListSummary {
  id: number;
  name: string;
  bucket: { key: string; name: string };
  fileName: string | null;
  state: ListState;
  uploadedBy: { id: number; name: string };
  createdAt: string;
  startedAt: string | null;
  doneAt: string | null;
  /** Every row of the file. */
  rows: number;
  /** Still to call: not set aside, no result yet. */
  toCall: number;
  results: { reached: number; formSent: number; formFilled: number; notReached: number; stoppedDnc: number; stoppedLead: number };
  setAside: Record<SetAsideReason, number>;
  statuses: { sms: number; email: number; remove: number };
}

/** `GET /api/call-lists`: every list, newest first, and whether list calls are on here (`call_lists_on`). */
export interface ListsResponse {
  lists: ListSummary[];
  listsOn: boolean;
}

/**
 * Mirrors `RESULT_COLUMNS` in backend/src/core/call-list-file.ts, in its order:
 * each column of the results file, its key and its header (C30).
 */
export const RESULT_COLUMNS = [
  { key: 'customer_id', name: 'Customer ID' },
  { key: 'first_name', name: 'First Name' },
  { key: 'phone', name: 'Phone' },
  { key: 'email', name: 'Email' },
  { key: 'product', name: 'Product' },
  { key: 'result', name: 'Result' },
  { key: 'tries', name: 'Tries' },
  { key: 'last_call', name: 'Last Call' },
  { key: 'form_sent', name: 'Form Sent' },
  { key: 'form_filled', name: 'Form Filled' },
  { key: 'status', name: 'Status' },
  { key: 'status_by', name: 'Status Set By' },
  { key: 'status_at', name: 'Status Set At' },
  { key: 'details_phone', name: 'Details Phone' },
  { key: 'details_email', name: 'Details Email' },
  { key: 'street', name: 'Street' },
  { key: 'apt', name: 'Apt' },
  { key: 'city', name: 'City' },
  { key: 'state', name: 'State' },
  { key: 'zip', name: 'ZIP' },
  { key: 'details_from', name: 'Details From' },
  { key: 'details_at', name: 'Details At' },
  { key: 'email_confirmed_by', name: 'Email Confirmed By' },
  { key: 'email_confirmed_at', name: 'Email Confirmed At' },
  { key: 'on_dnc', name: 'On DNC Now' },
] as const;
export type ResultColumn = (typeof RESULT_COLUMNS)[number]['key'];
export const ALL_RESULT_COLUMNS: readonly ResultColumn[] = RESULT_COLUMNS.map((c) => c.key);

/**
 * The results file's address (C25): every column as it always was, or the ones
 * picked, by key (C30) - the server writes them in the file's order.
 */
export function resultsUrl(listId: number, columns: readonly ResultColumn[]): string {
  const base = `/api/call-lists/${listId}/results.csv`;
  return columns.length === ALL_RESULT_COLUMNS.length ? base : `${base}?columns=${columns.join(',')}`;
}

/** Mirrors `LINE_NAMES` in backend/src/core/list-lines.ts, in its order. */
export const LINE_NAMES = ['message', 'ask', 'formSent', 'voicemail', 'lastVoicemail', 'goodbye', 'formText'] as const;
export type LineName = (typeof LINE_NAMES)[number];
export type ListLines = Record<LineName, string>;

/** Mirrors `LineFault` in backend/src/core/list-lines.ts. */
export type LineFault =
  | 'empty'
  | 'too_long'
  | 'unknown_placeholder'
  | 'form_text_no_link'
  | 'form_text_placeholder'
  | 'form_text_too_long'
  | 'link_elsewhere'
  | 'ask_keys';

/** `GET /api/call-lists/:id/lines`: a list's words, to edit - its lines; the caller's name is Seri's on every list (Jeel, 2026-12-16). */
export interface ListWords {
  lines: ListLines;
}

export async function getLists(): Promise<ListsResponse> {
  return (await api.get<ListsResponse>('/call-lists')).data;
}

export async function getList(id: number): Promise<ListSummary> {
  return (await api.get<ListSummary>(`/call-lists/${id}`)).data;
}

export async function getListBuckets(): Promise<{ key: string; name: string }[]> {
  return (await api.get<{ key: string; name: string }[]>('/call-lists/buckets')).data;
}

/**
 * Uploads a file as a draft list. The file is the body, as `text/csv` whatever
 * the browser calls it - Excel on Windows says `application/vnd.ms-excel`, some
 * browsers nothing - and the rest is in the address.
 */
export async function uploadList(file: File, opts: { name: string; bucket: string }): Promise<ListSummary> {
  return (
    await api.post<ListSummary>('/call-lists', file, {
      headers: { 'Content-Type': 'text/csv' },
      params: { name: opts.name, bucket: opts.bucket, fileName: file.name },
    })
  ).data;
}

export async function moveList(id: number, action: ListAction): Promise<ListSummary> {
  return (await api.post<ListSummary>(`/call-lists/${id}/${action}`)).data;
}

export async function getListLines(id: number): Promise<ListWords> {
  return (await api.get<ListWords>(`/call-lists/${id}/lines`)).data;
}

export async function changeLines(id: number, words: ListWords): Promise<{ changed: string[] }> {
  return (await api.put<{ changed: string[] }>(`/call-lists/${id}/lines`, words)).data;
}

/** Mirrors `ListCustomerRow` in backend/src/db/call-lists.ts. */
export interface ListCustomerRow {
  id: number;
  /** Its line in the file. */
  row: number;
  customerId: string | null;
  firstName: string | null;
  /** As read, E.164; none for a bad number - `phoneGiven` is what the file said. */
  phone: string | null;
  phoneGiven: string | null;
  tries: number;
  result: ListResult | null;
  setAside: SetAsideReason | null;
  status: CustomerStatus | null;
}

/** Mirrors `ListCustomersPage` in backend/src/db/call-lists.ts. */
export interface ListCustomersPage {
  customers: ListCustomerRow[];
  /** Every customer the filters let through, on any page. */
  total: number;
  page: number;
  pageSize: number;
}

/** A list's customers, 50 a page, by Result, status and a search in the first name or Customer ID (C21). */
export async function getListCustomers(
  id: number,
  query: { page?: number; result?: ResultFilter; status?: CustomerStatus; q?: string } = {}
): Promise<ListCustomersPage> {
  const params = Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== ''));
  return (await api.get<ListCustomersPage>(`/call-lists/${id}/customers`, { params })).data;
}

/** Mirrors `FormLinkState` in backend/src/db/list-customers.ts. */
export type FormLinkState = 'sent' | 'filled' | 'expired';

/** Mirrors `ListCustomerNote` in backend/src/db/list-customers.ts. */
export interface ListCustomerNote {
  id: number;
  at: string;
  author: string;
  body: string;
}

/** A call to a list customer, as their page shows it. */
export interface ListCustomerCall {
  id: number;
  /** `automated` - the robot's; `inbound` - they rang us (E09); `outbound` - a rep called them from their page (E11). */
  direction: 'automated' | 'inbound' | 'outbound';
  at: string;
  outcome: string | null;
  durationSec: number | null;
  scriptResult: string | null;
  keyPressed: '1' | '2' | null;
  answeredBy: string | null;
  /** The rep who took a 1 or their call back, or who called them. */
  agent: string | null;
  transcript: { status: 'pending' | 'queued' | 'completed' | 'failed'; lines: { speaker: 'agent' | 'lead'; text: string }[] } | null;
  /** Seri's part, on a call she was on - her own, or a call to us (F17): what was said, her comeback, what she heard. */
  seri: SeriPart | null;
}

/** A version of a list customer's details - the form's, a rep's, or Seri's on a call to us (F15). */
export interface ListCustomerDetails {
  id: number;
  at: string;
  source: 'form' | 'rep' | 'seri';
  by: string | null;
  phone: string | null;
  email: string | null;
  street: string | null;
  apt: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  contactBy: 'sms' | 'email' | null;
}

/** Mirrors `ListCustomerPage` in backend/src/db/list-customers.ts. */
export interface ListCustomerPage {
  customer: {
    id: number;
    row: number;
    customerId: string | null;
    firstName: string | null;
    /** The file's email, never overwritten. */
    email: string | null;
    phone: string | null;
    phoneGiven: string | null;
    product: string | null;
    setAside: SetAsideReason | null;
    tries: number;
    nextTryAt: string | null;
    result: ListResult | null;
    status: CustomerStatus | null;
    statusFrom: 'rep' | 'form' | null;
    statusBy: string | null;
    statusAt: string | null;
    emailChecked: { email: string; by: string; at: string } | null;
    /** Their phone on the DNC list now: Call is off (E11). */
    blocked: boolean;
  };
  list: { id: number; name: string; state: ListState; bucket: { key: string; name: string } };
  form: { state: FormLinkState; expiresAt: string } | null;
  /** Oldest first; the code in each link hidden. */
  texts: { id: number; at: string; state: 'sending' | 'sent' | 'failed' | 'blocked'; body: string }[];
  /** Oldest first. */
  calls: ListCustomerCall[];
  /** Newest first. */
  details: ListCustomerDetails[];
  /** Newest first. */
  notes: ListCustomerNote[];
  /** Oldest first. */
  history: { id: number; at: string; action: string; actor: string | null; detail: Record<string, unknown> }[];
}

export async function getListCustomer(id: number): Promise<ListCustomerPage> {
  return (await api.get<ListCustomerPage>(`/list-customers/${id}`)).data;
}

export async function addListCustomerNote(id: number, body: string): Promise<ListCustomerNote> {
  return (await api.post<{ note: ListCustomerNote }>(`/list-customers/${id}/notes`, { body })).data.note;
}

/** Sets a list customer's status (C24). Remove puts the number on the DNC list: it needs `confirmRemove`. */
export async function setListCustomerStatus(id: number, status: CustomerStatus, confirmRemove = false): Promise<{ changed: boolean; blocked: boolean }> {
  return (await api.post<{ changed: boolean; blocked: boolean }>(`/list-customers/${id}/status`, { status, ...(confirmRemove ? { confirmRemove: true } : {}) })).data;
}

/** Confirms a list customer's newest email (C24); 409 `no_email` when there is none. */
export async function confirmListCustomerEmail(id: number): Promise<{ email: string; changed: boolean }> {
  return (await api.post<{ email: string; changed: boolean }>(`/list-customers/${id}/email/confirm`)).data;
}

/** A rep's details: the form's fields but how they want to hear, which is the status. */
export type DetailsField = Exclude<FormField, 'contactBy'>;
export type DetailsFaults = Partial<Record<DetailsField, FormFault>>;

/** Saves a rep's version of a list customer's details (C24) - none saved when nothing differs from the newest. */
export async function saveListCustomerDetails(
  id: number,
  details: Record<DetailsField, string>
): Promise<{ detailsId: number | null; changed: DetailsField[] }> {
  return (await api.post<{ detailsId: number | null; changed: DetailsField[] }>(`/list-customers/${id}/details`, details)).data;
}

/** Each field's fault from a 400 `invalid_details`, or none for any other failure. */
export function detailsFaults(err: unknown): DetailsFaults | null {
  if (!axios.isAxiosError(err) || err.response?.status !== 400) return null;
  const body = err.response.data as { error?: string; faults?: DetailsFaults } | undefined;
  return body?.error === 'invalid_details' && body.faults ? body.faults : null;
}
