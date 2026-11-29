# B14 · First-question retry and resend per conversation

**Goal:** a new bucket's first question is retried, and can be resent after an outage,
exactly like a first lead's - its rules look at its own conversation, not the lead's
whole past.

**Why:** `backend/src/db/openers-never-sent.ts` (`findOpenersNeverSent`, `FAILED_OPENERS`)
excludes a lead who **ever** texted in or got a text from us, counts **every** failed
automated send the lead ever had, and its 24 hours run from the lead's first arrival;
`backend/src/worker/send-waiting-openers.ts`'s `NOBODY_HAS_WORKED_IT` is lead-wide too
(survey and review, 2026-11-27). A returning person's failed weight-loss opener would
never be retried.

**Depends on:** B11 · **Size:** S · **Status:** Done 2026-11-29 - the retry and the resend read the open conversation, proved against a person back for a second bucket · **Deploy note:** none.

## Build

- `findOpenersNeverSent`: every condition from the conversation's start
  (`c.created_at`) - no inbound since, no outbound that is not `failed` since, failed
  openers counted since; `arrivedAt` is the conversation's own arrival (the arrival
  whose `conversation_id` is `c.id`), falling back to `c.created_at`.
- `worker/retry-openers.ts`: `retryGaveUp`'s 24 hours and attempt count work on those
  values - no other change to its schedule.
- `send-waiting-openers.ts`: `NOBODY_HAS_WORKED_IT` since the conversation began; the
  from/to window on the conversation's arrival.
- `messages` has no `conversation_id`; "since the conversation began" is the scoping,
  written once as a shared SQL fragment in `db/lead-state.ts`, used by both.

## Done when

- [x] `scripts/retry-openers-live-check.ts`: a lead whose first conversation finished,
      with a second whose opener failed, is retried; its 24 hours run from the second
      arrival; the first conversation's failures and replies do not count; every
      existing case unchanged.
- [x] `scripts/send-waiting-openers-live-check.ts`: the same lead is resendable; one
      whose second conversation was worked is not.

## Tests

The two live checks.

## Docs to update in the same commit

`docs/POLLER.md` ("Retrying a failed opener", "Resending after an outage"),
`docs/BUCKETS.md`.

## Not in this ticket

Texts switched off per bucket (B26).

## As built

- **Two fragments in `db/lead-state.ts`, not one.** `sinceConversationSql(row, c)`
  is the scoping - the lead's row written since `c` began, on `created_at`, the
  instant it began included - for messages, calls, notes, callbacks and outcomes
  alike. `conversationArrivedSql(c)` is when the person arrived for `c`: the arrival
  whose `conversation_id` is `c.id`, else `c.created_at`. It looks the arrival up by
  the lead's id, so it walks `bucket_arrivals_received_idx` (029): no new index, no
  migration.
- **`findOpenersNeverSent`** reads that arrival once, as a lateral `ar`, so a
  caller's `narrow` filters on `ar.arrived_at` - the resend's window does.
  `retryGaveUp` and the schedule are unchanged; only their comments say "for this
  conversation". The do-not-call check stays the number's.
- **`findExpiredWithoutOpener` too**, which the ticket did not name: the resend's
  list of conversations that expired before a first question. Its newest
  conversation, by its own arrival, and no text of ours since it began - left
  lead-wide, a returning person whose second conversation expired so would have
  been missing from the list.
- **The case that tells "its own arrival" from "Received" is a held one**, which the
  ticket did not name. Since B11 "Received" is already the newest arrival, so a
  started second arrival gave the same day either way. A person held for a second
  bucket while their first question waits moves "Received" to the hold; the
  question is the first conversation's, as late as it was. Both checks prove it.
- **The seed:** a lead's conversation now begins when the lead was received, and an
  arrival's when it arrived, as the poller writes them; `{ start }` takes
  `startedAt` too. The checks date failed attempts when their lead arrived, which
  would otherwise have fallen before a conversation begun when the check ran.
  Every live check passed unchanged.
- **Counts:** `retry-openers-live-check` 39 to 48 - the second bucket's first
  question retried, the first bucket's reply, sent text and five refused attempts
  not counted, an attempt at the instant it began counted, its day from the second
  arrival; a reply since it began stopping it; a held arrival not restarting the
  day; with no arrival, the day from when the conversation began.
  `send-waiting-openers-live-check` 43 to 50 - worked, answered and texted in the
  first bucket, listed and sent the second's question; not once worked since, nor
  when its own arrival is before the window though a held one is inside it; the
  second expired without a first question, listed apart.
- **Seen failing first:** fifteen breaks, each failing a check - attempts, replies,
  our texts, each of the five kinds of work and the expired list's texts read
  lead-wide; "since" without the instant it began, or the whole past; the newest
  arrival in place of its own; the lead's row in place of the conversation's start;
  notes not looked at; the window on "Received".
- **Speed,** at 50,000 leads with 183 waiting, before and after on the same laptop:
  the retry's read 1.9 ms and 2.0; the resend's 1.8 and 2.1.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
