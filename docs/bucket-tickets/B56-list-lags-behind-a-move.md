# B56 · The list lags behind a move: each person read alone

**Goal:** nobody the app has just moved out of a main group is taken in again, and
texted again, because EZ Texting's contacts list still shows them in it.

**Why:** B45, line 2 (2026-12-05). The switch-over moved the test phone from
`weightloss` to "weightloss - In app" without a text; the next cycle, 30 s later,
listed it in `weightloss` again - by the group's id - and, its conversation just
expired, took it in as someone returning and texted it. Measured the same day on the
test account with eleven made-up contacts: **the contacts list lags behind a move by
a minute or more; the contact read alone does not** (`EZTEXTING-API.md`, "The list
lags behind a move"). Trusting the list, the read after any move takes the people
just moved in again: someone whose questions ended - a "2" to the first - started
again and texted the first question again; in production's switch-over, people from
before moved without a text, then taken in as new and texted - what the switch-over
exists to prevent. Found before B46, so fixed before it (Jeel, 2026-12-05).

**Depends on:** B24, B25 · **Size:** S · **Status:** Done 2026-12-05 · **Deploy
note:** none of its own - it is on `dev` with B24 and B25, and reaches production in
the same deploy (B46). B46 watches `lagging` on `poll.tick` after the switch-over.

## Build

- `backend/src/integrations/ezt-client.ts`: `readContact(phone)` -
  `GET /v1/contacts/{phoneNumber}`, the contact with its groups as they are now;
  null for a 404; a 429 its `EztRateLimitError`, as on every call.
- `backend/src/worker/poller.ts`:
  - `takeInAndMove` reads each person alone before anything else; out of the main
    group by that read, or no contact at all, they are left alone - counted
    `lagging`, nothing taken in, sent or moved. Else they are taken in as that read
    gives them. It says what became of them (`TakenAndMoved`), so the switch-over
    no longer counts someone left alone as still in the group.
  - The switch-over remembers, by bucket and phone, whom it moved from before
    (`movedFromBefore`) and passes over them for ten minutes, counted `lagging` - no
    request, and the cycle goes on to the next 25. Emptied of older moves at each
    poll; `forgetMovesFromBefore` for the tests.
  - `lagging` on `BucketPoll`, and on `poll.tick` (`worker/index.ts`).
- `backend/src/core/switch-over.ts`: `MOVED_LATELY_MS`, ten minutes, and
  `movedLately`.
- `backend/scripts/fake-ezt.ts`: `readContact`, at its HTTP edge too - a 404 for a
  number it lacks; `listLag`, a list that stays a set number of reads behind each
  move, as the account's does; `readAlone`, every contact read alone.

## Done when

- [x] `poller.test.ts`, "the list lags behind a move": listed but out of the main
      group read alone - left alone; as B45 met it - taken in, texted, moved, their
      questions ended, listed again, nothing sent; no contact read alone; back in the
      group read alone - taken in at once, as that read gives them; the read alone
      failing; its 429. Seven of the new tests failed on the code before the change.
- [x] `poller.test.ts`, the switch-over's "the list lagging behind its moves": the 25
      just moved passed over with no request; someone newer listed again left alone
      and not counted still in the group; the read after it finished leaving
      everyone it moved alone; forgotten after ten minutes, moved again, no text.
- [x] `switch-over.test.ts`: `movedLately`. `ezt-client.test.ts`: `readContact`.
- [x] `scripts/poller-live-check.ts` on a real database, the stand-in's list a read
      behind each move: the switch-over finished, nobody it never took in made a
      lead, only the new contact texted; someone taken in, their questions ended,
      listed for two reads - left alone, one text, one arrival.
- [x] `npm run e2e`, step 21: Kit listed after her move - read alone through the real
      client, left alone, nothing sent. 218 checks.
- [x] `npm test` (2,214), lint, `tsc --noEmit`, `typecheck:scripts`; the arrivals and
      activity live checks; `docker compose build api worker`.

## Tests

Unit tests for every branch of the read alone and of the switch-over's memory; the
poller live check, because what happens to someone listed again is `takeIn`'s and
`decideArrival`'s on a real database; the e2e, for the real client's
`GET /v1/contacts/{phoneNumber}` at the stand-in's HTTP edge. Line 2 of B45 is walked
again on the test account with this in place.

## Docs to update in the same commit

`docs/EZTEXTING-API.md` ("The list lags behind a move", the endpoint's use, B20's
read-back corrected, the rate limit's cost a person, a Finding, History);
`docs/POLLER.md` (a cycle's step 5, the switch-over, why each piece is there,
`lagging` in the log, rule 13, Code, Tests, Not done, History); `docs/LOGGING.md`
(`poll.tick`'s `lagging`); `docs/BUCKETS.md` (the read's step 2); `docs/TESTING.md`
(the stand-in's read alone and `listLag`, the e2e at 218); `docs/DEPLOY.md` and
B46 (`lagging` in the switch-over's watch); this ticket and the tracker (its row,
and the gate: B56 deploys with B24 and B25).

## Not in this ticket

- Walking line 2 again on the test account, and the rest of the checklist - B45.
- How long the list can lag: over a minute was seen, not watched to its end. Past
  ten minutes the switch-over moves someone from before again - two requests, never
  a text; the ordinary read does not rely on a time at all.
- A record of each move from before by phone, to survive a restart: after one, up
  to 25 may be moved a second time and counted again in `bucket.switch_over_moved`
  - never texted.

## As built

As above. The ordinary read keeps no memory of its moves: the read alone is exact,
so someone added back straight after a move - the live check's "Ann back while her
questions are open" - is taken in at once; only the switch-over, which moves people
without reading them, remembers whom it moved.

---

Design: `docs/POLLER.md`, `docs/EZTEXTING-API.md`. Found by B45. Tracker:
[`README.md`](README.md). One branch off `dev`, merged `--no-ff`, code, tests and
docs in one commit.
