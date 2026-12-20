/**
 * `/api/form` - a list customer's form, docs/CALL-LISTS.md, "The form" (C18).
 *
 * The one route under `/api` but the webhooks that needs no session: whoever holds
 * a customer's link - texted after they pressed 2 - opens it, and the link's code
 * is the only key (`AUTH.md`). So:
 *
 * - a code not shaped as one is 404 before any query;
 * - every request is limited per address, as sign-in's are - the address the
 *   browser's, since the app trusts its one proxy (`app.ts`);
 * - what `GET` gives is picked field by field from `formFor`, so nothing else
 *   about the customer can ride along - never the first name, the file's email
 *   or a rep's details;
 * - the name at the top of the page is the client's, the brand the customer heard
 *   on the call and read in the text - the list's bucket's, from its knowledge
 *   pack - never the app's own (Jeel, 2026-12-15, C19).
 *
 * - `GET /:code` - 200 with what the form shows; 404 `link_not_valid`; 410
 *   `link_expired`.
 * - `POST /:code`, JSON - 200; 400 `invalid_answers` with each field's fault
 *   (`checkFormAnswers`); 404; 410; 409 `too_many` past `FORM_MAX_SUBMISSIONS` -
 *   lasting, unlike the limiter's 429, so the page says so.
 *
 * The code is in the path: `loggablePath` hides it, and nothing here logs it.
 * The database layer is loaded when first used, as every router loads its own, so
 * the app can be built without a database.
 */

import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { loadPacks } from '../ai/knowledge';
import { checkFormAnswers, isFormCode } from '../core/list-form';
import { log } from '../lib/log';
import type { AppDeps } from './deps';
import { asyncHandler, HttpError } from './http';

/** The limiter's window, as sign-in's (`LOGIN_WINDOW_MS`, `auth/routes.ts`). */
export const FORM_WINDOW_MS = 15 * 60 * 1000;

/** Requests one address may make in a window - a customer opening and sending it a few times needs a handful. */
export const FORM_MAX_REQUESTS = 60;

const NOT_VALID = () => new HttpError(404, 'link_not_valid', 'This link does not work.');
const EXPIRED = () => new HttpError(410, 'link_expired', 'This link no longer works.');

/** `db/list-form`, loaded when first used. */
function db(): typeof import('../db/list-form') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../db/list-form') as typeof import('../db/list-form');
}

/** The brand of the pack `key` - "eDrugstore" - or none: no pack yet, or one not compiled in (the API refuses to start with such a bucket). */
export function brandOf(key: string | null): string | null {
  return (key && loadPacks().get(key)?.campaign.brand) || null;
}

/** The code in the path, or 404 before any query: a code not shaped as one opens nothing. */
function codeOf(req: Request): string {
  const code = req.params.code;
  if (!isFormCode(code)) throw NOT_VALID();
  return code;
}

export function listFormRouter(_deps: AppDeps): Router {
  const router = Router();

  router.use(
    rateLimit({
      windowMs: FORM_WINDOW_MS,
      limit: FORM_MAX_REQUESTS,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      handler: (_req, res) => {
        res.status(429).json({ error: 'too_many_requests', message: 'Too many tries. Try again in a few minutes.' });
      },
    })
  );

  router.get(
    '/:code',
    asyncHandler(async (req, res) => {
      const view = await db().formFor(codeOf(req));
      if (view.kind === 'unknown') throw NOT_VALID();
      if (view.kind === 'expired') throw EXPIRED();
      const { shown } = view;
      res.json({
        phone: shown.phone,
        email: shown.email,
        street: shown.street,
        apt: shown.apt,
        city: shown.city,
        state: shown.state,
        zip: shown.zip,
        contactBy: shown.contactBy,
        emailHint: view.emailHint,
        brand: brandOf(view.knowledgeKey),
        expiresAt: view.expiresAt.toISOString(),
        full: view.full,
      });
    })
  );

  router.post(
    '/:code',
    asyncHandler(async (req, res) => {
      const code = codeOf(req);
      const checked = checkFormAnswers(req.body);
      if (!checked.ok) {
        log.info('list_form.refused', { reason: 'invalid', fields: Object.keys(checked.faults) });
        res.status(400).json({ error: 'invalid_answers', faults: checked.faults, message: 'Some answers need another look.' });
        return;
      }
      const saved = await db().saveFormAnswers(code, checked.answers);
      if (saved.kind === 'saved') {
        log.info('list_form.saved', { listCustomerId: saved.listCustomerId, detailsId: saved.detailsId });
        res.json({ saved: true });
        return;
      }
      log.info('list_form.refused', { reason: saved.kind, listCustomerId: saved.kind === 'unknown' ? null : saved.listCustomerId });
      if (saved.kind === 'unknown') throw NOT_VALID();
      if (saved.kind === 'expired') throw EXPIRED();
      throw new HttpError(409, 'too_many', 'This link can take no more answers.');
    })
  );

  return router;
}
