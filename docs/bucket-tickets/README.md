# Phase 8 tickets: several buckets

The build of `docs/BUCKETS.md`, Part 1, split into small tickets; each one's state
is its row in "The tickets". Each ticket is one branch off `dev`, merged into
`dev` with `--no-ff`, with its code, its tests and every related doc in the same
commit. Read `BUCKETS.md` first, then the ticket.

**How to work a ticket:** read the ticket and every file it names; build only what
is under *Build*; tick every *Done when*; leave *Not in this ticket* alone. What was
built differently from the ticket goes under *As built* - in the ticket and in
`BUCKETS.md` - in the same commit. The ticket's row below is updated in its own
merge.

Part 2 (uploaded lists) became a phase of its own, Phase 9 (`CALL-LISTS.md`), and
Part 3 (setup screens) comes later: neither has tickets here. B01 to B05 are not bucket work: they were decided while planning it and
are built on their own.

## The rules every ticket keeps

**Production keeps working.** Jeel deploys `dev` to production in batches, so every
ticket, merged alone, leaves production working with the one antibiotics bucket
exactly as today. Database changes go expand, switch, contract: a migration adds the
new thing; the code moves to it; a later migration, in a later deploy, drops the old
thing. An old "only one" index is dropped only by the ticket that stops relying on
it.

**The gates.** Before a ticket is merged:

- backend: `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run typecheck:scripts`;
- frontend, when touched: `npm test`, `npm run lint`, `npm run build`;
- `scripts/live-checks.sh` when any SQL changes;
- the upgrade check (B03) for a migration that fills in existing rows;
- `npm run speed` when the queue's, Admin > Leads' or the lead page's SQL changes;
- `npm run e2e` when a flow, a call or the poller changes;
- `docker compose build api worker`.

A ticket's *Done when* names the tests that prove it; every new test is seen to fail
on the code before the change.

**The quality bar.**

- A rule is a pure function in `core/` with unit tests; the SQL that feeds it is
  proved against a real Postgres by a live check. No rule lives only in SQL.
- The database enforces what it can: a foreign key for every link, a unique index for
  every "only one", a check for every fixed set of values (`BUCKETS.md`, "The
  database").
- Each fact is stored in one place: what moves is copied, then removed.
- Nothing may be lost (`AUDIT.md`): every action a person or the app takes writes its
  `activity_log` row in the same transaction; a value that is overwritten keeps what
  it was in that row.
- Every new log event is listed in `LOGGING.md`. Log fields name a bucket by
  `bucketId` - `lib/log.ts` redacts `name` and any field ending in `key`.
- No `any`, no new lint exception, no copy of shared SQL - extend the shared piece.
- A migration has the header the others have (what, ticket, date, why, what it does
  not change), named constraints, and a "stops unless" guard wherever it changes rows
  it expects in a known state (018's pattern).

**Deploy notes.** The runbook runs the migrations before the new code
starts (`DEPLOY.md`, "Deploying"), so a ticket's code may read a column its own
migration adds. Its migration must then suit the old code still running - it adds;
a drop waits for a later deploy. A ticket's *Deploy note* says when it needs more.

## The tickets

S is a few hours; M about a day. The numbers group the tickets by area, not by
build order: a ticket may depend on a higher-numbered one (B24 on B28, B33 and
B34, for instance). The *Depends on* column decides what can start; "The order",
below, is a suggested path through it.

| # | Ticket | Depends on | Size | Status |
|---|---|---|---|---|
| | **A. Ready now - no buckets needed** | | | |
| B01 | [Queue: tier first, then newest](B01-queue-tier-then-newest.md) | - | S | Done 2026-11-28 - the queue live check's order section, the e2e and the speed check |
| B02 | [Deploy order: migrations before the new code](B02-deploy-order-migrations-first.md) | - | S | Done 2026-11-28 - the new order run locally, and the production image migrating a scratch database |
| B03 | [The upgrade check](B03-upgrade-check.md) | - | S | Done 2026-11-28 - `harness-upgrade-check` in the full live-check run |
| B04 | [Closed asks why](B04-closed-asks-why.md) | B03 | M | Done 2026-11-28 - migration 025; the live, upgrade, route, frontend and e2e checks; the popup seen in Chrome |
| B05 | [Overview counts sold](B05-overview-counts-sold.md) | B04 | S | Done 2026-11-28 - the admin live check's sold section, the frontend tests and the speed check; the card seen in Chrome |
| B06 | [Poller: one contact never stops the rest](B06-poller-one-contact-never-stops-the-rest.md) | - | S | Done 2026-11-28 - the poller's tests, the health and Admin > Leads live checks, the e2e |
| | **B. Buckets in the database - one bucket, nothing changes for users** | | | |
| B07 | [Migration: buckets](B07-migration-buckets.md) | B03 | S | Done 2026-11-28 - migration 026; the flows and call-script live checks, the buckets upgrade check, every live check and the e2e |
| B08 | [The flow per bucket](B08-flow-per-bucket.md) | B07 | S | Done 2026-11-28 - migration 027; the flows live check, the poller's tests, every live check and the e2e |
| B09 | [Migration: bucket arrivals](B09-migration-bucket-arrivals.md) | B07 | M | Done 2026-11-28 - migration 028; the arrivals live and upgrade checks, the poller's tests, every live check and the e2e |
| B10 | [One seed helper for tests and scripts](B10-seed-helper.md) | B09 | M | Done 2026-11-28 - every live check, the e2e and the speed check, counts unchanged; the seed proved against the poller's rows |
| B11 | ["Received" and "Source" from arrivals](B11-received-and-source-from-arrivals.md) | B10 | M | Done 2026-11-28 - every reader on the newest arrival; the queue and Admin > Leads within 20% at 50,000 leads |
| B12 | [Timeline: arrivals and every conversation](B12-timeline-arrivals-and-conversations.md) | B09 | S | Done 2026-11-28 - each arrival and every conversation's markers, proved against a person in two buckets |
| B13 | [Migration: remove what moved](B13-migration-remove-what-moved.md) | B11, B12, B14, B15, B23, B33, B35, B36, B50, B53 | S | Done 2026-12-12 - 045: each old copy checked against its new home, then removed; a lead with no arrival given one first. On production 2026-12-12, the deploy after B46 |
| | **C. Rules per conversation - one bucket still** | | | |
| B14 | [First-question retry and resend per conversation](B14-opener-retry-per-conversation.md) | B11 | S | Done 2026-11-29 - the retry and the resend read the open conversation, proved against a person back for a second bucket |
| B15 | [Calls know their conversation](B15-calls-know-their-conversation.md) | B03, B07 | S | Done 2026-11-29 - each robot call names its conversation (030) |
| B16 | [Readers per conversation](B16-readers-per-conversation.md) | B15 | S | Done 2026-11-29 - rule 2d, the Call column and the timeline per conversation |
| B17 | [The dialler per conversation](B17-dialler-per-conversation.md) | B15 | M | Done 2026-11-30 - each conversation gets its own robot call; 031 drops one per lead |
| B18 | [The script per call](B18-script-per-call.md) | B08, B15 | M | Done 2026-11-30 - each robot call speaks its own bucket's script; 032 drops one active in all |
| B19 | [Closed and "worked" per conversation](B19-closed-and-worked-per-conversation.md) | B04 | S | Done 2026-11-30 - a Closed counts for its conversation, Working since the newest began; the reason required split off to B52 |
| | **D. Several buckets in intake - the client said yes to two groups, 2026-12-02** | | | |
| B20 | [EZ Texting: groups and moving a contact](B20-ezt-client-groups-and-moves.md) | - | S | Done 2026-12-02 - `listGroups`, `createGroup`, `moveContact` (add, then remove), a 429 its own error; proved on the test account, 20 checks; a group name is at most 25 characters |
| B21 | [Bucket groups](B21-bucket-groups.md) | B07, B20 | M | Done 2026-12-03 - each bucket's two groups by id and name (041); antibiotics' filled from `EZT_GROUP` once; `npm run bucket -- group`; "<main group> - In app" found or created once; renames followed, gone groups in health; run once on the test account |
| B22 | [Who an arrival is](B22-decide-arrival.md) | B04, B19 | S | Done 2026-12-01 - `decideArrival`, every row and decision a unit test |
| B23 | [Taking a person in](B23-taking-a-person-in.md) | B08, B09, B22 | M | Done 2026-12-01 - `takeIn`, one transaction, the poller's insert replaced |
| B24 | [The two-group read](B24-two-group-read.md) | B06, B14, B17, B20, B21, B23, B28, B33, B34 | M | Done 2026-12-03 - every bucket's main group read whole, everyone taken in, texted when owed and moved; a failed move retried alone; settling; a 429 stops the poll; the e2e reads both buckets. **Deploys with B25** |
| B25 | [The switch-over](B25-switch-over.md) | B24 | S | Done 2026-12-03 - antibiotics' group from before moved without a text, 25 a cycle, only contacts newer than the old checkpoint taken in; recorded with the checkpoint (042); `EZT_GROUP` optional - its removal and the checkpoint's are B55. **Deploys with B24** |
| B26 | [Texts switch per bucket](B26-texts-switch-per-bucket.md) | B24 | S | Done 2026-12-03 - each bucket's texts switch (043): off, its group not read and its first questions not retried or resent; switched on, everyone waiting taken in; `npm run bucket -- texts` |
| B55 | [`EZT_GROUP` and the old checkpoint retired](B55-retire-ezt-group-and-checkpoint.md) | B25, B46 | S | Done 2026-12-12 - 046 deletes the checkpoint and overlap rows once every switch-over is finished and its record keeps the value; the switch-over's code and `EZT_GROUP` gone. On production 2026-12-12, the deploy after B46, the switch-over done; `EZT_GROUP` out of the server's `.env` the same day (Jeel) |
| B56 | [The list lags behind a move: each person read alone](B56-list-lags-behind-a-move.md) | B24, B25 | S | Done 2026-12-05 - found by B45: EZ Texting's list shows a contact in the group it left for a minute or more; each person read alone before being taken in, the switch-over passing over for ten minutes whom it moved. **Deploys with B24 and B25** |
| | **E. Screens** | | | |
| B27 | [Queue: Bucket column and filter](B27-queue-bucket-column.md) | B07 | M | Done 2026-11-30 - each lead's bucket, the filter and counts, shown with more than one bucket |
| B28 | [Queue: Needs review · 2 buckets](B28-queue-two-buckets-tag.md) | B09, B23 | S | Done 2026-12-01 - held people in the queue, tagged until picked up; migration 038 |
| B29 | [Admin > Leads: Bucket column and filter](B29-admin-leads-bucket.md) | B07, B28 | S | Done 2026-12-01 - each lead's bucket and the filter with more than one bucket; held people under Needs review until picked up |
| B30 | [Lead page: the person's buckets](B30-lead-page-bucket-badges.md) | B09, B12 | S | Done 2026-12-01 - the person's buckets as badges, the SMS note naming the bucket, with more than one bucket |
| B31 | [Admin > Configuration: a bucket picker](B31-config-bucket-picker.md) | B08, B18, B33, B35 | M | Done 2026-12-02 - one bucket at a time, the picker with more than one; each bucket's cards named; a bucket with no script its own call lines |
| B32 | [Admin > Configuration: switches per bucket](B32-config-bucket-switches.md) | B26, B34 | M | Done 2026-12-04 - a bucket's texts and calls switches beside Seri's, confirmed and recorded by whoever clicked; on refused with no EZ Texting group or no pack |
| B57 | [Configuration's switches as on/off toggles](B57-config-switches-as-toggles.md) | B32 | S | Done 2026-12-06 - the "Taking calls" toggle in each switch card, still asking first; the line under each kept (Jeel) |
| | **F. Calls per bucket - every call Seri's** | | | |
| B33 | [Missed-call text and line per bucket](B33-missed-call-per-bucket.md) | B07 | S | Done 2026-11-30 - each bucket's missed-call text and line; a neutral line for a number with no lead |
| B34 | [Calls per bucket](B34-calls-per-bucket.md) | B17 | M | Done 2026-11-30 - each bucket's calls switch; called only switched on and with a script |
| B50 | [The call lines per bucket](B50-call-lines-per-bucket.md) | B07, B18, B34 | M | Done 2026-11-30 - each call's stop line and words, voicemail and link text its bucket's |
| B53 | [Seri calls a bucket with no robot script](B53-seri-calls-a-bucket-with-no-script.md) | B34, B50 | M | Done 2026-11-30 - a bucket with no script called when Seri is on; every line of her call the bucket's |
| B51 | [Seri failing on a bucket with no script](B51-seri-fallback-with-no-script.md) | B15, B18, B35, B53 | S | Done 2026-12-02 - a goodbye and a call back due now, the lead first in the queue; the goodbye's words approved by Jeel |
| B54 | [Every call Seri's: the robot's script removed](B54-seri-only.md) | B51, B53 | M | Done 2026-12-02 - antibiotics' script switched off (040) and the script's code removed; every call Seri's, her failing or unable the goodbye and a call back |
| B52 | [Closed's reason required](B52-closed-reason-required.md) | B04, B19 | S | Done 2026-12-12 - none is 400 `reason_required`, `setDisposition` takes a Closed only with one. On production 2026-12-12, the deploy after B46 |
| | **G. Seri per bucket** | | | |
| B35 | [Seri's switch per bucket](B35-seri-switch-per-bucket.md) | B15, A22 | M | Done 2026-12-02 - a Seri switch per bucket, each call its bucket's; migration 039 |
| B58 | [One switch for a bucket's calls](B58-one-calls-switch.md) | B34, B35, B54, B57 | M | Done 2026-12-06 - Seri's switch joined into the bucket's Calls switch (044), on only where both were; on refused without her key or a pack; `npm run ai-agent` and her card gone (Jeel) |
| B36 | [Knowledge packs](B36-knowledge-packs.md) | B07 | M | Done 2026-11-30 - a pack per bucket, compiled in, checked at start-up; each call records its pack |
| B37 | [The campaign in the pack](B37-campaign-in-the-pack.md) | B36 | S | Done 2026-12-01 - `campaign.json`, antibiotics' words copied exactly and held to the code by a test; read by B38, B39 |
| B38 | [Speak and understand read the pack](B38-speak-and-understand-read-the-pack.md) | B37 | M | Done 2026-12-01 - the brand, offer and products from the call's pack; every prompt the same, byte for byte |
| B39 | [Safety and policy read the pack](B39-safety-and-policy-read-the-pack.md) | B37 | S | Done 2026-12-01 - the pack's percentage and product objection; the ids the code names in every pack |
| B40 | [Each call gets its bucket's pack](B40-each-call-gets-its-pack.md) | B15, B36-B39 | S | Done 2026-12-01 - each call its bucket's pack; a bucket with none the script's |
| B41 | [Seri's health per bucket](B41-seri-health-per-bucket.md) | B15, B35 | S | Done 2026-12-02 - a bucket's fallbacks hold back that bucket, OpenAI down only Seri's buckets; the rest keep calling |
| B42 | [The evals per pack](B42-evals-per-pack.md) | B37 | S | Done 2026-12-01 - a pack's own cases and the shared ones, run by naming the pack |
| | **H. Proving it and shipping** | | | |
| B43 | [A test bucket and the e2e across two buckets](B43-e2e-two-buckets.md) | B18, B28, B33, B34, B50, B51, B53 (the gate), B40 | M | Done 2026-12-02 - the e2e at 193 checks across a test bucket; the real poller for antibiotics, the test bucket's contacts through its step for one contact until B24 |
| B44 | [How to add a bucket](B44-how-to-add-a-bucket.md) | B43 | S | Done 2026-12-02 - `BUCKETS.md`, "How to add a bucket", and the migration template, run and walked by `bucket-template-live-check` |
| B45 | [Every path on the test account](B45-real-test-two-buckets.md) | B43 | M | Done 2026-12-06 - all eighteen lines walked with a real phone on the test account and the dev number; found B56, the list's lag, fixed and walked again |
| B46 | [Deploy, the switch-over watched](B46-deploy.md) | B45 | S | Done 2026-12-12 - production holds 001-044; the switch-over moved 3,711 without a text, took in none, and finished at 21:25 UTC. The first new lead and Seri's first call wait on the lead supply |
| B47 | [Second bucket: texts](B47-second-bucket-texts.md) | B46, the client's content | S | Waits on the client |
| B48 | [Second bucket: robot script](B48-second-bucket-robot-script.md) | B47 | S | Dropped 2026-11-27 - new buckets have no robot script; their calls are Seri's (Jeel) |
| B49 | [Second bucket: Seri](B49-second-bucket-seri.md) | B47 | M | Waits on the client |

## The gate

**Met 2026-12-12:** everything below is on production - Phase 8's deploy (B46) and
the one after it (B13, B52, B55). Kept as the record of what had to go first.

- **No second bucket row on production** until B18 (each call's own script), B28 (held
  people visible), B33 (its own missed-call text) and B34 (calls only where on, and only
  where someone can answer)
  are deployed - without them a second bucket's leads get antibiotics' words - and
  until B24 with B25 (the two-group read) and B31 (Admin > Configuration's bucket
  picker) are: on production's code a second bucket row stops the poller and Admin >
  Configuration (`MoreThanOneBucket`). On `dev`, since B24, a new bucket is read
  once its main group is set, never before; `bucket-template-live-check` (B44) holds
  that, and that the page shows the bucket since B31.
- **No calls for a second bucket** - they are Seri's, as every call is (B54) - until
  B35 to B41, B50, B51, B53 and B54 are deployed.
- **B24 and B25 reach production in the same deploy**: the two-group read without the
  switch-over would text every old contact in the group. Both are on `dev` since
  2026-12-03. **B56 with them** (on `dev` since 2026-12-05): without it the read after
  each move lists the people just moved, and takes in and texts them again - in the
  switch-over, people from before (B45, line 2).
- **B55 only in a deploy after B46**, once production's switch-over is done and
  antibiotics' group set: the first cycle fills it from `EZT_GROUP`, and the
  switch-over reads the old checkpoint until it finishes.

## The order

The suggested path, each group's tickets in number order:

1. A (B01-B06) - each useful on its own, today.
2. B (B07-B12), then C (B14-B19) - the database and the rules, still one bucket.
3. E's B27, F (B33, B34, B50, B53), G (B36-B40, B42) - in any order once their dependencies are in.
4. B35, B41 and B51 once A22 is done - started 2026-12-02 without waiting for Seri's first production calls (Jeel: she is live, and no new leads are arriving for now).
5. D (B20-B26) - the client said yes to two groups on 2026-12-02, and Jeel named the second "<main group> - In app" on 2026-12-03. B28 and B29, planned with it, were built ahead of it, on B22 and B23's held people (2026-12-01).
6. B13 and B52 in the deploy after B11, B14, B15, B23 and B04 are live - Phase 8 ships in one deploy at the end (Jeel, 2026-11-30), so after B46; B55 too, once the switch-over is seen done.
7. B54 before B45 (Jeel, 2026-12-02): B45 walks the calls as they will ship, Seri's only.
8. H (B43-B46), then the second bucket (B47-B49) when its content arrives. A fix B45
   finds is its own ticket before B46 - B56 (2026-12-05); so are B57 and B58, the
   Configuration toggles and the one calls switch (Jeel, 2026-12-06).

## Waiting on

| What | Blocks |
|---|---|
| The client: the same staff for every bucket? The calling hours are the same for every bucket (Jeel, 2026-12-02) | Built for one team; a team per bucket is new tickets |
| The client: one calling number, or one per bucket? | Built for one number; a number per bucket is new tickets |
| The client: is every bucket eDrugstore? | B37's fields hold the brand per bucket either way |
| The client: the next bucket's content | B47, B49 (B48 dropped) |

## The decisions these tickets build on

All confirmed with Jeel, 2026-11-27, and written into `BUCKETS.md`: the
**Needs review · 2 buckets** tag clears when an agent picks the person up; "active"
means text questions open, an agent holding the person, an open callback, or a review
conversation; "Received" is the newest arrival; "worked" means since this bucket's
conversation began; an old Closed with no reason starts a new bucket, the retired
`wrong_number` does not; two buckets in one read go to the lower bucket id; a broken
knowledge pack stops the API, as today; the second group is created once per
bucket by the app - named "<main group> - In app" (Jeel, 2026-12-03).
