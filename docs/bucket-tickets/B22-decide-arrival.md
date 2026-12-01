# B22 · Who an arrival is

**Goal:** one pure function decides what happens when a person arrives in a bucket,
covering every case in `BUCKETS.md` and the decisions of 2026-11-27.

**Why:** the rules are spread over three tables in `BUCKETS.md` ("Active in one bucket
at a time", "A closed lead joins a new bucket", "Switching a bucket on") and Jeel's
decisions 2, 5 and 6. One tested function, not SQL, decides - so every case is proved
in unit tests and the transaction (B23) only acts.

**Depends on:** B04, B19 · **Size:** S · **Status:** Done 2026-12-01 - `decideArrival`,
every row and decision a unit test, every branch covered · **Deploy note:** none - pure
code.

## Build

`backend/src/core/arrivals.ts` (new): `decideArrival(facts): ArrivalDecision`, no I/O.

- **Facts** (gathered by B23): a new person or not; the number blocked now, or the
  contact opted out in EZ Texting; this bucket's newest conversation and its status;
  another bucket's open conversation (and whether it is past its expiry); an agent
  holding the person; an open callback; a review conversation; the newest
  disposition, its `value` and `reason`; whether that disposition's conversation is the
  newest.
- **Decision:** `result` (`started`, `held`, `blocked`, `wrong_number`, `mid_flow`),
  and what to do - create the lead, start a conversation, start it suppressed, block
  the number, nothing.
- **Precedence**, top first:
  1. blocked or opted out, or the person's newest conversation is `suppressed` -
     `blocked` (`STATE-MACHINE.md`, "A number that comes back": a suppressed number
     gets nothing, ever). A new person: lead plus a suppressed conversation, as
     today. Known: an arrival only, and the number blocked if the contact opted out
     and no live block exists;
  2. the newest Closed is a wrong number - `reason = 'wrong_number'`, or the retired
     value `wrong_number` - `wrong_number`, an arrival only;
  3. this bucket's conversation still open and not past its expiry - `mid_flow`;
  4. active: another bucket's questions open and not past expiry, an agent holding
     the person, an open callback, or a review conversation (decision 2) - `held`,
     an arrival only;
  5. otherwise `started` - a new conversation. That includes a Closed as sold, not
     interested or with no reason (decision 5), a finished or expired earlier bucket,
     and an open conversation already past its expiry (B23 expires it first).
- An existing person who is held, blocked, a wrong number or mid-flow **never** gets a
  conversation row: the reply flow and the screens read the newest conversation, and a
  placeholder would capture the first bucket's replies.

## Done when

- [x] `src/core/arrivals.test.ts`: one test per row of each `BUCKETS.md` table and per
      decision - new; new and blocked; known, opted out, unblocked; newest conversation
      suppressed; wrong number (new
      reason and retired value); mid-flow; held for each kind of "active"; open but past
      expiry; closed sold, not interested, no reason; finished; expired; the precedence
      when several hold.
- [x] Every branch covered (Jest coverage for the file, in *As built*).

## Tests

Unit tests only - the function is pure.

## Docs to update in the same commit

`docs/BUCKETS.md` (the tables point at `decideArrival`), `docs/STATE-MACHINE.md` ("A
number that comes back": now decided by `decideArrival`; a review conversation now
holds a returning person rather than restarting them - decision 2).

## Not in this ticket

Reading the facts and acting on them (B23).

## As built

- **`backend/src/core/arrivals.ts`:** `decideArrival(facts)`, no I/O. The facts: a
  new person or not; the number blocked now; opted out in EZ Texting; their newest
  conversation - this bucket's or not, suppressed or not; their open conversation -
  one at most, this bucket's or another's, past its expiry or not; a conversation in
  review, this bucket's or another's; an agent holding them; an open callback; their
  newest disposition, its value and reason and whether it is still in force (its
  conversation still their newest, B19). The decision: the `result`, and what to do -
  save the lead, start a conversation open or suppressed, expire the open one first,
  block the number.
- **The order is the ticket's**: blocked, wrong number, mid-flow, active, started. A
  wrong number counts only while in force: once a newer conversation has followed it,
  it is history, as `CLOSED_SQL` reads it. A DNC as the newest outcome is no bar of
  its own - a live block is, and a released one is not.
- **Built beyond the ticket - the same bucket again, while active in it.** The
  ticket held anyone active. For a person active in the very bucket they arrive in
  again - an agent holding them, an open callback, or a review conversation of this
  bucket's, its conversation their newest - `held` would make them new (`MAKES_NEW`)
  and tag them **Needs review · 2 buckets** with one bucket in sight. They are
  `mid_flow` instead: nothing sent, nothing changed, the arrival recorded. Active in
  another bucket stays `held`, as decision 2 says of a person's new bucket. An agent
  and a callback are the person's, so the bucket they count for is the newest
  conversation's; an agent holding someone with no conversation at all (test data
  only) holds them.
- **The arrival results** (`ARRIVAL_RESULTS`, `ArrivalResult`) moved from
  `db/arrivals.ts` to `core/arrivals.ts`, re-exported where they were, so the pure
  function needs nothing from the database layer.
- **Tests:** `src/core/arrivals.test.ts`, 35 - a new person, blocked, opted out, both;
  each row of "Active in one bucket at a time" - each kind of active, finished
  or expired, open past expiry, the DNC list, opted out, a suppressed newest
  conversation; each row of "A closed lead joins a new bucket" - Sold, Wrong number,
  Not interested, no reason, the retired values, a wrong number no longer in force,
  a released DNC; the same bucket again - open, open past expiry, finished, in hand,
  in hand here but in review elsewhere; decision 6, two buckets in one read;
  switching a bucket on; the order when several hold; and no conversation for anyone
  known who is not started. **Coverage of the file: 100% of statements, branches,
  functions and lines** (`npx jest src/core/arrivals.test.ts --coverage
  --collectCoverageFrom=src/core/arrivals.ts`).
- **Seen failing first:** fourteen breaks, each failing a test - opted out, or a
  suppressed newest conversation, not a block; blocked again over a live block; a new
  blocked person started; a wrong number in force or not; the retired value missed;
  any closed reason a wrong number; an open conversation past its expiry still live;
  a review elsewhere no bar; an agent or a callback always another bucket's; a review
  here no bar; an expired open conversation left open; mid-flow before a wrong number;
  a known person with no conversation saved again. One was first caught by the
  compiler only, and rewritten so a test had to catch it.
- **Not yet acting on anything:** the poller still skips a phone it holds; B23 reads
  the facts in the transaction that takes a person in, and does what this decides.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
