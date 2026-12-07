# B43 · A test bucket and the e2e across two buckets

**Goal:** `npm run e2e` runs the whole app with two buckets - driving the **real**
poller - and proves a person's path across both.

**Why:** the e2e never runs the poller today; it inserts leads itself (survey,
2026-11-27). Phase 8's risk is in the joins between pieces - intake, holding, the
queue, the robot's script, Seri's pack - so they are proved together, as T25 and A20
did for their phases.

**Depends on:** the gate in the tracker (B18, B28, B33, B34), B40 · **Size:** M ·
**Status:** Done 2026-12-02 · **Deploy note:** none - test code, and the poller's step for one contact exported.

## Build

- A test bucket, seeded by the e2e in its own database only: its flow, its call lines (B50),
  missed-call text and line, groups, and a test knowledge pack - and no robot script (registered in code
  under a key no production bucket uses).
- EZ Texting stubbed at its HTTP edge for the group reads and moves as well as sends
  (today only `axios.post` is stubbed), so the real `pollOnce` runs.
- New steps, each with `check`s:
  1. Dana arrives in antibiotics - taken in, texted antibiotics' question 1, moved;
  2. Dana added to the test bucket while antibiotics is open - held, **Needs review ·
     2 buckets** in the queue; an agent picks her up - "Working"; nothing texted for
     the test bucket;
  3. Sam arrives in the test bucket - its question 1; no reply - Seri calls with the
     test pack (the bucket has no robot script); a "no" then the link - the test
     bucket's link text; antibiotics' calls stay on its script while its Seri is off;
  4. Sam calls back and nobody answers - the test bucket's missed-call line and text;
  5. OpenAI fails during Riley's test-bucket call - one goodbye line, the call ends,
     and Riley is first in the queue as a due call back (B51); with the test bucket's
     Seri off, nobody in it is called (B34);
  6. a lead closed as Sold in antibiotics arrives in the test bucket - its questions
     start; one closed as Wrong number - nothing.
- The "Not proved" line updated.

## Done when

- [x] `npm run e2e` passes, every new check counted - the total in *As built*.
- [x] Each new step fails when the ticket it proves is reverted locally (seen once per
      step).

## Tests

The e2e itself.

## Docs to update in the same commit

`docs/TESTING.md` (what the e2e covers), `docs/BUCKETS.md`.

## Not in this ticket

Real phones (B45).

## As built

- **Built differently - the real poller for one bucket only.** `pollOnce` reads one
  group, and with a second bucket refuses before reading anything
  (`MoreThanOneBucket`, B08) until the two-group read (B24), which waits on the
  client. So step 21 runs the real `pollOnce` for antibiotics - EZ Texting's group
  read stubbed at `axios.get`, the one GET answered - and step 22 proves its refusal
  once the test bucket exists, EZ Texting not read. The test bucket's contacts go to
  the poller's own step for one contact, `takeInContact` - exported for this,
  nothing else changed - so each is taken in (`takeIn`, B23) and texted as the
  poller does. B24's *Done when* now has its e2e step read the test bucket's group
  through the new poller instead.
- **Not built:** the test bucket's groups (B21) and moving a contact (B20, B24) wait
  on the client - its group is a name on each contact, nothing in the database, and
  nobody is moved.
- **The test pack** is put in the registry by the script, at its start, under the
  key `e2e_test` - not compiled in, so no test pack reaches production: antibiotics'
  four files with a brand and offer of its own (Example Clinic, up to 15% off) and
  a version of its own. In `PACKS` itself, not only handed to the relay:
  `seriGreeting` asks the registry's keys, so a pack the relay alone had would leave
  every call of the bucket to a script it does not have.
- **The test bucket** is made with `seedBucket` (`scripts/seed.ts`): its lines each
  starting "E2E test: ", so a check tells whose words were said, its calls on, a flow
  of one question, its pack, then her switch.
- **Other names:** Dana and Riley are already the script's leads, Sam an agent. Kit is
  the one held, Sol has the bucket's own words, Seri's call and the missed call, Lou
  her failing, Max antibiotics' script with her off there, Nia the lead not called,
  Pat and Quinn the closed.
- **Steps 21 to 27**; the health step moved to the end (28): the poller reported as
  never run before step 21's poll, and fine after it and at the end.
- **Nia not even picked:** the per-bucket switch is guarded twice - the look's rule,
  and the lock before a call (`startAutomatedCall`, `no_caller`). Broken in the look
  alone, her call was still refused, so "not called" passed; the check asks that she
  is not due at all.
- **Found by it - the clock:** B51's call back, "due now", is the api's clock, and
  Postgres in Docker on the laptop runs about 14 ms behind it - due that moment after
  it is booked. The script waits for it; `CALLBACKS.md` says so. Nothing a person
  would see.
- **"No thanks." never reaches OpenAI:** a bare no is read by code
  (`understand.ts`, `BARE_NO`), so the stand-in's scripted answer went to the next
  turn. The script's no to Seri is words her brain must ask about.
- **Not found - one hang.** One run stopped after step 16's "saved: transferred",
  before the next call was placed - a step B43 does not change, before any of its
  own - with nothing waiting in the database. It was not seen again in about 60 more
  runs of the branch, each given a minute and set to report what it waits on. 40
  runs of `dev` did not hang either, though one crashed, its output overwritten
  before it was read (Postgres logged no error). Left as found; `TESTING.md`, "When
  it goes wrong", says how to catch it if it comes back.
- **Counts:** the e2e 144 checks to 193.
- **Seen failing first:** 15 breaks, each failing its step - step 21: the first
  question not sent, the arrival without its source; 22: the poller reading with two
  buckets; 23: a person active elsewhere not held, no two-buckets tag; 24: a bucket
  with no script never hers, every call antibiotics' pack, antibiotics' link text, her
  switch read as on anywhere; 25: antibiotics' missed-call line, and its text; 26: the
  script all the same with none, the look ignoring the bucket's switch; 27: Closed as
  Sold taken for a wrong number, Closed as Wrong number starting.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
