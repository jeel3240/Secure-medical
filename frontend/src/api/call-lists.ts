/**
 * Uploaded call lists - `/api/call-lists`, docs/CALL-LISTS.md (C07-C09, C20).
 * Every signed-in person's: anyone uploads, starts and pauses a list.
 */
import { api } from './client';

/** Mirrors `ListState` in backend/src/core/call-lists.ts. */
export type ListState = 'draft' | 'calling' | 'paused' | 'done' | 'cancelled';

/** Mirrors `ListAction` in backend/src/core/call-lists.ts. */
export type ListAction = 'start' | 'pause' | 'resume' | 'cancel';

/** Mirrors `SetAsideReason` in backend/src/db/call-lists.ts. */
export type SetAsideReason = 'dnc' | 'bad_number' | 'duplicate' | 'already_lead' | 'other_list';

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

/** `GET /api/call-lists/:id/lines`: a list's words, to edit. */
export interface ListWords {
  lines: ListLines;
  callerName: string;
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
export async function uploadList(file: File, opts: { name: string; bucket: string; callerName: string }): Promise<ListSummary> {
  return (
    await api.post<ListSummary>('/call-lists', file, {
      headers: { 'Content-Type': 'text/csv' },
      params: { name: opts.name, bucket: opts.bucket, callerName: opts.callerName, fileName: file.name },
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
