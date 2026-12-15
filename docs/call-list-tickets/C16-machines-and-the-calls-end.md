# C16 · Machines and the call's end

**Goal:** a machine hears the list's voicemail line, never cut off by the goodbye;
and every list call's end settles the customer's try at once, from every path that
ends a call.

**Why:** `CALL-LISTS.md`, "The call" and rule 4. The review of 2026-12-14 found:

- the keys take about 33 seconds - a pause, the message, the ask twice with 8
  seconds each - and voicemail detection about 30, so the goodbye can end the call
  before the verdict, and a machine would get no voicemail;
- `settleAutomatedCall` is reached from `/auto/status` and from `closeFromTwilio`
  (`backend/src/api/left-open.ts`, the hold watcher and the left-open sweep), so
  settling the try anywhere else would miss one of them.

**Depends on:** C15 · **Size:** M · **Status:** To do · **Deploy note:** shared with
Seri's calls' end: the e2e proves hers unchanged.

## Build

- `backend/src/api/twilio-webhooks.ts`:
  - `/auto/amd` for a list call: `actOnVerdict` (`backend/src/db/auto-calls.ts`)
    reads `pressed_at` as the key pressed, so a late machine verdict never cuts off
    a transfer or a form; a machine hears the list's voicemail line - its last
    voicemail line on the last try - through `voicemailTwiml`;
  - a machine with no beep heard leaves the voicemail as for a lead who answered
    nothing (`onVerdict`, `backend/src/core/call-script.ts`): a key is a list
    call's only answer. A person listening in silence may hear the voicemail's
    words, which are the message's again, and is called the next day - accepted;
  - the goodbye waits for the verdict: at the second silence, while no verdict has
    acted - `answered_by` empty, or a machine or fax verdict whose voicemail or
    hang-up has not yet taken the call (`/auto/amd` writes `answered_by` before
    `actOnVerdict` replaces the call) - a `<Gather>` of one key with a short
    timeout, its action `/auto/list-key` (`ask=wait`), so a late 1 or 2 still
    counts; up to `machineDetectionTimeout` and a margin. Then a person, or not
    sure, hears the goodbye; a machine's voicemail has taken the call already.
- `backend/src/integrations/twilio-calls.ts`: a list call's request sets
  `machineDetectionTimeout` to `LIST_AMD_TIMEOUT_SECONDS` (named, below the keys'
  length) - Seri's request unchanged.
- `backend/src/db/auto-calls.ts`: `settleAutomatedCall` becomes one transaction: the
  `script_result` as today - `voicemail_left`, `hung_up`, `unanswered`,
  `transfer_missed` - then, for a list call, `settleListTry` (C10) in the same
  transaction. `failAutomatedCall` settles the same way. `settleListTry`'s
  `try_settled_at` makes the second path a no-op.

## Done when

- [ ] `backend/src/api/__tests__/list-call-webhooks.test.ts`: a machine hears the
      voicemail, on the last try the last voicemail; a machine verdict after a 1 is
      ignored; the second silence before the verdict waits, then says the goodbye
      to a person; a wait landing after a machine verdict is written but before
      the voicemail took the call waits again, and never hangs up; a "1" during the
      wait hands to the transfer; a machine with no beep leaves the voicemail.
- [ ] `backend/scripts/list-calls-live-check.ts`: each end's `script_result`
      settles tries, result and next try; the fifth unanswered call is
      `not_reached`; `transferred` is `reached`; `/auto/status` and
      `closeFromTwilio` both reaching one call settle it once; a call never placed
      settles as `not_placed`.
- [ ] `backend/src/integrations/twilio-calls.test.ts`: a list call's timeout, Seri's
      none.
- [ ] `backend/src/api/left-open.test.ts`: a list call closed late settles.
- [ ] `backend/scripts/auto-calls-live-check.ts`: Seri's calls' ends unchanged.

## Tests

Route, unit and live tests. The real timing is C28's.

## Docs to update in the same commit

`docs/AUTO-CALLS.md` ("Voicemail": a list call's timeout and the wait before the
goodbye; "The call's webhooks"), `docs/CALL-LISTS.md`.

## Not in this ticket

Press 2 (C17).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
