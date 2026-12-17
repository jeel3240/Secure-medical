# C20 · The Lists page and the upload

**Goal:** everyone sees Lists in the menu - every list with its state and progress -
and can upload a file, see the check's numbers, change the lines, and start or
cancel the list.

**Why:** `CALL-LISTS.md`, "The Lists page" and "A list's life"; Jeel, 2026-12-14:
anyone signed in uploads and starts.

**Depends on:** C07, C08, C09 · **Size:** M · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:**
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

- [x] `frontend/src/pages/ListsPage.test.tsx` (new): each state's badge and the
      progress text; the off notice; the upload posts the file and shows the check's
      numbers; Start and Save as draft call `moveList` or not; a file fault shows its
      message.
- [x] `backend/src/api/__tests__/call-lists.test.ts`: `GET /buckets`.
- [x] The type-system test passes; the page seen in Chrome, at phone width too
      (screenshot under As built).

## Tests

Frontend unit and render tests, the route test, a look in the browser.

## Docs to update in the same commit

`docs/FRONTEND.md` ("The screens": Lists), `docs/CALL-LISTS.md`,
`docs/FRONTEND-STYLE.md` if a class becomes shared.

## Not in this ticket

A list's own page (C21).

## As built

2026-12-15. As the ticket, and:

- **`GET /api/call-lists/:id/lines`**, new: a list's lines and caller's name. The
  upload shows the lines to edit, and no route gave them - `GET /:id` gives the
  numbers. C21's page reads them the same way.
- **The Lists page has each list's moves**, in a row menu - Start and Cancel list for
  a draft, Pause, Resume - Start and Cancel asking first: a draft saved at upload had
  no way to start, C21's page naming only Pause, Resume and Cancel. C21's ticket now
  names Start too.
- **The moves and words are in `pages/lists/words.ts`**: states, moves, results, the
  reasons set aside, the lines' names and when each is said, and each fault - one
  copy for C21.
- **The upload's body scrolls** inside the modal (`upload-list--scroll`): the check
  and seven lines are taller than a screen; the shared `Modal` is unchanged. Its
  boxes have the text's colour - the modal's body is muted.
- **The file goes as `text/csv`** whatever the browser calls it; a refusal of the
  file is in words, with its line (`uploadFaultText`).
- **The names in the rows are not links yet**: a list's page is C21's.
- **Seen in Chrome**, through the real API against a scratch database with fake
  lists in every state, signed in as a fake rep; a fake CSV of 7 rows uploaded
  through the window gave 5 to call, a bad number and a duplicate set aside. At
  phone width the table scrolls in its card, as every table does; the app bar's menu
  does not fit a phone on any page - the app is a desk's, and the form (C19) its one
  page for a phone.

  ![The Lists page](C20-screens/lists.png)

  | The check after an upload | At phone width |
  |---|---|
  | ![The check and the lines](C20-screens/upload-check.png) | ![The Lists page on a phone](C20-screens/lists-phone.png) |

- **Proved:** `ListsPage.test.tsx` 19; `call-lists.test.ts` 6 more (34); the
  type-system test; every frontend test, lint and the build.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
