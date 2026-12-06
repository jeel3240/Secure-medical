/**
 * `GET /api/admin/config` - Admin > Configuration.
 *
 * Superadmin only. Returns the live message copy, scoring rules, tier bands
 * and the settings the state machine reads, the automated call's script and
 * settings (T24), and the bucket's switches, so the screen shows what the system
 * is actually using rather than a copy kept in the frontend.
 *
 * One bucket at a time (B31): `?bucket=<key>` picks which - the first when
 * absent; one that is not a bucket is refused, 400 `invalid_bucket`
 * (`parseBucket`). The answer names the bucket shown and lists them all.
 *
 * Read-only - Jeel's decision of 2026-09-23, ADMIN.md - but for a bucket's two
 * switches, each `POST /api/admin/config/buckets/:key/<switch>` with `{ on }`:
 * its texts (`texts`) and its calls (`calls`), both B32 - its calls the one
 * switch for Seri's calls since B58, which removed her own (`ai-agent`, Jeel
 * 2026-11-24). Neither changes what is said or asked, only whether it happens,
 * and a button reaches it faster than a command on the server. Each change is
 * one activity-log row, by the superadmin who clicked.
 */

import { Router, type Request } from 'express';
import { requireAuth, requirePasswordChanged, requireRole } from '../auth/middleware';
import { callsRefusal, callsRefusalText } from '../../core/bucket-args';
import type { AppDeps } from '../deps';
import { parseBucket } from '../filters';
import { asyncHandler, HttpError } from '../http';
import { log } from '../../lib/log';

/** A switch's body, `{ "on": true }` or `{ "on": false }` - anything else 400 `invalid_body`. */
function switchTo(req: Request): boolean {
  const on = (req.body ?? {}).on;
  if (typeof on !== 'boolean') throw new HttpError(400, 'invalid_body', 'Send { "on": true } or { "on": false }.');
  return on;
}

/** The bucket in a switch's path, by its key in any case - 404 when there is none. */
async function bucketIn(req: Request) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { listBuckets } = require('../../db/buckets') as typeof import('../../db/buckets');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { pool } = require('../../db/pool') as typeof import('../../db/pool');
  const key = String(req.params.key).toLowerCase();
  const bucket = (await listBuckets(pool)).find((b) => b.key === key);
  if (!bucket) throw new HttpError(404, 'not_found', 'No such bucket.');
  return bucket;
}

export function adminConfigRouter(deps: AppDeps): Router {
  const router = Router();
  router.use(requireAuth(deps), requirePasswordChanged, requireRole('superadmin'));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      // Loaded lazily: ../../db/admin-config pulls in the pool, which pulls in
      // config, which exits the process when an env var is missing - that would
      // break the tests, which build the app without a full environment.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const db = require('../../db/admin-config') as typeof import('../../db/admin-config');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { listBuckets } = require('../../db/buckets') as typeof import('../../db/buckets');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { pool } = require('../../db/pool') as typeof import('../../db/pool');

      const bucket = await parseBucket(req.query.bucket, async () => (await listBuckets(pool)).map((b) => b.key));
      // What only the api knows about calls - AUTO-CALLS.md, T24.
      const calling = {
        autoCalls: deps.autoCalls,
        callbackNumber: deps.twilio?.callerId ?? null,
        recorded: Boolean(deps.twilio?.transcriptionServiceSid),
        openAiKeySet: Boolean(deps.openAiKey?.trim()),
        textsSending: Boolean(deps.textsSending),
      };
      res.json(await db.getAdminConfig(calling, bucket));
    })
  );

  // A bucket's texts switch (B26), as `npm run bucket -- texts` sets it: on is
  // refused until its EZ Texting main group is set (B21) - there is nobody to
  // read; the group is set only by the command, and never unset, so it cannot go
  // between this look and the switch. The worker's next cycle follows it: on,
  // everyone waiting in the group is taken in and texted; off, nobody new is.
  // BUCKETS.md, "Switching a bucket on".
  router.post(
    '/buckets/:key/texts',
    asyncHandler(async (req, res) => {
      const on = switchTo(req);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { switchTexts } = require('../../db/buckets') as typeof import('../../db/buckets');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { readBucketGroups } = require('../../db/bucket-groups') as typeof import('../../db/bucket-groups');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { pool } = require('../../db/pool') as typeof import('../../db/pool');

      const bucket = await bucketIn(req);
      if (on && !(await readBucketGroups(pool)).find((b) => b.bucketId === bucket.id)?.main) {
        throw new HttpError(409, 'no_group', `${bucket.name} has no EZ Texting group yet, so there is nobody to text. It is set on the server: npm run bucket -- group.`);
      }
      const result = await switchTexts(pool, bucket.id, on, { via: 'website', userId: req.user!.id });
      if (!result) throw new HttpError(404, 'not_found', 'No such bucket.');
      log.info('bucket.switched', { bucketId: bucket.id, which: 'texts', to: on, changed: result.changed, via: 'website', userId: req.user!.id });
      res.json({ on, changed: result.changed });
    })
  );

  // A bucket's calls switch (B34), as `npm run bucket -- calls` sets it - the one
  // switch for its calls, Seri's too since B58 (her own, B35, joined into it by
  // migration 044): on is refused without OPENAI_API_KEY, or for a bucket with no
  // knowledge pack - every call is hers (B54), and either sends its calls nowhere
  // (`callsRefusal`). The dialler reads the switch at every look, again as each
  // call is placed, and as she takes it; a call already going goes on.
  // AUTO-CALLS.md, "A bucket's switch".
  router.post(
    '/buckets/:key/calls',
    asyncHandler(async (req, res) => {
      const on = switchTo(req);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { switchCalls } = require('../../db/buckets') as typeof import('../../db/buckets');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { pool } = require('../../db/pool') as typeof import('../../db/pool');

      const bucket = await bucketIn(req);
      const refusal = callsRefusal(on, Boolean(deps.openAiKey?.trim()), bucket);
      if (refusal) throw new HttpError(409, refusal, callsRefusalText(refusal, bucket.name));
      const result = await switchCalls(pool, bucket.id, on, { via: 'website', userId: req.user!.id });
      if (!result) throw new HttpError(404, 'not_found', 'No such bucket.');
      log.info('bucket.switched', { bucketId: bucket.id, which: 'calls', to: on, changed: result.changed, via: 'website', userId: req.user!.id });
      res.json({ on, changed: result.changed });
    })
  );

  return router;
}
