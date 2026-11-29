# B15 · Calls know their conversation

**Goal:** every automated call records which conversation - and so which bucket - it
was placed for.

**Why:** a call stores only `lead_id` (survey, 2026-11-27); nothing ties it to a
conversation, a flow, a bucket or a script. B16, B17, B18 and B40 all need that link.

**Depends on:** B03, B07 · **Size:** S · **Status:** Done 2026-11-29 - each robot call
names its conversation (030), filled in for every one before · **Deploy note:** none
since B02 - 030 runs before the new code, and the old code's calls go on through its
bridge while it deploys; B13 drops the bridge.

## Build

- **Migration** (the next free number):
  - `calls.conversation_id INTEGER REFERENCES conversations(id)`, with an index;
  - backfill: each automated call gets its lead's newest conversation created at or
    before the call's `started_at`. A guard: it stops unless every automated call got
    one;
  - a named check: an automated call has a conversation. Agent and incoming calls may
    have none - a call to or from a person is about the person, not one bucket;
  - a unique index, one automated call per conversation, keeping the `not_placed`
    exception of `calls_one_automated_per_lead` - **beside** that index, which stays
    until B17.
- `backend/src/db/auto-dial.ts`, `leadsToCall` and `stillDue`: return the
  conversation's id with the lead.
- `backend/src/db/auto-calls.ts`, `startAutomatedCall(leadId, conversationId)`: writes
  it; `backend/src/worker/place-auto-call.ts` passes it.

## Done when

- [x] `scripts/auto-calls-live-check.ts`: a placed call carries its conversation; an
      automated call with none refused (named); a second automated call on one
      conversation refused; every existing case unchanged.
- [x] `scripts/calls-upgrade-check.ts` (B03): automated calls seeded on leads with one
      and two conversations get the right one; agent and incoming calls stay empty.
- [x] `src/worker/place-auto-call.test.ts`: the conversation is passed through.

## Tests

The live check, the upgrade check, the unit test.

## Docs to update in the same commit

`docs/SCHEMA.md` (`calls`), `docs/WORKFLOW.md`, `docs/AUTO-CALLS.md`
("How a call is placed"), `docs/BUCKETS.md`.

## Not in this ticket

Reading the link (B16-B18); dropping the per-lead index (B17).

## As built

- **Migration 030** (`030_calls_conversation.sql`): `calls.conversation_id`, filled in
  for each automated call with its lead's newest conversation started at or before
  `COALESCE(started_at, created_at)`, the guard after; `calls_automated_has_conversation`;
  `calls_conversation_idx`; `calls_one_automated_per_conversation`, beside the per-lead
  index, with its `not_placed` exception.
- **A bridge, which the ticket did not have.** The migrations run while the old code
  still runs (`DEPLOY.md`, "Deploying"), and `WORKFLOW.md` has each migration suit it.
  The old code writes robot calls with no conversation, which the check would refuse
  for the seconds between `migrate` and `up`. A trigger, `calls_conversation_bridge`,
  gives such a call its lead's newest conversation by the backfill's rule; one that
  names its conversation keeps it. B13, deployed later, drops it (its ticket says so
  now).
- **The foreign key is on the pair** `(conversation_id, lead_id)` against a new
  `conversations_id_lead_key` - the ticket had `REFERENCES conversations(id)` - so a
  call cannot name another lead's conversation, as 012 holds a choice to its flow.
- **`stillDue` returns the call, not a yes or no**: `DueCall | null`, the lead and the
  conversation it is due for when asked again, and the dialler places that one - the
  newest then, should it have changed since the list. `DueCall` is in `core/auto-dial.ts`.
- **The dev command** calls for the lead's newest conversation, given one first if it
  had none, as before.
- **The checks:** a robot call started by hand goes through `startRobotCall`
  (`scripts/robot-call.ts`), for the lead's newest conversation - 32 call sites in
  seven checks. Six checks had the robot call leads with no conversation, which it
  never does: those leads now wait on their first question, as the leads it calls do,
  and the auto-calls check seeds a call's conversation before the call, not after. A
  robot call's row a check writes by hand names its conversation
  (`newestConversationOf`), so no check but `calls-upgrade-check` leans on the bridge -
  every other passes with it removed, and B13 can drop it without touching them. The
  speed check's bulk load names it too.
  `harness-upgrade-check` dated its conversation when the check ran, after its two-day-old
  robot call; it begins when its lead arrived now.
- **The one-per-conversation index is proved alone**, with the per-lead index dropped
  inside a transaction that is rolled back: while both stand, the per-lead one refuses
  first, as a conversation is its lead's.
- **Counts:** `auto-calls-live-check` 129 to 138; `calls-upgrade-check`, new, 14;
  `auto-dial-live-check` 69, one check now comparing the whole call, with conversation
  ids started at 1,000 so they cannot equal their leads'; `auto-calls.test.ts` and
  `place-auto-call.test.ts` one new test each.
- **Seen failing first:** thirteen breaks, each failing a check - the code writing no
  conversation; no bridge; a bridge that overwrites a named one; the backfill taking the
  oldest, or the newest whenever begun; no guard; no check; the key on the conversation
  alone; no one-per-conversation index, or one without the exception; the dialler naming
  the lead's id as the conversation, or placing the call first listed; `placeAutoCall`
  passing the lead's id. The dialler's id break passed at first, every lead's one
  conversation sharing its id in a fresh database - hence the 1,000.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
