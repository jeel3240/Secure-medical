/**
 * `GET /api/leads` - the agents' priority queue, with the Missed calls card's
 * list customers beside it (E10) - and the claim/release pair
 * that decides who is working a lead. The routes on one lead - the card, the
 * timeline, notes, callbacks, SMS, dispositions, marking read - are
 * `lead-workspace.ts`, registered on this same router.
 *
 * Open to any signed-in user: agents work from it, and a superadmin sees the
 * same thing. The superadmin-only list of every lead, replied or not, is
 * `GET /api/admin/leads` - see ADMIN-LEADS.md for why they are separate.
 */

import { Router } from 'express';
import { requireAuth, requirePasswordChanged } from './auth/middleware';
import type { AppDeps } from './deps';
import { asyncHandler, HttpError } from './http';
import { parseBuckets, parseLeadId, parseList, parseSearch, parseSince } from './filters';
import { leadWorkspaceRoutes } from './lead-workspace';

const TIERS = ['HOT', 'WARM', 'LOW'];

/** Comma-separated and case-insensitive, so `tier=hot,warm` works. */
function parseTiers(raw: unknown): string[] | undefined {
  // As every list - `tier=hot,warm` or `tier=hot&tier=warm` (review M19).
  const asked = (parseList(raw) ?? []).map((t) => t.toUpperCase());

  const unknown = asked.filter((t) => !TIERS.includes(t));
  if (unknown.length) {
    throw new HttpError(400, 'invalid_tier', `Tier must be one of: ${TIERS.join(', ')}.`);
  }
  return asked.length ? asked : undefined;
}


/** Page size. Out of range is clamped by the query, not rejected. */
function parseLimit(raw: unknown): number | undefined {
  if (raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new HttpError(400, 'invalid_limit', 'Limit must be a whole number above 0.');
  }
  return n;
}

export function queueRouter(deps: AppDeps): Router {
  const router = Router();
  router.use(requireAuth(deps), requirePasswordChanged);

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      // Loaded lazily: ../db/queue pulls in the pool, which pulls in config,
      // which exits the process when an env var is missing - that would break
      // the tests, which build the app without a full environment.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/queue') as typeof import('../db/queue');

      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const missed = require('../db/missed-list-calls') as typeof import('../db/missed-list-calls');

      // A bucket filter names buckets that exist - checked against the table (B27).
      const bucket = await parseBuckets(req.query.bucket, db.bucketKeys);

      // The Missed calls card (E10) beside the leads, whatever the filters: they are about leads, and a list
      // customer whose call back nobody took is none.
      const [result, missedListCalls] = await Promise.all([
        db.listQueue({
          tier: parseTiers(req.query.tier),
          source: parseList(req.query.source),
          bucket,
          since: parseSince(req.query.since),
          q: parseSearch(req.query.q),
          limit: parseLimit(req.query.limit),
        }),
        missed.missedListCalls(),
      ]);

      res.json({ ...result, missedListCalls });
    })
  );

  router.post(
    '/:id/claim',
    asyncHandler(async (req, res) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/claims') as typeof import('../db/claims');

      const result = await db.claimLead(parseLeadId(req.params.id), req.user!.id);

      if (!result.ok) {
        if (result.reason === 'not_found') {
          throw new HttpError(404, 'not_found', 'No such lead.');
        }
        // 409 rather than 403: the caller did nothing wrong, someone was
        // simply first. The holder's name is what the queue shows.
        throw new HttpError(
          409,
          'already_claimed',
          `${result.heldBy.name} is already working this lead.`
        );
      }

      res.json({ claim: result.claim });
    })
  );

  router.post(
    '/:id/release',
    asyncHandler(async (req, res) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../db/claims') as typeof import('../db/claims');

      const result = await db.releaseLead(
        parseLeadId(req.params.id),
        req.user!.id,
        req.user!.role === 'superadmin'
      );

      if (!result.ok) {
        if (result.reason === 'not_found') {
          throw new HttpError(404, 'not_found', 'No such lead.');
        }
        throw new HttpError(
          403,
          'not_yours',
          `${result.heldBy.name} is working this lead. Only they or a superadmin can release it.`
        );
      }

      res.status(204).end();
    })
  );

  // The per-lead routes, on the same router so they share its sign-in check.
  leadWorkspaceRoutes(router);

  return router;
}
