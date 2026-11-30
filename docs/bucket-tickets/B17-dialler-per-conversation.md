# B17 · The dialler per conversation

**Goal:** the robot calls a person for a new bucket when that bucket's conversation is
due - whatever happened in an earlier bucket.

**Why:** decision 4, Jeel 2026-11-27: a new bucket counts as a new lead, with its own
robot call. Today `leadsToCall` and `stillDue` (`backend/src/db/auto-dial.ts`) skip a
lead with **any** disposition, note or agent call ever (`WORKED_SQL`), any reply ever,
any robot call ever (`calls_one_automated_per_lead`, `automatedCallUsedSql`), or a lead
row older than 30 days; T27's "new leads first" uses the lead's age.

**Depends on:** B15 · **Size:** M · **Status:** Done 2026-11-30 - the robot calls a
person once for each conversation, by that conversation's rules; migration 031 drops
one call per lead · **Deploy note:** a migration that only drops an index, after the
code stops relying on it.

## Build

- `backend/src/db/lead-state.ts`: `workedSinceSql(since)` - "worked" (a holder now, a
  note, a non-Seri callback, a disposition, an agent call, an agent text) counted from
  `since`. `WORKED_SQL` stays for what still means "ever".
- `leadsToCall` and `stillDue`, for the newest conversation `c`:
  - open, its first question out at least the wait ago - as today;
  - `c.created_at` within the 30 days, not `l.created_at`;
  - nobody holds the lead now - as today;
  - not worked since `c.created_at`; no text or call from the lead since
    `c.created_at`;
  - no robot call used **for this conversation**;
  - T27's order on `c.created_at`, not the lead's.
- `backend/src/db/auto-calls.ts`: `automatedCallUsedSql` and `NOT_PLACED_LIMIT` per
  conversation; `startAutomatedCall`'s check under the lock likewise.
- A migration dropping `calls_one_automated_per_lead`; B15's per-conversation index is
  the guard from now on.

## Done when

- [x] `scripts/auto-dial-live-check.ts`, new section "a new bucket": a lead closed
      as Sold in conversation 1, with conversation 2 texted an hour ago and no reply,
      is picked; one who replied in conversation 1 but not 2 is picked; one who replied
      in 2 is not; one already called for 2 is not; three `not_placed` for one
      conversation use it up, not the lead's next; the 30 days and T27's order counted
      from the conversation. Every existing section unchanged.
- [x] `scripts/auto-calls-live-check.ts`: two placements racing for one conversation
      write one row, with the per-lead index gone.
- [x] `scripts/admin-leads-live-check.ts`: a person called in conversation 1 and
      again in conversation 2 shows the second call's result in the Call column and
      under its filter - the case B16 could not seed while the per-lead index stood.
- [x] The checks that name `calls_one_automated_per_lead` as the refusal - the
      auto-calls check's third call while one is placed, the calls check's second -
      name `calls_one_automated_per_conversation`.
- [x] `src/worker/auto-calls.test.ts` unchanged and passing.

## Tests

The two live checks; the unit tests as they are.

## Docs to update in the same commit

`docs/AUTO-CALLS.md` ("Who is called", "Traffic", T27's note), `docs/SCHEMA.md` (the
dropped index), `docs/WORKFLOW.md`, `docs/BUCKETS.md`.

## Not in this ticket

Calls switched per bucket, and a per-bucket switch-on time (B34).

## As built

- **`workedSinceSql(since)`** (`db/lead-state.ts`): a note, a non-Seri callback, an
  outcome, an agent's call or text from `since` on, the instant included; whoever
  holds the lead now counts whenever they picked it up. `WORKED_SQL` is
  `workedSinceSql(null)`, the same SQL as before, still Admin > Leads' Working until
  B19.
- **`leadsToCall` reads from the open conversations**, not from every lead - built
  beyond the ticket. With the 30 days on the conversation, the lead's age no longer
  narrows the look, and finding every lead's newest conversation first is what cost
  B16 its first try. Each open conversation is kept when it is its lead's newest:
  `isNewestConversationSql(c)`, `newestConversation`'s rule turned round, now shared
  with Admin > Leads' `CALL_COLUMN_CALLS`, which wrote it out in B16. Timed at 50,000
  leads (`npm run speed`, which now times the look), dev and the branch on the same
  database: 4.7 ms before, 1.0 after; on a second database 5.0 and 1.3. Every other
  read within noise - a queue name search read 10 ms on one database and 17 on the
  other for dev and the branch alike, the random data, not this change.
- **A reply and a call from the lead** count from when the conversation began
  (`sinceConversationSql`, B14); **the robot's call and its three `not_placed`** by
  the conversation they name (`automatedCallUsedSql(conversation)`), and so does the
  order's count of them. A block stays the person's.
- **`startAutomatedCall`** asks the same of the conversation it is given, under the
  lead's lock. Its `already_called` now means that conversation's call.
- **Migration 031** only drops `calls_one_automated_per_lead`. The code still running
  while it deploys - production's - asks for a lead's call itself, under the lead's
  lock, before each insert, and its poller starts no second conversation for a phone
  it holds; checked on `origin/main`.
- **`dev-auto-call`'s `--again`** moves the number to a fresh lead when the lead's
  newest conversation has had its call, not any of its conversations.
- **Checks beyond the ticket:** in the dialler's section, an agent's text, a Closed,
  a hold, three `not_placed` in the second conversation, and an older conversation
  left open behind an expired newest - not called, the newest is the one read; the
  call placed for the second conversation, both rows kept. In `auto-calls-live-check`,
  a person's second call, for their newest conversation, and none more for either.
  In `calls-upgrade-check`, 031 over the same rows. The ticket's "new bucket" is a
  second conversation in the one bucket there is: the dialler reads conversations,
  never buckets.
- **Counts:** `auto-dial-live-check` 69 to 88, `auto-calls-live-check` 138 to 141,
  `admin-leads-live-check` 78 to 81, `calls-upgrade-check` 14 to 17;
  `calls-live-check` 140, its refusal renamed.
- **Seen failing first:** seventeen breaks, each failing a check - worked ever; a
  text, or a call, from the lead ever; each of the five kinds of work ever; T27 by the
  lead row; the 30 days from the lead row; `not_placed` counted per lead, in the
  order and toward the three; a placed call used per lead; any open conversation,
  not the newest; the placing check asking of the lead; 031 leaving the per-lead
  index; and the Call column from any conversation's call.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
