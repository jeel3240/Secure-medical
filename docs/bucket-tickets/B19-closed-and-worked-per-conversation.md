# B19 · Closed and "worked" per conversation

**Goal:** a Closed applies to the conversation it closed, so a new bucket reopens the
person; and Admin > Leads reads "worked" for the current bucket only. Closed's reason
becomes required.

**Why:** decisions 4 and 5, Jeel 2026-11-27 (`BUCKETS.md`, "A closed lead joins a new
bucket"). Today `CLOSED_SQL` (`backend/src/db/lead-state.ts`) takes the lead's newest
disposition whatever came after, and `STATUS_SQL` (`backend/src/db/leads.ts`) ranks
"Working" from any work ever - a lead sold in antibiotics would read Closed, or
Working, from weight loss's first text on.

**Depends on:** B04 · **Size:** S · **Status:** Done 2026-11-30 - a Closed counts for
its conversation, Working since the newest began; the reason required split off to
B52 · **Deploy note:** none now - safe in the same deploy as B04 (As built). It said:
the deploy after B04's - old browsers have reloaded by then, and the old code that
saved outcomes without a conversation has stopped.

## Build

- A migration that fills in `dispositions.conversation_id` where it is still null on
  a lead that has a conversation, by 025's rule: the newest conversation started at
  or before the outcome. On 025's deploy the old code, running between `migrate` and
  `up`, saved outcomes without it (`AGENT-WORKSPACE.md`, "Dispositions"); read as
  they are, those leads would come back into the queue. It stops, changing nothing,
  if one is still left without one - 025's guard.
- `CLOSED_SQL`: the newest disposition counts only when its `conversation_id` is the
  lead's newest conversation - or both are null, for a lead with no conversation. A
  new bucket's conversation - started only for Sold, Not interested, or no reason
  (B22) - therefore reopens the person; a wrong number never starts one, so stays
  closed. The four existing ways a closed lead reopens are
  unchanged.
- `STATUS_SQL`: "worked" since the newest conversation began - `workedSinceSql`
  (B17; whichever ticket is built first adds it to `lead-state.ts`).
- `backend/src/api/lead-workspace.ts`: Closed with no reason is now 400
  `reason_required`.

## Done when

- [x] ~~An upgrade check~~ - no migration (As built): instead, in the queue and
      Admin > Leads checks, an outcome with `conversation_id` null read as the
      conversation it was saved in, and a lead with none closed.
- [x] `scripts/queue-live-check.ts`: closed in conversation 1, then conversation 2
      started - in the queue by conversation 2's rules, like a new lead; closed in the
      newest conversation - out, as today.
- [x] `scripts/admin-leads-live-check.ts`: that lead reads conversation 2's status
      (e.g. Awaiting reply), not Working or Closed.
- [ ] ~~Route test: `reason_required`~~ - moved to B52.
- [x] `scripts/dispositions-live-check.ts` and `npm run e2e` pass with a reason always
      sent.

## Tests

The upgrade check, the live checks, the route test, the e2e.

## Docs to update in the same commit

`docs/SCHEMA.md` (`dispositions.conversation_id` - no longer null from a deploy),
`docs/ADMIN-LEADS.md` ("Closed": what reopens a closed lead; Working and
Closed), `docs/QUEUE.md` ("Who is in it" links it), `docs/AGENT-WORKSPACE.md`
(the reason is required), `docs/LEAD-FLOW.md`, `docs/BUCKETS.md`.

## Not in this ticket

Deciding whether a new bucket starts (B22).

## As built

- **Built for one deploy.** Jeel, 2026-11-30: Phase 8 goes to the server once, at
  the end, so B19 reaches production with B04, not after it. So:
  - **No migration.** An outcome saved without its conversation - by the old code
    between `migrate` and `up` - is read by 025's rule where it is read: the newest
    conversation begun at or before it. A migration filling those in would have run
    before the old code wrote them.
  - **The reason is not required here.** An agent on an old page would be refused a
    Closed in that deploy; required in B52, the deploy after.
- **`CLOSED_SQL`** counts the newest outcome only while its conversation is the
  lead's newest - compared with `c`, the newest conversation every reader already
  joins (the queue now selects `c.created_at` too); null-extended for a lead with
  none, whose outcomes have none. So `CLOSED_SQL` now reads `l` and `c`.
- **Working** is `WORKED_IN_NEWEST_CONVERSATION_SQL`: worked ever when the newest
  conversation began no later than the lead's row - nothing anyone did can predate
  it - and `workedSinceSql` from its start otherwise. `WORKED_SQL` is gone; the
  traces are listed once (`TRACES`), for both.
- **Speed, found by the gate.** Looked up for every lead, Closed's conversation and
  each trace's time took Admin > Leads' first page from 92 ms to 140 and the queue
  from 83 to 99. Comparing with the joined conversation brought the queue back;
  checking each trace against its lead's conversations, once, brought the page to
  103 but a name search from 11 to 28 and one call result from 17 to 31; worked ever
  for a one-conversation lead brought every reading to within 3% of dev - first
  page 90.3 and 91.5, the queue 83.2 and 83.1, on the same database. An index on
  conversations by lead and start, tried, sped the queue for dev and the branch
  alike (83 to 71) but not the gap: not added.
- **Checks fixed:** `dispositions-live-check` closed a lead an hour before its
  conversation began, with no conversation - a row 025 never allows; it names its
  conversation now. `admin-leads-live-check`'s outcomes name theirs too, so its
  "a callback after closing" proves the callback, not the new rule.
- **Counts:** `queue-live-check` 113 to 121, `admin-leads-live-check` 81 to 90,
  `dispositions-live-check` 60.
- **Seen failing first:** six breaks, each failing a check - a Closed counting
  whatever its conversation; an outcome with no conversation always closing, never
  closing, or never on a lead with none; Working counting work ever; and the
  one-conversation shortcut taken for a lead with no conversation.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
