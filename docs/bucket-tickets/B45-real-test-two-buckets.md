# B45 · Every path on the test account

**Goal:** every path of Part 1 is walked for real - on the EZ Texting test account with
two groups and on the dev number - before production.

**Why:** the e2e stubs EZ Texting, Twilio and OpenAI at their edges; T26 and A34 found
what only real phones show.

**Depends on:** B43 · **Size:** M · **Status:** In progress, from 2026-12-04 · **Deploy note:** none.

## Build

A checklist in this ticket, each line ticked with its date and what was seen, on the
test account (groups `weightloss` and a second test group) and the dev number,
(480) 530-8582 - **never production's** (CLAUDE.md). It is walked in the order of
the table below. The local database is at 024, as production's is (2026-12-04), so
the first two lines are a rehearsal of B46's deploy.

### The account is production's too

The EZ Texting account behind the local credentials also holds production's
Antibiotics group and production's webhook subscription, and its 200 requests a
minute are production's as well (`EZTEXTING-API.md`, "Rate limit"). So:

| Care | How |
|---|---|
| The local app reads only the test groups | `EZT_GROUP=weightloss` and `EZT_SOURCE=WebInterface`: antibiotics' group locally is `weightloss`, and only contacts added by hand are read - never a partner's (source `API`), never the Antibiotics group |
| No loop, no 429 | A few requests a cycle; the switch-over at most 25 moves a cycle; each look by hand one request |
| Who would be texted is known before the worker starts | One read of `weightloss`. The local checkpoint is 2026-10-06, so a contact added to the group by hand since then is one the old read never saw - taken in and texted by the switch-over (`POLLER.md`, "The switch-over"). Anyone there who is not one of our phones stops the walk |
| Replies reach production too | A subscription covers the whole account (`EZTEXTING-API.md`, "Subscriptions"). Production ignores a number it holds no lead for, but writes a STOP to its `dnc_list` and a START lifts it (`WEBHOOKS.md`, "Replies from numbers we hold no lead for") - so the STOP is the last line, and START follows it |
| The tunnel's subscription goes when testing stops | Registered at the start of a session, deleted at its end (`RUNNING.md`, "Receiving real replies locally") |
| Calls on the dev number only | `TWILIO_PHONE_NUMBER` checked before `dev:twilio:configure`, `--dry-run` first (`TWILIO-SETUP.md`, "Testing locally, on the dev number"); Seri locally rings only `AUTO_CALL_TEST_NUMBERS` |
| No call before the calls lines | Antibiotics' calls switched off before the worker first starts (`dev:bucket -- calls antibiotics off`), on again at line 12 |
| Nothing lost locally | The local database dumped before line 1, so the rehearsal can be run again |

### The checklist

| # | Path | How | As it should be |
|---|---|---|---|
| 1 | The deploy, rehearsed | Images built from `dev`; `migrate` on the 024 database, then `up` - `DEPLOY.md`'s order | 025-043 applied; the worker's first cycle fills antibiotics' group from `EZT_GROUP` (`bucket.group_set`, `via: 'environment'`); health ok |
| 2 | The switch-over on a group holding old contacts | The worker's first cycles | Everyone from before moved to "weightloss - In app", which the app made; nobody texted - no outbound row, nothing on a phone; `bucket.switched_over` holding the old checkpoint |
| 3 | A second bucket | A test group made on the account (one request, 16 characters at most); a local test bucket, each of its lines starting "B45 test: ", a flow of one question, its group set by `dev:bucket -- group`, texts on | Health's groups check ok, for both |
| 4 | A new contact | The phone added to `weightloss` in the dashboard | The first question; the contact moved to "weightloss - In app" |
| 5 | The same phone in the second group while the first is open | The phone added to the test group | Held - no text; "Needs review · 2 buckets" in the queue and under Needs review on Admin > Leads; picked up - the tag gone |
| 6 | After the first finishes, the second starts | The first bucket's questions answered through | The test bucket's question |
| 7 | Closed as Sold, then the other group | Closed as Sold; the phone added to the other group | Starts |
| 8 | Closed as Wrong number, then the other group | Closed as Wrong number; the phone added to the other group | Nothing - no conversation, no text |
| 9 | The texts switch, from Admin | The test bucket's texts off on Admin > Configuration; the phone added to its group; then on | Off: the phone waits in the group, untexted; on: taken in and texted |
| 10 | A group renamed on the account | The test group renamed in the dashboard | Followed: the bucket holds the new name and still reads it (`bucket.group_renamed`) |
| 11 | A group deleted on the account | The test bucket's in-app group deleted in the dashboard | Health degraded, naming it (`bucket.group_missing`) |
| 12 | A call per bucket | A tunnel, `dev:twilio:configure`; Seri and calls on for both; a lead of each due | Each call Seri's; each bucket's link text and voicemail. The test bucket on antibiotics' pack, the only one the app holds - each call taking its bucket's pack is the e2e's, with a test pack the script loads itself; a second real pack is heard on a phone in B49 (Jeel, 2026-12-04) |
| 13 | Seri failing on a call | The api started with a refused OpenAI key for that call only, as A34's call 138 | The goodbye line (B51); the lead first in the agents' queue, its call back due now |
| 14 | Seri off for a bucket | Her switch off for one bucket | Nobody in it called |
| 15 | Seri on for one bucket only | Her switch on for one, off for the other | Her calls in the first; the other not called |
| 16 | A missed call per bucket | The phone calls the dev number; nobody takes it | Each bucket's spoken line and text |
| 17 | The calls and Seri switches, from Admin | Each switched off and on from Admin > Configuration | The next look follows each; each change in the activity log |
| 18 | A STOP in one bucket | STOP to one bucket's question; then START | Both buckets blocked; START lifts it, here and on production |

**After the last session:** the tunnel's subscription deleted, and the test group
and its in-app group deleted on the account. "weightloss - In app" stays: it is the
local antibiotics' in-app group from now on.

## Progress

| # | Date | What was seen | Found |
|---|---|---|---|
| Care | 2026-12-04 | The local database dumped. One look at `weightloss` (source `WebInterface`), three requests: nobody in it, so the switch-over could text nobody; "weightloss - In app" not on the account yet | - |
| 1 | 2026-12-04 | Images built from `dev`. `migrate` on the 024 database: 025-029 applied, then **030 stopped**, changing nothing - "42 automated call(s) found no conversation of their lead started at or before them" | Test leads from 2026-10-20 to 10-23, each made by `dev:auto-call --again` before B15 and called at once - 40 with no conversation at all, 2 with one only after the call. Not production's shape: the robot calls only a lead with a conversation, and the script refuses to run there. Repaired locally, below (Jeel, 2026-12-05), after a dry run on a copy of the dump |
| 1 | 2026-12-05 | After the repair, 030-043 applied. Antibiotics: texts on, calls on, Seri on with its pack, no group yet, `switched_over_at` empty - its switch-over to run. Its calls switched off by the command before any worker started. The test phone's lead holds an open conversation and an arrival not yet moved, so the switch-over would only move it | - |

### The local database

The repair, in one transaction: each lead with a robot call older than all its
conversations given an expired conversation in antibiotics' flow, a second before
its first such call. Nothing deleted or changed; 42 rows added.

```sql
INSERT INTO conversations (lead_id, status, flow_id, created_at)
SELECT k.lead_id, 'expired',
       (SELECT f.id FROM flows f JOIN buckets b ON b.id = f.bucket_id WHERE b.key = 'antibiotics' AND f.is_active),
       min(COALESCE(k.started_at, k.created_at)) - interval '1 second'
FROM calls k
WHERE k.direction = 'automated' AND NOT EXISTS (
  SELECT 1 FROM conversations c WHERE c.lead_id = k.lead_id AND c.created_at <= COALESCE(k.started_at, k.created_at))
GROUP BY k.lead_id;
```

Run after 029, before 030 - local only, never on production.

## Done when

- [ ] Every line ticked with its date; anything wrong becomes its own fix on its own
      branch, linked here.

## Tests

The checklist.

## Docs to update in the same commit

This ticket; `docs/BUCKETS.md` (what was heard).

## Not in this ticket

Production (B46).

## As built

*Empty until the ticket is done.*

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
