# C20 · The Lists page and the upload

**Goal:** everyone sees Lists in the menu - every list with its state and progress -
and can upload a file, see the check's numbers, change the lines, and start or
cancel the list.

**Why:** `CALL-LISTS.md`, "The Lists page" and "A list's life"; Jeel, 2026-12-14:
anyone signed in uploads and starts.

**Depends on:** C07, C08, C09 · **Size:** M · **Status:** To do · **Deploy note:**
Lists appears in the menu; with `call_lists_on` off until C29, the page says list
calls are off and Start is refused, so a deploy of `dev` before then rings nobody.

## Build

- `backend/src/api/call-lists.ts`: `GET /buckets` - each bucket's key and name, for
  the upload's picker (Admin > Configuration's read is superadmin's only).
- `frontend/src/api/call-lists.ts` (new): the types mirroring the backend
  (`FRONTEND.md`, "Types mirror the backend"); `uploadList(file, name, bucket, callerName)`
  with the file as the body, `text/csv`; `getLists`, `getList`, `moveList`,
  `changeLines`, `getListBuckets`.
- `frontend/src/pages/ListsPage.tsx` (new): every list - name, bucket, who uploaded
  it and when, the state, and the progress - polled every 30 seconds
  (`usePolling`, `frontend/src/api/usePolling.ts`); the classes `table data-table`
  and `table-card` (`frontend/src/styles/tables.css`); a notice while list calls are
  off.
- `frontend/src/pages/lists/UploadListModal.tsx` (new), a `Modal`: the file, the
  name (the file's name to start), the bucket (shown only with more than one), the
  caller's name - the name the calls give, needed - then the check's numbers - to
  call, and each reason set aside - then the seven lines with their defaults,
  editable, and Start, Save as draft or Cancel; a `lists_off` or `invalid_lines`
  refusal shown in words.
- `frontend/src/App.tsx`: `/lists`; `frontend/src/layout/AppShell.tsx`: Lists in the
  menu for everyone, after Dashboard.
- `frontend/src/styles/lists.css` (new): token sizes only (`FRONTEND-STYLE.md`).

## Done when

- [ ] `frontend/src/pages/ListsPage.test.tsx` (new): each state's badge and the
      progress text; the off notice; the upload posts the file and shows the check's
      numbers; Start and Save as draft call `moveList` or not; a file fault shows its
      message.
- [ ] `backend/src/api/__tests__/call-lists.test.ts`: `GET /buckets`.
- [ ] The type-system test passes; the page seen in Chrome, at phone width too
      (screenshot under As built).

## Tests

Frontend unit and render tests, the route test, a look in the browser.

## Docs to update in the same commit

`docs/FRONTEND.md` ("The screens": Lists), `docs/CALL-LISTS.md`,
`docs/FRONTEND-STYLE.md` if a class becomes shared.

## Not in this ticket

A list's own page (C21).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
