# C26 · The speed check at 100,000

**Goal:** with a list of 100,000 customers beside 50,000 leads, the upload, the
lists, a list's page and customers, the pick of who is due, the look's stops and the
results file are quick, and the leads' reads are as before.

**Why:** the client's lists hold up to 100,000 people, twice the speed check's
50,000 leads (`TESTING.md`, "The speed check").

**Depends on:** C10, C21, C25 · **Size:** S · **Status:** To do · **Deploy note:**
none.

## Build

- `backend/scripts/speed-check.ts`: a list of 100,000 customers loaded (numbers in
  the 555 range), a share of them set aside, tried, reached, sent the form and
  filled it in; then timed, as its other reads are (`measure`): `createList` of a
  100,000-row file, `lists()`, `listSummary`, `listCustomers` - the first page, a
  filter, a search - `listCustomersToCall(50)`, `stopUnreachableListCustomers`,
  `finishDoneLists` and `listResults`.
- Any index the numbers call for, in a migration.

## Done when

- [ ] The upload under 30 seconds; each page read under 200 ms; the pick and the
      look's stops each under 50 ms; the results under 10 seconds - the numbers
      under As built.
- [ ] The queue, Admin > Leads and `leadsToCall` within 20% of the run before.

## Tests

The speed check.

## Docs to update in the same commit

`docs/TESTING.md` ("The speed check": the list's reads), `docs/CALL-LISTS.md`.

## Not in this ticket

A fix the numbers ask for beyond an index - its own ticket.

## As built

*Empty until the ticket is done.* C25 left it: `listResults` reads each row's last call, form text, first form version, newest version and newest email by a lateral join a row, the DNC list by one join - built as a string, then sent; the time to beat is the ticket's 10 seconds.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
