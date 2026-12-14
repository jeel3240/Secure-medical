# Call lists (Phase 9)

**Status:** To do - designed, and split into tickets C01-C20 ([the tracker](call-list-tickets/README.md)); the message's words wait on the client

A **call list** is a file of the client's past customers - Customer ID, First Name,
Email, Phone, Product - that anyone signed in uploads. The robot calls each customer
with the list's message and one question, "press 1 to talk to someone"; a rep who
takes the call asks how the customer wants to be contacted and sets a status:
**SMS**, **Email** or **Remove from list**. The client downloads the results and
cleans their own database with them. List customers are never texted, never in the
leads' queue, and never Seri's. Nothing is built yet; the code it changes is listed
under "Code", and the build is [the tracker](call-list-tickets/README.md).

## How it works

### What a list is for

The client keeps a database of old customers who never agreed to texts. A list call
asks each one how they want to hear from the client from now on. The rep's status is
the answer, saved and handed back in the results; the app does nothing more with it -
"SMS" starts no texts, "Email" sends no email. "Remove from list" is the one status
the app acts on: the number goes on the DNC list ("The customer's page").

### A list's life

1. **Upload.** On the Lists page, anyone signed in picks the CSV file, names the list,
   picks its bucket ("What a list call shares with Seri's") and writes its lines
   ("The lines"). The server reads the file, keeps every row - set aside or not - and
   checks each one ("Set aside").
2. **The check.** The list is a **draft**: the page shows how many will be called and
   how many were set aside, and why. Nothing is called.
3. **Start.** Anyone signed in presses Start. A draft can instead be **cancelled**: it
   is kept, never called.
4. **Calling.** The dialler calls the list's customers within the robot's rules
   ("When list calls go"), up to 5 tries each, one a calling day ("Tries").
   **Pause** stops new calls - a call already ringing finishes - and **Resume** goes
   on.
5. **Done.** When every customer is reached, not reached, stopped or set aside, the
   list is done by itself. The results can be downloaded at any time
   ("The results").

Each step is recorded with who did it and when.

### The file

- A CSV file whose first line names the columns: `Customer ID`, `First Name`,
  `Email`, `Phone`, `Product` - matched without regard to case or spaces, in any
  order; other columns are ignored.
- **Phone** is the one value a row needs. A US number: 10 digits, or 11 starting
  with 1, with any spaces, dots, dashes or brackets. Anything else is a bad number.
- At most 100,000 rows. A file that cannot be read, has no `Phone` or `First Name`
  column, or holds more rows is refused whole, and nothing is stored.

### Set aside

At upload, before anything is called, each row is checked in this order:

| Case | What happens | Shown as |
|---|---|---|
| The number is on the DNC list | Never called | DNC |
| Not a phone number | Never called | Bad number |
| The same number earlier in the file | The first row is called; this one never | Duplicate |
| The number is a lead | Never called: the lead's agent has them | Already a lead |
| The number is waiting in another list that is calling or paused | Never called twice | In another list |

**Right before every call** the customer is checked again, under their row's lock:
on the DNC list now, or a lead now. Either stops them - **Stopped · DNC** or
**Stopped · Became a lead** - and no more tries are made. A list runs over days, and
someone may text STOP, be marked DNC or become a lead in the meantime.

### The call

Placed as the robot's are (`AUTO-CALLS.md`, "How a call is placed"): the same Twilio
request, voicemail detection included, and a `calls` row for the customer.

- **A person answers.** After a short pause: the list's message, with the customer's
  first name and product filled in, then the ask line. The call listens for keys
  only - no speech, so nothing is misheard.
  - **1:** "Connecting you now", then the transfer ("What a list call shares with
    Seri's").
  - **9:** the stop line, and the call ends. The number goes on the DNC list at once
    (reason `call_opt_out`, as a stop on Seri's call), and the customer is **Stopped ·
    pressed 9**: nothing in the app calls or texts the number again.
  - **Another key, or nothing for 8 seconds:** the ask line once more. Nothing again:
    the goodbye line, and the call ends. The try counts; the next one is the next
    calling day.
- **An answering machine.** After the beep: the voicemail line - "we'll call you
  again tomorrow" - and the call ends. On the last try, the last voicemail line,
  which promises no call.
- **No answer, busy, or a hang-up before a key.** The try counts; the next one is the
  next calling day.

### The lines

Each list has its own lines, written at upload and changeable later - each change
recorded with what it replaced. Defaults are filled in until the client's words
arrive:

| Line | Said when |
|---|---|
| Message | A person answers |
| Ask | After the message, and once more after silence - "To talk to someone now, press 1. To stop these calls, press 9." |
| Stop | After 9 |
| Voicemail | A machine answers, not on the last try |
| Last voicemail | A machine answers on the last try |
| Goodbye | No key after the ask was said twice |

`{first_name}` and `{product}` are filled in from the customer's row; `{next_call}` is
"tomorrow", or "on Monday" when the next calling day is not tomorrow.

### Tries

- **At most 5 tries** per customer - the setting `list_call_tries`, a whole number from
  1 to 10, else 5.
- **One a calling day.** A customer tried today is due again from the start of the
  calling hours on the next calling day (`auto_call_days`, in `auto_call_time_zone`).
- **Reached** means a rep took the call. A reached customer is not called again.
- **Not reached** after the last try without being reached.
- A call Twilio never placed for our own reasons does not count as a try; one refused
  for the number does.
- **The order:** the list started first goes first; inside a list, fewest tries
  first, then the file's order.

### When list calls go

The robot's rules (`AUTO-CALLS.md`, "Traffic"), for list calls too: only while
someone is free (`AUTO-CALL-TRANSFER.md`, "Who is free"), at most
`auto_call_calls_per_person` calls at once for each person free, none while someone
is on hold, none while Twilio's reports are missing or Twilio is refusing, none
outside the calling hours, and none with `AUTO_CALLS` off.

**Seri first.** In every look, the leads due for Seri's call take the room first; list
calls take what is left. When no lead is due, or Seri cannot call - every bucket's
calls off, her key missing, OpenAI down - list calls take the whole room. A bucket's
Calls switch is Seri's and does not stop a list; a list stops with Pause.

A list call takes its place in the room for as long as it lasts, about a minute: a
lead who falls due just after it is placed waits until a call ends.

### What a list call shares with Seri's

A list belongs to a bucket, and its calls are the bucket's in what follows the "1":

- **the transfer** (`AUTO-CALL-TRANSFER.md`, "The transfer"): everyone free rung at
  once for `auto_call_ring_seconds`, the first to accept connected; letting it ring
  out turns that person's "Taking calls" off, as for Seri's;
- **the hold line** (`AUTO-CALL-TRANSFER.md`, "The hold line"): with nobody free but
  someone on a call, the customer waits with music, and the next person free is rung;
  one line for everyone held, leads and list customers alike;
- **the busy line**, the hold lines and the voice: the bucket's;
- the recording notice, the recording and the transcript.

The ring reads **List · pressed 1**, with the customer's name and the list's name.
Accepting opens the customer's page; there is no claim - a list customer has no
owner. A transfer nobody takes, or a customer who hangs up on hold, counts as a try:
the next one is the next calling day.

### The customer's page

Opened by accepting the ring, or from the list's page. Anyone signed in can open it.

- The customer: first name, phone, product, Customer ID, the list, and every try -
  when, what happened, and the recording when there is one.
- **Status:** SMS, Email or Remove from list - one at a time, changeable, each change
  recorded with what it replaced.
  - **Email** shows the file's email: **Correct** confirms it; **Change** saves a new
    one beside it. The file's email is never overwritten.
  - **Remove from list** asks to confirm, then puts the number on the DNC list (reason
    `list_removed`), so nothing in the app calls or texts it again. Changing the
    status later does not take the number off the DNC list.
- **Notes,** as on a lead's page; the note box after the call saves here.

### The Lists page

In the menu for everyone, beside Queue and Dashboard.

- **Every list:** name, bucket, who uploaded it and when, its state - Draft, Calling,
  Paused, Done or Cancelled - and its progress: to call, reached, not reached, set
  aside, and each status's count.
- **A list's page:** the same numbers, Start, Pause, Resume or Cancel, its lines, the
  customers - filtered by result or status, searched by name or Customer ID - and the
  results download.

### The results

A CSV file, one line per row of the uploaded file, in the file's order: Customer ID,
First Name, Phone as the file gave it, Email from the file, Email as corrected,
Product, Result, Status, Tries, the last call's date, and who set the status and
when. Anyone signed in can download it. Result is one of: to call,
reached, not reached, stopped · pressed 9, stopped · DNC, stopped · became a lead, or
the reason it was set aside. Each download is recorded.

## Rules

1. **A list customer is never texted.** They are not leads, and nothing that sends a
   text reads their table.
2. **A list customer is never in the queue,** in Admin > Leads, or in the Dashboard's
   lead and Seri numbers.
3. **The DNC list and the leads are checked under the customer's lock right before
   every call.** A customer found on either is stopped, not called.
4. **At most `list_call_tries` tries, one a calling day,** and one call under way per
   customer - held by the database.
5. **Seri's leads first:** a look gives its room to her due leads before any list
   call.
6. **Every action is recorded** in `activity_log`, in the same statement or
   transaction (`AUDIT.md`): upload, start, pause, resume, cancel, done, a line
   changed, each call's start, refusal and end, the key pressed, the transfer taken,
   a status set, an email confirmed or changed, a note, a download.
7. **Nothing is lost.** Every row of the file is kept, set aside or not. The file's
   email is never overwritten. A change keeps what it replaced in its record. Lists
   and customers are never deleted.
8. **Logs name a list and a customer by their ids only** (`listId`,
   `listCustomerId`): never the Customer ID, a name, an email or a number.
9. **Outside production only the test numbers ring** (`AUTO_CALL_TEST_NUMBERS`), as
   for Seri's calls.

## Data

Planned - `SCHEMA.md` gets each table and column with the migration that adds it.

- **A list:** its name, bucket, file name, lines, state, who uploaded it and when.
- **A list customer:** the row as the file gave it - Customer ID, first name, email,
  phone as given and as read, product, its line in the file - and why it was set
  aside, its tries, when it is next due, its result, its status with who set it and
  when, and the corrected email.
- **A list customer's notes.**
- **`calls`:** a call is a lead's or a list customer's, never both; a list call is
  `automated`, so the robot's room, hold line and checks count it; it records the
  moment 1 was pressed.
- **`activity_log`:** a column naming the list customer, as `lead_id` names a lead.
- **`dnc_list`:** the reason `list_removed`.
- **`settings`:** `list_call_tries`, 5.

## Code

What the phase changes in the code that exists; the new files are named in the
tickets.

| File | What changes |
|---|---|
| `backend/src/worker/auto-calls.ts` | `dialDueLeads` places list calls with the room left after Seri's leads |
| `backend/src/core/auto-dial.ts` | `callsToPlace`: the room no longer depends on Seri being able to call |
| `backend/src/db/auto-dial.ts` | `dialRoom`: the room's stops apart from Seri's |
| `backend/src/integrations/twilio-calls.ts` | `automatedCallRequest` for a list call's webhooks |
| `backend/src/api/twilio-webhooks.ts` | A list call's answer and key routes; `/auto/amd`, `/auto/status`, `/auto/claim`, `/auto/after`, `/auto/hold` and `/auto/offer` take a list call |
| `backend/src/db/auto-calls.ts` | `transferContext` and `takeTransfer` for a list customer; `settleAutomatedCall` settles a try |
| `backend/src/db/presence.ts` | `TRANSFER_RINGING_SQL` counts a list call's transfer |
| `backend/src/integrations/twilio.ts` | `transferTwiml` carries a list customer to the ring |
| `backend/src/db/dnc.ts` | `DNC_REASONS` gains `list_removed` |
| `backend/src/db/dashboard.ts` | Seri's numbers leave list calls out |
| `backend/src/lib/log.ts` | `customerId` redacted |
| `frontend/src/layout/AppShell.tsx` | Lists in the menu |
| `frontend/src/layout/IncomingCall.tsx`, `frontend/src/lib/calling.ts`, `frontend/src/lib/incoming-call.ts` | The ring and the after-call note for a list customer |

## Tests

| What | Where |
|---|---|
| Reading the file, reading a phone, the tries and the next calling day, the list's states, the lines filled in | unit tests in `core/` |
| Every table, constraint and statement | a live check per area |
| The schema change over production's shape | an upgrade check |
| 100,000 customers uploaded, listed and picked | the speed check |
| A list from upload to results - a person pressing 1, a machine, silence, five tries, a stop - beside a lead's call | the end-to-end script |
| Every path with a real phone on the dev number | a walk, written up in its ticket |

## Not done

- **A list customer calling back** is matched against leads only, so they are an
  unknown caller (`INCOMING-CALLS.md`, "Who rings"). The voicemail promises our call,
  so few should; ringing reps for them is a later ticket if wanted.
- **Each customer's own time zone:** one zone for every call, as for Seri's.
- **Adding rows to a list** after upload: upload a new list.
- **What the client does with the results** is theirs.

## Decisions

| Decision | By | Date |
|---|---|---|
| A list call is for updating the client's database of old customers: a rep asks how each wants to be contacted - SMS, Email or Remove from list - and sets it as the status | Client | 2026-12-14 |
| The call: the message, then one question - press 1 to talk to someone; 1 puts them through to a rep. Keys only, never Seri | Client and Jeel | 2026-12-14 |
| No answer: a voicemail saying we'll call tomorrow, and a call the next day. Answered with no key for a while: the call ends and is tried the next day | Jeel | 2026-12-14 |
| Five tries in all, kept as a setting | Jeel | 2026-12-14 |
| Calls only while reps are taking calls, within today's calling hours and at today's pace; every rep busy, the hold line | Jeel | 2026-12-14 |
| Seri's calls to new leads first; list calls use the room left | Jeel | 2026-12-14 |
| The status is only saved: "SMS" starts no texts; the client cleans their own data from the results | Jeel | 2026-12-14 |
| Email: the rep confirms the file's email or corrects it | Jeel | 2026-12-14 |
| Anyone signed in uploads, starts and pauses a list | Jeel | 2026-12-14 |
| List customers in a table of their own, not leads; one person may be both. Set aside at upload; the DNC list and the leads checked again before every call | Jeel | 2026-12-14 |
| The call offers 9 to stop the calls: the number goes on the DNC list at once | Jeel | 2026-12-14 |
| The results file holds every column - phone, email and status included. A file of phone numbers reaches a browser only when Jeel says so (`ADMIN.md`, "Not done"): for a list's results, Jeel says so | Jeel | 2026-12-14 |

## History

- 2026-12-14 · Split into twenty tickets, C01-C20, approved by Jeel (`call-list-tickets/`) · Jeel
- 2026-12-14 · Written: Phase 8's Part 2, "upload a list and call it", planned as a phase of its own, Phase 9 - no longer reminder calls but a rep's question, its customers not leads, its call a key and a transfer rather than a bucket's script. The client's answers of 2026-11-25 carried over (the file, calls only, up to 100,000), the rest decided with Jeel one question at a time; drawn from three read-only surveys of the dialler, the transfer and the supporting code · Jeel
