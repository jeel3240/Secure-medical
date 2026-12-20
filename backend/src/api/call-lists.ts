/**
 * `/api/call-lists` - uploaded call lists, docs/CALL-LISTS.md.
 *
 * Every signed-in person, agents too (Jeel, 2026-12-14: anyone uploads, starts
 * and pauses a list) - so it is a page of everyone's, not under the read-only
 * Admin. Each change records itself in the activity log, in the database layer.
 *
 * - `POST /` - a CSV file as the body, stored as a draft (C07);
 * - `GET /`, `GET /:id` - every list, or one, with its numbers (C07);
 * - `POST /:id/start`, `/pause`, `/resume`, `/cancel` - a person moves a list (C08);
 * - `PUT /:id/lines` - a list's seven lines, in any state (C09) - the name its
 *   calls give is Seri's on every list (`LIST_CALLER_NAME`); `GET /:id/lines` - them, to edit (C20);
 * - `GET /buckets` - each bucket's key and name, for the upload's picker (C20):
 *   Admin > Configuration's read is a superadmin's;
 * - `GET /:id/customers` - a list's customers, 50 a page, filtered and searched (C21);
 * - `GET /:id/results.csv` - the results file, recorded (C25); `?columns=` - some of
 *   its columns, by key (C30).
 */

import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { ALL_RESULT_COLUMNS, readCustomerCsv, readResultColumns, writeResultsCsv, type ResultColumn } from '../core/call-list-file';
import { CUSTOMER_STATUSES, LIST_ACTIONS, RESULT_FILTERS, type CustomerStatus, type ResultFilter } from '../core/call-lists';
import { checkLines, LINE_NAMES, LIST_CALLER_NAME, linkLength, type ListLines } from '../core/list-lines';
import { log } from '../lib/log';
import { formAddress } from '../twilio-settings';
import { requireAuth, requirePasswordChanged } from './auth/middleware';
import type { AppDeps } from './deps';
import { parsePage, parseSearch } from './filters';
import { asyncHandler, HttpError } from './http';

/** The longest list name (`call_lists_name_length`). */
export const MAX_LIST_NAME_LENGTH = 100;

/** The largest file taken: a 100,000-row file of the five columns is a fraction of it. */
export const MAX_UPLOAD = '20mb';

/** The file's name as kept: the browser's, cut to this. */
const MAX_FILE_NAME_LENGTH = 255;

/**
 * The address a form link starts with, for the length the form text is checked
 * at: `FORM_PUBLIC_URL`, else `PUBLIC_URL` (`formAddress`, C17) - the address the
 * text holds. Without either - calling not set up here - a long one stands in,
 * so a text saved now still fits one with the real address.
 */
export function formLinkBase(deps: AppDeps): string {
  return deps.twilio ? formAddress(deps.twilio) : `https://${'x'.repeat(52)}`;
}

/** What a refused move says. */
const MOVE_REFUSALS = {
  wrong_state: 'The list cannot do that from where it is now.',
  lists_off: 'List calls are off on this server.',
} as const;

/** The list's id in the path, or 404: a list that is not a positive whole number does not exist. */
function listIdOf(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(404, 'not_found', 'No such list.');
  return id;
}

/**
 * `?result=` on a list's customers: `to_call`, a result, or a reason set aside -
 * absent or empty for every customer. Anything else, or given twice, is refused
 * as every bad filter is (`filters.ts`).
 */
export function resultFilterOf(raw: unknown): ResultFilter | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (typeof raw !== 'string' || !(RESULT_FILTERS as readonly string[]).includes(raw)) {
    throw new HttpError(400, 'invalid_result', `Result must be one of: ${RESULT_FILTERS.join(', ')}.`);
  }
  return raw as ResultFilter;
}

/** `?status=` on a list's customers: `sms`, `email` or `remove` - absent or empty for every customer; else 400. */
export function statusFilterOf(raw: unknown): CustomerStatus | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (typeof raw !== 'string' || !(CUSTOMER_STATUSES as readonly string[]).includes(raw)) {
    throw new HttpError(400, 'invalid_status', `Status must be one of: ${CUSTOMER_STATUSES.join(', ')}.`);
  }
  return raw as CustomerStatus;
}

/**
 * The columns a download asked for (C30): none asked, every one; else the keys,
 * separated by commas (`readResultColumns`) - a key that is no column, none, or the
 * parameter given twice is 400 `invalid_columns`, before anything is read.
 */
function resultColumnsOf(raw: unknown): readonly ResultColumn[] {
  if (raw === undefined) return ALL_RESULT_COLUMNS;
  const columns = typeof raw === 'string' ? readResultColumns(raw) : null;
  if (!columns) throw new HttpError(400, 'invalid_columns', "Pick at least one of the results file's columns.");
  return columns;
}

/**
 * The results file's name, from the list's: `<name> results.csv` - in plain
 * letters, digits, spaces, dots, dashes and underscores for browsers that read
 * only `filename`, and as it is in `filename*` for the rest (RFC 6266).
 */
export function resultsDisposition(listName: string): string {
  const file = `${listName} results.csv`;
  const plain = file.replace(/[^A-Za-z0-9 ._-]/g, '_');
  const encoded = encodeURIComponent(file).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

/** The list's name as sent: trimmed, 1 to 100 characters - else 400. */
function listNameOf(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (name.length < 1 || name.length > MAX_LIST_NAME_LENGTH) {
    throw new HttpError(400, 'invalid_name', `A list's name must be 1 to ${MAX_LIST_NAME_LENGTH} characters.`);
  }
  return name;
}

/**
 * The file as the body, as text - its own parser, since the app's JSON limit is
 * 100 kB. A file over `MAX_UPLOAD` is 413 here rather than the unhandled error
 * the parser's would otherwise become.
 */
const fileBody = (() => {
  const parse = express.text({ type: ['text/csv', 'text/plain', 'application/vnd.ms-excel'], limit: MAX_UPLOAD });
  return (req: Request, res: Response, next: NextFunction) =>
    parse(req, res, (err?: unknown) => {
      if (err && typeof err === 'object' && (err as { type?: string }).type === 'entity.too.large') {
        res.status(413).json({ error: 'too_large', message: `A list's file can be at most ${MAX_UPLOAD.toUpperCase()}.` });
        return;
      }
      next(err);
    });
})();

export function callListsRouter(deps: AppDeps): Router {
  const router = Router();
  router.use(requireAuth(deps), requirePasswordChanged);

  router.post(
    '/',
    fileBody,
    asyncHandler(async (req, res) => {
      // Required here, not at the top, as every route's database module is: a
      // test that mocks it gets the mock.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/call-lists') as typeof import('../db/call-lists');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { bucketByKey } = require('../db/buckets') as typeof import('../db/buckets');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { pool } = require('../db/pool') as typeof import('../db/pool');

      const name = listNameOf(req.query.name);
      const bucketId = typeof req.query.bucket === 'string' ? await bucketByKey(pool, req.query.bucket) : null;
      if (bucketId === null) throw new HttpError(400, 'unknown_bucket', 'No such bucket.');
      const fileName = typeof req.query.fileName === 'string' ? req.query.fileName.trim().slice(0, MAX_FILE_NAME_LENGTH) || null : null;

      // Not text of a type taken: nothing to read.
      const read = typeof req.body === 'string' ? readCustomerCsv(req.body) : { error: 'not_csv' as const };
      if ('error' in read) {
        res.status(400).json({ error: read.error, ...(read.line === undefined ? {} : { line: read.line }), message: 'This file cannot be read.' });
        return;
      }

      // Every list's calls give Seri's name - not asked for (Jeel, 2026-12-16).
      const listId = await db.createList({ name, bucketId, callerName: LIST_CALLER_NAME, fileName, rows: read.rows, by: req.user!.id });
      const summary = (await db.listSummary(listId))!;
      log.info('call_list.uploaded', { listId, rows: summary.rows, toCall: summary.toCall, userId: req.user!.id });
      res.status(201).json(summary);
    })
  );

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/call-lists') as typeof import('../db/call-lists');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { readCallListsOn } = require('../db/call-script') as typeof import('../db/call-script');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { pool } = require('../db/pool') as typeof import('../db/pool');
      const [lists, listsOn] = await Promise.all([db.lists(), readCallListsOn(pool)]);
      res.json({ lists, listsOn });
    })
  );

  // Before `/:id`, which would take "buckets" for a list's id.
  router.get(
    '/buckets',
    asyncHandler(async (_req, res) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { listBuckets } = require('../db/buckets') as typeof import('../db/buckets');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { pool } = require('../db/pool') as typeof import('../db/pool');
      res.json((await listBuckets(pool)).map((b) => ({ key: b.key, name: b.name })));
    })
  );

  router.get(
    '/:id/lines',
    asyncHandler(async (req, res) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/call-lists') as typeof import('../db/call-lists');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { pool } = require('../db/pool') as typeof import('../db/pool');
      const words = await db.readListWords(pool, listIdOf(req));
      if (!words) throw new HttpError(404, 'not_found', 'No such list.');
      res.json({ lines: words.lines });
    })
  );

  // The results file (C25): every column, phone numbers included - Jeel,
  // 2026-12-14 - to anyone signed in, each download recorded; or the columns the
  // download picked (C30, Jeel, 2026-12-20).
  router.get(
    '/:id/results.csv',
    asyncHandler(async (req, res) => {
      const listId = listIdOf(req);
      const columns = resultColumnsOf(req.query.columns);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/call-lists') as typeof import('../db/call-lists');
      const results = await db.listResults(listId, req.user!.id, columns);
      if (!results) throw new HttpError(404, 'not_found', 'No such list.');
      log.info('call_list.downloaded', { listId, rows: results.rows.length, userId: req.user!.id });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', resultsDisposition(results.name));
      res.setHeader('Cache-Control', 'no-store');
      res.send(writeResultsCsv(results.header, results.rows));
    })
  );

  router.get(
    '/:id/customers',
    asyncHandler(async (req, res) => {
      // Every filter the request alone can check, before anything is read.
      const listId = listIdOf(req);
      const query = {
        page: parsePage(req.query.page),
        result: resultFilterOf(req.query.result),
        status: statusFilterOf(req.query.status),
        q: parseSearch(req.query.q),
      };
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/call-lists') as typeof import('../db/call-lists');
      const found = await db.listCustomers(listId, query);
      if (!found) throw new HttpError(404, 'not_found', 'No such list.');
      res.json(found);
    })
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/call-lists') as typeof import('../db/call-lists');
      const summary = await db.listSummary(listIdOf(req));
      if (!summary) throw new HttpError(404, 'not_found', 'No such list.');
      res.json(summary);
    })
  );

  // Start, pause, resume, cancel (C08) - anyone signed in (Jeel, 2026-12-14).
  for (const action of LIST_ACTIONS) {
    router.post(
      `/:id/${action}`,
      asyncHandler(async (req, res) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const db = require('../db/call-lists') as typeof import('../db/call-lists');
        const listId = listIdOf(req);
        const moved = await db.moveList(listId, action, req.user!.id);
        if (!moved.ok) {
          if (moved.reason === 'not_found') throw new HttpError(404, 'not_found', 'No such list.');
          throw new HttpError(409, moved.reason, MOVE_REFUSALS[moved.reason]);
        }
        log.info('call_list.moved', { listId, action, from: moved.from, to: moved.to, setAside: moved.setAside, userId: req.user!.id });
        res.json(await db.listSummary(listId));
      })
    );
  }

  router.put(
    '/:id/lines',
    asyncHandler(async (req, res) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/call-lists') as typeof import('../db/call-lists');
      const listId = listIdOf(req);
      const body = (req.body ?? {}) as { lines?: Record<string, unknown> };
      const lines = {} as ListLines;
      for (const n of LINE_NAMES) {
        const value = body.lines?.[n];
        lines[n] = typeof value === 'string' ? value.trim() : '';
      }
      const fault = checkLines(lines, linkLength(formLinkBase(deps)));
      if (fault) {
        res.status(400).json({ error: 'invalid_lines', line: fault.line, fault: fault.fault, message: 'These lines cannot be saved.' });
        return;
      }
      const result = await db.changeLines(listId, lines, req.user!.id);
      if (!result) throw new HttpError(404, 'not_found', 'No such list.');
      log.info('call_list.lines_changed', { listId, lines: result.changed, userId: req.user!.id });
      res.json(result);
    })
  );

  return router;
}
