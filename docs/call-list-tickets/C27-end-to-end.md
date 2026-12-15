# C27 · The end-to-end script across a list

**Goal:** `npm run e2e` walks a list from upload to results, beside a lead's call
with Seri.

**Why:** a list call crosses the dialler, the webhooks, the transfer, the form's
text, the form and the screens' routes; only the end-to-end script runs them
together (`TESTING.md`, "The end-to-end script").

**Depends on:** C16, C17, C18, C24, C25 · **Size:** M · **Status:** To do ·
**Deploy note:** none.

## Build

- `backend/scripts/end-to-end.ts`, new steps, with `call_lists_on` turned on in its
  database:
  - upload a file holding each reason to set aside; the check's numbers; start;
  - a look places the lead's call with Seri first, then list calls;
  - a customer presses 1: rung, accepted, `reached`; the status Email; the email
    confirmed; new details saved by the rep;
  - one presses 2: the form-sent line, `form_sent`, one text to the fake EZ Texting
    with a link; the form read - no email in full - and submitted through
    `/api/form` - `form_filled`, the status SMS by the form; submitted again - a
    second version;
  - a machine: the voicemail, due the next calling day;
  - silence twice: the goodbye, due the next calling day;
  - five unanswered tries: `not_reached`;
  - a customer who becomes a lead before their next try: `stopped_lead`, at the next
    look;
  - the results downloaded, the form's answers and the rep's details in them; the
    list done.
- The fake Twilio edge answers a `<Gather>` with `Digits`; the fake EZ Texting edge
  keeps the texts it was sent.

## Done when

- [ ] `npm run e2e` passes with the new steps; the check count under As built.

## Tests

The end-to-end script.

## Docs to update in the same commit

`docs/TESTING.md` ("The end-to-end script": the steps and the count),
`docs/CALL-LISTS.md`.

## Not in this ticket

A real phone (C28).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
