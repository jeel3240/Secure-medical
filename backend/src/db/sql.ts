/**
 * Small SQL helpers shared by more than one query. Nothing here imports the
 * pool - each takes what it needs - so any module can use them without pulling
 * in `src/config`, which exits the process when an env var is missing (the
 * route and flow tests build without a full environment).
 */

/**
 * Escapes what someone typed for LIKE / ILIKE, so a search box holding "%" or
 * "_" matches those characters rather than acting as a wildcard. Backslash is
 * LIKE's own default escape character, so no ESCAPE clause is needed.
 *
 * One copy, 2026-09-28. The queue had it right; the DNC list had a copy whose
 * template literal produced the text "${c}" in place of the escape, so its
 * escaping never worked (its check only proved "%" matched nothing, which the
 * broken version also did); and Admin > Leads did not escape at all.
 */
export function likeLiteral(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * The search box on the queue and Admin > Leads: what was typed, in the lead's
 * name, or its digits in the phone - so "(602) 555-0147" finds +16025550147.
 * Pushes its two values onto `values` and gives the clause, for `l` (leads).
 * One copy since review Q5, 2026-11-23 - the two screens had it word for word.
 */
export function leadSearchSql(values: unknown[], typed: string): string {
  // Escaped, so a "%" or "_" in the box is that character, not a wildcard.
  values.push(`%${likeLiteral(typed.toLowerCase())}%`);
  const like = `$${values.length}`;
  values.push(`%${typed.replace(/\D/g, '')}%`);
  const digits = `$${values.length}`;
  return `(
      lower(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')) LIKE ${like}
      OR (${digits} <> '%%' AND l.phone LIKE ${digits})
    )`;
}

/**
 * A list of constant words for `IN (...)`, inlined: `'closed', 'sold'`. Only
 * for values written in this codebase, never from a request - and each is
 * checked to be a plain word (small letters, `_`, `.`), so a typo cannot make
 * SQL of it. One copy since review Q5, 2026-11-23: there were three, and one
 * quietly dropped bad characters where the others threw.
 */
export function wordList(words: readonly string[]): string {
  return words
    .map((word) => {
      if (!/^[a-z_.]+$/.test(word)) throw new Error(`Not a plain word for SQL: ${word}`);
      return `'${word}'`;
    })
    .join(', ');
}

/** Anything with a `query` method: the pool, or a client inside a transaction. */
export interface Querier {
  query: (sql: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
}

export const DEFAULT_EXPIRY_DAYS = 7;

/**
 * `settings.expiry_days`, as a positive number of days - 7 when it is missing
 * or not a positive number.
 *
 * One reader for the four places that need it (the poller, the retry, the
 * reply flow, the expiry sweep). Two of them used the raw text, so a bad value
 * would have gone into an `interval` and failed the send's bookkeeping.
 */
export async function readExpiryDays(q: Querier): Promise<number> {
  const { rows } = await q.query(`SELECT value FROM settings WHERE key = 'expiry_days'`);
  return expiryDays(rows[0]?.value);
}

/**
 * Whether an open conversation is past its deadline - STATE-MACHINE.md,
 * "Expiry": its `expires_at`, set by whatever was last sent, or for one with
 * none - its opener never went - `created_at` plus `expiry_days`. `prefix` is
 * the table's alias with its dot (`'c.'`), or empty; `daysParam` the placeholder
 * holding the days. The sweep's rule (`worker/expiry.ts`), and taking a person in
 * (`db/take-in.ts`, B23) - one copy, so the two never disagree.
 */
export function pastExpirySql(prefix: string, daysParam: string): string {
  return `COALESCE(${prefix}expires_at, ${prefix}created_at + (${daysParam} || ' days')::interval) <= now()`;
}

/** `expiry_days` as every reader takes it - Configuration's page too (review M17): `DEFAULT_EXPIRY_DAYS` unless above 0. */
export function expiryDays(raw: unknown): number {
  const days = Number(raw);
  return raw !== undefined && raw !== null && Number.isFinite(days) && days > 0 ? days : DEFAULT_EXPIRY_DAYS;
}

/** How often the worker polls when `poll_interval_seconds` says nothing usable - migration 005. */
export const DEFAULT_POLL_INTERVAL_SECONDS = 30;

/**
 * `poll_interval_seconds` as the worker takes it, and so as Admin > Leads says
 * it (review M17, 2026-11-22: that page read 60 by default, and took 0 at its
 * word): `DEFAULT_POLL_INTERVAL_SECONDS` unless above 0.
 */
export function pollIntervalSeconds(raw: unknown): number {
  const seconds = Number(raw);
  return raw !== undefined && raw !== null && Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_POLL_INTERVAL_SECONDS;
}

/**
 * Whether `tz` is an IANA time zone this server knows - "America/Los_Angeles",
 * "Asia/Kolkata", "UTC". Checked with Intl, and against a strict character set
 * so the value is safe to put in SQL as a literal.
 */
export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !/^[A-Za-z0-9_+\-/]{1,64}$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * The SQL for midnight today in `tz` - the viewer's day, not the database's.
 *
 * "Today" meant midnight UTC until 2026-09-28, because the database runs in
 * UTC. For a call center on US time that made today end in the afternoon: a
 * callback at 9 PM Pacific was already "tomorrow", and after 5 PM the Today tab
 * showed tomorrow's. Found in review; Jeel's choice was each viewer's own zone.
 *
 * `tz` must pass `isTimeZone` - the routes check it and refuse anything else -
 * and is checked again here, since it goes into the SQL as a literal.
 */
export function startOfTodaySql(tz = 'UTC'): string {
  if (!isTimeZone(tz)) throw new Error(`Not a time zone: ${tz}`);
  return `(date_trunc('day', now() AT TIME ZONE '${tz}') AT TIME ZONE '${tz}')`;
}

/**
 * When the viewer's next day begins - their midnight, worked out on their own
 * clock. Today's start plus a day was 24 hours on, an hour off it on the two
 * days a year the clocks change (review M11, 2026-11-22).
 */
export function startOfTomorrowSql(tz = 'UTC'): string {
  if (!isTimeZone(tz)) throw new Error(`Not a time zone: ${tz}`);
  return `((date_trunc('day', now() AT TIME ZONE '${tz}') + interval '1 day') AT TIME ZONE '${tz}')`;
}
