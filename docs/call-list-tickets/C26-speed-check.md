# C26 · The speed check at 100,000

**Goal:** with a list of 100,000 customers beside 50,000 leads, the upload, the
lists, a list's page and customers, the pick of who is due, the look's stops and the
results file are quick, and the leads' reads are as before.

**Why:** the client's lists hold up to 100,000 people, twice the speed check's
50,000 leads (`TESTING.md`, "The speed check").

**Depends on:** C10, C21, C25 · **Size:** S · **Status:** Done 2026-12-16 - proved under As built · **Deploy note:**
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

- [x] The upload under 30 seconds; each page read under 200 ms; the pick and the
      look's stops each under 50 ms; the results under 10 seconds - the numbers
      under As built.
- [x] The queue, Admin > Leads and `leadsToCall` within 20% of the run before.

## Tests

The speed check.

## Docs to update in the same commit

`docs/TESTING.md` ("The speed check": the list's reads), `docs/CALL-LISTS.md`.

## Not in this ticket

A fix the numbers ask for beyond an index - its own ticket.

## As built

2026-12-16. As the ticket, and:

- **The list's numbers**, 100,000 customers beside 50,000 leads, worked a few weeks
  (1,450 set aside, 39,550 with a result, 59,000 to call; 4,750 details, 14,750
  texts, 134,624 calls in all), medians on this laptop:

  | Read | Time | Target |
  |---|---|---|
  | The upload, `createList` of 100,000 rows, once | 0.61 s | 30 s |
  | Every list - the Lists page | 9.3 ms | 200 ms |
  | One list's numbers | 9.2 ms | 200 ms |
  | Its customers: first page / a Result filter / a late page / a search | 2.9 / 4.3 / 7.9 / 51.5 ms | 200 ms |
  | The pick of who is due | 27.6 ms | 50 ms |
  | The look's stops / finishing done lists (rolled back) | 8.6 / 0.7 ms | 50 ms |
  | The results file, read and written | 0.34 s | 10 s |

  No index was needed.
- **The leads' reads, the run before and with the list**, on the same laptop:
  the queue 98.0 and 97.8 ms; Admin > Leads' first page 96.1 and 102.6, one status
  96.0 and 101.6, a late page 103.1 and 106.6, one call result 20.8 and 20.2, Seri's
  call backs 10.2 and 10.2; `leadsToCall` 1.0 and 1.0 - all within 7%.
- **One read was not, until a fix of its own**: Seri's call backs took 15.5 ms with
  the list, against 10.2. Admin > Leads' Call filter read every robot call placed -
  a list customer's 84,000 too, through `calls_one_automated_per_conversation` -
  before its join to conversations dropped them. An index could not help - the
  query had to say so - so, as this ticket says, it went on a branch of its own:
  `conversation_id IS NOT NULL` in `CALL_COLUMN_CALLS`, merged before this one
  (`ADMIN-LEADS.md`, "How fast it is"), and its live check now puts list calls
  beside the Call filters.
- **Found, not changed**: Not called on Admin > Leads reads in about 290 ms once the
  DNC list holds a few hundred numbers - the planner joins the whole list for each
  lead it expects few of. The speed database's DNC list had been empty. Not the
  lists'; written in `ADMIN-LEADS.md`.
- **The first reads after loading can be slow**: in the final run the queue read
  151 ms, then 98 on the same database minutes later, as did every lead read re-timed
  twice - the database still settling after 230,000 rows. `TESTING.md` says to time a
  surprise again.
- **The fake file** puts every hundredth customer on a lead's number, every 250th on
  the row before's, every 500th on none, and one in 400 on the DNC list - each set
  aside as it would be.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
