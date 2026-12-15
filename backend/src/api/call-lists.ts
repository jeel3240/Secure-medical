/**
 * `/api/call-lists` - uploaded call lists, docs/CALL-LISTS.md.
 *
 * Every signed-in person, agents too (Jeel, 2026-12-14: anyone uploads, starts
 * and pauses a list) - so it is a page of everyone's, not under the read-only
 * Admin. Each change records itself in the activity log, in the database layer.
 *
 * - `PUT /:id/lines` - a list's seven lines and the name its calls give, in any
 *   state (C09).
 */

import { Router, type Request } from 'express';
import { checkLines, LINE_NAMES, linkLength, type ListLines } from '../core/list-lines';
import { log } from '../lib/log';
import { requireAuth, requirePasswordChanged } from './auth/middleware';
import type { AppDeps } from './deps';
import { asyncHandler, HttpError } from './http';

/** The longest name a list's calls give (`call_lists_caller_name_length`). */
export const MAX_CALLER_NAME_LENGTH = 50;

/**
 * The address a form link starts with, for the length the form text is checked
 * at: `PUBLIC_URL`. Without it - calling not set up here - a long one stands in,
 * so a text saved now still fits one with the real address (C17 gives the form
 * its own).
 */
export function formLinkBase(deps: AppDeps): string {
  return deps.twilio?.publicUrl ?? `https://${'x'.repeat(52)}`;
}

/** The list's id in the path, or 404: a list that is not a positive whole number does not exist. */
function listIdOf(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(404, 'not_found', 'No such list.');
  return id;
}

/** The caller's name as sent: trimmed, 1 to 50 characters - else 400. */
export function callerNameOf(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (name.length < 1 || name.length > MAX_CALLER_NAME_LENGTH) {
    throw new HttpError(400, 'invalid_caller_name', `The caller's name must be 1 to ${MAX_CALLER_NAME_LENGTH} characters.`);
  }
  return name;
}

export function callListsRouter(deps: AppDeps): Router {
  const router = Router();
  router.use(requireAuth(deps), requirePasswordChanged);

  router.put(
    '/:id/lines',
    asyncHandler(async (req, res) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/call-lists') as typeof import('../db/call-lists');
      const listId = listIdOf(req);
      const body = (req.body ?? {}) as { lines?: Record<string, unknown>; callerName?: unknown };
      const lines = {} as ListLines;
      for (const n of LINE_NAMES) {
        const value = body.lines?.[n];
        lines[n] = typeof value === 'string' ? value.trim() : '';
      }
      const callerName = callerNameOf(body.callerName);
      const fault = checkLines(lines, linkLength(formLinkBase(deps)));
      if (fault) {
        res.status(400).json({ error: 'invalid_lines', line: fault.line, fault: fault.fault, message: 'These lines cannot be saved.' });
        return;
      }
      const result = await db.changeLines(listId, lines, callerName, req.user!.id);
      if (!result) throw new HttpError(404, 'not_found', 'No such list.');
      log.info('call_list.lines_changed', { listId, lines: result.changed, userId: req.user!.id });
      res.json(result);
    })
  );

  return router;
}
