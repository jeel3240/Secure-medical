/**
 * `/api/list-customers` - one list customer's page and the notes taken there, C22,
 * docs/CALL-LISTS.md, "The customer's page". Every signed-in person, agents too,
 * as the lists are (Jeel, 2026-12-14).
 *
 * - `GET /:id` - the customer, their list, every call, the form's text - its
 *   code hidden - and its link's state, every version of their details, the notes
 *   and every record naming them;
 * - `POST /:id/notes` - a note, checked as a lead's is (`parseBody`), recorded in
 *   the same statement;
 * - `POST /:id/status` - SMS, Email or Remove from list, Remove only with
 *   `confirmRemove: true` (C24);
 * - `POST /:id/email/confirm` - the newest email confirmed (C24);
 * - `POST /:id/details` - a rep's version of their details (C24).
 */
import { Router, type Request } from 'express';
import { CUSTOMER_STATUSES, type CustomerStatus } from '../core/call-lists';
import { checkRepDetails } from '../core/list-form';
import { log } from '../lib/log';
import { requireAuth, requirePasswordChanged } from './auth/middleware';
import type { AppDeps } from './deps';
import { parseBody } from './filters';
import { asyncHandler, HttpError } from './http';

/** The customer's id in the path, or 404: one that is not a positive whole number does not exist. */
function customerIdOf(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(404, 'not_found', 'No such customer.');
  return id;
}

export function listCustomersRouter(deps: AppDeps): Router {
  const router = Router();
  router.use(requireAuth(deps), requirePasswordChanged);

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = customerIdOf(req);
      // Required here, not at the top, as every route's database module is: a
      // test that mocks it gets the mock, and one without the environment builds.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/list-customers') as typeof import('../db/list-customers');
      const page = await db.listCustomerPage(id);
      if (!page) throw new HttpError(404, 'not_found', 'No such customer.');
      res.json(page);
    })
  );

  router.post(
    '/:id/notes',
    asyncHandler(async (req, res) => {
      const id = customerIdOf(req);
      const body = parseBody((req.body ?? {}).body);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/list-customers') as typeof import('../db/list-customers');
      const note = await db.addListCustomerNote(id, req.user!.id, body);
      if (!note) throw new HttpError(404, 'not_found', 'No such customer.');
      res.status(201).json({ note });
    })
  );

  // The status (C24): Remove puts the number on the DNC list, so it needs saying
  // twice, as a lead's DNC does (`confirmDnc`, lead-workspace.ts).
  router.post(
    '/:id/status',
    asyncHandler(async (req, res) => {
      const id = customerIdOf(req);
      const body = (req.body ?? {}) as { status?: unknown; confirmRemove?: unknown };
      if (typeof body.status !== 'string' || !(CUSTOMER_STATUSES as readonly string[]).includes(body.status)) {
        throw new HttpError(400, 'invalid_status', `Status must be one of: ${CUSTOMER_STATUSES.join(', ')}.`);
      }
      const status = body.status as CustomerStatus;
      if (status === 'remove' && body.confirmRemove !== true) {
        throw new HttpError(
          400,
          'confirm_required',
          'Remove from list puts this number on the do-not-call list. Send confirmRemove: true to proceed.'
        );
      }
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/list-customers') as typeof import('../db/list-customers');
      const result = await db.setListStatus(id, status, req.user!.id);
      if (!result) throw new HttpError(404, 'not_found', 'No such customer.');
      if (result.changed) log.info('list_customer.status_set', { listCustomerId: id, status, blocked: result.blocked, userId: req.user!.id });
      res.json(result);
    })
  );

  router.post(
    '/:id/email/confirm',
    asyncHandler(async (req, res) => {
      const id = customerIdOf(req);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/list-customers') as typeof import('../db/list-customers');
      const result = await db.confirmEmail(id, req.user!.id);
      if (!result) throw new HttpError(404, 'not_found', 'No such customer.');
      if ('refused' in result) throw new HttpError(409, 'no_email', 'There is no email to confirm.');
      if (result.changed) log.info('list_customer.email_checked', { listCustomerId: id, userId: req.user!.id });
      res.json(result);
    })
  );

  router.post(
    '/:id/details',
    asyncHandler(async (req, res) => {
      const id = customerIdOf(req);
      const checked = checkRepDetails(req.body);
      if (!checked.ok) {
        res.status(400).json({ error: 'invalid_details', faults: checked.faults, message: 'These details cannot be saved.' });
        return;
      }
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/list-customers') as typeof import('../db/list-customers');
      const result = await db.saveDetails(id, checked.details, req.user!.id);
      if (!result) throw new HttpError(404, 'not_found', 'No such customer.');
      if (result.detailsId !== null) {
        log.info('list_customer.details_saved', { listCustomerId: id, detailsId: result.detailsId, fields: result.changed, userId: req.user!.id });
      }
      res.json(result);
    })
  );

  return router;
}
