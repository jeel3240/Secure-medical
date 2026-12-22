# E02 · The `called_in` conversation

**Goal:** A conversation can be `called_in` - begun by the person calling us, with no
question, never texted - and every reader of a conversation's status handles it.

**Why:** A lead's bucket, its missed-call line and text, and its place in the queue
all come from its newest conversation; a lead with none hears the neutral line, gets
no text and is left out of the queue (survey, 2026-12-22). None of the five statuses
fits a caller: `open` is texted, `completed` needs a score to be queued and counts as
finished questions, `review`, `expired` and `suppressed` mean other things.

**Depends on:** - · **Size:** S · **Status:** Done 2026-12-22 - proved under As built ·
**Deploy note:** none - nothing makes one until E04.

## Build

- Migration `052_called_in.sql`: `conversations.status` check widened with
  `called_in`, the constraint named; the header as the others'.
- `backend/src/core/state-machine.ts` `ConversationStatus`, `backend/src/core/queue-tags.ts`,
  `backend/src/db/queue.ts`, `frontend/src/api/leads.ts`: the union widened.
- `backend/src/db/flows.ts` `startConversation`: takes `'called_in'` - the bucket's
  active flow, no question, no `question_sent_at`, no expiry.
- `backend/src/db/leads.ts` `STATUS_SQL`: `called_in` is Ready until an agent
  touches it (Working before it, as for any lead); the mapping near line 418 checked.
- A text from a `called_in` lead: proved to need a person - `has_unread_inbound`,
  never a question (`STATE-MACHINE.md`, "Which replies need a person").
- `backend/src/core/arrivals.ts` `decideArrival`: unchanged; proved that a later
  arrival in the same bucket is mid-flow while worked, otherwise started.
- `backend/src/db/timeline.ts` and `frontend/src/components/Timeline.tsx`: the
  conversation's markers skip `called_in` where they assume a question.

## Done when

- [x] An upgrade check: 052 on a database at 051 - every row kept, the new value
      accepted, an unknown one still refused.
- [x] `backend/scripts/flows-live-check.ts`: `startConversation('called_in')` - its
      flow the bucket's, no question, and the opener retry, the resend, the expiry
      sweep and the dialler pass it by.
- [x] `backend/scripts/admin-leads-live-check.ts`: Ready, then Working once held.
- [x] `core/arrivals.test.ts` and `backend/scripts/arrivals-live-check.ts`: a
      `called_in` person arriving again - held by an agent mid-flow, idle started.
- [x] A reply from a `called_in` lead: unread, no question - the reply flow's tests.

## Tests

An upgrade check for the migration; live checks, since each reader is SQL; unit
tests where the rule is in `core/`.

## Docs to update in the same commit

`docs/SCHEMA.md` (the status), `docs/STATE-MACHINE.md` ("States"),
`docs/ADMIN-LEADS.md` ("Status"), `docs/PAY-PER-CALL.md`, this ticket and the
tracker's row.

## Not in this ticket

The queue (E03); anything making one (E04).

## As built

2026-12-22. As the ticket, with these differences:

- **The timeline, the Step column and the lead card needed no change.** A
  `called_in` conversation has no score, so no "scored" marker. It has no question,
  so no step. The lead's header says "Called in" (`questionsLabel`,
  `frontend/src/pages/workspace/LeadHeader.tsx`).
- **The dialler is proved by its own reading of open conversations.**
  `leadsToCall` never returns a `called_in` lead. Its live check runs with no
  bucket's calls on, so it shows the conversation is left out, not why.
- **A reply is proved twice:** in the state machine's unit test (rule 2, with the
  other final statuses) and through the reply flow in `flows-live-check`.
- **`decideArrival` is unchanged.** It sees a `called_in` newest conversation as
  any conversation that is not suppressed. `arrivals-live-check` proves both cases:
  started when nobody works them, mid-flow while an agent holds them.
- **Admin > Leads' checks are a section of their own** at the end of
  `admin-leads-live-check`, so the counts the earlier sections add up stay as they
  were.

Proved by:
- backend tests and the frontend's;
- `called-in-upgrade-check` (8 checks);
- `flows-live-check` 50, `arrivals-live-check` 73 and `admin-leads-live-check` 124;
- the rest of the gates, run before the merge.

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
