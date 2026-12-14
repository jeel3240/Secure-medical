# C19 · Every path with a real phone

**Goal:** every path of a list call walked with a real phone on the dev number,
before production.

**Why:** the e2e fakes Twilio; voicemail detection, keys and the browser's ring are
only proved by a real call (`TESTING.md`, "Real calls").

**Depends on:** C18 · **Size:** M · **Status:** To do · **Deploy note:** none.

## Build

No code, unless a path fails - each fault its own ticket, before C20. On a laptop
whose `.env` holds the dev number, (480) 530-8582, and never production's, (480)
470-8259 (`TWILIO-SETUP.md`, "Before you start"); the phones rung are in
`AUTO_CALL_TEST_NUMBERS`. A list of the test phones uploaded, then:

1. answer and press 1 - the ring, accept, the customer's page, a status;
2. answer and press 9 - the stop line; the number on the DNC list;
3. answer and press nothing - the ask twice, the goodbye;
4. let it go to voicemail - the voicemail line; and on a last try, the last one;
5. press 1 with the only rep on another call - the hold line, then rung;
6. press 1 and let the ring run out - the busy line, "Taking calls" off;
7. a lead's call with Seri due at the same time - hers placed first;
8. the results file opened in a spreadsheet.

## Done when

- [ ] Every line walked and written under As built, with what was heard and seen.

## Tests

The walk.

## Docs to update in the same commit

`docs/CALL-LISTS.md` (anything heard differently), `docs/TESTING.md` ("Real
calls").

## Not in this ticket

Production (C20).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
