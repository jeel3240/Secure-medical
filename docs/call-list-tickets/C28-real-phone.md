# C28 · Every path with a real phone

**Goal:** every path of a list call, the form's text and the form walked with a real
phone on the dev number, before production.

**Why:** the e2e fakes Twilio and EZ Texting; voicemail detection and its timing,
keys, the text's arrival, the form on a phone and the browser's ring are only proved
for real (`TESTING.md`, "Real calls").

**Depends on:** C19, C23, C27 · **Size:** M · **Status:** To do · **Deploy note:**
none.

## Build

No code, unless a path fails - each fault its own ticket, before C29. On a laptop
whose `.env` holds the dev number, (480) 530-8582, and never production's, (480)
470-8259 (`TWILIO-SETUP.md`, "Before you start"); the phones rung are in
`AUTO_CALL_TEST_NUMBERS`; texts go through the test account (`EZTEXTING-API.md`,
"The account"); `call_lists_on` turned on in the laptop's database. The form's
link must open a page, and the API's tunnel on port 3000 serves none: a second
tunnel to Vite on 5173 (whose `/api` proxy reaches the API), `FORM_PUBLIC_URL` set
to it (C17), and its host allowed by Vite's `server.allowedHosts` - for this walk
only, not committed. A list of the test phones uploaded, then:

1. answer and press 1 - the ring, accept, the customer's page, a status, new details;
2. answer and press 2 - the form-sent line; the text arrives with the link; the form
   opens on the phone, the phone filled in, the email only as a hint; submitted; the
   customer's page shows it; opened again and changed;
3. answer and press nothing - the ask twice, the goodbye;
4. let it go to voicemail - the voicemail line, whole; on a last try, the last one;
5. a machine that stays silent through the ask - timed: the verdict comes before the
   goodbye, and the voicemail is left (C16);
6. press 1 with the only rep on another call - the hold line, then rung;
7. press 1 and let the ring run out - the busy line, "Taking calls" off;
8. a lead's call with Seri due at the same time - hers placed first;
9. an expired link - a customer seeded with a past expiry (`seedListCustomer`, C01) -
   opened on the phone: "This link no longer works";
10. the results file opened in a spreadsheet.

## Done when

- [ ] Every line walked and written under As built, with what was heard and seen,
      and the timings of line 5.

## Tests

The walk.

## Docs to update in the same commit

`docs/CALL-LISTS.md` (anything heard differently), `docs/TESTING.md` ("Real
calls").

## Not in this ticket

Production (C29).

## As built

*Empty until the ticket is done.* C23 left it: the list ring seen only in the app's store - line 1's ring and Accept are its first from a real call; C19 left the form on a real phone. C25 left the results file opened in Excel or Google Sheets.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
