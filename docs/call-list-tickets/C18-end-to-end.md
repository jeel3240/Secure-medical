# C18 · The end-to-end script across a list

**Goal:** `npm run e2e` walks a list from upload to results, beside a lead's call
with Seri.

**Why:** a list call crosses the dialler, the webhooks, the transfer and the screens'
routes; only the end-to-end script runs them together (`TESTING.md`, "The
end-to-end script").

**Depends on:** C10, C15, C16 · **Size:** M · **Status:** To do · **Deploy note:**
none.

## Build

- `backend/scripts/end-to-end.ts`, new steps:
  - upload a file holding each reason to set aside; the check's numbers; start;
  - a look places the lead's call with Seri first, then list calls;
  - a customer presses 1: rung, accepted, `reached`; the status Email with a
    corrected email;
  - one presses 9: on the DNC list, `pressed_nine`;
  - a machine: the voicemail, due the next calling day;
  - silence twice: the goodbye, due the next calling day;
  - five unanswered tries: `not_reached`;
  - a customer who becomes a lead before their next try: `stopped_lead`;
  - the results downloaded; the list done.
- The fake Twilio edge answers a `<Gather>` with `Digits`.

## Done when

- [ ] `npm run e2e` passes with the new steps; the check count under As built.

## Tests

The end-to-end script.

## Docs to update in the same commit

`docs/TESTING.md` ("The end-to-end script": the steps and the count),
`docs/CALL-LISTS.md`.

## Not in this ticket

A real phone (C19).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
