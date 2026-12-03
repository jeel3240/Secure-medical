# B31 · Admin > Configuration: a bucket picker

**Goal:** a superadmin picks a bucket at the top of Admin > Configuration, and the
Texts, Scoring and Calls tabs show that bucket's flow, script, missed-call text and
Seri switch.

**Why:** `BUCKETS.md`, "What changes in the code". Until now the page shows the one
bucket (`onlyBucket`, B08, B18).

**Depends on:** B08, B18, B33, B35 · **Size:** M · **Status:** Done 2026-12-02 · **Deploy
note:** none.

## Build

- `backend/src/db/admin-config.ts`: `getAdminConfig(bucketId)` - everything per bucket
  that is per bucket (the flow and its scoring, the robot script if it has one, the missed-call text,
  Seri's switch); the shared parts unchanged (the tiers, the robot's hours and limits);
  the list of buckets.
- `backend/src/api/admin/config.ts`: `?bucket=<key>`, checked - 400 `invalid_bucket`;
  no `bucket` means the first.
- `frontend/src/pages/admin/ConfigPage.tsx`: the picker at the top, kept in the
  address (`?bucket=`) beside `?tab=`, shown only with more than one bucket; each
  card's heading names the bucket where it is per bucket.

## Done when

- [x] `scripts/admin-live-check.ts`: two buckets - each one's flow, script, missed-call
      text and switch; the shared parts the same.
- [x] Route test: `invalid_bucket`.
- [x] `frontend/src/pages/admin/ConfigPage.test.ts` and `ConfigSeri.test.tsx`: the
      picker hidden with one bucket; switching bucket changes every per-bucket card.

## Tests

As above.

## Docs to update in the same commit

`docs/ADMIN.md` (Configuration), `docs/FRONTEND.md`, `docs/BUCKETS.md`.

## Not in this ticket

Switches for texts and calls (B32); editing anything (Part 3).

## As built

- **The reader:** `getAdminConfig(calling, bucketKey)`. It shows the first bucket,
  the oldest, when no key is given, and returns the bucket shown (`bucket`) and
  every bucket (`buckets`). `onlyBucket` is gone from it, so a second bucket no
  longer stops the page.
  - Per bucket: the flow and its scoring, the texts, the missed-call text and the
    link, the script, its own call lines, and Seri's switch.
  - The same whichever bucket is shown: the tiers, the texts' settings, the
    robot's hours and limits, and the longest first name.
- **The route:** `?bucket=<key>`, in any case. `parseBucket` (`api/filters.ts`)
  checks it beside `parseBuckets`, which reads a list. A key that is not a bucket
  is refused, and so is more than one - a list, or the same given twice - each
  400 `invalid_bucket`, naming the buckets there are. Absent or empty means the
  first bucket, and then the buckets are not read.
- **The page:**
  - **The picker** is a Bucket select at the top right, above the tabs, shown only
    with more than one bucket (`namesBuckets`). It is kept in the address beside
    the tab (`configAddress`); the first bucket, like Texts, is the plain address.
  - **Picking another bucket** keeps the last one's cards faded and not
    clickable until the new ones land (`keepPreviousData`, `.is-switching`), so
    nobody presses a Seri button for the bucket just left.
  - **An old link to a bucket there is not** shows the first bucket and drops
    the bucket from the address, with no error. Admin > Leads holds such a
    bucket back instead, until it knows the buckets. Here the server's
    `invalid_bucket` says so, and the page asks again without it.
  - **Each card that is the bucket's names it:** "Messages · Hair care", and the
    same for Scoring, Call script or Call lines, and Seri (`bucketTitle`).
  - **Each card every bucket shares says so:** "Every bucket", "Score bands ·
    every bucket", "The automated call · every bucket" (`sharedMeta`). The
    ticket asked only for the bucket's name; without this, a shared card read
    as the bucket's.
- **Built beyond the ticket - a bucket with no robot script:**
  - Its Calls tab shows its own call lines in the script's place - Stop, the
    recording notice, Hold, Next in line, Place in line, Busy and the Voicemail
    (`callLines`, `ownLines`) - which Seri's calls say word for word (B50, B53).
    Before this, it showed only "No call script is active".
  - Its link text is listed with the texts, since Seri texts it there. It was
    shown only with a script.
  - Both matter for B47's bucket, which has no script; the admin live check's
    old "no script, no link text" check now expects the link.
- **The B44 template check** changes as planned: its check that Admin >
  Configuration refuses a second bucket now checks that the page shows the
  bucket, picked. The poller's refusal stays until B24. `BUCKETS.md`, "How to
  add a bucket", and the tracker's gate say so: production's code refuses until
  this is deployed.
- **Seen working:** a throwaway api on a scratch database holding the B44
  template's bucket, with the Vite dev server, viewed in headless Chrome (no
  worker, so nothing polled EZ Texting):
  - antibiotics shown first, with the picker;
  - Example picked: its texts, and the address `?bucket=example`;
  - its Calls tab, with its own lines and its Seri card.

  Over HTTP: `?bucket=example` gives its flow, scoring of 100, texts and lines,
  and `?bucket=nope` gives 400 `invalid_bucket`.
- **Tests:**
  - the admin live check, 98 checks to 111, with three buckets;
  - 4 route tests;
  - 6 page tests;
  - 3 unit tests of the helpers.

  Seen failing first, 8 breaks, each caught: the picker shown with one bucket,
  the picked bucket not asked for, an unknown bucket left in the address, a
  bucket's own lines not shown, the first bucket kept in the address, the first
  bucket always read, the link listed only with a script, and an unknown bucket
  accepted.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
