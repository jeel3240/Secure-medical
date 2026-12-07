/**
 * The switch-over's database side - B25; docs/POLLER.md, "The switch-over". The
 * rules are `core/switch-over.ts`; the poller does the moving
 * (`worker/poller.ts`, `switchOverBucket`).
 *
 * A bucket switches over while its `buckets.switched_over_at` is empty -
 * antibiotics only, on a database with a past (migration 042). Each cycle's
 * moves are recorded (`bucket.switch_over_moved`); the end is recorded once
 * (`bucket.switched_over`), in the transaction that fills `switched_over_at`.
 */
import type { Pool } from 'pg';
import { recordActivity } from './activity';
import { settleArrivals } from './arrivals';
import type { Db } from './flows';
import { EZT_CHECKPOINT_KEY } from './poll-state';

/** The buckets whose switch-over is to run or running - none, once antibiotics' is done. */
export async function bucketsSwitchingOver(q: Db): Promise<Set<number>> {
  const { rows } = await q.query(`SELECT id FROM buckets WHERE switched_over_at IS NULL`);
  return new Set(rows.map((r: { id: number }) => r.id));
}

/**
 * The old poller's last checkpoint, as it wrote it - `settings.ezt_poll_checkpoint`.
 * Nothing writes it since B24, so it stands where the old poller left it.
 */
export async function readOldCheckpoint(q: Db): Promise<string | null> {
  const { rows } = await q.query(`SELECT value FROM settings WHERE key = $1`, [EZT_CHECKPOINT_KEY]);
  return (rows[0]?.value as string | undefined) ?? null;
}

/**
 * Marks moved the unmoved arrivals in the bucket of these people from before,
 * just moved without a text - leads the old poller took in, whose arrival
 * migration 028 backfilled. The rest of those moved the app never took in, so
 * have none. How many it marked.
 */
export async function markMovedFromBefore(q: Db, bucketId: number, phones: readonly string[]): Promise<number> {
  if (phones.length === 0) return 0;
  const { rowCount } = await q.query(
    `UPDATE bucket_arrivals a SET moved_at = now()
     FROM leads l
     WHERE l.id = a.lead_id AND a.bucket_id = $1 AND a.moved_at IS NULL AND l.phone = ANY($2::text[])`,
    [bucketId, phones]
  );
  return rowCount ?? 0;
}

export interface SwitchOverCycle {
  bucketId: number;
  /** People from before, moved without a text. */
  moved: number;
  /** Contacts newer than the old checkpoint, taken in as on any read. */
  takenIn: number;
  fromGroupId: string;
  toGroupId: string;
}

/** One cycle's moves, recorded - `bucket.switch_over_moved`. Not for a cycle that did nothing. */
export async function recordSwitchOverCycle(q: Db, cycle: SwitchOverCycle): Promise<void> {
  if (cycle.moved === 0 && cycle.takenIn === 0) return;
  await recordActivity(q, { action: 'bucket.switch_over_moved', actorId: null, detail: { ...cycle } });
}

export interface SwitchOverDone {
  /** False when it was already done - by another worker, say: nothing written. */
  finished: boolean;
  moved: number;
  takenIn: number;
  settled: number;
}

/**
 * Finishes a bucket's switch-over, once, in one transaction: every unmoved
 * arrival in the bucket of someone not still in its main group marked moved
 * (`settleArrivals`) - those still there are people just taken in whose move
 * failed, retried by the next read; `switched_over_at` filled; and
 * `bucket.switched_over` recorded with the old checkpoint and its cycles'
 * totals. Only after a read of the whole group found nobody from before left.
 */
export async function finishSwitchOver(
  pool: Pool,
  bucketId: number,
  done: { checkpoint: string | null; stillInGroup: readonly string[] }
): Promise<SwitchOverDone> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pending = await client.query(`SELECT 1 FROM buckets WHERE id = $1 AND switched_over_at IS NULL FOR UPDATE`, [bucketId]);
    if (pending.rowCount === 0) {
      await client.query('ROLLBACK');
      return { finished: false, moved: 0, takenIn: 0, settled: 0 };
    }
    const settled = await settleArrivals(client, bucketId, done.stillInGroup);
    const totals = (
      await client.query<{ moved: number; taken_in: number }>(
        `SELECT COALESCE(sum((detail->>'moved')::int), 0)::int AS moved,
                COALESCE(sum((detail->>'takenIn')::int), 0)::int AS taken_in
         FROM activity_log
         WHERE action = 'bucket.switch_over_moved' AND (detail->>'bucketId')::int = $1`,
        [bucketId]
      )
    ).rows[0];
    await client.query(`UPDATE buckets SET switched_over_at = now() WHERE id = $1`, [bucketId]);
    await recordActivity(client, {
      action: 'bucket.switched_over',
      actorId: null,
      detail: { bucketId, checkpoint: done.checkpoint, moved: totals.moved, takenIn: totals.taken_in, settled },
    });
    await client.query('COMMIT');
    return { finished: true, moved: totals.moved, takenIn: totals.taken_in, settled };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
