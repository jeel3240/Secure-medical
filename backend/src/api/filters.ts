import { isTimeZone } from '../db/sql';
import { HttpError } from './http';

/**
 * Request parsing shared by more than one endpoint - one place, so the same
 * filter behaves the same everywhere. Until 2026-09-28 the queue refused
 * an unknown time window with a 400 and Admin > Leads silently ignored it;
 * both refuse now, as the DNC list always did. A bad filter is refused rather
 * than quietly dropped, so a typo in a link shows up as an error instead of
 * the wrong list.
 */

const SINCE_HOURS: Record<string, number> = { '1h': 1, '24h': 24, '7d': 24 * 7, '30d': 24 * 30 };

/** `?since=` - `1h`, `24h`, `7d`, `30d`, or `all`, empty or absent for no limit. */
export function parseSince(raw: unknown): Date | undefined {
  if (raw === undefined || raw === '' || raw === 'all') return undefined;
  const hours = typeof raw === 'string' ? SINCE_HOURS[raw] : undefined;
  if (!hours) {
    throw new HttpError(400, 'invalid_since', `Time window must be one of: ${Object.keys(SINCE_HOURS).join(', ')}, all.`);
  }
  return new Date(Date.now() - hours * 3600_000);
}

/**
 * `?tz=` - the viewer's IANA time zone, for where "today" starts. Absent means
 * UTC, so an older client still gets an answer; anything else that is not a
 * real zone is refused, like every other bad filter.
 */
export function parseTimeZone(raw: unknown): string | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (!isTimeZone(raw)) {
    throw new HttpError(400, 'invalid_tz', 'tz must be an IANA time zone, like America/Los_Angeles.');
  }
  return raw;
}

/** `:id` in a lead's path. */
export function parseLeadId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) {
    throw new HttpError(400, 'invalid_lead_id', 'Lead id must be a whole number above 0.');
  }
  return id;
}

/**
 * A comma-separated list, `?source=API,WebInterface` - or the same given
 * twice, `?source=API&source=WebInterface`, which Express hands over as an
 * array and which was dropped without a word (review M19, 2026-11-22). Empty
 * means no filter.
 */
export function parseList(raw: unknown): string[] | undefined {
  const parts = Array.isArray(raw) ? raw : [raw];
  if (!parts.every((p) => p === undefined || typeof p === 'string')) {
    throw new HttpError(400, 'invalid_list', 'A list must be words separated by commas.');
  }
  const values = (parts as (string | undefined)[])
    .flatMap((p) => (p ?? '').split(','))
    .map((s) => s.trim())
    .filter(Boolean);
  return values.length ? values : undefined;
}

/**
 * `?bucket=`, bucket keys - a list as above, in any case: `antibiotics,weightloss`.
 * Checked against the buckets there are, which are rows, not a list in the code,
 * so `known` reads them - only when a bucket is asked for. Absent when empty.
 * The queue (B27) and Admin > Leads (B29).
 */
export async function parseBuckets(raw: unknown, known: () => Promise<string[]>): Promise<string[] | undefined> {
  const asked = parseList(raw)?.map((key) => key.toLowerCase());
  if (!asked) return undefined;
  const keys = await known();
  if (asked.some((key) => !keys.includes(key))) {
    throw new HttpError(400, 'invalid_bucket', `Bucket must be one of: ${keys.join(', ')}.`);
  }
  return asked;
}

/**
 * `?bucket=`, one bucket's key, in any case - a page that shows one bucket at a
 * time: Admin > Configuration (B31). Absent or empty: none asked for. One that
 * is not a bucket, or more than one - a list, or given twice - is refused,
 * `invalid_bucket`, naming the buckets there are; `known` reads them only when
 * one is asked for.
 */
export async function parseBucket(raw: unknown, known: () => Promise<string[]>): Promise<string | undefined> {
  if (raw === undefined || raw === '') return undefined;
  const key = typeof raw === 'string' ? raw.trim().toLowerCase() : null;
  if (key === '') return undefined;
  const keys = await known();
  if (key === null || !keys.includes(key)) {
    throw new HttpError(400, 'invalid_bucket', `Bucket must be one of: ${keys.join(', ')}.`);
  }
  return key;
}

/**
 * `?q=`, a search: trimmed, absent when empty. Given twice it is refused -
 * which search was meant cannot be told, and it was dropped without a word
 * (review M19).
 */
export function parseSearch(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') throw new HttpError(400, 'invalid_q', 'Search for one thing at a time.');
  return raw.trim() || undefined;
}

/**
 * A list's `?page=`: 1 when absent, else a whole number from 1 to `MAX_PAGE`.
 * It goes into the statement as an offset, so anything else - `2.5`, `1e30` -
 * is refused here rather than turned into an error there. Shared by Admin >
 * Leads and the DNC list, which had no upper bound: `?page=1e20` was a 500
 * (review M17, 2026-11-22).
 */
export const MAX_PAGE = 100_000;

export function parsePage(raw: unknown): number {
  if (raw === undefined || raw === '') return 1;
  const page = Number(raw);
  if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE) {
    throw new HttpError(400, 'invalid_page', 'Page must be a whole number from 1.');
  }
  return page;
}

/**
 * Free text from someone signed in - a note on a lead or a list customer (C22),
 * an agent's text. Trimmed, required, and capped well above anything anyone types
 * on purpose - the limit is there so a runaway client cannot fill a column, not to
 * ration what anyone can say. Moved here from the lead's routes for a list
 * customer's notes, so a note is checked the same on both.
 */
export function parseBody(raw: unknown, field = 'body', max = 5000): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new HttpError(400, 'invalid_body', `${field} is required.`);
  }
  const text = raw.trim();
  if (text.length > max) {
    throw new HttpError(400, 'body_too_long', `${field} must be ${max} characters or fewer.`);
  }
  return text;
}
