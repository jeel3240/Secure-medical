import { Router } from 'express';
import { requireAuth, requirePasswordChanged, requireRole } from '../auth/middleware';
import type { AppDeps } from '../deps';
import { asyncHandler, HttpError } from '../http';
import { parseBuckets, parseList, parsePage, parseSearch, parseSince } from '../filters';
import type { LeadCallFilter, LeadStatus } from '../../db/leads';

const STATUSES: LeadStatus[] = [
  'awaiting_reply',
  'offers',
  'declined',
  'answering',
  'ready',
  'working',
  'closed',
  'needs_review',
  'opted_out',
  'expired',
];

/** The Call column's values, and `none` for a lead the robot has not called - T23. */
const CALLS: LeadCallFilter[] = [
  'none',
  'calling',
  'transferred',
  'transfer_missed',
  'callback_booked',
  'link_sent',
  'not_interested',
  'voicemail_left',
  'no_response',
  'hung_up',
  'unanswered',
  'opted_out',
  'unknown',
];

/** `?call=`: absent or empty is every lead; anything else one of `CALLS`, or a 400 like every other filter. */
function parseCall(raw: unknown): LeadCallFilter | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (typeof raw !== 'string' || !CALLS.includes(raw as LeadCallFilter)) {
    throw new HttpError(400, 'invalid_call', `call must be one of: ${CALLS.join(', ')}.`);
  }
  return raw as LeadCallFilter;
}

/** Absent or `all` is every status; anything else must be one of them - a 400 otherwise, like every other filter. */
function parseStatus(raw: unknown): LeadStatus | 'all' {
  if (raw === undefined || raw === '' || raw === 'all') return 'all';
  if (typeof raw !== 'string' || !STATUSES.includes(raw as LeadStatus)) {
    throw new HttpError(400, 'invalid_status', `status must be one of: ${STATUSES.join(', ')}, all.`);
  }
  return raw as LeadStatus;
}

/**
 * Admin > Leads: every lead the poller has pulled in, replied or not. The agent
 * queue deliberately shows only responders; this is the superadmin's view of
 * where leads drop off. Read-only.
 *
 * Loaded lazily because ../../db/leads pulls in the pool, which pulls in config,
 * which exits the process when an env var is missing - that would break the
 * tests, which build the app without a full environment.
 */
export function adminLeadsRouter(deps: AppDeps): Router {
  const router = Router();
  router.use(requireAuth(deps), requirePasswordChanged, requireRole('superadmin'));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../../db/leads') as typeof import('../../db/leads');

      // Every filter the request alone can check, before anything is read.
      const query = {
        status: parseStatus(req.query.status),
        source: parseList(req.query.source),
        since: parseSince(req.query.since),
        call: parseCall(req.query.call),
        q: parseSearch(req.query.q),
        page: parsePage(req.query.page),
      };
      // The buckets there are: the Bucket filter's choices, and what a bucket
      // asked for is checked against (B29).
      const buckets = await db.listLeadBuckets();
      const bucket = await parseBuckets(req.query.bucket, async () => buckets.map((b) => b.key));

      const result = await db.listAdminLeads({ ...query, bucket });

      const [sources, poll] = await Promise.all([db.listLeadSources(), db.lastPollAt()]);
      res.json({ ...result, sources, buckets, poll });
    })
  );

  return router;
}
