/**
 * Call lists in the database - docs/CALL-LISTS.md; the tables are SCHEMA.md's
 * `call_lists` and `list_customers`.
 *
 * Every change to a list records itself in `activity_log` in the same
 * transaction, keeping what it replaced (AUDIT.md): a list's words are
 * overwritten on its row, so the record is where the old ones survive.
 */
import type { Pool, PoolClient } from 'pg';
import { ALL_RESULT_COLUMNS, type FileRow, readablePhone, RESULT_COLUMNS, type ResultColumn } from '../core/call-list-file';
import {
  CUSTOMERS_PAGE_SIZE,
  isSetAside,
  needsListsOn,
  nextListState,
  resultWord,
  SET_ASIDE_REASONS,
  STATUS_WORDS,
  type CustomerStatus,
  type ListAction,
  type ListState,
  type ResultFilter,
  type SetAsideReason,
} from '../core/call-lists';
import { DEFAULT_LIST_LINES, LINE_NAMES, type LineName, type ListLines } from '../core/list-lines';
import type { ListResult } from '../core/list-tries';
import { SOURCE_GRANTS } from '../core/permissions';
import { activityInsertSql, recordActivity } from './activity';
import { readCallHours, readCallListsOn } from './call-script';
import { pool } from './pool';
import { likeLiteral } from './sql';

/** Each line's column on `call_lists`. Names written here, never input. */
const LINE_COLUMNS: Record<LineName, string> = {
  message: 'message',
  ask: 'ask_line',
  formSent: 'form_sent_line',
  voicemail: 'voicemail_line',
  lastVoicemail: 'last_voicemail_line',
  goodbye: 'goodbye_line',
  formText: 'form_text',
};

/** A list's lines and the name its calls give. */
export interface ListWords {
  lines: ListLines;
  callerName: string;
}

const WORDS_SQL = `${LINE_NAMES.map((n) => `${LINE_COLUMNS[n]} AS "${n}"`).join(', ')}, caller_name AS "callerName"`;

function wordsOf(row: Record<string, string>): ListWords {
  const lines = {} as ListLines;
  for (const n of LINE_NAMES) lines[n] = row[n];
  return { lines, callerName: row.callerName };
}

/** A list's words - null for no such list. `forUpdate` locks its row, inside the caller's transaction. */
export async function readListWords(q: Pool | PoolClient, listId: number, forUpdate = false): Promise<ListWords | null> {
  const { rows } = await q.query(`SELECT ${WORDS_SQL} FROM call_lists WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`, [listId]);
  return rows[0] ? wordsOf(rows[0]) : null;
}

/**
 * Changes a list's lines to these - checked already (`checkLines`) - in any
 * state (C09). Only what differs is written, and `list.lines_changed` records
 * each, from and to, with who did it; nothing different, nothing written or
 * recorded. Null for no such list; else the names of what changed. The caller's
 * name is not changed here: every list's is Seri's (Jeel, 2026-12-16).
 */
export async function changeLines(listId: number, lines: ListLines, by: number): Promise<{ changed: LineName[] } | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const was = await readListWords(client, listId, true);
    if (!was) {
      await client.query('ROLLBACK');
      return null;
    }
    const changed = LINE_NAMES.filter((n) => was.lines[n] !== lines[n]);
    if (changed.length === 0) {
      await client.query('COMMIT');
      return { changed: [] };
    }

    const values: unknown[] = [listId];
    const sets: string[] = [];
    for (const n of changed) {
      values.push(lines[n]);
      sets.push(`${LINE_COLUMNS[n]} = $${values.length}`);
    }
    await client.query(`UPDATE call_lists SET ${sets.join(', ')} WHERE id = $1`, values);

    const changes = { listId, lines: Object.fromEntries(changed.map((n) => [n, { from: was.lines[n], to: lines[n] }])) };
    await recordActivity(client, { action: 'list.lines_changed', actorId: by, detail: changes });
    await client.query('COMMIT');
    return { changed };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** The reasons a row is never called - `core/call-lists.ts`, where the routes read them too. */
export { SET_ASIDE_REASONS, type SetAsideReason };

/** Rows written per statement: a 100,000-row file is twenty inserts. */
const INSERT_CHUNK = 5000;

/**
 * Each check after the rows are in, in `CALL-LISTS.md`'s order - each only on a
 * row not set aside already, so a number on the DNC list that is also a lead is
 * `dnc`. A row with no phone went in as `bad_number`, in its insert. "In another
 * list" is a customer of a list calling or paused, not set aside and with no
 * result: one still to call there.
 *
 * Each names the rows to set aside by id, from a join of the list's rows with a
 * set, never a check per row. And `createList` analyses the table once the rows
 * are in, before these: the rows were written in this same transaction, so
 * Postgres had no statistics for them, and planned a 100,000-row list as every
 * row against every other - a correlated `EXISTS` ran for minutes, and so did a
 * join by phone on a second list (C07, found timing full lists). `ANALYZE` in
 * the transaction counts its own new rows.
 */
/**
 * The list's rows still to call whose phone is waiting in another list that is
 * calling or paused - at upload, and again at start (C08). Its result is unset
 * there too, so a customer reached or stopped in another list holds nothing.
 */
const OTHER_LIST_IDS = `SELECT c.id FROM list_customers c
     WHERE c.list_id = $1 AND c.set_aside IS NULL AND c.result IS NULL
       AND c.phone IN (SELECT o.phone FROM list_customers o JOIN call_lists ol ON ol.id = o.list_id
                       WHERE o.list_id <> $1 AND ol.state IN ('calling', 'paused') AND o.set_aside IS NULL AND o.result IS NULL)`;

const SET_ASIDE_SQL: [SetAsideReason, string][] = [
  [
    'dnc',
    `SELECT c.id FROM list_customers c JOIN dnc_list d ON d.phone = c.phone AND d.released_at IS NULL
     WHERE c.list_id = $1 AND c.set_aside IS NULL`,
  ],
  [
    'duplicate',
    // Every row after the file's first with its phone - the first is called.
    `SELECT w.id FROM (
       SELECT c.id, c.set_aside, row_number() OVER (PARTITION BY c.phone ORDER BY c.row_number) AS nth
       FROM list_customers c WHERE c.list_id = $1 AND c.phone IS NOT NULL
     ) w WHERE w.nth > 1 AND w.set_aside IS NULL`,
  ],
  ['already_lead', `SELECT c.id FROM list_customers c JOIN leads l ON l.phone = c.phone WHERE c.list_id = $1 AND c.set_aside IS NULL`],
  ['other_list', OTHER_LIST_IDS],
];

/** The statement setting aside the rows `SET_ASIDE_SQL`'s query names. */
function setAsideStatement(ids: string): string {
  return `UPDATE list_customers lc SET set_aside = $2 FROM (${ids}) s WHERE lc.id = s.id`;
}

/**
 * Stores an uploaded file as a list, a draft - C07, `CALL-LISTS.md`, "A list's
 * life". One transaction: the list with the default lines, every row of the file
 * with its line, then the rows set aside, and `list.uploaded` - all or nothing,
 * so a failure part-way stores neither list nor record. Returns the list's id.
 */
export async function createList(opts: {
  name: string;
  bucketId: number;
  callerName: string;
  fileName: string | null;
  rows: FileRow[];
  by: number;
}): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const columns = LINE_NAMES.map((n) => LINE_COLUMNS[n]);
    const listId: number = (
      await client.query(
        `INSERT INTO call_lists (name, bucket_id, caller_name, file_name, created_by, ${columns.join(', ')})
         VALUES ($1, $2, $3, $4, $5, ${columns.map((_, i) => `$${i + 6}`).join(', ')})
         RETURNING id`,
        [opts.name, opts.bucketId, opts.callerName, opts.fileName, opts.by, ...LINE_NAMES.map((n) => DEFAULT_LIST_LINES[n])]
      )
    ).rows[0].id;

    for (let at = 0; at < opts.rows.length; at += INSERT_CHUNK) {
      const chunk = opts.rows.slice(at, at + INSERT_CHUNK);
      await client.query(
        `INSERT INTO list_customers (list_id, row_number, customer_id, first_name, email, phone_given, phone, product, set_aside)
         SELECT $1, r.line, r.customer_id, r.first_name, r.email, r.phone_given, r.phone, r.product,
                CASE WHEN r.phone IS NULL THEN 'bad_number' END
         FROM unnest($2::int[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[])
              AS r(line, customer_id, first_name, email, phone_given, phone, product)`,
        [
          listId,
          chunk.map((r) => r.line),
          chunk.map((r) => r.customerId),
          chunk.map((r) => r.firstName),
          chunk.map((r) => r.email),
          chunk.map((r) => r.phoneGiven),
          chunk.map((r) => r.phone),
          chunk.map((r) => r.product),
        ]
      );
    }
    // Each customer with a phone may be called (F01): the upload is where the
    // permission comes from, granted with it.
    await client.query(
      `INSERT INTO contact_permissions (phone, kind, source, list_customer_id)
       SELECT c.phone, k.kind, 'list_upload', c.id
       FROM list_customers c CROSS JOIN unnest($2::text[]) AS k(kind)
       WHERE c.list_id = $1 AND c.phone IS NOT NULL
       ORDER BY c.id`,
      [listId, SOURCE_GRANTS.list_upload]
    );
    // Statistics that count the rows just written, so the checks below are planned for them.
    await client.query('ANALYZE list_customers');
    for (const [reason, ids] of SET_ASIDE_SQL) {
      await client.query(setAsideStatement(ids), [listId, reason]);
    }

    const { rows: counted } = await client.query<{ set_aside: SetAsideReason | null; n: number }>(
      `SELECT set_aside, count(*)::int AS n FROM list_customers WHERE list_id = $1 GROUP BY set_aside`,
      [listId]
    );
    const setAside = Object.fromEntries(SET_ASIDE_REASONS.map((r) => [r, counted.find((c) => c.set_aside === r)?.n ?? 0]));
    await recordActivity(client, {
      action: 'list.uploaded',
      actorId: opts.by,
      detail: {
        listId,
        fileName: opts.fileName,
        rows: opts.rows.length,
        toCall: counted.find((c) => c.set_aside === null)?.n ?? 0,
        setAside,
      },
    });
    await client.query('COMMIT');
    return listId;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** A list as the Lists page and a list's page show it: who uploaded it, its state, and its numbers. */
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

const SUMMARY_SQL = `
  SELECT l.id, l.name, l.file_name, l.state, l.created_at, l.started_at, l.done_at,
         b.key AS bucket_key, b.name AS bucket_name, u.id AS by_id, u.name AS by_name, n.*
  FROM call_lists l
  JOIN buckets b ON b.id = l.bucket_id
  JOIN users u ON u.id = l.created_by
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS rows,
           count(*) FILTER (WHERE set_aside IS NULL AND result IS NULL)::int AS to_call,
           count(*) FILTER (WHERE result = 'reached')::int AS reached,
           count(*) FILTER (WHERE result = 'form_sent')::int AS form_sent,
           count(*) FILTER (WHERE result = 'form_filled')::int AS form_filled,
           count(*) FILTER (WHERE result = 'not_reached')::int AS not_reached,
           count(*) FILTER (WHERE result = 'stopped_dnc')::int AS stopped_dnc,
           count(*) FILTER (WHERE result = 'stopped_lead')::int AS stopped_lead,
           ${SET_ASIDE_REASONS.map((r) => `count(*) FILTER (WHERE set_aside = '${r}')::int AS aside_${r}`).join(',\n           ')},
           count(*) FILTER (WHERE status = 'sms')::int AS status_sms,
           count(*) FILTER (WHERE status = 'email')::int AS status_email,
           count(*) FILTER (WHERE status = 'remove')::int AS status_remove
    FROM list_customers lc WHERE lc.list_id = l.id
  ) n`;

/** `SUMMARY_SQL`'s row. */
interface SummaryRow {
  id: number;
  name: string;
  file_name: string | null;
  state: ListSummary['state'];
  created_at: Date;
  started_at: Date | null;
  done_at: Date | null;
  bucket_key: string;
  bucket_name: string;
  by_id: number;
  by_name: string;
  rows: number;
  to_call: number;
  reached: number;
  form_sent: number;
  form_filled: number;
  not_reached: number;
  stopped_dnc: number;
  stopped_lead: number;
  aside_dnc: number;
  aside_bad_number: number;
  aside_duplicate: number;
  aside_already_lead: number;
  aside_other_list: number;
  status_sms: number;
  status_email: number;
  status_remove: number;
}

function summaryOf(r: SummaryRow): ListSummary {
  const at = (v: Date | null) => (v ? new Date(v).toISOString() : null);
  return {
    id: r.id,
    name: r.name,
    bucket: { key: r.bucket_key, name: r.bucket_name },
    fileName: r.file_name,
    state: r.state,
    uploadedBy: { id: r.by_id, name: r.by_name },
    createdAt: new Date(r.created_at).toISOString(),
    startedAt: at(r.started_at),
    doneAt: at(r.done_at),
    rows: r.rows,
    toCall: r.to_call,
    results: {
      reached: r.reached,
      formSent: r.form_sent,
      formFilled: r.form_filled,
      notReached: r.not_reached,
      stoppedDnc: r.stopped_dnc,
      stoppedLead: r.stopped_lead,
    },
    setAside: {
      dnc: r.aside_dnc,
      bad_number: r.aside_bad_number,
      duplicate: r.aside_duplicate,
      already_lead: r.aside_already_lead,
      other_list: r.aside_other_list,
    },
    statuses: { sms: r.status_sms, email: r.status_email, remove: r.status_remove },
  };
}

/** One list's summary - null for no such list. */
export async function listSummary(listId: number): Promise<ListSummary | null> {
  const { rows } = await pool.query<SummaryRow>(`${SUMMARY_SQL} WHERE l.id = $1`, [listId]);
  return rows[0] ? summaryOf(rows[0]) : null;
}

/**
 * The lock every list start takes, so two starts at once run one after the
 * other and the second sees the first's customers as waiting (C08): without it,
 * two lists sharing a phone started together could each keep it, and call it
 * twice.
 */
export const LIST_START_LOCK = 'call_list_start';

/** Why a move was refused. */
export type MoveRefusal = 'not_found' | 'wrong_state' | 'lists_off';

/** The activity action for each move. */
const MOVE_ACTIONS: Record<ListAction, 'list.started' | 'list.paused' | 'list.resumed' | 'list.cancelled'> = {
  start: 'list.started',
  pause: 'list.paused',
  resume: 'list.resumed',
  cancel: 'list.cancelled',
};

/**
 * A person moves a list - C08, `CALL-LISTS.md`, "A list's life": start a draft,
 * pause a list calling, resume one paused, cancel a draft. One transaction, the
 * list's row locked: refused `wrong_state` from any other state, and a start or
 * resume `lists_off` while the server's switch is off (`call_lists_on`). A start
 * first takes `LIST_START_LOCK`, sets aside every row whose phone is now waiting
 * in another calling or paused list (`other_list`), and writes `started_at`. Each
 * move records itself, with who, from and to; a refusal changes and records
 * nothing.
 */
export async function moveList(
  listId: number,
  action: ListAction,
  by: number
): Promise<{ ok: true; from: ListState; to: ListState; setAside: number } | { ok: false; reason: MoveRefusal }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (action === 'start') await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [LIST_START_LOCK]);
    const { rows } = await client.query<{ state: ListState }>(`SELECT state FROM call_lists WHERE id = $1 FOR UPDATE`, [listId]);
    const refuse = async (reason: MoveRefusal) => {
      await client.query('ROLLBACK');
      return { ok: false as const, reason };
    };
    if (!rows[0]) return await refuse('not_found');
    const from = rows[0].state;
    const to = nextListState(from, action);
    if (to === 'wrong_state') return await refuse('wrong_state');
    if (needsListsOn(action) && !(await readCallListsOn(client))) return await refuse('lists_off');

    let setAside = 0;
    if (action === 'start') {
      setAside = (await client.query(setAsideStatement(OTHER_LIST_IDS), [listId, 'other_list'])).rowCount ?? 0;
      await client.query(`UPDATE call_lists SET state = $2, started_at = now() WHERE id = $1`, [listId, to]);
    } else {
      await client.query(`UPDATE call_lists SET state = $2 WHERE id = $1`, [listId, to]);
    }
    await recordActivity(client, {
      action: MOVE_ACTIONS[action],
      actorId: by,
      detail: { listId, from, to, ...(action === 'start' ? { setAside } : {}) },
    });
    await client.query('COMMIT');
    return { ok: true, from, to, setAside };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Finishes every list calling or paused with nobody left to call - each customer
 * set aside or with a result: `done`, `done_at` written, `list.done` by the
 * system, in the caller's transaction (C11). Every look runs it, whatever the
 * hour, after the stops (`stopUnreachableListCustomers`), so a list never waits
 * for ever on a customer nobody will call. Returns how many.
 */
export async function finishDoneLists(q: PoolClient): Promise<number> {
  const { rowCount } = await q.query(
    `WITH finished AS (
       UPDATE call_lists l SET state = 'done', done_at = now()
       FROM (SELECT id, state AS was FROM call_lists WHERE state IN ('calling', 'paused') FOR UPDATE) f
       WHERE l.id = f.id
         AND NOT EXISTS (SELECT 1 FROM list_customers lc WHERE lc.list_id = l.id AND lc.set_aside IS NULL AND lc.result IS NULL)
       RETURNING l.id, f.was
     )
     ${activityInsertSql}
     SELECT NULL::int, 'list.done', NULL::int, NULL::int, jsonb_build_object('listId', id, 'from', was, 'to', 'done') FROM finished`
  );
  return rowCount ?? 0;
}

/** Every list, newest first. */
export async function lists(): Promise<ListSummary[]> {
  const { rows } = await pool.query<SummaryRow>(`${SUMMARY_SQL} ORDER BY l.created_at DESC, l.id DESC`);
  return rows.map(summaryOf);
}

/** A customer as a list's page shows it (C21): the file's values, and where it stands. */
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

/** What a list's customers are read by: a page from 1, a Result filter, a status, a search. */
export interface ListCustomersQuery {
  page?: number;
  result?: ResultFilter;
  status?: CustomerStatus;
  /** Matched in the first name or the Customer ID, case ignored. */
  q?: string;
}

export interface ListCustomersPage {
  customers: ListCustomerRow[];
  /** Every customer the filters let through, on any page. */
  total: number;
  page: number;
  pageSize: number;
}

/**
 * A list's customers, 50 a page in the file's order - C21, `CALL-LISTS.md`, "The
 * Lists page". Filtered by Result - to call, a result, or a reason set aside - and
 * by status, and searched in the first name or the Customer ID, case ignored, what
 * is typed taken as itself (`likeLiteral`). One statement: the count of every
 * customer the filters let through, and the page, read in the file's order from
 * `list_customers_one_per_row`. Null for no such list.
 */
export async function listCustomers(listId: number, query: ListCustomersQuery = {}): Promise<ListCustomersPage | null> {
  const page = query.page ?? 1;
  const values: unknown[] = [listId];
  const where = ['c.list_id = l.id'];
  if (query.result === 'to_call') where.push('c.set_aside IS NULL AND c.result IS NULL');
  else if (query.result) {
    values.push(query.result);
    where.push(`${isSetAside(query.result) ? 'c.set_aside' : 'c.result'} = $${values.length}`);
  }
  if (query.status) {
    values.push(query.status);
    where.push(`c.status = $${values.length}`);
  }
  if (query.q) {
    values.push(`%${likeLiteral(query.q)}%`);
    where.push(`(c.first_name ILIKE $${values.length} OR c.customer_id ILIKE $${values.length})`);
  }
  const filter = where.join(' AND ');

  const { rows } = await pool.query(
    `SELECT t.total, p.*
     FROM call_lists l
     CROSS JOIN LATERAL (SELECT count(*)::int AS total FROM list_customers c WHERE ${filter}) t
     LEFT JOIN LATERAL (
       SELECT c.id, c.row_number, c.customer_id, c.first_name, c.phone, c.phone_given, c.tries, c.result, c.set_aside, c.status
       FROM list_customers c WHERE ${filter}
       ORDER BY c.row_number
       LIMIT ${CUSTOMERS_PAGE_SIZE} OFFSET ${(page - 1) * CUSTOMERS_PAGE_SIZE}
     ) p ON true
     WHERE l.id = $1
     ORDER BY p.row_number`,
    values
  );
  if (!rows[0]) return null;
  return {
    customers: rows
      .filter((r) => r.id !== null)
      .map((r) => ({
        id: r.id,
        row: r.row_number,
        customerId: r.customer_id,
        firstName: r.first_name,
        phone: r.phone,
        phoneGiven: r.phone_given,
        tries: r.tries,
        result: r.result,
        setAside: r.set_aside,
        status: r.status,
      })),
    total: rows[0].total,
    page,
    pageSize: CUSTOMERS_PAGE_SIZE,
  };
}

/**
 * The results file's header (`CALL-LISTS.md`, "The results"): the columns given -
 * every one unless a download picked some out (C30) - in the file's order, each
 * date named with `zone`, the calling time zone.
 */
export function resultsHeader(zone: string, columns: readonly ResultColumn[] = ALL_RESULT_COLUMNS): string[] {
  return RESULT_COLUMNS.filter((c) => columns.includes(c.key)).map((c) => (c.dated ? `${c.name} (${zone})` : c.name));
}

/** A date as the results file writes it: in the zone given, to the minute. */
const RESULT_DATE = `'YYYY-MM-DD HH24:MI'`;

/**
 * A list's results - C25, `CALL-LISTS.md`, "The results": every row of the file
 * in its order, with `resultsHeader`'s columns, and `list.downloaded` with how
 * many, by who - in one transaction, so no download goes unrecorded. The file's
 * values as given, but a read phone as `(602) 555-0105` (`readablePhone`), so
 * every phone comes back in one shape; the result in words; the last call placed (one never placed
 * reached no one); the form's text first sent and the form first filled; the
 * status, set by a rep's name or "Form", and when; the newest version of the
 * details, from whom and when; who confirmed the email and when, only while that
 * email is the newest; and whether the phone is on the DNC list now, by a join.
 * Dates in the calling time zone (`auto_call_time_zone`). Null for no such list.
 *
 * `columns`: the ones a download picked (C30) - every one when not given - each
 * row and the header holding those alone, in the file's order; the record names
 * them only when some were left out.
 */
export async function listResults(
  listId: number,
  by: number,
  columns: readonly ResultColumn[] = ALL_RESULT_COLUMNS
): Promise<{ name: string; header: string[]; rows: (string | number | null)[][] } | null> {
  // Its own transaction, as `moveList`'s: `inTransaction` is `db/list-dial.ts`'s,
  // which imports this file.
  const q = await pool.connect();
  try {
    await q.query('BEGIN');
    const list = (await q.query(`SELECT name FROM call_lists WHERE id = $1`, [listId])).rows[0];
    if (!list) {
      await q.query('ROLLBACK');
      return null;
    }
    const zone = (await readCallHours(q)).timeZone;
    const date = (column: string) => `to_char(${column} AT TIME ZONE $2, ${RESULT_DATE})`;
    const { rows } = await q.query(
      `SELECT lc.customer_id, lc.first_name, lc.phone, lc.phone_given, lc.email, lc.product, lc.result, lc.set_aside, lc.tries,
              ${date('lastcall.at')} AS last_call, ${date('sent.at')} AS form_sent, ${date('filled.at')} AS form_filled,
              lc.status, CASE lc.status_from WHEN 'form' THEN 'Form' ELSE su.name END AS status_by, ${date('lc.status_at')} AS status_at,
              nd.phone AS d_phone, nd.email AS d_email, nd.street, nd.apt, nd.city, nd.state, nd.zip,
              CASE nd.source WHEN 'form' THEN 'Form' WHEN 'seri' THEN 'Seri' ELSE du.name END AS details_by, ${date('nd.created_at')} AS details_at,
              CASE WHEN lc.email_checked = COALESCE(ne.email, lc.email) THEN eu.name END AS checked_by,
              CASE WHEN lc.email_checked = COALESCE(ne.email, lc.email) THEN ${date('lc.email_checked_at')} END AS checked_at,
              d.phone IS NOT NULL AS on_dnc
       FROM list_customers lc
       LEFT JOIN users su ON su.id = lc.status_by
       LEFT JOIN users eu ON eu.id = lc.email_checked_by
       LEFT JOIN dnc_list d ON d.phone = lc.phone AND d.released_at IS NULL
       LEFT JOIN LATERAL (
         SELECT max(COALESCE(c.started_at, c.created_at)) AS at FROM calls c
         -- The robot's calls: a customer calling back (E09) is not one of the list's calls, nor Seri's next-day call (F26).
         WHERE c.list_customer_id = lc.id AND c.direction = 'automated' AND c.call_back_of IS NULL AND c.script_result IS DISTINCT FROM 'not_placed'
       ) lastcall ON true
       LEFT JOIN LATERAL (
         SELECT min(t.created_at) AS at FROM list_texts t WHERE t.list_customer_id = lc.id AND t.state IN ('sending', 'sent')
       ) sent ON true
       LEFT JOIN LATERAL (
         SELECT min(f.created_at) AS at FROM list_customer_details f WHERE f.list_customer_id = lc.id AND f.source = 'form'
       ) filled ON true
       LEFT JOIN LATERAL (
         SELECT x.* FROM list_customer_details x WHERE x.list_customer_id = lc.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1
       ) nd ON true
       LEFT JOIN users du ON du.id = nd.user_id
       LEFT JOIN LATERAL (
         SELECT y.email FROM list_customer_details y
         WHERE y.list_customer_id = lc.id AND y.email IS NOT NULL ORDER BY y.created_at DESC, y.id DESC LIMIT 1
       ) ne ON true
       WHERE lc.list_id = $1
       ORDER BY lc.row_number`,
      [listId, zone]
    );
    const picked = ALL_RESULT_COLUMNS.filter((k) => columns.includes(k));
    const some = picked.length < ALL_RESULT_COLUMNS.length;
    await recordActivity(q, { action: 'list.downloaded', actorId: by, detail: { listId, rows: rows.length, ...(some ? { columns: picked } : {}) } });
    await q.query('COMMIT');
    return {
      name: list.name,
      header: resultsHeader(zone, picked),
      rows: rows.map((r) => {
        const all: Record<ResultColumn, string | number | null> = {
          customer_id: r.customer_id,
          first_name: r.first_name,
          phone: r.phone ? readablePhone(r.phone) : r.phone_given,
          email: r.email,
          product: r.product,
          result: resultWord(r.result, r.set_aside),
          tries: r.tries,
          last_call: r.last_call,
          form_sent: r.form_sent,
          form_filled: r.form_filled,
          status: r.status ? STATUS_WORDS[r.status as keyof typeof STATUS_WORDS] : null,
          status_by: r.status_by,
          status_at: r.status_at,
          details_phone: r.d_phone ? readablePhone(r.d_phone) : null,
          details_email: r.d_email,
          street: r.street,
          apt: r.apt,
          city: r.city,
          state: r.state,
          zip: r.zip,
          details_from: r.details_by,
          details_at: r.details_at,
          email_confirmed_by: r.checked_by,
          email_confirmed_at: r.checked_at,
          on_dnc: r.on_dnc ? 'yes' : 'no',
        };
        return picked.map((k) => all[k]);
      }),
    };
  } catch (err) {
    await q.query('ROLLBACK');
    throw err;
  } finally {
    q.release();
  }
}
