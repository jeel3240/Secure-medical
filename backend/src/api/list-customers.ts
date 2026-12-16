/**
 * `/api/list-customers` - one list customer's page and the notes taken there, C22,
 * docs/CALL-LISTS.md, "The customer's page". Every signed-in person, agents too,
 * as the lists are (Jeel, 2026-12-14).
 *
 * - `GET /:id` - the customer, their list, every call, the form's text - its
 *   code hidden - and its link's state, every version of their details, the notes
 *   and every record naming them;
 * - `POST /:id/notes` - a note, checked as a lead's is (`parseBody`), recorded in
 *   the same statement.
 */
import { Router, type Request } from 'express';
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

  return router;
}
