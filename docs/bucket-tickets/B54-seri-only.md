# B54 · Every call Seri's: the robot's script removed

**Goal:** no bucket has a robot call script - antibiotics' included - so every
automated call is Seri's, and the script's code is gone in one commit that a revert
brings back.

**Why:** Jeel, 2026-12-02: antibiotics kept its robot script as Seri's backup
(decision of 2026-11-27), a second way of making the same call - every path through
it kept working, tested on real phones (B45) and documented, for a call Seri already
makes. Seri has been tested on the dev number throughout Phase 7, production's leads
are paused, and the path a call takes when she fails - a goodbye and a call back due
now - is built and tested for new buckets (B51). So it goes, before B45, and ships in
the one Phase 8 deploy.

**Depends on:** B51, B53 · **Size:** M · **Status:** Done 2026-12-02 · **Deploy note:**
migration 040 switches every script off while the old code still runs: it places no
new robot call, and a robot call still going ends at its next step - production's
leads are paused, so none should be. After the deploy, antibiotics is called only
with Seri on for it.

## Build

- **Migration 040** (`040_seri_only.sql`): every `call_scripts` row switched off - not
  deleted: past robot calls' answers (`call_answers`) point at its steps and choices,
  and the timeline shows them by those rows.
- **The script's code removed:** `/auto/gather`; `handleAnswer`, `afterAnswer`,
  `firstAsk`, `answerRecord`, `splitForListening` and the script's types
  (`core/call-script.ts`); `matchSpokenChoice` (`core/answers.ts`, keeping `saysStop`);
  `keepAnswer` (`db/auto-calls.ts`); the script readers and `readMinConfidence`
  (`db/call-script.ts`); `autoCallTwiml` and `AUTO_GATHER_PATH`
  (`integrations/twilio.ts`); `fallbackAsk` and `FALLBACK_LINE` (`ai/after.ts`); the
  script's fixtures.
- **Every call Seri's:** the dialler and `startAutomatedCall` call a bucket only with
  Seri on for it, her key and a pack (`callableBucketSql`, `no_caller`); her failing
  is always B51's goodbye and call back; `/auto/answer` with her unable to take an
  answered call - her switch turned off since it was placed, her key gone, the pack
  unknown - does the same (`goodbyeTwiml`, `auto_call.seri_unavailable`).
- **What read the script:** the ring of a transfer no longer names the step said yes
  to (`transferContext`, `transferTwiml`); the voicemail verdict reads only Seri's
  turns (`actOnVerdict`); "a transfer ringing" only her `transfer_to_agent`
  (`TRANSFER_RINGING_SQL`); Admin > Configuration shows every bucket's call lines,
  no script and no answer confidence; the `bucket` and `ai-agent` commands' notes.
- **Kept:** the four script tables and every reader of past robot calls - the
  timeline, `phoneTookOverAtSql`, Admin > Leads' Call column; the file names
  `core/call-script.ts` and `db/call-script.ts`, which hold what Seri's calls share.

## Done when

- [x] `npm test`, `npm run lint`, `tsc`, `typecheck:scripts` pass, backend and
      frontend; every test of the script's own code removed, every test of what it
      shared moved onto Seri's path.
- [x] Live checks: no script active after 040, its rows kept; a bucket with an old
      script row active and Seri off is not called; past robot answers still read.
- [x] The e2e: Seri failing on an antibiotics call - the goodbye and the lead first
      in the queue; Seri off in antibiotics - nobody called; Seri unable to take an
      answered call - the goodbye and the call back.
- [x] The strict docs check; `docker compose build api worker`.

## Tests

Light, by Jeel's call (2026-12-02): the suites changed to pass and the new rules
proved, no mutation testing or browser look - the real check is B45, on the dev
number.

## Docs to update in the same commit

`docs/AUTO-CALL-SCRIPT.md` (kept as the record of the removed script),
`docs/AUTO-CALLS.md` ("Voicemail" moved there), `docs/AI-AGENT.md`, `docs/ADMIN.md`,
`docs/SCHEMA.md`, `docs/LOGGING.md`, `docs/TESTING.md`, `docs/BUCKETS.md` and every
doc that said the script took a call; the tracker.

## Not in this ticket

Dropping the script tables or the script's copies of the call lines (B13 drops the
copies); renaming `core/call-script.ts` and `db/call-script.ts`; the frontend's
reading of a ring's `step`, which an old ring may still carry and a new one never
does.

## As built

- **Built beyond the ticket - a call Seri cannot take.** `/auto/answer` with her
  greeting refused - her switch off since the call was placed, her key gone, the pack
  unknown - hung up on a bucket with no script (B53). It now says B51's goodbye and
  books the call back due now (`goodbyeTwiml`, shared with her failing), so a lead
  who picks up is never cut off with nothing said; logged
  `auto_call.seri_unavailable`, the booking `because: 'seri_unavailable'`.
- **The ring:** "Transfer · said yes" for every transfer - "said yes to the offer"
  came from the script's first step. A ring address of a call from before still
  carrying `step=` is ignored.
- **Admin > Configuration:** every bucket shows its Call lines card; "Spoken
  answers trusted from" is gone - `auto_call_min_confidence` stays in `settings`,
  unread. Seri's card says none of the bucket's leads is called while she is off.
- **Seri's fold on the timeline** reads "Seri stopped - the call did not finish with
  her" for a fallback - true of a past call the script took on and of one since.
- **The record:** `AUTO-CALL-SCRIPT.md` is kept as it was, a `brief`, its "Voicemail"
  moved to `AUTO-CALLS.md`, which the code cites. `AUTO-CALLS.md` is now about 710
  lines, past `DOCS.md` rule 7's 600 - a split by topic is left for later.
- **The checks' helpers:** `seedBucket`'s `script` became `seri` (her switch on with
  antibiotics' pack); `startRobotCall` passes her as reachable, and `seriOnFor`
  switches her on, since a fresh database has her off (039).
- **Counts:** backend unit tests 2217 to 2104 (the script's own removed); frontend
  538 to 537; live checks - auto-calls 168 to 163, auto-dial 111 to 115, ai-agent 168
  to 167, call-script 42 to 34, admin 111 to 106, presence 64 to 65, the rest
  unchanged; `seri-only-upgrade-check`, new, 12 (040 switches off `is_active` alone,
  the steps, choices, answers and calls as they were, run twice the same); the e2e
  193 to 207. About 1,400 lines fewer in all.
- **Left as found:** `auto_call.no_caller` stays an error in the log, though Seri off
  with calls on is now a person's choice; a call back booked for a call she never
  took still records `via: 'seri'`, as B51's does.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
