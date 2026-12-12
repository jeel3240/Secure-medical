/**
 * `GET /api/dashboard?period=today|7d|30d&tz=` - the dashboard, docs/DASHBOARD.md.
 *
 * Every signed-in user, agents included - Jeel, 2026-12-12: the team sees who is
 * doing well. Read-only: it changes nothing, so it records nothing
 * (`AUDIT.md` lists actions, and looking is not one). The viewer's own numbers
 * are worked out for whoever asks; nobody can ask for someone else's "Me".
 */

import { Router } from 'express';
import { requireAuth, requirePasswordChanged } from './auth/middleware';
import { parsePeriod } from './admin/overview';
import type { AppDeps } from './deps';
import { parseTimeZone } from './filters';
import { asyncHandler } from './http';

export function dashboardRouter(deps: AppDeps): Router {
  const router = Router();
  router.use(requireAuth(deps), requirePasswordChanged);

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      // Required here, not at the top, as every route's database module is: a
      // test that mocks it gets the mock (admin/overview.ts does the same).
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/dashboard') as typeof import('../db/dashboard');

      // Both parsed before anything is read: a bad one is 400, as on Overview.
      const period = parsePeriod(req.query.period);
      const timeZone = parseTimeZone(req.query.tz);
      res.json(await db.getDashboard({ id: req.user!.id }, period, timeZone));
    })
  );

  return router;
}
