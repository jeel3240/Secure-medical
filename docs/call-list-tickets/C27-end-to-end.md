# C27 · The end-to-end script across a list

**Goal:** `npm run e2e` walks a list from upload to results, beside a lead's call
with Seri.

**Why:** a list call crosses the dialler, the webhooks, the transfer, the form's
text, the form and the screens' routes; only the end-to-end script runs them
together (`TESTING.md`, "The end-to-end script").

**Depends on:** C16, C17, C18, C24, C25 · **Size:** M · **Status:** Done 2026-12-16 - proved under As built ·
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

- [x] `npm run e2e` passes with the new steps; the check count under As built.

## Tests

The end-to-end script.

## Docs to update in the same commit

`docs/TESTING.md` ("The end-to-end script": the steps and the count),
`docs/CALL-LISTS.md`.

## Not in this ticket

A real phone (C28).

## As built

2026-12-16. **254 checks, all passing** - 219 before, 35 new, step 28 of 30, while
OpenAI's stand-in and Seri's relay still run. As the ticket, and:

- **List calls switched on** in the script's database, as C29's migration will;
  **ten calls a person** for the step, so one look places Ray's call with Seri -
  checked first in Twilio's requests - and all six customers, then back to one.
- **The file holds each reason set aside**: a bad number, a duplicate of Ana, a
  lead's number (Casey's), one on the DNC list, one waiting in another list calling
  - seeded with `seedCallList`, `seedListCustomer`. Uploaded and started through
  the Lists page's routes.
- **No change to `fake-ezt.ts`**: the form's text goes out through `sendMessage`, at
  the script's `axios.post` stand-in, which keeps every text already. **Twilio's
  stand-in answers a call's update** (`POST .../Calls/CA....json`): a machine's
  voicemail replaces the live call's TwiML (C16), and the stand-in refused anything
  but placing a call. A key is the `Digits` the script posts to the `<Gather>`'s
  action, as Twilio would.
- **The next calling days are brought forward in the database** (`next_try_at` a
  minute ago) for Cal, Dee and Eve, a look each: the pick waits on `next_try_at`
  alone, so five tries run in one script - each day's look places the three, once.
- **Fay becomes a lead by `seedLead`**, before her next try: the next look's tidy
  stops her, `stopped_lead`, and places nothing.
- **The results are read back as the CSV** - its byte-order mark taken off - and
  checked by column name.
- **Not here, C28's**: a real phone, a real text, the form on a phone.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
