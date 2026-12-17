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

**Depends on:** C15 · **Size:** M · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:** shared with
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

- [x] `backend/src/api/__tests__/list-call-webhooks.test.ts`: a machine hears the
      voicemail, on the last try the last voicemail; a machine verdict after a 1 is
      ignored; the second silence before the verdict waits, then says the goodbye
      to a person; a wait landing after a machine verdict is written but before
      the voicemail took the call waits again, and never hangs up; a "1" during the
      wait hands to the transfer; a machine with no beep leaves the voicemail.
- [x] `backend/scripts/list-calls-live-check.ts`: each end's `script_result`
      settles tries, result and next try; the fifth unanswered call is
      `not_reached`; `transferred` is `reached`; `/auto/status` and
      `closeFromTwilio` both reaching one call settle it once; a call never placed
      settles as `not_placed`.
- [x] `backend/src/integrations/twilio-calls.test.ts`: a list call's timeout, Seri's
      none.
- [x] `backend/src/api/left-open.test.ts`: a list call closed late settles.
- [x] `backend/scripts/auto-calls-live-check.ts`: Seri's calls' ends unchanged.

## Tests

Route, unit and live tests. The real timing is C28's.

## Docs to update in the same commit

`docs/AUTO-CALLS.md` ("Voicemail": a list call's timeout and the wait before the
goodbye; "The call's webhooks"), `docs/CALL-LISTS.md`.

## Not in this ticket

Press 2 (C17).

## As built

2026-12-15. As the ticket, and:

- **`settleListTry` moved to `db/list-tries.ts`**: `settleAutomatedCall` (`db/auto-calls.ts`)
  now calls it, and `db/list-dial.ts` reads `db/auto-calls.ts` - kept in a module of
  its own, no import circle. `settleAutomatedCall` returns the try settled now, or
  null; the lists' own sweep (`settleOpenListTries`) settles through it alone.
- **The wait's rule is pure**: `afterSilence` (`core/list-lines.ts`) - `taken`,
  `ask_again`, `wait` or `goodbye` from the asking (1, 2 or `wait`), the waits done
  and the verdict (`ListVerdict`, read by `listCallVerdict`). Waits of 3 seconds
  (`LIST_WAIT_SECONDS`, `listWaitTwiml`): up to 3 with no verdict
  (`LIST_WAITS_FOR_VERDICT`), up to 10 with a machine's verdict whose voicemail has
  not begun (`LIST_WAITS_FOR_TAKEOVER`). The C15 route's own `takenByVerdict` check
  became `listCallVerdict`'s `taken`.
- **Any key but 1 during a wait counts as silence** until C17 gives 2 its meaning.
- **`listCallSpeech` gains `lastTry`**: the customer's tries + 1 reach
  `list_call_tries`, read at the call.
- **`/auto/amd` reads the call's lines once**, then the list's words with them
  (`listSaid(callId, lines)`), so a lead's call reads no more lines than before.
- **The route tests are in `auto-call-webhooks.test.ts`**, as C14's and C15's are.
  Its `listCallSpeech` now answers null unless a list test sets the list's words.
- **`list_call.wait`** is logged at each wait (`LOGGING.md`).
- **Proved:** 11 route tests (the list's voicemail filled, in the bucket's voice; the
  last voicemail on the last try; no beep, the voicemail; a verdict after a 1
  replacing nothing; the wait - keys only, 3 seconds, nothing said or kept; then the
  goodbye for a person; the waits running out; a machine's verdict waiting again,
  never a hang-up; the voicemail taking the call during a wait; a 1 during a wait put
  through; a lead's call unchanged); 5 unit tests of `afterSilence`; the list call's
  `machineDetectionTimeout` of 25 and none on Seri's; `placeListCall` asking for it;
  `closeFromTwilio` settling a list call once; `list-calls-live-check` 49 (18 new:
  `/auto/status`'s settle and the left-open sweep after it, the two at once, the fifth
  unanswered `not_reached`, `transferred` `reached`, `voicemail_left`, `no_response`
  and `hung_up` a try, Twilio's refusal `not_placed` and for the number a try, a
  lead's call settling no try); every live check, and the e2e's 219, Seri's calls
  unchanged.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
