# B20 · EZ Texting: groups and moving a contact

**Goal:** the EZ Texting client can list and create groups and move a contact from one
group to another - proved on the test account before anything relies on it.

**Why:** `backend/src/integrations/ezt-client.ts` can only list contacts and send
texts (survey, 2026-11-27). Two groups per bucket (`BUCKETS.md`, "Finding people")
needs a move. Only the add has been tried (`EZTEXTING-API.md`, "One contact per phone
number", 2026-11-27).

**Depends on:** - · **Size:** S · **Status:** Done 2026-12-02 · **Deploy note:** none -
nothing calls the group calls yet; every call's 429 is now `EztRateLimitError`, a send's
handled as any refused send.

## Build

- `ezt-client.ts`, each typed, with the 30-second timeout and Basic auth as today:
  - `listGroups()` - every group (`GET /v1/contact-groups`, all pages): id, name;
  - `createGroup(name)` - `POST /v1/contact-groups`, returns the id;
  - `moveContact(phone, fromGroupId, toGroupId)` - through the **group** endpoints
    (add to the "to" group, then remove from the "from" group), not `POST
    /v1/contacts`, which rewrites the whole contact. Add first: if the remove fails,
    the person is in both groups and the next read retries the move, never losing
    them.
- A 429 from EZ Texting surfaces as its own error type, so a caller can stop for the
  cycle and go on next time.
- `backend/scripts/dev-ezt-groups.ts` (local only): on the test account, with made-up
  555 numbers in new groups named so no poller reads them - create, add, move, read
  back, then delete everything, as on 2026-11-27.

## Done when

- [x] `src/integrations/ezt-client.test.ts`: each call's method, path and body;
      `moveContact`'s order (add, then remove); a failed remove leaves the error to the
      caller; a 429 is its own error.
- [x] `dev-ezt-groups.ts` run on the test account, the output in *As built*:
      - the remove endpoint's real method and path, and that it works;
      - the contact's name, email and note unchanged after a move;
      - how many moves a minute pass before a 429, with the reply's headers.

## Tests

The unit tests; the test-account run.

## Docs to update in the same commit

`docs/EZTEXTING-API.md` (a "Groups" section: every call verified, the rate limit),
`docs/BUCKETS.md` (the add and the remove both tried).

## Not in this ticket

Using it (B21, B24).

## As built

- **The run, 2026-12-02** - `dev-ezt-groups.ts` on the test account, 20 checks, all
  passed; a probe before it, with a second made-up number, tried the edges. Everything
  each made was deleted and checked gone. `EZTEXTING-API.md`, "Groups" and "Rate
  limit", holds it all:
  - **the remove** is `DELETE /v1/contact-groups/{id}/contacts?phoneNumbers=...`, and
    works: 200, the number named; the contact then listed in "to" only, by the
    poller's own query too;
  - **the contact unchanged by a move**: name, email, note, source, `createdAt`,
    opt-out;
  - **both steps repeatable**: adding someone already in a group, or removing someone
    not in it, is a 200 - a retried move is no error;
  - **found: a group name is 1 to 25 characters** - 26 is a 400. "Antibiotics - Added
    to app", the name Jeel chose for the second group, is 26, so it is open again
    before B21 (`BUCKETS.md`, "Not done"); `createGroup` refuses an over-long name
    before calling. Names are unique: a second is a 400, "already exists";
  - **found: an add creates a contact** for a number the account does not hold - so
    `moveContact` is only for a number just read from the group;
  - a group id that is not there is a **400**, "Contact group not found", not a 404;
  - **the rate limit** - 200 requests a minute for the whole account (EZ Texting's
    guide); `X-Rate-Limit-Remaining` on every reply, falling by one a request, so a
    move is two. **Not pushed to a 429**, unlike the ticket's ask: the account also
    holds a group named Antibiotics and production's webhook subscription, so the
    minute's requests are taken to be production's too. The 429's headers are EZ
    Texting's guide's, held by the unit tests.
- **Built beyond the ticket:** the 429 is turned into `EztRateLimitError` for every
  call, through one helper - `listContacts` and `sendMessage` as well as the group
  calls. A 429'd send was a failed send with an empty `err` in the log (it has no
  body); it is still a failed send, retried as one, now saying why. Any other failure
  is thrown as it came, so a timed-out send is still "unconfirmed". `moveContact`
  removes only once EZ Texting names the number as added; `createGroup` takes an
  optional `note`, kept with the group, so a group can say what it is for.
- **The tests** are in `ezt-client.test.ts`, as the ticket says - 19 new, beside the
  send's 7, with one axios mock for both.
- **Left as found:** "Bucket test A" and "Bucket test B", the two groups with a made-up
  contact left on 2026-11-27 for Jeel to see in the dashboard, are still on the
  account. Three B54 leftovers corrected in passing: `config.ts` and two test names
  still said the script takes a call.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
