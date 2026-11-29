-- "Received" and "Source" read from arrivals - B11, 2026-11-28.
-- docs/BUCKETS.md, decision 3; docs/SCHEMA.md, `bucket_arrivals`.
--
-- A lead's "Received" is now its newest arrival (`RECEIVED_SQL`, db/lead-state.ts),
-- not `leads.ezt_added_at`. Two indexes for the reads that moved, each found by
-- timing the screens against 50,000 leads (`npm run speed`; docs/QUEUE.md and
-- docs/ADMIN-LEADS.md, "How fast it is").
--
-- Indexes only: no row is written or changed, and the code before this one never
-- reads them.

-- A lead's "Received" arrival: one that made the person new (`started`, `held`)
-- before one that did not, then the newest - `receivedOrder`, in the same order.
-- `result` and `source` are kept beside it, so a look-up reads one entry and
-- never the table: without `result`, Postgres reads the row to work out the
-- order's first term again. It replaces 028's `bucket_arrivals_lead_newest_idx`,
-- written for this before the order took in a blocked arrival, and now read by
-- nothing.
CREATE INDEX bucket_arrivals_received_idx
  ON bucket_arrivals (lead_id, (result IN ('started', 'held')) DESC, arrived_at DESC, id DESC)
  INCLUDE (result, source);

DROP INDEX bucket_arrivals_lead_newest_idx;

-- The arrivals since a moment - the queue's and Admin > Leads' window and
-- Overview's count (`receivedSinceSql`). `idx_leads_received` (013) did this on
-- the lead row; nothing reads that one now, and B13 drops it with the columns.
CREATE INDEX bucket_arrivals_arrived_idx ON bucket_arrivals (arrived_at);
