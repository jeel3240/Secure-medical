# E01 · The pay-per-call numbers

**Goal:** The server knows its pay-per-call numbers and each one's bucket, points
and checks them at Twilio, and `/incoming` knows when a call came in on one.

**Why:** Jeel, 2026-12-22: a Twilio number of its own for pay-per-call, so a
stranger on the main number stays an unknown caller (`PAY-PER-CALL.md`,
Decisions).

**Depends on:** - · **Size:** S · **Status:** Dropped 2026-12-22 - one number: E08
removed what it built · **Deploy note:** none - never deployed.

## Build

- `backend/src/twilio-settings.ts`: optional `TWILIO_PAY_PER_CALL_NUMBERS` -
  `<bucket key>:<E.164>` pairs, comma-separated, spaces trimmed; a malformed pair, or
  one number twice, makes calling incomplete, as a malformed optional variable does
  today. Given as `payPerCall: { bucketKey, number }[]`.
- `backend/src/core/pay-per-call.ts` (new): `payPerCallKey(to, pairs)` - the
  bucket key of the number dialled, or null. Pure.
- `backend/src/api/twilio-webhooks.ts` `/incoming`: reads `To`; a match passed to
  `startIncomingCall` as `payPerCallKey`, looked up by key (`bucketByKey`,
  `backend/src/db/buckets.ts`); a key with no bucket logged
  (`call.pay_per_call_unknown_bucket`) and treated as no match.
- `backend/src/db/calls.ts` `startIncomingCall`: takes `payPerCallBucketId`; this
  ticket only adds `payPerCall: <bucket key>` to the `call.incoming` record - an
  unknown caller still hears the neutral goodbye (E04 makes the lead).
- `backend/src/cli/twilio-configure.ts`: one more plan per pay-per-call number that
  is not the main number - its Voice URL to `INCOMING_PATH`, no TwiML App - through
  the same `decidePointing`; any refusal changes nothing; `--dry-run` lists them.
- `backend/src/integrations/twilio-health.ts` `callingCheck`: each pay-per-call
  number on the account and pointed at `INCOMING_PATH`, else degraded, naming the
  bucket - never the number.
- `docker-compose.yml`, `docker-compose.prod.yml`, `.env.example`: the variable
  passed, empty.

## Done when

- [x] `twilio-settings` tests: empty is none; one pair, two pairs; a bad key, a bad
      number, a missing colon, a number twice - incomplete.
- [x] `core/pay-per-call.test.ts`: the dialled number's key; no match null; the main
      number as a pay-per-call number matches.
- [x] `api/__tests__/calls.test.ts`: `/incoming` passes the bucket for a match, none
      for the main number, none for a key with no bucket - logged.
- [x] `core/twilio-pointing` and `twilio-configure` tests: a second number pointed,
      refused or unchanged as the first is; the main number listed once - see As
      built.
- [x] Health tests: a pay-per-call number missing or pointed elsewhere is degraded.
- [x] `backend/scripts/calls-live-check.ts`: a stranger on a pay-per-call number is
      recorded with its bucket, no lead made.

## Tests

Unit and route tests - the reading and matching are pure; one live check for the
record.

## Docs to update in the same commit

`docs/ENVIRONMENT.md` (the variable's row, History), `docs/TWILIO-SETUP.md` (a
second number pointed and checked), `docs/INCOMING-CALLS.md` (`call.incoming`'s
`payPerCall`), `docs/AUDIT.md` if the record's detail is listed there,
`docs/LOGGING.md` (the new event), `docs/PAY-PER-CALL.md`, this ticket and the
tracker's row.

## Not in this ticket

Making the lead (E04); buying the number and setting it on the server (E07).

## As built

2026-12-22. As the ticket, with these differences:

- **The bucket is looked up inside `startIncomingCall`**, in its transaction, not in
  the route. It takes `payPerCallKey`, and a key with no bucket is logged there, as
  `call.pay_per_call_unknown_bucket` with `callSid` and `bucket`.
- **`call.missed` names the bucket too.** A lead we hold, with nobody to ring, is
  recorded as `call.missed` rather than `call.incoming`.
- **`twilio:configure` has no tests of its own**, as before this ticket. Which
  numbers it points beside the main one is `numbersBesideMain`, unit-tested. How
  each is pointed, refused or left unchanged is `decidePointing`, already tested for
  any number.
- **The pair's key must look like a bucket key:** lower-case letters, digits, `_`
  and `-`. An empty part, a stray comma, is malformed.

Proved by:
- backend: 2,579 tests, lint, both typechecks and the docs check;
- the calls live check at 174, with the e2e and every other live check run as gates;
- `docker compose build api worker`;
- the new route tests, seen to fail on the code before the change.

Not yet run: `twilio:configure` against Twilio with a second number. That is E07's
walk on the dev number.

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
