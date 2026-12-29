# F12 · The intake: the policy

**Goal:** In `intake` mode Seri's policy runs the call: check a name we hold, ask
only for what is missing, read an email back, always ask when to call them back,
book it, and end; a question about the offer answered, a stop honoured.

**Why:** Jeel, 2026-12-26: "If we know them, it only asks for what we're missing";
she checks a name rather than assume (`MISSED-CALLS.md`, "What Seri does on a call
to us"). Her policy (`decide`, `backend/src/ai/policy.ts`) knows only the sales
call.

**Depends on:** F10 · **Size:** M · **Status:** Done 2026-12-26 - proved under As built · **Deploy note:** none - no
call is in `intake` mode until F18.

## Build

- `backend/src/ai/policy.ts`:
  - `CallState`: the mode and the intake's slots - name checked or given, email
    given and confirmed, the callback time, a number (F24);
  - `decide` in `intake`: who she is and why; the name - checked ("Am I speaking with
    Ana?") or asked; the email if we hold none - read back, confirmed, a "rather not"
    moving on; when to call back - said back, agreed, `book_callback` as today; then
    the end. In a comeback (F10) she first says nobody could pick up. A question
    about the offer answered from the pack; a stop as today;
  - the moves that keep a detail (`save_detail`, F13) decided here, at the moment a
    detail is confirmed or given;
  - `sales` exactly as today.
- The acts the policy reads for a name, an email spelled out, a yes or no to a
  read-back and a number - added to the act types; `understand` makes them in F14.

## Done when

- [x] `ai/policy.test.ts`: a lead with a name and an email - name checked, only the
      time asked; a new caller - name, email, time; an email read back and denied -
      asked again; "rather not" - moves on; a time outside agent hours - another
      asked; a comeback - "nobody could pick up" first; a stop - opt-out; every
      `sales` case unchanged.

## Tests

Pure unit tests: the policy takes no database or OpenAI.

## Docs to update in the same commit

- `docs/AI-BRAIN.md` (the intake's stages), `docs/TESTING.md`.

## Not in this ticket

Keeping a detail mid-call (F13); her words and understanding (F14); a transfer
offer (F21).

## As built

2026-12-26. As the ticket, with these differences:

- **A path of its own**: `decide` hands an intake record to `decideIntake`, so her
  own calls go exactly as before - every earlier test passes unchanged.
- **The greeting asks the first question**: `startIntake` opens on it - the number,
  the name checked, or the name asked - as the sales record opens on "is this
  John?". So "nobody could pick up" in a comeback is the greeting's words (F14), not
  a move of the policy's; that test is F14's.
- **New moves** - `check_name`, `ask_name`, `ask_email`, `read_back_email`,
  `ask_number`, `read_back_number`, and `save`, which says nothing - with brief
  words in `speak.ts` for F14 to refine; `replyBrief` leaves `save` out of her steps.
- **New acts** - `gives_name`, `gives_email`, `gives_number` - for `understand` to
  make in F14.
- **The call back's note** on a call to us: "Called us; nobody was free - wants a
  call back.", or the specialist's.
- **The evals are left to F14**: nothing here changes what her own calls say, and
  the intake is reached only once `understand` reads its acts.

Proved by:
- `policy.test.ts` (109): a lead with a name and an email; a new caller; an email
  denied; "rather not"; "that's not me"; a time outside the hours; a time agreed
  early; a question on the way; a person asked for with nobody free; a stop; a
  hidden number; three lines unclear; her own calls' record unchanged;
- the backend at 2,656, lint, types; the e2e at 273.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
