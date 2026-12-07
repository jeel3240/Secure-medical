# B32 · Admin > Configuration: switches per bucket

**Goal:** a superadmin switches a bucket's texts and calls on and off from Admin
> Configuration, confirmed, recorded - as Seri's switch is.

**Why:** a new bucket starts with everything off (`BUCKETS.md`); B26 and B34 add the
switches with a command. The page gets the button, like Seri's (2026-11-24).

**Depends on:** B26, B34 · **Size:** M · **Status:** Done 2026-12-04 ·
**Deploy note:** none - no migration; the api reads `EZT_SEND_GROUP`, which it is
already given.

## Build

- `backend/src/api/admin/config.ts`, superadmin only:
  `POST /buckets/:key/texts` and `POST /buckets/:key/calls` with `{ on }` - 400
  `invalid_body`; 404 for an unknown bucket; 409 `no_group` (texts, groups not set) or
  `no_caller` (calls, when the bucket has neither a robot script nor a Seri pack); otherwise `switchTexts` /
  `switchCalls` with `via: 'website'` and the user.
- `frontend/src/api/admin.ts`: the two calls.
- `frontend/src/pages/admin/ConfigPage.tsx`: a "Texts" card on the Texts tab and a
  "Calls" card on the Calls tab, beside Seri's - state, a one-line note, Switch
  on / Switch off behind `ConfirmDialog`. The wording from a pure function, as
  `seriState` does, tested on its own; on a bucket with no robot script the Calls card
  says calls go out only with Seri on.

## Done when

- [x] `src/api/__tests__/admin-screens.test.ts`: every status above; the switch called
      with the user.
- [x] Frontend tests: each card's state wording; confirm then switch; Cancel; refused
      states.
- [x] `scripts/activity-live-check.ts`: `bucket.switched` from the website carries the
      actor.

## Tests

As above.

## Docs to update in the same commit

`docs/ADMIN.md` (Admin's controls; Decisions - the read-only rule's exceptions now also these two), `docs/AUDIT.md`, `docs/LOGGING.md`,
`docs/FRONTEND.md`, `docs/BUCKETS.md`.

## Not in this ticket

Editing a bucket (Part 3).

## As built

- **Routes** (`api/admin/config.ts`): `POST /buckets/:key/texts` and `/calls` beside
  Seri's, the three sharing the body check (`switchTo`) and the bucket by its key in
  any case (`bucketIn`). Each logs `bucket.switched` (`LOGGING.md`) and answers
  `{ on, changed }`.
- **`no_caller` is `no_pack`.** The ticket was written before B54: since then no
  bucket has a robot script, so "neither a robot script nor a Seri pack" is "no
  pack", and the code is the one Seri's route already gives for it.
- **Texts' refusal is the main group not set**, read through `readBucketGroups`. A
  group set but missing on the account still lets texts on - they start when it is
  back - and the card says it is missing. The group is set only by the command and
  never unset, so it cannot go between the look and the switch.
- **The command still switches on where the page refuses**, saying why instead
  (B26, B34); the page refuses because a button that does nothing misleads, as the
  ticket says.
- **The read** (`getAdminConfig`) gains `texts` - the switch, the main group's name,
  whether it is missing, whether this server sends texts - and `calls`. Whether the
  server sends is `EZT_SEND_GROUP`, passed as a new `AppDeps.textsSending`.
- **The page:** the Calls tab already had a card called "Calls", the call settings
  every bucket shares; it is now **Call settings**, and the switch card takes
  "Calls". The Texts card sits above Settings on Texts, the Calls card above Seri's
  on Calls. The three cards are one `SwitchCard`; Seri's words are unchanged. The
  Texts card's meta names its EZ Texting group. The wording comes from `textsState`
  and `callsState`, pure, as `seriState`.
- **The activity live check** already proved the website's actor for both switches
  (B26, B34); B32 added nothing there. `admin-live-check` checks the new fields: both
  on for antibiotics, off for a new bucket, the group by name, missing, and sending
  off.
- **Run for real:** the API on a scratch database, a superadmin signed in, each
  switch pressed over HTTP - off, already off, on refused without a group then
  accepted with one, calls on refused without a pack - four `bucket.switched` rows
  by the superadmin, `via: 'website'`, none for the switch already off.
- **Counts:** admin-screens 63 to 90 tests; jest 2171 to 2198; `ConfigSwitches.test.tsx`
  19, new; `admin-live-check` 106 to 112.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
