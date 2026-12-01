-- Who is held for a second bucket, indexed - B28, 2026-12-01. docs/QUEUE.md,
-- "How fast it is"; docs/SCHEMA.md, `bucket_arrivals` and `activity_log`.
--
-- The queue lets in, and tags Needs review · 2 buckets, a person held for a
-- second bucket whom nobody has picked up since (`TWO_BUCKETS_SQL`,
-- db/lead-state.ts) - worked out on every request, twice: who is in, and the
-- page's tags. Held arrivals are few - only a person busy in one bucket when
-- another takes them in - and so are pick-ups beside the rest of the log. Without
-- these, Postgres read every arrival there is to find the held ones, priced each
-- held one's look-up in the whole log too high, and split the work over parallel
-- workers that took longer to start than it does: the queue went from 87 ms to
-- 94 at 50,000 leads. With them, two index-only reads, and 89 (`npm run speed`).
--
-- Indexes only: no row is written or changed, and the code before this one never
-- reads them. Each is built on a table that is small in production - the arrivals,
-- and the pick-ups among the log - so the brief lock on writes as each is built
-- is not felt.

-- The held arrivals: whose, and when.
CREATE INDEX bucket_arrivals_held_idx ON bucket_arrivals (lead_id, arrived_at) WHERE result = 'held';

-- The pick-ups: whose, and when - every way a lead becomes someone's records one
-- (db/claims.ts).
CREATE INDEX activity_log_picked_up_idx ON activity_log (lead_id, at) WHERE action = 'lead.picked_up';
