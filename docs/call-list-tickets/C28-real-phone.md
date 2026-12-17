# C28 · Every path with a real phone

**Goal:** every path of a list call, the form's text and the form walked with a real
phone on the dev number, before production.

**Why:** the e2e fakes Twilio and EZ Texting; voicemail detection and its timing,
keys, the text's arrival, the form on a phone and the browser's ring are only proved
for real (`TESTING.md`, "Real calls").

**Depends on:** C19, C23, C27 · **Size:** M · **Status:** Done 2026-12-16 - seven lines walked; 5, 6 and 8 moved to C29 · **Deploy note:**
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

- [x] Every line walked and written under As built, with what was heard and seen,
      and the timings of line 5. Seven walked; 5, 6 and 8 to C29's first list.

## Tests

The walk.

## Docs to update in the same commit

`docs/CALL-LISTS.md` (anything heard differently), `docs/TESTING.md` ("Real
calls").

## Not in this ticket

Production (C29).

## As built

2026-12-16, 9:13 pm to 10:40 pm Arizona time, on the dev number, Jeel's phone the one
test number. Seven of the ten lines walked; 5, 6 and 8 need a second phone or a
silent greeting, and are left to C29's first list. What the walk changed is under
"Changed by the walk".

**How it was set up** - each a finding for the next walk (`TESTING.md`, "Real calls"):

- **One tunnel, to Vite** (port 5173), not two: Vite's `/api` proxy reaches the API,
  so Twilio's webhooks, Seri's stream - with `ws: true` on the proxy, her relay is
  `/api/ai/relay` - and the form's link all go through it; `PUBLIC_URL` is its
  address and `FORM_PUBLIC_URL` is left unset. Vite needs the tunnel's host in
  `server.allowedHosts` - a scratch config importing the repo's, never committed.
  Twilio checks a request against `PUBLIC_URL`, not the host, so the proxy changes
  nothing there.
- **Cloudflare's quick tunnels did not work that night**: three tries, each
  connected, each address never published (`NXDOMAIN` on Cloudflare's own DNS, 530
  at its edge). ngrok with Jeel's token worked (`ngrok http 5173`). Its free plan
  shows a warning page before the form once a phone - "Visit Site" - which
  production's own address never shows.
- **`dev:twilio:configure` run inside the api container killed it** (SIGKILL: a
  second ts-node in a Docker given about 2 GB). Run from the laptop instead:
  `cd backend && node --env-file=../.env -r ts-node/register/transpile-only
  src/cli/twilio-configure.ts` - the dry run first; it moved only the dev number and
  its TwiML App, from an old laptop tunnel.
- **The laptop's database had no users**: a superadmin made first
  (`dev:create-superadmin`), `call_lists_on` turned on, and for the night only the
  calling hours to 23:59 and `list_call_tries` to 3, then 1 - so a voicemail and a
  last voicemail took one call each. Each list held one row, Jeel's phone: a phone
  is in one calling list at a time, and a reached customer's list is done.

**The lines** (times Arizona, pm):

1. **Press 1** - placed 9:14:23; answered after 9 s; a person by 9:14:39; 1 at
   9:14:53, in the first ask; the browser rang as a list ring, accepted 23 s later,
   9:15:16 - no lead claimed, the customer's page open; status SMS, the email
   confirmed and new details saved within 14 s; ended at 62 s, the rep's part
   recorded (18 s); the list done at 9:15:57. Every step in `activity_log`.
2. **Press 2** - the form-sent line; the text accepted by EZ Texting a second after
   the key, queued there about a minute, then delivered. The link opened on the
   phone, through ngrok's warning page, with no sign-in; Jeel's phone filled in, the
   email only as a hint. Submitted three times - 9:22:01, :09, :23 - three versions
   kept; Form filled, status SMS by the form. The same again later, in the new voice
   and words.
3. **Press nothing** - message and ask, the ask again at 23 s after the answer, the
   goodbye 15 s later, ended at 47 s; the customer still to call, due the next
   calling day at 11:00.
4. **Voicemail** - the call declined to voicemail: answered 9:51:33, "machine" and
   the beep at 9.4 s, the voicemail line at once, ended at 23 s; `voicemail_left`.
   **The last voicemail** (one try): the beep at 9.6 s, the last line, "Thanks and
   have a great day", no promise of a call - Not reached. **Known effect:** each
   voicemail began with about a second of the message still playing when the beep
   came - "To check your phone number?" - before the voicemail line; see
   `CALL-LISTS.md`, "An answering machine". **Also seen:** with the phone on another
   call, its voicemail answered and hung up 9 s later, before Twilio's verdict
   (which came 16 s after the end): no voicemail, the try counted - on a last try,
   Not reached. As designed.
5. **Not walked** - a voicemail greeting that stays silent: C29.
6. **Not walked** - the hold line needs the only rep on another call, and so a second
   phone: C29.
7. **The ring runs out** - 1 at 10:32:51; the browser rang and was not taken; at
   10:33:34, 43 s after the 1 (the connecting and recording lines, then 25 s of
   ringing), Taking calls switched off (`calls.availability_changed`,
   `missed_transfer`) and the busy line said; ended at 59 s. The busy line's "An agent
   will call you back shortly" stays for list calls too (Jeel); the app makes no
   callback for a list customer.
8. **Not walked** - a lead's call with Seri beside a list call needs a second test
   phone; the end-to-end script checks hers is placed first. C29.
9. **An expired link** - the second text's link, its expiry moved back in the
   laptop's database: "This link no longer works", the server's 410.
10. **The results** - downloaded and read through with Jeel: a draft of six made-up
    rows - phones as the file gave them, each reason set aside in words, On DNC Now
    "no"; a phone given as `+1 602 555 0105` written `'+1 602 555 0105`, the formula
    guard (C25). Seen as the file's text; opening it in a spreadsheet app is C29's,
    with the first real list. Since 2026-12-17 every phone read is written
    `(602) 555-0105`, so such a number no longer needs the guard (`CALL-LISTS.md`,
    "The results").

**Changed by the walk** - each on its own branch, merged into `dev` the same night:

- The form: eDrugstore's logo at the top on white, no "Change my answers"
  (`CALL-LISTS.md`, "The form").
- The voice: Google's "Leda" in place of "Kore", chosen by ear from six - migration
  050, `bucket.voice_changed`.
- Seri's name on every list's calls, not typed at upload; the default lines said as
  a person would say them ("The lines").
- The list pages plain: no green save boxes or chips.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
