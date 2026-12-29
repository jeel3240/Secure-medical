# Call lists (Phase 9)

**Status:** In progress - C01-C28 done: the database's tables, the activity log naming a list customer, list calls kept out of the leads' numbers, reading the file, the upload, starting and pausing a list, the lines, who is due, the dialler's room for lists, placing a list call, the transfer for a list customer, the answer and the keys, a machine and the call's end, press 2 with the form's text, the form - its server side and its page - the Lists page with the upload, a list's page, a list customer's page - with their status, email and details - their ring, and the results download, timed at 100,000 customers and walked end to end, and walked on a real phone; C30, the results' columns picked at download; C29, the deploy, in progress: its migration, 051, switching list calls on (`call_lists_on`) as the deploy runs, and its runbook (`DEPLOY.md`, "Phase 9's deploy") - all on `main` since 2026-12-20, deployed by 2026-12-24, what to watch after it to record; a customer calling us back rung as theirs (Phase 10's E09, migration 053), on `main` since 2026-12-23; their call back nobody took on the Queue page's Missed calls card (E10, 055) and Call on their page (E11, 054), on `main` since 2026-12-24 ([the tracker](call-list-tickets/README.md)).

A **call list** is a file of the client's past customers - Customer ID, First Name,
Email, Phone, Product - that anyone signed in uploads. The robot calls each customer
with the list's message and two keys: **1** to talk to someone now, **2** for a text
with a link to a form. A rep who takes a "1" asks how the customer wants to hear
from the client and sets a status - **SMS**, **Email** or **Remove from list** - and
can update their phone, email and mailing address. A customer who presses 2 gets one
text, opens the form on their phone and gives the same details themselves. The
client downloads the results and cleans their own database with them. List
customers are never leads, never in the queue, never Seri's, and get no text but the
form's link. All of it is built (C01-C28), and switched on by the deploy's own
migration (C29). The code it changes is listed under "Code", and the build is
[the tracker](call-list-tickets/README.md).

## How it works

### What a list is for

The client keeps a database of old customers who never agreed to texts. A list call
asks each one how they want to hear from the client from now on, and for their
current phone, email and mailing address. The status is the answer, saved and
handed back in the results; the app does nothing more with it - "SMS" starts no
texts, "Email" sends no email. "Remove from list" is the one status the app acts on:
the number goes on the DNC list ("The customer's page").

### A list's life

1. **Upload.** On the Lists page, anyone signed in picks the CSV file, names the list,
   picks its bucket ("What a list call shares with Seri's") - asked only when there is
   more than one - and checks its lines ("The lines"). The server reads the file, keeps every row - set aside or not - and
   checks each one ("Set aside"). The file is the body of `POST /api/call-lists`
   (`text/csv`, `text/plain` or Excel's `application/vnd.ms-excel`, at most 20 MB -
   else 413), with `name` (1 to 100 characters), `bucket` (its key) and `fileName`
   in the address - no caller's name: every list's calls give Seri's ("The lines");
   a fault is 400 - `invalid_name`, `unknown_bucket`, or the file's own ("The
   file") with its line. One transaction stores the list, its rows and `list.uploaded`, so a
   failure part-way leaves nothing. `GET /api/call-lists` gives every list, newest
   first, with whether list calls are on; `GET /api/call-lists/:id` one - each with
   who uploaded it, its state and its numbers; `GET /api/call-lists/:id/lines` its
   lines, to edit; `GET /api/call-lists/buckets` every bucket's
   key and name, for the upload's picker (C20); `GET /api/call-lists/:id/customers`
   its customers, 50 a page in the file's order (`listCustomers`), by `?result=` -
   `to_call`, a result, or a reason set aside - `?status=`, `?q=` - in the first
   name or the Customer ID, case ignored - and `?page=`; an unknown filter is 400,
   `invalid_result` or `invalid_status` (C21); `GET /api/call-lists/:id/results.csv`
   the results file, recorded (C25, "The results") - `?columns=` some of its
   columns (C30).
2. **The check.** The list is a **draft**: the page shows how many will be called and
   how many were set aside, and why. Nothing is called.
3. **Start.** Anyone signed in presses Start. A draft can instead be **cancelled**: it
   is kept, never called.
4. **Calling.** The dialler calls the list's customers within the robot's rules
   ("When list calls go"), up to 5 tries each, one a calling day ("Tries").
   **Pause** stops new calls - a call already ringing finishes - and **Resume** goes
   on.
5. **Done.** When every customer is reached, sent the form, not reached, stopped or
   set aside, the list is done by itself. A form can still be filled in after that,
   until its link expires. The results can be downloaded at any time ("The results").

Each step is recorded with who did it and when.

Start, pause, resume and cancel are `POST /api/call-lists/:id/start` (and `/pause`,
`/resume`, `/cancel`), anyone signed in (`moveList`, `db/call-lists.ts`; the states
`core/call-lists.ts`). From the wrong state each is 409 `wrong_state`; a start or a
resume while list calls are off on the server (`call_lists_on`) is 409 `lists_off`
- pausing never needs the switch, so a list can always be stopped. A start sets
aside, as `other_list`, every row whose phone is now waiting in another list that
started since the upload, and takes a lock every start shares
(`LIST_START_LOCK`), so two lists sharing a phone started at the same moment run
one after the other and the phone is called once. Each move is recorded -
`list.started`, `list.paused`, `list.resumed`, `list.cancelled` - with who, from and
to.

### The file

- A CSV file whose first line names the columns: `Customer ID`, `First Name`,
  `Email`, `Phone`, `Product` - matched without regard to case or spaces, in any
  order; other columns are ignored.
- **Phone** is the one value a row needs. A US number: 10 digits, or 11 starting
  with 1, with any spaces, dots, dashes or brackets and a `+` in front, and a US
  area code. Bad numbers: the Canadian, Caribbean, Bermudan and US territories'
  area codes that share +1 - Twilio refuses them from our number, and every refusal
  would pause the robot - toll-free and premium-rate codes, which are no one's own
  line, and anything the numbering plan cannot dial: an area code or exchange
  starting 0 or 1, a service code such as 911, letters or an extension
  (`readPhone`, `core/call-list-file.ts`; the codes are `NOT_US_AREA_CODES`, read
  from the plan's table on 2026-12-15 - a code added after reads as a US one until
  it is listed).
- A line with no value at all - a blank line, or commas only, as a spreadsheet
  saves its empty rows - is no customer and is skipped; every other row keeps its
  place in the file as its number, from 1 after the header.
- Read as Excel and Google Sheets save a CSV: values in quotes may hold commas,
  line breaks and doubled quotes; lines end CRLF, LF or CR; a byte-order mark is
  dropped. Each value is trimmed, and an empty one is none.
- At most 100,000 rows, and no value read over 500 characters. A file that cannot
  be read - a quote never closed - is empty, has no `Phone` or `First Name` column,
  or breaks either limit is refused whole, naming the line where it has one, and
  nothing is stored.
- Every customer with a phone is given permission to be called, with the upload
  (`createList`; `PERMISSIONS.md`) - never to be texted.

### Set aside

At upload, before anything is called, each row is checked in this order:

| Case | What happens | Shown as |
|---|---|---|
| The number is on the DNC list | Never called | DNC |
| Not a phone number | Never called | Bad number |
| The same number earlier in the file | The first row is called; this one never | Duplicate |
| The number is a lead | Never called: the lead's agent has them | Already a lead |
| The number is waiting in another list that is calling or paused | Never called twice | In another list |

Each check names the list's rows by a join, and the upload refreshes the table's
statistics once its rows are in: the rows are new to Postgres, and a check per row
was planned as every row against every other - minutes for a full list. A file of
100,000 rows is stored and checked against a calling list of as many in 0.6 s on a
laptop ("How fast it is", C26).

A list runs over days, and someone may text STOP, be marked DNC or become a lead in
the meantime. So **every look of the dialler** stops the waiting customers whose
number is now on the DNC list or a lead's - **Stopped · DNC** or **Stopped · Became
a lead** - and **right before every call** the customer is checked again, under their
row's lock. A stopped customer gets no more tries. The same look marks **Not
reached** anyone who has used up the tries setting, even if it was lowered after
they were tried, so a list always finishes (`stopUnreachableListCustomers`, each with
`list_customer.stopped` and why: `dnc`, `lead` or `tries`). A customer with a call
under way is left to that call's settling. Right before a call, one found on either
is stopped the same way (`stopListCustomer`, C12).

### The call

Placed as the robot's are (`AUTO-CALLS.md`, "How a call is placed"): the same Twilio
request, voicemail detection included, and a `calls` row for the customer.

- **A person answers.** After a short pause: the list's message, then the ask line.
  The call listens for keys only - no speech, so nothing is misheard.
  - **1:** "Connecting you now", then the transfer ("What a list call shares with
    Seri's"). The customer is **Reached** once a rep takes the call.
  - **2:** the form-sent line, and the call ends. The customer is sent the form's
    text ("The form") and is **Form sent**: no more calls.
  - **Another key, or nothing for 8 seconds:** the ask line once more. Nothing again:
    the goodbye line, and the call ends. The try counts; the next one is the next
    calling day.
- **An answering machine.** After the beep: the voicemail line - "I'll call you
  back tomorrow" - and the call ends. On the last try, the last voicemail line,
  which promises no call. The goodbye waits for the machine verdict, so a machine
  that stays silent through the ask still gets the voicemail: Twilio listens 25
  seconds on a list call, and at the second silence with no verdict yet, or a
  machine's voicemail about to begin, the call waits in silence, a 1 still heard
  (`AUTO-CALLS.md`, "Voicemail"). A key is a list call's only answer, so a machine
  with no beep heard gets the voicemail too; a person listening in silence may hear
  it, and is called the next calling day - accepted. **A voicemail may begin with a
  second of the message**: the message starts the moment anything answers, so a
  person hears it at once, and a greeting that beeps while it is still being said
  records its last words - "…to check your phone number?" - before Twilio stops it
  and the voicemail line begins (C28's walk). Waiting for the verdict before
  speaking would clean it, at 2 to 3 seconds of silence after every person's
  "hello" - turned down (Jeel, 2026-12-16).
- **No answer, busy, or a hang-up before a key.** The try counts; the next one is the
  next calling day.

There is no key to stop the calls (Decisions): a customer who wants no more presses
1 and tells the rep, who sets Remove from list.

### The form

- **The text.** Pressing 2 sends one text, through EZ Texting as every text the app
  sends, holding the customer's own link - the app's address (`PUBLIC_URL`, or
  `FORM_PUBLIC_URL` where set), `/f/`, and a code of 22 random characters nobody can
  guess. The code is stored on the customer, with the moment the link stops working:
  **one month** after the text. The text is recorded with its words and EZ Texting's
  id. A number on the DNC list gets no text, as for every text, and is **Stopped ·
  DNC**. A text EZ Texting refuses is kept as failed and leaves the customer to call
  again the next calling day, the try counted; if they press 2 again, a new text
  goes, with the same code and a new month.

  The 2 gives the customer permission to be texted before the text goes, so the
  text passes the permission check every text does (`PERMISSIONS.md`); were it
  refused for that, it would be kept as any refused text.

  How it is built (C17): the 2, the code and its month, Form sent,
  `list_call.pressed` and the customer's permission to be texted (F01,
  `PERMISSIONS.md`) are written in the key's own transaction (`listCallResult`);
  the form-sent line is answered at once, and the text sent after, so the call never
  waits on EZ Texting (`sendFormText`, `db/list-texts.ts`) - the row first, then
  the send, as every automated text. A text that took no answer in time may have
  gone, so it is counted as sent. A refusal is read whenever it lands: before the
  call settles, the settle reads it (`afterTry`'s `textFailed`); after, the try is
  redone (`afterFailedText`) - the next calling day, or Not reached after the last.
  A blocked number stops the customer, Form sent or not. Only one text stands per
  customer: a 2 while one stands sends nothing.
- **The page.** Opened by anyone holding the link, with no sign-in, built for a
  phone. At the top the client - the list's bucket's brand, "eDrugstore", the name
  the customer heard on the call and read in the text, never the app's (Jeel,
  2026-12-15) - as its logo, on a white bar, or as its name for a brand we hold no
  logo for (Jeel, 2026-12-16). "Please check your details" - no name - then:

  | Field | Filled in already | Needed |
  |---|---|---|
  | Phone | The number we called | For SMS |
  | Email | Nothing - the email we hold is shown above the box, partly hidden ("We have m•••@gmail.com"), and the customer types theirs | For Email |
  | Mailing address - street, apt, city, state, ZIP | Nothing: the file has none | No |
  | How would you like to hear from us? SMS or Email | Nothing | Yes |

  Then Submit, and a thank-you page with nothing to press - no "Change my answers"
  (Jeel, 2026-12-16, seen on a phone in C28's walk); opening the link again still
  changes them. There is no "remove me" on the form: removing is a rep's, on a call.
- **Why no name, and the email hidden.** These are old customers, and a number
  changes hands: whoever answers and presses 2 gets the link, and may not be the
  customer. So the page never shows the customer's name, nor an email or an
  address in full unless it was sent through that same link. The number we called
  is shown, since it rang the phone that holds the link. The email we hold - the
  newest version's, else the file's - shows only as its first letter, then
  `•••`, then `@` and the domain: enough for the customer to know it, too little
  for a stranger to use (Jeel, 2026-12-15).
- **Opening it again** shows the answers last sent through this link - never a rep's
  details or the file's email - and Submit saves a new version. Every version is
  kept; the newest is the customer's details. At most 20 a link.
- **After the month**, or with a code that is not one, the page says the link no
  longer works, and nothing can be saved. After 20 answers it says the link can take
  no more. A late or a 21st answer is refused and recorded, naming the customer.
- **What a submission does,** in one transaction: the details saved; the status set
  to SMS or Email, by the form - unless a rep set Remove, which stands; the customer
  **Form filled**; the submission recorded, with no person as the actor.
- The form's requests are limited per address, as the sign-in's are.

  How it is built (C18): `GET` and `POST /api/form/:code` (`api/list-form.ts`), one of
  the few `/api` routes with no sign-in, beside the webhooks, the health check and
  sign-in itself (`AUTH.md`, rule 6: 60
  requests an address in 15 minutes). A code not shaped as one is refused before
  any query. What a link shows is `formFor`'s (`db/list-form.ts`): the answers last
  sent through it, else the phone we called; the hint from the newest version that
  holds an email, else the file's (`maskEmail`); and whether its 20 are taken, so
  the page can say so before anyone types. Answers are checked before the database
  sees them (`checkFormAnswers`, `core/list-form.ts`) - a fault named by field,
  never found by the database first. A submission is `saveFormAnswers`', in one
  transaction under the customer's lock.

  The page (C19): `/f/:code` (`FormPage.tsx`), outside sign-in and the app's
  shell, its only header the brand - `GET` gives it, from the list's bucket's
  knowledge pack (`brandOf`, `api/list-form.ts`), none for a bucket with no pack
  yet. The brand's logo is the page's own: `BRAND_LOGOS` maps the brand's name to
  a file in `frontend/src/assets/brands/` - eDrugstore's, 96 pixels tall, shown at
  48 - so a new client's logo is a file and a line there; a brand left out shows
  its name. Each box is filled only from what the server sends; the two needs - a way
  chosen, and its phone or email - are checked before sending, every other fault
  comes from the server and shows under its field. A link that opens no form shows
  one line and nothing else. While it is open the page asks search engines not to
  list it and the browser to send no referrer.

### The lines

Each list has its own lines, written at upload and changeable later - each change
recorded with what it replaced. The defaults:

| Line | Said or sent when | Default |
|---|---|---|
| Message | A person answers | "Hey, this is Seri from eDrugstore. We're updating our past customers' contact details, so I just wanted to check your phone number, email and mailing address, and how you'd like to hear from us." |
| Ask | After the message, and once more after silence | "To talk to someone now, press 1. Or press 2, and I'll text you a quick link to update them yourself." |
| Form sent | After 2 | "Great, I've just texted you the link. Thanks so much, bye!" |
| Voicemail | A machine answers, not on the last try | "Hey, this is Seri from eDrugstore. We're updating our past customers' contact details, like your phone number, email and mailing address. I'll give you a call back {next_call}. Thanks!" |
| Last voicemail | A machine answers on the last try | "Hey, this is Seri from eDrugstore. We're updating our past customers' contact details, like your phone number, email and mailing address. Thanks, and have a great day!" |
| Goodbye | No key after the ask was said twice | "No worries, thanks for your time. Bye!" |
| Form text | The text after 2 | "eDrugstore: please update your contact details here: {link}" |

The client's message and ask, said as a person would say them, heard on a real
phone in C28's walk (Jeel, 2026-12-16) - the client's own words until then: "Hi,
this is {caller_name} with eDrugstore. We're updating contact details for our past
customers…", "Press 1 to talk to someone now. Press 2 for an SMS link to fill out
the form." Every list's calls give one name, **Seri's** (`LIST_CALLER_NAME`), as on
her own calls: the voice is a woman's ("What a list call shares with Seri's"), and a
name typed at upload could be a man's. The defaults say it written out, so a list's
page shows what is said; `{caller_name}` in a line is the list's
`call_lists.caller_name` - Seri for every list uploaded since, the typed name for one
before. `{first_name}` and `{product}` are filled in from the
customer's row, in every spoken line; `{next_call}` is "tomorrow", or "on Monday"
when the next calling day is not tomorrow; `{link}` is the customer's link. The form
text holds `{link}` and nothing else that is filled in - a name or a product from
the file has no fixed length - so it is checked once, when its words are saved, to
fit one text (`SEGMENT_LIMIT`, `core/messages.ts`) for every customer.

Saved (`PUT /api/call-lists/:id/lines`, anyone signed in, any state), the lines are
checked first (`checkLines`, `core/list-lines.ts`): each 1 to 500 characters, the
ask naming 1 and 2, no `{...}` but the five, `{link}` in the form text only, and the
form text with its link inside one text - the link measured at `FORM_PUBLIC_URL`, else
`PUBLIC_URL` (`formLinkBase`), or at an address of 60 characters where calling is
not set up. A fault is 400
`invalid_lines`, naming the line and the fault. The caller's name is not changed
here. Only what changed is written, and
`list.lines_changed` keeps the words it replaced (`AUDIT.md`). The defaults and
`fillLine` - a customer with no first name is "there", with no product "past" - are
`core/list-lines.ts`'s; `nextCallWords` reads the day in the calling hours' zone, so
daylight saving moves nothing.

### Tries

- **At most 5 tries** per customer - the setting `list_call_tries`, a whole number from
  1 to 10, else 5.
- **One a calling day.** A customer tried today is due again from the start of the
  calling hours on the next calling day (`auto_call_days`, in `auto_call_time_zone`).
- **Reached** - a rep took the call, or Seri booked their time after a 1 nobody took
  (F22) - and **Form sent** end the tries.
- **Seri's next-day call** (F26, `AUTO-CALLS.md`, "The next-day call") is never a
  try: it settles no try, writes no result, and the results file's Last call is the
  robot's.
- **Not reached** after the last try without either.
- A call Twilio never placed for our own reasons does not count as a try, up to three
  in a row for a customer; the third counts, so one customer can never hold the
  robot in a loop. One refused for the number counts at once.
- **The order:** the list started first goes first; inside a list, fewest calls not
  placed, then fewest tries, then the file's order.

The rules are `core/list-tries.ts`'s: `nextTryAt` reads the next calling day in the
hours' own zone, so a try late in the evening - already tomorrow in UTC - is still
today's; `afterTry` turns each ended call into the customer's tries, calls not
placed, next due time and result. A call with no result yet counts as unanswered. A
result written while the call was open - the form filled in, or a stop - is kept,
the try counted. **Each call settles its customer's try once** (`settleListTry`,
`db/list-tries.ts`): only once the call has ended, marking it `try_settled_at`, with
`list_customer.settled`; asked again, from any other path, it does nothing. Since
C16 it runs in the call's own transaction, with its result, from every path that
ends a call: `/auto/status` and the left-open sweep and hold watcher
(`closeFromTwilio`), all through `settleAutomatedCall`; a call Twilio refused
(`failAutomatedCall`); and the lists' own sweep, the net under them (C11).

**Who is due** (`listCustomersToCall`): a customer of a list calling - not set
aside, no result, fewer tries than the setting, due by `next_try_at` - with no call
under way to them or to their phone from any list, the phone on no live DNC row, with
a permission to be called - which the upload gave it (`PERMISSIONS.md`) - and no
lead's, and outside production one of the test numbers. `startListCall` asks the
same, and refuses a phone with no permission as `no_permission`, recorded, the
customer not stopped. A list call still open
past 15 minutes holds its customer until the left-open sweep closes it from
Twilio's record; the pick counts those for the worker to log (C11). Read on
`list_customers_due_idx` once most of the table is finished lists; with half the
table waiting, Postgres reads it all and keeps the first few - 42 ms for 100,000
waiting of 200,000.

### When list calls go

The robot's rules (`AUTO-CALLS.md`, "Traffic"), for list calls too: only while
someone is free (`AUTO-CALL-TRANSFER.md`, "Who is free"), at most
`auto_call_calls_per_person` calls at once for each person free, none while someone
is on hold, none while Twilio's reports are missing or Twilio is refusing, none
outside the calling hours, and none with `AUTO_CALLS` off. A list call Twilio
refuses for our reasons pauses list calls only: old numbers are refused more often
than new leads', and must not pause Seri.

**And none while the server's switch is off** - the setting `call_lists_on`, off from
047 until the phase was deployed whole, and turned on by that deploy's migration,
051 (C29), recorded `list_calls.switched`. Off, no list starts and the dialler
places no list call; the Lists page shows that list calls are off. Switching it off
again is a migration (`DEPLOY.md`, "Phase 9's deploy").

**Seri first.** In every look, the leads due for Seri's call take the room first; list
calls take what is left, at most `auto_call_calls_per_person` a look. When no lead is
due, or Seri cannot call - every bucket's calls off, her key missing, OpenAI down -
list calls take what is left, to the same cap. On the hold line a held lead is
offered the next person free before any list customer. A bucket's Calls switch is
Seri's and does not stop a list; a list stops with Pause.

**How a look does it** (`dialDueLeads`, `worker/auto-calls.ts`, C11). Every look,
whatever the hour or the room, beside closing the calls Twilio never confirmed, the
lists are tidied (`tidyLists`, `db/list-dial.ts`): list calls whose try was never
settled - ended over a minute ago - are given their result and settled
(`settleOpenListTries`), the customers no longer due stopped, and every list with
nobody left done (`finishDoneLists`, `list.done`) - so a list never waits for ever.
Inside the hours, the room (`callsToPlace`) is the traffic's alone, Seri or not;
her leads take it when she can call, and the list customers what they leave
(`listRoom`), at most `auto_call_calls_per_person` a look, each placed in turn - not
after a call of the look's was not placed or unconfirmed, and not while a list call
Twilio refused for our reasons pauses the lists (`listRefused`). A list call open
past 15 minutes holds its customer until the left-open sweep closes it, and the
worker logs `list_call.stuck` when their number changes.

What this does not promise: a list call takes its place in the room while it lasts -
about a minute when nobody presses 1, as long as the talk when someone does. A rep
talking to a list customer is not free, so a lead who falls due while every rep is
on a list call waits until one is free. No rep is kept back for leads: the team is
small and leads are few, so the wait is rare and short, and the team handles it
when it happens (Jeel, 2026-12-15). Should it come often, keeping one person's room
for leads is the change to make.

### What a list call shares with Seri's

A list belongs to a bucket, and its calls are the bucket's in what follows the "1":

- **the transfer** (`AUTO-CALL-TRANSFER.md`, "The transfer"): everyone free rung at
  once for `auto_call_ring_seconds`, the first to accept connected; letting it ring
  out turns that person's "Taking calls" off, as for Seri's;
- **the hold line** (`AUTO-CALL-TRANSFER.md`, "The hold line"): with nobody free but
  someone on a call, the customer waits with music, and the next person free is rung;
  one line for everyone held, every held lead before any list customer;
- **the busy line**, the hold lines and the voice: the bucket's - Google's "Leda" since
  migration 050, chosen by ear on a phone in C28's walk (Jeel, 2026-12-16);
- the recording notice, the recording and the transcript.

The ring reads **List · pressed 1**, with the customer's name and the list's name.
Accepting opens the customer's page; there is no claim - a list customer has no
owner. A transfer nobody takes, or a customer who hangs up on hold, counts as a try:
the next one is the next calling day.

**A 1 nobody takes goes to Seri** (F22, `MISSED-CALLS.md`) - nobody free at the 1 and
nobody coming, the ring run out, or the hold over with nobody - when she can take a
call for the list's bucket (`seriCanTake`): `handListCallToSeri` marks the call hers
(`seri_ready_at`, so the hold is over for it - the watcher never offers or rechecks
it) and records `call.to_seri` with `via` (`press_1`, `ring`, `hold`); her TwiML in
`intake` greets them by the file's name ("Am I speaking with Cleo?"), and her end is
`/auto/ai-after`, as on her own calls. Her result is kept on the call
(`keepCallResult`), her callback is theirs, a stop to her stops them. **A time booked
with her ends the robot's tries** (`reached`); a hang-up on her is a try, as before.
She cannot take it - automated calls without her, no key, no pack, her health;
never the bucket's Calls switch, which stops her outgoing calls only (F47) - and they
hear today's busy line, `transfer_missed`, and are **on the Queue
page's Missed calls card** until someone gets back to them (`QUEUE.md`, "Missed
calls"; 063's index).

How the ring is built (C23): the ring carries the call's own id beside the
customer's (`callId`, `transferTwiml`); the browser reads it as a caller with no
lead and no number (`incomingLead`). The card reads **List · pressed 1** with the
customer's first name and their list, then their product, tries and result, fetched
from their page as it rings; Accept opens `/lists/customers/:id?call=<callId>` and
claims nothing, and the note box after the call saves to the customer. The card is
`INCOMING-CALLS.md`'s, "On the screen".

### A customer calling us back

The robot's list calls show our number, and a customer who rings it wants to talk
(`PAY-PER-CALL.md`, "Who is calling"). A number that is no lead's but is a list
customer's - the newest list's, if it is in several - rings everyone free at once,
as a lead nobody owns does (`INCOMING-CALLS.md`, "A ring that goes to several
people"), carrying what a pressed 1's ring carries and `callBack`: the card reads
**List · calling back**, with their name and list. The first to accept takes the
call - `calls.agent_id`, `call.taken` naming the customer - and their page opens, as
after a 1. The call is the customer's: an inbound `calls` row naming them (053), its
records naming them, on their page as "Called us · taken by Maya" and in their
history.

- **Never a lead, never texted:** nobody free, Seri answers when she can take a
  call for their list's bucket (F19, `MISSED-CALLS.md`) - their email, read back,
  and a time, booked as theirs; she cannot, and they hear the neutral line - no
  promise, no text. Either way the call is missed on their page, and on the Queue page's
  Missed calls card for everyone until someone gets back to them: calls them from
  their page (Call, E11), takes a later call of theirs, or sets their status - or
  their number goes on the DNC list (E10, `QUEUE.md`, "Missed calls"). One who hangs
  up during the recording notice, before anything rang, is missed too, two or three
  minutes on (E12). A callback Seri booked for them is theirs, done when someone gets
  back to them the same way (`CALLBACKS.md`, "A list customer's callback").
- **Seri on their call** (F18, `MISSED-CALLS.md`): her result is kept on the call
  (`keepCallResult`), her callback is theirs, nobody's, and a stop said to her
  blocks the number (`call_opt_out`) and stops their list's calls to them
  (`stopped_dnc`, `list_customer.stopped`), a customer whose 2 wrote Form sent
  included. Nothing hands her their call before F19.
- **Never a try:** tries are the robot's. A call back settles none and sets no
  result; the results file's Last Call is the robot's last (`settleListTry`,
  `settleOpenListTries` and the results read only automated calls).
- **One call at a time:** with the robot's call to them still under way, they hear
  the goodbye (`calls_one_list_call_under_way`).

### The customer's page

Opened by accepting the ring, or from the list's page. Anyone signed in can open it.

- The customer: first name, phone, product, Customer ID, the list, and every try -
  when, what happened, and the recording when there is one; on a call Seri was on -
  a call to us she took, or her own - her lines and the customer's under **Seri**,
  closed, the customer named by their first name, and **What Seri heard** open under
  it: each detail, the newest of each, "read back" where they confirmed it and
  "saved" where it made a version of their details (F17; the same as a lead's,
  `TIMELINE.md`, "A call Seri was on"); the form's text - its
  link's code hidden, so no one signed in can open the customer's form - its link's
  state (sent, filled, expired) and every version the customer submitted.
- **Details:** phone, email and mailing address, the newest version shown - from the
  form, saved here by a rep, or taken down by Seri on a call to us ("From Seri's
  call", F15). A rep can save a new version; every version is kept, with who saved
  it. **Opened by accepting the ring, the details open ready to type
  in**, filled with the newest version, so the rep fills them in during the call;
  opened later from the list's page, they show with Edit.
- **Status:** SMS, Email or Remove from list - one at a time, changeable, each change
  recorded with what it replaced, and whether a rep or the form set it.
  - **Email** shows the newest email: **Correct** confirms it, and the record keeps
    which email was confirmed - a newer email shows as not confirmed; **Change**
    saves new details with the new email. The file's email is never overwritten.
  - **Remove from list** asks to confirm, then puts the number on the DNC list (reason
    `list_removed`), so nothing in the app calls or texts it again. Changing the
    status later does not take the number off the DNC list.
- **Notes,** as on a lead's page; the note box after the call saves here.
- **Call** (E11), in the header: a rep calls them from the browser, as a lead's page
  does - our number shown, the call recorded with its notice, the call bar at the
  foot and its note box after, the note saved here. Anyone signed in may call: a
  list customer is held by nobody. Off, with the reason on hover, when the number is
  on the DNC list, there is no number, or calling is not set up. The server checks
  again, under the customer's lock (`startCustomerCall`, `db/list-calls.ts`): refused,
  with a sentence the rep hears, when the number is a lead's now - the lead's to
  call, from its page (rule 3) - or a call to them is under way: the robot's, theirs
  to us, or another rep's. The robot never calls them while it is under way. In
  their Calls it reads "Called by Maya · answered" ("· no answer", "· calling now");
  in their history "Call placed", with the rep. Never a try, never a result (rule 4).
  Leaving the page ends the call.

How it is built (C22): `/lists/customers/:id` (`ListCustomerPage.tsx`), opened by a
customer's row on the list's page; Back returns to that page as it was. `GET
/api/list-customers/:id` (`listCustomerPage`, `db/list-customers.ts`) gives the
customer - the file's values, tries, the next try, the result, the status with who
or what set it and when, the email a rep confirmed - their list; every call, oldest
first, but those Twilio never placed - no try - each with the key pressed, how it
ended, the rep who took a 1, its transcript once recorded, and Seri's part on one she
was on (`seri`: `seriPart`, `db/seri-part.ts`, as a lead's timeline - null on a call
she was not on); the form's link -
sent, filled or expired - and every text, the code in each link replaced by `••••`
in the statement itself, so the code never leaves the database; every version of
the details, newest first, with who saved each; the notes, newest first; and every
record naming them (`activity_log.list_customer_id`), oldest first, in words.

The list pages say a save the way a lead's page does: in place, with no green box
(`FRONTEND.md`, "Differences from the brief"). Saved details show as the top
version, a confirmed email as "Confirmed by <rep>" under it, as the status's "Set by
<rep>" is, a list's saved lines and moves as the card and its state badge. No chip
marks the newest version; a form not sent yet says "Not sent yet." (Jeel,
2026-12-16, seen in C28's walk.) Boxes are for errors and warnings.
`POST /api/list-customers/:id/notes` takes a note, checked as a lead's is
(`parseBody`, `api/filters.ts`), and writes it and `list_customer.note_added` in one
statement. Anyone signed in; read every 30 seconds and after a note. The notes read
as a lead's (`NotesList`, `pages/workspace/LeadNotes.tsx`). The ring that opens
it is C23's.

How a rep sets the status, the email and the details (C24), each in one
transaction with the customer's row locked and recorded with what it replaced:

- **Status:** three buttons, the one set pressed, with who or what set it and when
  beside them. `POST /api/list-customers/:id/status` (`setListStatus`):
  `list_customer.status_set` with `from` and `to` and who set the one replaced. The
  status a rep already set, set again, changes nothing. **Remove from list** asks
  first and needs `confirmRemove: true` (else 400 `confirm_required`, as a lead's
  DNC does); it puts the number on the DNC list as `list_removed` in the same
  transaction, naming the customer (`blockNumber`, `db/dnc.ts`) - a number already
  blocked keeps its own reason, and a customer with no number has nothing to block.
- **Email:** the newest - their newest version with one, else the file's - with
  **Correct** and **Change**, or "Confirmed by <rep>" once confirmed.
  `POST /:id/email/confirm` (`confirmEmail`) writes `email_checked` - the email
  itself - with who and when, so a newer email shows as not confirmed;
  `list_customer.email_checked` keeps the confirmation it replaced. 409 `no_email`
  with none. Change opens the details at the email.
- **Details:** Edit opens the boxes - phone, email, street, apt, city, state, ZIP -
  filled with the newest version, else the file's phone and email. Opened from the
  ring (`?call=`, C23) they are open from the start, the cursor in the first box.
  `POST /:id/details` (`saveDetails`) checks each field as the form does
  (`checkRepDetails`, `core/list-form.ts`) - 400 `invalid_details` naming each
  fault, every box empty being one - and keeps a new version, `source` `rep`, beside
  the form's; `list_customer.details_saved` names it and each field changed from the
  newest before. Nothing different, nothing saved. The file's values are never
  written.

How Seri adds one (F15, `MISSED-CALLS.md`, "What is saved"): on a call to us nobody
took, an email the customer reads back and confirms, when it differs from the newest
they have given - else the file's - is a new version (`saveHeardEmail`, from
`saveHeard`, in the transaction that keeps what she heard): `source` `seri`, naming
the call, no user; its phone, street, apt, city, state and ZIP copied from their
newest version - the file's phone when there is none - and its email hers.
`list_customer.details_saved`, by nobody, `by: 'seri'`, the call, the email from and
to; the history reads "Details saved · email · from Seri's call". The same email,
one not confirmed, or someone else on the line - a first name heard that is not the
file's - adds none. A name she hears stays in what she heard (`call_details_heard`):
the file is kept as uploaded. In the results file, Details From reads "Seri".

### The Lists page

In the menu for everyone, beside Queue and Dashboard.

- **Every list:** name, bucket, who uploaded it and when, its state - Draft, Calling,
  Paused, Done or Cancelled - and its progress: to call, reached, form sent, form
  filled, not reached, set aside, and each status's count.
- **A list's page:** the same numbers, Start, Pause, Resume or Cancel, its lines, the
  customers - filtered by result or status, searched by name or Customer ID - and the
  results download.

How it is built (C20): `/lists` (`ListsPage.tsx`), polled every 30 seconds - its
lists, newest first, each with a badge for its state, its progress in words (to
call, then each result once it has happened, and how many were set aside), the
statuses chosen, and the moves its state allows (Start and Cancel list for a draft,
Pause, Resume), Start and Cancel asking first. With list calls off on the server it
says so. Upload list opens a window (`UploadListModal.tsx`): the file, its name -
the file's own to start - and the bucket, only with more than one; then the check's
numbers, each reason set aside, and the seven lines, editable, saved before Start
or Save as draft; Cancel list
cancels the draft. Closing it keeps the draft. Every refusal shows in words
(`pages/lists/words.ts`).

How a list's page is built (C21): `/lists/:id` (`ListPage.tsx`), opened by a
list's row on the Lists page. Its name, state, bucket, who uploaded it and when;
its numbers - rows, to call, each result, stopped, set aside with each reason, the
statuses chosen; the moves its state allows, as on the Lists page - Start and Cancel
list ask first, Pause and Resume go at once, so a list stops when asked
(`useListMoves`, one copy for both pages). Its lines, with Edit -
the upload's own fields (`LinesFields`) - saved through the same check, in any
state. Its customers, 50 a page in the file's order: row, first name, Customer ID,
phone - a bad number as the file gave it - tries, result and status; filtered by
Result (to call, a result, or a reason set aside) and by status, and searched by
first name or Customer ID. The view is in the address (`lib/list-view.ts`), so Back
from a customer returns to it, and each row opens the customer's page (C22). The
numbers and the customers are read every 30 seconds; the lines once, so an edit is
never written over.

### The results

A CSV file, one line per row of the uploaded file, in the file's order:

- **From the file:** Customer ID, First Name, Phone, Email, Product - each as the
  file gave it, but the phone: every number read is written as `(602) 555-0105`,
  whatever shape the file wrote it in, so a file that mixed `6025550105` and
  `602 555 0105` comes back in one shape; a bad number stays as the file gave it.
- **The outcome:** Result, Tries, the last call's date, when the form was sent and
  when first filled in.
- **The answer:** Status, set by (a rep's name, or "Form"), when.
- **The newest details:** Phone (as `(602) 555-0105` too), Email, Street, Apt,
  City, State, ZIP, from (a rep's name, or "Form"), when; and who confirmed the email, when - only when it is the
  newest email.
- **On DNC now:** yes or no, read at the download - a customer who sent STOP after
  the form's text, or was removed, says yes whatever their status.

Any value that starts with `=`, `+`, `-` or `@` - a bad number written `+44 …`, say -
starts with `'`, so a spreadsheet does not run it as a formula.

Result is one of: to call, reached, form sent, form filled, not reached, stopped ·
DNC, stopped · became a lead, or the reason it was set aside. Anyone signed in can
download it. Each download is recorded.

**The columns are picked first** (C30, Jeel, 2026-12-20). Download results opens a
window listing every column, ticked, grouped as above - from the file, the outcome,
the answer, the newest details, DNC - with All and None. The file holds the columns
ticked and no others, still in the file's order and named the same; at least one
must be ticked. The window keeps the ticks in that browser for the next download,
any list's - a convenience, nothing more: another computer, or a private window,
starts with every column.

How it is built (C25): **Download results** on a list's page, in any state, is a
plain link to `GET /api/call-lists/:id/results.csv` - `text/csv`, an attachment named
`<list> results.csv` (`resultsDisposition`), never cached. `listResults`
(`db/call-lists.ts`) reads every row in the file's order and records
`list.downloaded`, with who and how many rows, in one transaction - no download goes
unrecorded; `writeResultsCsv` (`core/call-list-file.ts`) writes it, a value at a
time (`csvValue`). Its columns, in order: Customer ID, First Name, Phone, Email,
Product - the file's own names, as given - Result, Tries, Last Call, Form Sent,
Form Filled, Status, Status Set By, Status Set At, Details Phone, Details Email,
Street, Apt, City, State, ZIP, Details From, Details At, Email Confirmed By, Email
Confirmed At, On DNC Now. Each date is written to the minute in the calling time
zone (`auto_call_time_zone`), named in its column's header - "Last Call
(America/Phoenix)". The last call is the last one placed: one Twilio never placed
reached no one. The form is sent when its text first went or was asked for, filled
when its first version came in. Both phone columns go through `readablePhone`
(`core/call-list-file.ts`): a number read - E.164 in the database - as
`(602) 555-0105`, the shape the app's pages show it in; a phone that is not +1 and
ten digits as it is; a bad number, which was never read, as the file gave it, and
one starting `+` gets its `'`. `csvValue` still writes an E.164 value with its `+`
and no `'`, for any phone written so. The file
starts with a byte-order mark, so Excel reads it as UTF-8, and its lines end CRLF.

How the columns are picked (C30): each column has a key - `customer_id`,
`first_name`, `phone`, `email`, `product`, `result`, `tries`, `last_call`,
`form_sent`, `form_filled`, `status`, `status_by`, `status_at`, `details_phone`,
`details_email`, `street`, `apt`, `city`, `state`, `zip`, `details_from`,
`details_at`, `email_confirmed_by`, `email_confirmed_at`, `on_dnc` - in
`RESULT_COLUMNS` (`core/call-list-file.ts`), with its header and whether it is a
date; the frontend's copy is `api/call-lists.ts`'s. `?columns=` takes keys separated
by commas, in any order, each any number of times (`readResultColumns`), and the
file writes them in its own order; none given is every column, as before. A key
that is no column, none at all, or the parameter given twice is 400
`invalid_columns`, before anything is read. `listResults` reads the same rows
whatever the columns and keeps those asked for; `list.downloaded` names them,
`columns`, only when some were left out. The window is `DownloadResults.tsx`
(`pages/lists/`), its Download a plain link to the file's address with the columns
(`resultsUrl`) - every column ticked, the plain address - and its ticks kept under
`lists.resultsColumns` in the browser's own storage, read with care: a key that is
no column dropped, nothing left or storage closed read as every column.

### How fast it is

Timed at 100,000 customers beside 50,000 leads (`npm run speed`, `TESTING.md`, "The
speed check", C26), the list worked a few weeks - 1,450 set aside, 39,550 with a
result, 134,624 calls in all: the upload of the whole file 0.6 s; the Lists page 9
ms; a list's numbers 9; its customers' first page 3, a Result filter 4, a late page
8, a search 52; the pick of who is due 28; the look's stops 9 and finishing done
lists 1; the results file read and written 0.34 s. No index was added: each read
goes by `list_id` and the file's order (`list_customers_one_per_row`), the due
index, or the customer's own. The leads' reads are as they were with no list - the
queue 98 ms, Admin > Leads' first page 102 - once Admin > Leads' Call filter skips
list calls before its join (`ADMIN-LEADS.md`, "How fast it is").

## Rules

1. **A list customer gets one text at most: the form's link, after pressing 2** -
   sent again only when EZ Texting refused it. They are not leads; nothing else that
   sends a text reads their table.
2. **A list customer is never in the queue's leads,** in Admin > Leads, or in the
   Dashboard's lead and Seri numbers. A call back of theirs nobody took is on the
   Queue page's Missed calls card, above the leads, until someone gets back to them
   (E10, `QUEUE.md`, "Missed calls").
3. **The DNC list and the leads are checked every look and under the customer's lock
   right before every call.** A customer found on either is stopped, not called - a
   rep's call to them from their page is refused (E11).
4. **At most `list_call_tries` tries, one a calling day,** one call under way per
   customer - held by the database - and per phone - held by the pick - and every
   call of the robot's settles its customer's try exactly once, however it ends. A
   call back (E09) and a rep's call (E11) never settle one.
5. **Seri's leads first:** a look gives its room to her due leads before any list
   call.
6. **Every action is recorded** in `activity_log`, in the same statement or
   transaction (`AUDIT.md`), naming the list customer: upload, start, pause, resume,
   cancel, done, a line changed, each call's start, refusal and end, the key pressed,
   the transfer taken, the form's text, each submission, details saved, a status
   set, an email confirmed, a note, a download.
7. **Nothing is lost.** Every row of the file is kept, set aside or not. The file's
   values are never overwritten. Every version of a customer's details is kept. A
   change keeps what it replaced in its record. Lists, customers, texts and details
   are never deleted.
8. **Logs name a list and a customer by their ids only** (`listId`,
   `listCustomerId`): never the Customer ID, a name, an email, an address, a number
   or a form's code.
9. **Outside production the robot rings only the test numbers**
   (`AUTO_CALL_TEST_NUMBERS`), as for Seri's calls. A rep's call from a customer's
   page is a person's choice, one number at a time, as a lead's call is.
10. **The form shows and takes one customer's details, only with their link,** and
    only until it expires. It shows no email or address in full that was not sent
    through that link.

## Data

Each table and column, with its constraints and the migration that adds it, is
`SCHEMA.md`'s. Built: `call_lists`, `list_customers`, `list_customer_notes`,
`activity_log.list_customer_id` and the two settings rows (047, C01); `calls` for a
list customer (048, C02); `list_customer_details` and `list_texts` (049, C03); a
list customer's call inbound, a call back, never settling a try (053, E09); a rep's
call to one, outbound (054, E11); a version of their details by Seri (062, F15).
`dnc_list`'s reason `list_removed` needed no migration: the column has no check
(C24).

- **A list:** its name, bucket, file name, the name its calls give, lines, state,
  who uploaded it and when.
- **A list customer:** the row as the file gave it - Customer ID, first name, email,
  phone as given and as read, product, its line in the file - and why it was set
  aside, its tries and calls not placed, when it is next due, its result, its status
  with who or what set it and when, who confirmed the email and when, and the form's
  code and when it expires.
- **A list customer's details:** each version - phone, email, street, apt, city,
  state, ZIP, the way they want to hear from us - with whether the form, a rep or
  Seri saved it, and who, or the call she heard it on (062, F15). Add-only.
- **A list customer's texts:** the form's text, its words, its state and EZ Texting's
  id.
- **A list customer's notes.**
- **`calls`:** a call is a lead's or a list customer's, never both; a list call is
  `automated`, so the robot's room, hold line and checks count it; it records the key
  pressed and when, and when it settled its customer's try.
- **`activity_log`:** a column naming the list customer, as `lead_id` names a lead.
- **`dnc_list`:** the reason `list_removed`.
- **`settings`:** `list_call_tries`, 5; `call_lists_on`, off from 047, on from 051 -
  the deploy (C29).

## Code

What the phase changes in the code that exists; the new files are named in the
tickets.

| File | What changes |
|---|---|
| `backend/src/worker/auto-calls.ts` | `dialDueLeads` stops the customers no longer due, places list calls with the room left after Seri's leads, and finishes done lists |
| `backend/src/core/auto-dial.ts` | `callsToPlace`: the room no longer depends on Seri being able to call |
| `backend/src/db/auto-dial.ts` | `dialRoom`: the room's stops apart from Seri's; `closeUnplacedCalls` names the list customer |
| `backend/src/integrations/twilio-calls.ts` | `automatedCallRequest` for a list call's webhooks, and its shorter machine detection |
| `backend/src/api/twilio-webhooks.ts` | A list call's answer and key routes; `/auto/amd`, `/auto/status`, `/auto/claim`, `/auto/after`, `/auto/hold` and `/auto/offer` take a list call |
| `backend/src/db/auto-calls.ts` | `transferContext` and `takeTransfer` for a list customer; `settleAutomatedCall` and `failAutomatedCall` settle a try once, in the call's transaction |
| `backend/src/api/left-open.ts` | `closeFromTwilio`: a list call closed here settles its try too |
| `backend/src/db/calls.ts`, `backend/src/db/transcripts.ts` | Their activity rows name the list customer |
| `backend/src/db/activity.ts` | An activity row can name a list customer |
| `backend/src/db/presence.ts` | `TRANSFER_RINGING_SQL` counts a list call's transfer |
| `backend/src/integrations/twilio.ts` | `transferTwiml` carries a list customer to the ring |
| `backend/src/db/dnc.ts` | `DNC_REASONS` gains `list_removed`; `blockNumber`'s record can name the list customer |
| `backend/src/db/dashboard.ts` | Seri's numbers leave list calls out |
| `backend/src/api/app.ts` | The lists' routes, and the form's, outside sign-in |
| `backend/src/lib/log.ts` | `customerId` and the form's code redacted |
| `frontend/src/App.tsx` | Lists, a list, a customer, and the form outside sign-in |
| `frontend/src/layout/AppShell.tsx` | Lists in the menu |
| `frontend/src/layout/IncomingCall.tsx`, `frontend/src/lib/calling.ts`, `frontend/src/lib/incoming-call.ts` | The ring and the after-call note for a list customer |
| `backend/src/db/calls.ts` (`listCustomerCalling`, `startListCallBack`, `takeListCallBack`), `backend/src/integrations/twilio.ts` (`ringListCallBackTwiml`), `frontend/src/lib/caller-context.ts` (`listContext(callBack)`) | A customer calling us back - "A customer calling us back" (E09, `PAY-PER-CALL.md`) |
| `backend/src/db/list-tries.ts`, `backend/src/db/list-dial.ts`, `backend/src/db/call-lists.ts` | A try, its sweep, the stuck count and the results' Last Call read only the robot's calls, so a call back is never a try (E09), nor a rep's call (E11) |
| `backend/src/db/list-calls.ts` (`startCustomerCall`), `backend/src/api/twilio-webhooks.ts` (`/voice`), `frontend/src/pages/ListCustomerPage.tsx`, `frontend/src/pages/workspace/CallControl.tsx`, `useLeadCall.ts`, `frontend/src/lib/calling.ts` (`placeCall`) | A rep calls a customer from their page (E11, `PAY-PER-CALL.md`) |
| `backend/src/db/missed-list-calls.ts` (`missedListCalls`), `backend/src/api/leads.ts`, `frontend/src/pages/QueuePage.tsx` (`MissedCalls`) | A call back nobody took, on the queue's Missed calls card (E10, `QUEUE.md`) |

## Tests

| What | Where |
|---|---|
| Reading the file, reading a phone, the tries and the next calling day, the list's states, the lines filled in, the form's answers checked | unit tests in `core/` |
| The routes: the upload, the moves, the lines, the customers, the results; a customer's page; the form | `api/__tests__/call-lists.test.ts`, `list-customers.test.ts`, `list-form.test.ts` |
| The pages | `ListsPage.test.tsx`, `ListPage.test.tsx`, `ListCustomerPage.test.tsx`, `FormPage.test.tsx` |
| Every table, constraint and statement | `call-lists-live-check`, `list-dial-live-check`, `list-calls-live-check` |
| The schema change over production's shape | `call-lists-upgrade-check`, `list-calls-upgrade-check`, `list-call-backs-upgrade-check` (053), `list-calls-by-reps-upgrade-check` (054), `details-by-seri-upgrade-check` (062) |
| A version by Seri: a confirmed new email, its fields copied, recorded; the same one, one not confirmed, someone else on the line, a name - none; the file kept; Details From "Seri"; the page's and the history's words | `details-heard-live-check`, `ListCustomerPage.test.tsx` |
| Seri's part on a customer's call: her lines, what she heard - the newest of each, the email saved as it made a version, case aside - and none on a call she was not on; on the page, under her call alone, the customer named, the details open (F17) | `details-heard-live-check`, `ListCustomerPage.test.tsx` |
| A rep's call from a customer's page: theirs and the rep's, asked again once; refused - not found, an inactive account, no phone, the DNC list, a lead's number, a call under way; the robot never calls them meanwhile; never a try or a text | `calls-live-check`, the end-to-end script (Maya calls Cal), `ListCustomerPage.test.tsx` |
| A call back nobody took on the Missed calls card, and each way off it | `calls-live-check`, the end-to-end script (Cal missed, then called), `QueuePage.test.tsx` |
| A customer calling us back: rung as theirs, the newest list's; taken once; missed with no text; never a lead or a try; the robot's call under way, the goodbye | `calls-live-check`, the end-to-end script (Cal rings back) |
| 100,000 customers uploaded, listed and picked | the speed check |
| A list from upload to results - a person pressing 1, pressing 2 and filling in the form, a machine, silence, five tries - beside a lead's call | the end-to-end script |
| Every path with a real phone on the dev number, the form's text and the form on a phone | a walk, written up in its ticket |

## Not done

- **A reply to the form's text** is ignored as any text from a number we hold no lead
  for (`WEBHOOKS.md`, "Replies from numbers we hold no lead for") - but a STOP puts
  the number on the DNC list there.
- **A phone that cannot take texts** - a landline - may press 2 and get nothing; it
  shows as Form sent and never filled.
- **Each customer's own time zone:** one zone for every call, as for Seri's.
- **The form in another language:** English only.
- **Adding rows to a list** after upload: upload a new list.
- **What the client does with the results** is theirs.

## Decisions

| Decision | By | Date |
|---|---|---|
| A list call is for updating the client's database of old customers: a rep asks how each wants to be contacted - SMS, Email or Remove from list - and sets it as the status | Client | 2026-12-14 |
| The call: the message, then press 1 to talk to someone; 1 puts them through to a rep. Keys only, never Seri | Client and Jeel | 2026-12-14 |
| No answer: a voicemail saying we'll call tomorrow, and a call the next day. Answered with no key for a while: the call ends and is tried the next day | Jeel | 2026-12-14 |
| Five tries in all, kept as a setting | Jeel | 2026-12-14 |
| Calls only while reps are taking calls, within today's calling hours and at today's pace; every rep busy, the hold line | Jeel | 2026-12-14 |
| Seri's calls to new leads first; list calls use the room left | Jeel | 2026-12-14 |
| The status is only saved: "SMS" starts no texts; the client cleans their own data from the results | Jeel | 2026-12-14 |
| Email: the rep confirms the newest email or corrects it | Jeel | 2026-12-14 |
| Anyone signed in uploads, starts and pauses a list | Jeel | 2026-12-14 |
| List customers in a table of their own, not leads; one person may be both. Set aside at upload; the DNC list and the leads checked again before every call | Jeel | 2026-12-14 |
| The results file holds every column - phone, email and status included. A file of phone numbers reaches a browser only when Jeel says so (`ADMIN.md`, "Not done"): for a list's results, Jeel says so | Jeel | 2026-12-14 |
| The client's message, word for word but the rep's name: phone, email and mailing address updated; press 1 for someone now, press 2 for a text with a link to a form | Client | 2026-12-14 |
| We build the form: a page per customer, opened by their own link, the link kept on the customer and working for one month | Jeel | 2026-12-14 |
| After 2, no more calls: the customer is Form sent, then Form filled | Jeel | 2026-12-14 |
| The form: phone and email filled in from what we have, the mailing address asked but not needed, and SMS or Email | Jeel | 2026-12-14 |
| No "remove me" on the form and no key to stop the calls - the client's message has neither; a customer who wants off tells a rep, who sets Remove. Replaces the same day's "press 9 to stop" | Jeel | 2026-12-14 |
| The voicemail in the message's words - "this is {caller_name} from eDrugstore … I'll call you back tomorrow" - decided by us, not waited on from the client; the caller's name typed at upload | Jeel | 2026-12-14 |
| Every list's calls give Seri's name - not asked for at upload, not changeable: the voice is a woman's, and a name typed could be a man's. The default lines said as a person would say them - "Hey, this is Seri from eDrugstore. We're updating our past customers' contact details, so…" - in place of the client's words | Jeel | 2026-12-16 |
| The list pages say a save in place, as a lead's page does - no green "saved" box, no green chips, no "Newest" chip - so they do not read as machine-made | Jeel | 2026-12-16 |
| The message starts when anything answers, not after the machine verdict: a person hears Seri at once; a voicemail may begin with a second of the message - 2 to 3 seconds of silence after "hello" would lose more people | Jeel | 2026-12-16 |
| The busy line on a list call stays the bucket's - "An agent will call you back shortly" - though the app makes no callback for a list customer; a rep may, from the list | Jeel | 2026-12-16 |
| After a "1", the rep saves the customer's phone, email and mailing address - the form's fields - on the customer's page, which opens with them ready to type in during the call | Jeel | 2026-12-14 |
| The form's email box starts empty: the email we hold shows partly hidden (m•••@gmail.com) and the customer types theirs - an old customer's number may now be someone else's. Replaces "email filled in" above | Jeel | 2026-12-15 |
| The form greets no one by name - "Please check your details" - since whoever holds an old customer's number now may not be the customer. Replaces the "Hi {first name}" greeting of 2026-12-14 | Jeel | 2026-12-15 |
| No rep kept free for leads: a lead due while every rep is on a list call waits until one is free - the team is small, leads are few, and the team handles it when it happens | Jeel | 2026-12-15 |
| The form's page shows the client's name at the top - the list's bucket's brand, "eDrugstore" for antibiotics - not the app's "SM Call Center": the customer heard that name on the call and read it in the text, and a name they do not know could look like a scam | Jeel | 2026-12-15 |
| The form's top bar shows the client's logo - eDrugstore's, the file Jeel gave - on white, as a logo is drawn for; a brand with no logo keeps its name. The thank-you has no "Change my answers": opening the link again still changes the answers | Jeel | 2026-12-16 |
| The results file writes every phone in one shape, `(602) 555-0105` - the file's own and the newest details' - not as the client's file wrote it: a client file mixes `6025550105` and `602 555 0105`, and the results should come back clean. A bad number stays as written, so the client can find it | Jeel | 2026-12-17 |
| The results' columns are picked when downloading: a window with every column ticked, All and None, at least one; the file holds those alone, in the file's order. Every column ticked the first time, the ticks kept in that browser for the next download - defaults chosen by us | Jeel | 2026-12-20 |

## History

- 2026-12-28 · A list customer's 1 nobody took goes to Seri whatever the list's bucket's Calls switch · F47
- 2026-12-27 · Seri's next-day call to a list customer is never a try · F26
- 2026-12-27 · A 1 nobody takes goes to Seri; a time booked with her ends the tries; one she cannot take on the Missed calls card (063) · F22
- 2026-12-27 · A customer calling back, nobody free: to Seri when she can take it · F19
- 2026-12-27 · A customer's call to us with Seri on it: her result kept, her callback theirs, a stop to her stopping their list's calls · F18
- 2026-12-27 · The customer's page shows Seri's part on a call she was on, and what she heard · F17
- 2026-12-26 · A version of a customer's details by Seri, on a call to us: a confirmed new email, naming the call (062) · F15
- 2026-12-26 · A list customer's callback, done when someone gets back to them · F08
- 2026-12-26 · Who is due: a permission to be called; `startListCall` refuses without one, `no_permission` · F04
- 2026-12-26 · The form's text passes the permission check, the 2 having granted it · F02
- 2026-12-26 · The upload grants a call, a 2 a text · F01
- 2026-12-24 · A call back hung up during the recording notice is missed, not answered - on the Missed calls card · seen on production · E12
- 2026-12-24 · The Status line: E10 and E11 on `main` (PR #41) · release
- 2026-12-24 · A call back nobody took is on the Queue page's Missed calls card until someone gets back to them - rule 2 names it · Jeel · E10
- 2026-12-24 · A rep calls a customer from their page - Call, as on a lead's page; rules 3, 4 and 9 say what a rep's call keeps; migration 054 · Jeel · E11
- 2026-12-23 · The Status line: E09 and 053 on `main` too (PR #39) · release
- 2026-12-23 · The Status line: C01-C30 and 051 on `main` since 2026-12-20 (PR #38), where it said `dev` · docs check
- 2026-12-22 · The Status line, Data, Code and Tests name a customer calling us back (E09, 053) · docs audit
- 2026-12-22 · A customer calling us back rings everyone free as theirs - "List · calling back" - and is taken like a 1, never a lead, never texted, never a try; migration 053. Until then they were an unknown caller and heard the goodbye: "A list customer calling back is matched against leads only, so they are an unknown caller ... ringing reps for them is a later ticket if wanted" (Not done) · Jeel · E09
- 2026-12-20 · The results' columns picked at download - "The results", Decisions · C30
- 2026-12-17 · List calls on with the deploy: migration 051 sets `call_lists_on`, recorded `list_calls.switched`; the deploy's runbook in `DEPLOY.md` · C29
- 2026-12-17 · C01-C28 done; the upload asks no name; the upload's 0.6 s from "How fast it is"; the form link measured at `FORM_PUBLIC_URL` first; the other routes with no sign-in; the test files named · audit
- 2026-12-17 · The results file's phones in one shape, `(602) 555-0105`, whatever shape the client's file gave them in (`readablePhone`; "The results", Decisions) · Jeel
- 2026-12-16 · C28 walked on a real phone, seven lines of ten - 5, 6 and 8 to C29; a voicemail's first second of the message, and the busy line kept, decided ("An answering machine", Decisions) · C28
- 2026-12-16 · The list pages plain: no green save boxes or chips; a confirmed email in words; "Not sent yet." ("The customer's page", Decisions) · Jeel, C28's walk
- 2026-12-16 · Seri's name on every list's calls, no longer typed at upload; the default lines said as a person would say them ("The lines", Decisions) · Jeel, C28's walk
- 2026-12-16 · The voice list calls speak in: the bucket's, "Leda" since migration 050 ("What a list call shares with Seri's") · Jeel, C28's walk
- 2026-12-16 · The form: eDrugstore's logo at the top on a white bar, its name for a brand with no logo; no "Change my answers" on the thank-you - both asked for on a phone in C28's walk ("The form", Decisions) · Jeel
- 2026-12-16 · C27: the end-to-end script walks a list from upload to results, beside a lead's call with Seri (`TESTING.md`, "The end-to-end script") · C27
- 2026-12-16 · C26: timed at 100,000 customers beside 50,000 leads ("How fast it is") · C26
- 2026-12-16 · C25 built: the results download ("The results", "A list's life") · C25
- 2026-12-16 · C24 built: the status, the email confirmed and a rep's details on the customer's page; Remove's block as `list_removed` ("The customer's page", "Data") · C24
- 2026-12-16 · C23 built: the ring for a list customer ("What a list call shares with Seri's") · C23
- 2026-12-16 · C22 built: a list customer's page; `GET /api/list-customers/:id`, `POST /:id/notes` ("The customer's page") · C22
- 2026-12-16 · C21 built: a list's page; `GET /:id/customers` ("The Lists page", "A list's life") · C21
- 2026-12-15 · C20 built: the Lists page and the upload; `GET /:id/lines` and `GET /buckets` ("The Lists page", "A list's life") · C20
- 2026-12-15 · C19 built: the form's page - the client's name at the top (decided), the fields filled only from the server, a link that opens no form one line ("The form") · C19
- 2026-12-15 · C18 built: the form's server side - what a link shows, the answers checked, a submission saved with its record, a late or 21st refused ("The form") · C18
- 2026-12-15 · C17 built: press 2 - the form-sent line, the customer's code and month, and the form's text, with each of EZ Texting's answers ("The form") · C17
- 2026-12-15 · C16 built: a machine hears the list's voicemail, the goodbye waits for the verdict, and every end of a list call settles its try with its result ("The call", "Tries") · C16
- 2026-12-15 · C15 built: the answer and the keys - the message and ask, 1 put through, the ask again, the goodbye (`AUTO-CALLS.md`, "The call's webhooks") · C15
- 2026-12-15 · C14 built: the transfer's webhooks and ring for a list customer (`AUTO-CALL-TRANSFER.md`, `INCOMING-CALLS.md`) · C14
- 2026-12-15 · C13 built: the transfer's data for a list customer, and the hold line's leads first (`AUTO-CALL-TRANSFER.md`) · C13
- 2026-12-15 · C12 built: a list call started under the customer's lock and placed, answering at `/auto/list-answer` (`AUTO-CALLS.md`, "How a call is placed") · C12
- 2026-12-15 · C11 built: each look tidies the lists and gives the room Seri's leads leave to list customers - placed from C12 ("When list calls go") · C11
- 2026-12-15 · C10 built: who is due, the customers no longer due stopped, each call's try settled once ("Tries", "Set aside") · C10
- 2026-12-15 · C08 built: start, pause, resume, cancel - the switch, the start lock, the rows set aside at start ("A list's life") · C08
- 2026-12-15 · C07 built: the upload and the check, and the lists read back ("A list's life", "Set aside") · C07
- 2026-12-15 · C09 built: the lines, their check, and changing them with `list.lines_changed` ("The lines") · C09
- 2026-12-15 · C06 built: reading the file (`readCustomerCsv`) and a phone (`readPhone`); "The file" says what is read and what is a bad number - toll-free and premium codes, the US territories, blank lines skipped · C06
- 2026-12-15 · C05 built: the queue, Admin, the Dashboard and Seri's health count leads' calls only; the robot's room, the hold line and who is busy count list calls too · C05
- 2026-12-15 · C04 built: every record about a list call names its customer, never a lead (`AUDIT.md`, "How a record is written") · C04
- 2026-12-15 · C03 built: a customer's details, every version, and the form's text (049) · C03
- 2026-12-15 · C02 built: a call is a lead's or a list customer's (048); every reader of `calls` checked for a call with no lead · C02
- 2026-12-15 · Status In progress: C01 built - `call_lists`, `list_customers`, `list_customer_notes`, `activity_log.list_customer_id` and the two settings rows (047); "Data" points at `SCHEMA.md` · C01
- 2026-12-15 · No rep kept free for leads: a lead due while every rep is on a list call waits, rare with a small team and few leads · Jeel
- 2026-12-15 · The form greets no one by name: an old customer's name is never shown to whoever holds the number now · Jeel
- 2026-12-15 · A second adversarial review, of the press-2, form and split tickets, read against the code; its faults folded in: a refused form text sent again on the next press; the results' phones written as they are, with an On DNC now column; the form text holding only `{link}`, so its length is fixed; `FORM_PUBLIC_URL` for the link on a laptop; a full link answered 409 and refusals recorded; the confirmed email named; the link's code hidden on the customer's page; a try's settling never over `form_filled` or a stop; the key written under the verdict's lock; leads first on the hold line, list calls capped a look, a refused list call pausing lists only; the wait for the verdict inside a `<Gather>` · Jeel
- 2026-12-15 · The form shows the email we hold partly hidden, the box empty: whoever holds an old customer's number now may not be the customer · Jeel
- 2026-12-14 · The client's message changed the plan: press 2 and the form (ours, its link a month), the mailing address, no press 9 and no "remove me" on the form, each decided with Jeel. Folded in with the twelve faults an adversarial review of the tickets found: customers never stopped kept a list from finishing; a try could settle twice or never; a call not placed could loop; a mid-build deploy could ring customers (the `call_lists_on` switch); the activity rows that name a call's party; four tickets split. Twenty-nine tickets, C01-C29 · Jeel
- 2026-12-14 · Split into twenty tickets, C01-C20, approved by Jeel (`call-list-tickets/`) · Jeel
- 2026-12-14 · Written: Phase 8's Part 2, "upload a list and call it", planned as a phase of its own, Phase 9 - no longer reminder calls but a rep's question, its customers not leads, its call a key and a transfer rather than a bucket's script. The client's answers of 2026-11-25 carried over (the file, calls only, up to 100,000), the rest decided with Jeel one question at a time; drawn from three read-only surveys of the dialler, the transfer and the supporting code · Jeel
