/**
 * Where a lead stands once agents are involved: SQL fragments shared by the
 * queue (`db/queue.ts`) and Admin > Leads (`db/leads.ts`), so the two screens
 * cannot disagree about whether a lead is finished.
 *
 * Jeel, 2026-09-28. Until then a lead's status described only its SMS
 * conversation. A lead that finished the questions read "Completed"
 * forever - untouched, called five times or finished alike - and a finished
 * lead went back into the queue at the top. Two states were added, both
 * computed from what agents have already recorded, nothing stored:
 *
 * - **Worked** - an agent has done something with the lead.
 * - **Closed** - an agent pressed Closed on it.
 *
 * Every fragment expects the lead as `l`. `ADMIN-LEADS.md` and `QUEUE.md` say
 * how each screen uses them.
 */

import { CLOSING_DISPOSITIONS } from '../core/dispositions';
import { MAKES_NEW } from './arrivals';
import { wordList } from './sql';

/**
 * Which of a lead's arrivals (`bucket_arrivals`, B09) is its "Received", for
 * arrivals named `a`: one that made the person new before one that did not,
 * then the newest, then the highest id. Shared by every form below, so they
 * cannot disagree, and the order of `bucket_arrivals_received_idx` (migration
 * 029), so each look-up reads one index entry.
 *
 * - **New** - taken into a bucket and asked its questions (`started`), or held
 *   for an agent to look at first (`held`): `MAKES_NEW`, db/arrivals.ts. A
 *   re-delivery to someone mid-flow, a blocked number or a wrong number records
 *   the delivery; it does not make the person new (QUEUE.md, "When a lead was received").
 * - **With none that is new, the newest of the rest** - a number blocked when it
 *   arrived, which has only its `blocked` arrival, keeps that arrival's date and
 *   source rather than losing them.
 *
 * Constants, safe to inline (`wordList`).
 */
const makesNew = wordList(MAKES_NEW);
function receivedOrder(a: string): string {
  return `(${a}.result IN (${makesNew})) DESC, ${a}.arrived_at DESC, ${a}.id DESC`;
}

/** One column of `l`'s "Received" arrival, or null for a lead with no arrival. */
function receivedArrival(column: string): string {
  return `(SELECT a.${column} FROM bucket_arrivals a
     WHERE a.lead_id = l.id ORDER BY ${receivedOrder('a')} LIMIT 1)`;
}

/**
 * When a lead reached us, for `l` (leads) - the queue's age and order, Admin >
 * Leads' "Received" and order, the card's age, Overview's count. One copy since
 * review Q5, 2026-11-23; filter on it with `receivedSinceSql`. The opener retry's
 * 24 hours and the resend's window read the conversation's own arrival
 * instead (`conversationArrivedSql`, B14).
 *
 * **The newest arrival** - B11, decision 3 (Jeel, 2026-11-27; BUCKETS.md): a
 * person who comes back for a new bucket counts as new that day, and sorts as
 * new (`receivedOrder`). It was `leads.ezt_added_at` - when EZ Texting says the
 * contact was added, which never moves - a column B13 dropped (045).
 *
 * - **028's backfill dated every lead's arrival with that "Received"**, so no
 *   lead from before changes its date.
 * - **One the poller takes in is dated when it took it in** - at most a poll,
 *   30 seconds by default, after EZ Texting's `createdAt`. A poll walks newest
 *   first, so one poll's leads are dated in the reverse of their `createdAt`,
 *   milliseconds apart. No tie-break: no two are equal, and `createdAt` could
 *   not be one - a person moved into a second bucket keeps the contact's first
 *   `createdAt` (B24).
 * - **A lead with no arrival falls back to when we saved it**: none taken in has
 *   one since 045 (B13) gave every lead with a conversation its arrival - one only
 *   a script makes, with no conversation.
 */
export const RECEIVED_SQL = `COALESCE(${receivedArrival('arrived_at')}, l.created_at)`;

/**
 * Where a lead came from, for `l`: the contact's source at EZ Texting, as the
 * arrival behind `RECEIVED_SQL` recorded it (B11) - `API`, `WebInterface`. Null
 * for a lead with no arrival. It was `leads.source`, the first delivery's, a column
 * B13 dropped (045).
 */
export const SOURCE_SQL = receivedArrival('source');

/**
 * Every lead's "Received" arrival as a table, joined for `l` and named `ra` -
 * for a statement that needs it for every lead: one pass over the arrivals,
 * in `bucket_arrivals_received_idx`'s order, instead of one look-up per lead.
 * Admin > Leads' list at 50,000 leads: 11 ms against 21 (B11). Read it with
 * `JOINED_RECEIVED_SQL` and `JOINED_SOURCE_SQL`, which are `RECEIVED_SQL` and
 * `SOURCE_SQL` for a lead it is joined to.
 *
 * Not for a few leads: a join cannot look up only their arrivals, so the queue's
 * couple of thousand, a card or a callback read `RECEIVED_SQL`.
 */
export const RECEIVED_JOIN = `LEFT JOIN (
    SELECT DISTINCT ON (a.lead_id) a.lead_id, a.arrived_at, a.source
    FROM bucket_arrivals a
    ORDER BY a.lead_id, ${receivedOrder('a')}
  ) ra ON ra.lead_id = l.id`;
export const JOINED_RECEIVED_SQL = `COALESCE(ra.arrived_at, l.created_at)`;
export const JOINED_SOURCE_SQL = `ra.source`;

/**
 * `RECEIVED_SQL >= at`, for `l`, read from the arrivals since `at` instead of
 * every lead's: the leads whose "Received" arrival is that recent, and those
 * with no arrival saved that recently. The queue's and Admin > Leads' window
 * and Overview's count - with `RECEIVED_SQL` worked out for every lead, the
 * queue's last 7 days took 31 ms at 50,000 leads instead of 12 (B11).
 * `bucket_arrivals_arrived_idx` (029) finds the recent arrivals. `at` is a
 * placeholder or an expression, used twice.
 */
export function receivedSinceSql(at: string): string {
  return `l.id IN (
    SELECT a.lead_id FROM bucket_arrivals a
    WHERE a.arrived_at >= ${at}
      AND a.id = (SELECT b.id FROM bucket_arrivals b WHERE b.lead_id = a.lead_id ORDER BY ${receivedOrder('b')} LIMIT 1)
    UNION ALL
    SELECT n.id FROM leads n
    WHERE n.created_at >= ${at} AND NOT EXISTS (SELECT 1 FROM bucket_arrivals b WHERE b.lead_id = n.id)
  )`;
}

/**
 * A lead's newest conversation, as a lateral join for `l` (leads), named `c` -
 * the newest by when it started, then id. Put after `JOIN` or `LEFT JOIN`.
 * One copy since review Q5, 2026-11-23: the rule was written out six times.
 */
export function newestConversation(columns: string): string {
  return `LATERAL (
    SELECT ${columns}
    FROM conversations c
    WHERE c.lead_id = l.id
    ORDER BY c.created_at DESC, c.id DESC
    LIMIT 1
  ) c ON true`;
}

/**
 * Whether conversation `c` - its `id`, `lead_id` and `created_at` - is its
 * lead's newest: none of the lead's began after it, by `newestConversation`'s
 * order. That rule turned round, for a read that starts from conversations or
 * calls rather than from leads, and so need not find every lead's newest first:
 * the dialler (`leadsToCall`, B17) and Admin > Leads' Call column
 * (`CALL_COLUMN_CALLS`, B16).
 */
export function isNewestConversationSql(c: string): string {
  return `NOT EXISTS (
    SELECT 1 FROM conversations n
    WHERE n.lead_id = ${c}.lead_id AND (n.created_at, n.id) > (${c}.created_at, ${c}.id)
  )`;
}

/**
 * A row of the lead's - a message, call, note, callback or outcome, named `row` -
 * written since conversation `c` began: what belongs to that conversation, for a
 * rule that must not see the person's earlier ones (B14). Neither `messages` nor
 * the rest carries a conversation, so this is the scoping, written once.
 *
 * - **For the lead's newest conversation**, which is what a rule about the
 *   conversation under way reads - the open one, or the newest expired. An
 *   earlier one would take in the rows of every conversation after it.
 * - **On `created_at`, our own clock** - as the unread flag's backfill compares
 *   (003); an inbound's `received_at` is EZ Texting's. A reply stored once the
 *   conversation began was read against it, by the reply flow, whatever it
 *   answered.
 * - **The instant it began included**: no row of an earlier conversation is
 *   written in the transaction that starts a new one, so none shares its
 *   instant.
 */
export function sinceConversationSql(row: string, c: string): string {
  return `${row}.lead_id = ${c}.lead_id AND ${row}.created_at >= ${c}.created_at`;
}

/**
 * When the person arrived for conversation `c`: the arrival that started it
 * (`bucket_arrivals.conversation_id`, B09), else - a conversation with none,
 * taken in by the old code while 028 was deploying - when it began. Not the
 * lead's "Received" (`RECEIVED_SQL`): a later arrival - held for another bucket -
 * moves that, and says nothing about how long this conversation's first
 * question has waited (B14). Read by the lead's id, so it walks
 * `bucket_arrivals_received_idx` (029) rather than every arrival.
 */
export function conversationArrivedSql(c: string): string {
  return `COALESCE((SELECT a.arrived_at FROM bucket_arrivals a
     WHERE a.lead_id = ${c}.lead_id AND a.conversation_id = ${c}.id
     ORDER BY a.arrived_at, a.id LIMIT 1), ${c}.created_at)`;
}

/**
 * How long a person's call whose end never reached us counts as still going:
 * two hours. Here for a missed call's "under way", and for who is on a call
 * (`ON_A_CALL_SQL`, `db/presence.ts`) - one number since review Q4, 2026-11-23.
 */
export const CALL_UNDER_WAY_HOURS = 2;

/** Safe to inline: a constant in this codebase, each value checked (`wordList`). */
const closingList = wordList(CLOSING_DISPOSITIONS);

/**
 * A missed call nobody has returned - Jeel, 2026-10-01. The lead rang our
 * number and no agent answered, and since then nobody has called them, spoken
 * to them, or texted them themselves.
 *
 * It needs a person, so it puts the lead in the queue and reopens a closed one,
 * the way an unread text does. Returning the call - or an agent texting them -
 * is what clears it; nothing has to be marked.
 *
 * The automated "we will call you back" text does not clear it: that text is
 * the promise, not the call back.
 *
 * **Nor does an automated call** (T4, 2026-10-18; `AUTO-CALLS.md`) - the
 * server's scripted call is not a person getting back to them. Once a person
 * takes its transfer it carries their `agent_id`, and then it counts like any
 * call an agent was on. So "a call that returns it" is an agent's own call, or
 * any call with a person on it - answered, or under way.
 *
 * **A call under way counts as returning it** - found on the first real
 * answered call, 2026-10-01: the agent was talking to the lead under a banner
 * saying nobody had answered them, because a call has no outcome until it
 * ends. If that call ends unanswered it is a missed call itself, and the flag
 * is back. Only a recent one counts, so a row whose end Twilio never reported
 * cannot hide a missed call for good.
 *
 * **An outcome settles it too** - found in the doc review the same day. An
 * agent who saves Closed or DNC after the missed call has decided what happens
 * to the lead; without this the lead stayed in the queue as Missed call and
 * read Working, while its callback was already finished by the outcome. The
 * rule since 2026-09-29: a closed lead leaves the queue.
 *
 * **A text EZ Texting refused does not count.** It never reached the lead, so
 * nobody has got back to them.
 *
 * "Nobody has got back to them" is `nobodyGotBackSince`, shared with the
 * missed "yes" below (T22) - one rule for both.
 */
export const MISSED_CALL_SQL = `(
  EXISTS (
    SELECT 1 FROM calls mc
    WHERE mc.lead_id = l.id AND mc.direction = 'inbound' AND mc.outcome = 'missed'
      AND ${nobodyGotBackSince('mc')}
  )
)`;

/**
 * Since the call `call` (a `calls` alias of the enclosing query), no person
 * has got back to the lead: no agent's call, no call a person was on -
 * answered, or under way in the last two hours - no text of an agent's that
 * EZ Texting took, and no outcome saved. `MISSED_CALL_SQL` above says why each
 * counts.
 *
 * A function so the rule is written once: a missed call and a missed "yes"
 * are both a lead waiting on us, cleared the same way.
 *
 * **It names the call's lead, never `l`** (T22): its only tie to the lead
 * being asked about is then the caller's `<call>.lead_id = l.id`, so Postgres
 * can work out every such call once per statement - a set it looks each lead
 * up in - instead of once per lead. The queue asks it of every lead, every
 * five seconds: `QUEUE.md`, "How fast it is".
 */
export function nobodyGotBackSince(call: string): string {
  return `NOT EXISTS (
        SELECT 1 FROM calls rc
        WHERE rc.lead_id = ${call}.lead_id AND rc.id > ${call}.id
          AND (
            rc.direction = 'outbound'
            OR (
              rc.agent_id IS NOT NULL
              AND (rc.outcome = 'answered' OR (rc.outcome IS NULL AND rc.started_at > now() - interval '${CALL_UNDER_WAY_HOURS} hours'))
            )
          )
      )
      AND NOT EXISTS (
        SELECT 1 FROM messages am
        WHERE am.lead_id = ${call}.lead_id AND am.sent_by IS NOT NULL AND am.created_at > ${call}.created_at
          AND am.delivery_status IS DISTINCT FROM 'failed'
      )
      AND NOT EXISTS (
        SELECT 1 FROM dispositions od
        WHERE od.lead_id = ${call}.lead_id AND od.created_at > ${call}.created_at
      )`;
}

/**
 * Nobody has got back to the list customer of the call `call` since it (SQL, `lc`
 * their row): no later call of theirs a rep placed, none a rep took or is on, and
 * their status not set since - the Missed calls card's rule (below), and Seri's
 * next-day call's (F25, `db/call-backs-due.ts`).
 */
export function listNobodyGotBackSince(call: string): string {
  return `NOT EXISTS (
        SELECT 1 FROM calls rc
        WHERE rc.list_customer_id = ${call}.list_customer_id AND rc.id > ${call}.id
          AND (
            rc.direction = 'outbound'
            OR (
              rc.agent_id IS NOT NULL
              AND (rc.outcome = 'answered' OR (rc.outcome IS NULL AND rc.started_at > now() - interval '${CALL_UNDER_WAY_HOURS} hours'))
            )
          )
      )
      AND (lc.status_at IS NULL OR lc.status_at < ${call}.created_at)`;
}

/**
 * A missed "yes" - T22, `AUTO-CALLS.md`. The lead said yes on the robot's
 * call, nobody took the transfer, and they heard "An agent will call you back
 * shortly" (`script_result = 'transfer_missed'`). Since then nobody has got
 * back to them - the same rule as a missed call: an agent calls them, texts
 * them, answers when they ring, or saves an outcome.
 *
 * A robot call that ended any other way - not interested, voicemail, no
 * answer - is not a lead waiting on us, and puts nobody in the queue.
 *
 * `MISSED_YES_SQL` says whether the lead has one; `MISSED_YES_AT_SQL` when
 * that call was made, or null - what the queue sorts on, the longest waiting
 * first. A lead may have more than one robot call - one for each conversation
 * (`calls_one_automated_per_conversation`, B17); the LIMIT keeps it one value,
 * the first still waiting.
 *
 * **The lead's, whatever the conversation** (B16): the call back is owed to
 * the person who said yes, so a missed "yes" on the first bucket's call still
 * stands once a second bucket's conversation has begun.
 */
// Keyed by the lead (`yc.lead_id = l.id`): a list call's missed transfer puts nobody in the queue (C05).
const MISSED_YES_CALL = `yc.direction = 'automated' AND yc.script_result = 'transfer_missed'
    AND ${nobodyGotBackSince('yc')}`;

export const MISSED_YES_SQL = `(
  EXISTS (SELECT 1 FROM calls yc WHERE yc.lead_id = l.id AND ${MISSED_YES_CALL})
)`;

export const MISSED_YES_AT_SQL = `(
  SELECT yc.created_at FROM calls yc
  WHERE yc.lead_id = l.id AND ${MISSED_YES_CALL}
  ORDER BY yc.id
  LIMIT 1
)`;

/**
 * A call back Seri booked on a call to us nobody took - F16, `MISSED-CALLS.md`, "On
 * the screen": open, her kind (`ai_booked`), booked on an inbound call. `wc` names
 * `callbacks`, for the lead `l`. The person gave us a time: the queue lets them in
 * on it alone (`CALLED_US_CALLBACK_SQL`) and tags them "Wants a call · Tue 10 AM"
 * (`core/queue-tags.ts`).
 */
export function calledUsCallback(wc: string): string {
  return `${wc}.done_at IS NULL AND ${wc}.reason = 'ai_booked'
      AND EXISTS (SELECT 1 FROM calls wk WHERE wk.id = ${wc}.booked_by_call_id AND wk.direction = 'inbound')`;
}

export const CALLED_US_CALLBACK_SQL = `(EXISTS (SELECT 1 FROM callbacks wc WHERE wc.lead_id = l.id AND ${calledUsCallback('wc')}))`;

/**
 * When a missed call put the lead first - F16, `MISSED-CALLS.md`, "On the screen":
 * the first call to us nobody took and nobody has got back to since
 * (`nobodyGotBackSince`, as a missed call and a missed "yes"), for every lead - an
 * SMS lead as much as someone their own call made one (E03 put only those first).
 * The person rang and heard "we will call you back" - or nothing, hanging up - and
 * wants to talk now. Null otherwise.
 *
 * **Not while Seri's call back for it is open** - one she booked on that call or a
 * later call to us (`calledUsCallback`): they gave a time, and are first at it, when
 * `PROMISED_CALLBACK_DUE_AT_SQL` ranks them by it. A later missed call she did not
 * answer puts them first again, from then.
 *
 * Written against the call's lead, never `l` beyond `mc.lead_id = l.id`, as
 * `nobodyGotBackSince` is: the queue asks it of every lead in it.
 */
export const MISSED_CALL_AT_SQL = `(
  SELECT mc.created_at FROM calls mc
  WHERE mc.lead_id = l.id AND mc.direction = 'inbound' AND mc.outcome = 'missed'
    AND ${nobodyGotBackSince('mc')}
    AND NOT EXISTS (
      SELECT 1 FROM callbacks wc
      WHERE wc.lead_id = mc.lead_id AND ${calledUsCallback('wc')}
        AND wc.booked_by_call_id >= mc.id
    )
  ORDER BY mc.id
  LIMIT 1
)`;

/**
 * A call back nobody has - `cb` names `callbacks`: one Seri booked that no
 * agent has taken yet (A16), or one whose agent has since been deactivated
 * (Jeel, 2026-11-23, review D2). It is open to everyone: the queue names
 * nobody on it, and the first agent to pick the lead up takes it
 * (`claimLead`). Nothing is rewritten when someone is deactivated - as with a
 * lead they held, the screens read their account as gone - so the row still
 * says whose it was, and reactivating them gives it back.
 */
export function nobodysCallbackSql(cb: string): string {
  return `(${cb}.agent_id IS NULL OR NOT EXISTS (SELECT 1 FROM users nu WHERE nu.id = ${cb}.agent_id AND nu.is_active))`;
}

/**
 * A promised call back that is due: open, its time come, and either one Seri
 * booked - A16, docs/AI-AGENT.md section 4 - or one nobody has any more, its
 * agent deactivated (D2). Due, it puts the lead in the queue on its own - the
 * robot calls leads who never replied, so most of Seri's have no score - and
 * at the top, beside a missed "yes": the lead was promised a person's call at
 * that time, and with its agent gone nobody else would make it. Before its
 * time it pushes nothing up. Done, it is gone.
 *
 * `PROMISED_CALLBACK_DUE_SQL` says whether the lead has one;
 * `PROMISED_CALLBACK_DUE_AT_SQL` since when - the earliest - or null: what the
 * queue sorts on, the longest waiting first. `promisedCallbackDue` is the rule
 * for one call back, `dc`.
 */
export function promisedCallbackDue(dc: string): string {
  return `${dc}.done_at IS NULL AND ${dc}.scheduled_at <= now() AND (${dc}.reason = 'ai_booked' OR ${nobodysCallbackSql(dc)})`;
}

const PROMISED_CALLBACK_DUE = `dc.lead_id = l.id AND ${promisedCallbackDue('dc')}`;

export const PROMISED_CALLBACK_DUE_SQL = `(EXISTS (SELECT 1 FROM callbacks dc WHERE ${PROMISED_CALLBACK_DUE}))`;

export const PROMISED_CALLBACK_DUE_AT_SQL = `(SELECT min(dc.scheduled_at) FROM callbacks dc WHERE ${PROMISED_CALLBACK_DUE})`;

/**
 * Held for a second bucket, and nobody has picked them up since - B28,
 * decision 1 (Jeel, 2026-11-27; BUCKETS.md, "Active in one bucket at a time").
 * The person arrived in a new bucket while active in another, so nothing was
 * sent for it (`held`, `decideArrival`), and a person must look: the queue lets
 * them in on this alone and tags them **Needs review · 2 buckets**.
 *
 * **A pick-up clears it**, as reading an Inbound reply does: a `lead.picked_up`
 * after the arrival - every way a lead becomes someone's records one
 * (`db/claims.ts`), whoever it was and whether they still hold it. Nothing has
 * to be marked, and it stays cleared once they let go. A pick-up from before
 * the arrival does not count: an agent who held them as they arrived was
 * working the first bucket, so once let go they are tagged until someone picks
 * them up again.
 *
 * Any held arrival not yet picked up, not only the newest: a later arrival -
 * a re-delivery to the first bucket, say - does not answer for it.
 *
 * Named after the tag: `HELD_SQL`, below, is an agent holding the lead. Written
 * against the arrival's lead, never `l` beyond `ha.lead_id = l.id`, so Postgres
 * works out every such arrival once per statement, as `nobodyGotBackSince` - from
 * two partial indexes, the held arrivals and the pick-ups (migration 038; without
 * them it read every arrival: QUEUE.md, "How fast it is").
 */
export const TWO_BUCKETS_SQL = `(
  EXISTS (
    SELECT 1 FROM bucket_arrivals ha
    WHERE ha.lead_id = l.id AND ha.result = 'held'
      AND NOT EXISTS (
        SELECT 1 FROM activity_log hp
        WHERE hp.lead_id = ha.lead_id AND hp.action = 'lead.picked_up' AND hp.at > ha.arrived_at
      )
  )
)`;

/**
 * Closed: the newest disposition is `closed` (or a retired value that meant
 * the same - `core/dispositions.ts`), and nothing has reopened it since. Four
 * things reopen a closed lead:
 *
 * - **The lead writes to us.** A person has to read it, so it returns to the
 *   queue as an inbound reply - `has_unread_inbound`, STATE-MACHINE.md rule 2.
 *   Once read, it is closed again, without anyone pressing Closed twice.
 * - **The lead rings us and nobody answers** - `MISSED_CALL_SQL`, 2026-10-01.
 *   Closed again once the call is returned.
 * - **An agent books a callback after closing it** - and it is not done yet. A
 *   closed lead who texts back "actually, call me Friday" has to stay in
 *   reach, and a callback is the action that says "this is not finished".
 *   Until 2026-09-28 an agent reopened a lead by marking it Interested; that
 *   disposition was retired.
 * - **An agent picks it up again** - Jeel, 2026-09-29. Whoever holds a lead is
 *   working it, whatever was saved before. Without this, a closed lead that
 *   texted and was picked up read Closed again the moment the reply was read:
 *   Admin > Leads said Closed while the queue said "Working - Maya", and the
 *   workspace showed Closed already selected to the agent holding it. Saving
 *   an outcome releases the lead, so it reads Closed again from then on.
 *
 * **For the conversation it closed** (B19, `BUCKETS.md` decisions 4 and 5): the
 * newest outcome counts only while the conversation it was saved against is
 * still the lead's newest. A person back for a new bucket is a new lead there:
 * its conversation - started only after Sold, Not interested or no reason
 * (B22); a wrong number starts none - reopens them, and they read by its rules.
 * An outcome saved without its conversation - on a lead with none, or by the old
 * code while 025 deployed - is the newest one begun at or before it, 025's rule,
 * read here rather than filled in: so the one deploy that carries 025 needs no
 * second migration after it.
 *
 * **For `l` and its newest conversation `c`** (`newestConversation`, with `c.id`
 * and `c.created_at`; null-extended for a lead with none), which every reader -
 * the queue, Admin > Leads, the lead card - already joins: compared with it, not
 * looked up again. Looked up, it took the queue from 83 ms to 99 at 50,000 leads.
 *
 * Written as EXISTS rather than `latest IN (...)`: a lead with no disposition
 * has a NULL newest one, `NULL IN (...)` is NULL rather than false, and an
 * earlier version dropped every lead nobody had closed from the queue. The
 * live check caught it.
 */
export const CLOSED_SQL = `(
  EXISTS (
    SELECT 1
    FROM (
      SELECT cd.value, cd.created_at, cd.conversation_id FROM dispositions cd
      WHERE cd.lead_id = l.id
      ORDER BY cd.created_at DESC, cd.id DESC
      LIMIT 1
    ) newest
    WHERE newest.value IN (${closingList})
      AND (newest.conversation_id = c.id
           OR (newest.conversation_id IS NULL AND (c.id IS NULL OR newest.created_at >= c.created_at)))
      AND NOT EXISTS (
        SELECT 1 FROM callbacks rc
        WHERE rc.lead_id = l.id AND rc.done_at IS NULL AND rc.created_at > newest.created_at
      )
  )
  AND NOT l.has_unread_inbound
  AND NOT ${MISSED_CALL_SQL}
  AND NOT EXISTS (SELECT 1 FROM users hu WHERE hu.id = l.assigned_to AND hu.is_active)
)`;

/**
 * Worked: an agent holds the lead now, or has left a trace on it - a note, a
 * callback, a disposition, a call, or an SMS of their own.
 *
 * Picking a lead and putting it back without doing anything leaves no trace -
 * releasing clears `assigned_to` and `assigned_at` - so that lead is not
 * worked. That is deliberate: nothing happened to it.
 *
 * A call back Seri booked (`ai_booked`, A15) is not a trace: no person has
 * been near the lead yet, as with a robot call nobody took (T4).
 *
 * **Since** `since` - a time, as SQL - the traces left from then on, the instant
 * included: worked in this conversation, for a rule about it (B17, decision 4: a
 * new bucket counts as a new lead) - the dialler's, and Admin > Leads' Working
 * (B19). Whoever holds the lead now counts whenever they picked it up: they are
 * working it now. Null: ever.
 */
export function workedSinceSql(since: string | null): string {
  const from = (t: Trace) => (since === null ? '' : ` AND ${t.alias}.created_at >= ${since}`);
  return `(
  ${HELD_SQL}
  ${TRACES.map((t) => `OR EXISTS (SELECT 1 FROM ${t.table} ${t.alias} WHERE ${t.alias}.lead_id = l.id${t.kept ? ` AND ${t.kept}` : ''}${from(t)})`).join('\n  ')}
)`;
}

/**
 * Someone holds the lead now - an active user. A trace of work, and on Admin >
 * Leads what keeps a person held for a second bucket Working, not Needs review,
 * while someone has them (B29).
 */
export const HELD_SQL = `EXISTS (SELECT 1 FROM users wu WHERE wu.id = l.assigned_to AND wu.is_active)`;

/** A kind of trace an agent leaves: its table, alias, and which of its rows count. */
interface Trace {
  table: string;
  alias: string;
  kept: string | null;
}

const TRACES: Trace[] = [
  { table: 'notes', alias: 'wn', kept: null },
  { table: 'callbacks', alias: 'wc', kept: `wc.reason <> 'ai_booked'` },
  { table: 'dispositions', alias: 'wd', kept: null },
  // A call an agent placed or answered. A missed incoming call is the lead's
  // doing, not an agent's work; nor is an automated call nobody took (T4) -
  // answered by the lead, it still had no person on it.
  { table: 'calls', alias: 'wk', kept: `(wk.direction = 'outbound' OR (wk.outcome = 'answered' AND wk.agent_id IS NOT NULL))` },
  { table: 'messages', alias: 'wm', kept: `wm.sent_by IS NOT NULL` },
];

/**
 * Worked in `l`'s newest conversation `c` - `workedSinceSql` from when it began -
 * for a read of every lead: Admin > Leads' Working (B19). A lead with no
 * conversation: worked ever.
 *
 * **Worked ever, when that is the same thing**: a conversation begun no later
 * than its lead's row - every lead's one conversation, written with it by the
 * poller - precedes everything anyone did to the lead, so all of it counts. Read
 * so, each kind of trace is looked through once for every lead. Only a person
 * whose newest conversation began after their row - back for a new bucket - is
 * looked up from when it began. Looked up for every lead, it took Admin > Leads'
 * first page from 92 ms to 140 at 50,000 leads; each trace checked against its
 * lead's conversations, to 103.
 */
export const WORKED_IN_NEWEST_CONVERSATION_SQL = `(CASE
  WHEN c.created_at IS NULL OR c.created_at <= l.created_at THEN ${workedSinceSql(null)}
  ELSE ${workedSinceSql('c.created_at')}
END)`;


/**
 * When a phone call stopped the text questions of a conversation - 2026-10-27,
 * Jeel, from the T25 doc check (STATE-MACHINE.md rule 2d): the lead answered
 * the robot's question - a choice kept, yes, no or the link - or rang our
 * number, answered or not, after the conversation began. Null when neither.
 * The earliest such moment. Derived, never stored: the answer
 * (`call_answers`) and the call (`calls`) are the record.
 *
 * On a call Seri took (Phase 7) the robot asks no question: anything the lead
 * said or pressed to her (`call_ai_turns`, `who = 'lead'`) is answering the
 * call - unless the voicemail message took that call over (T18, A18), when
 * what she heard was a machine's greeting, not the lead.
 *
 * For conversation `c` - its `id`, `lead_id` and `created_at` - an alias or
 * the table's name. **Per conversation** (B16): the robot's answers and Seri's
 * turns count only on the calls placed for it (`calls.conversation_id`, B15),
 * so a late answer on the first bucket's call never stops the second's
 * questions. **A lead ringing us stays the lead's**, from when `c` began: it is
 * the person on the phone, whatever the bucket - and a call to an earlier
 * conversation never stops a later one.
 */
export function phoneTookOverAtSql(c: string): string {
  return `(
    SELECT min(pt.at) FROM (
      SELECT ca.created_at AS at FROM call_answers ca JOIN calls ac ON ac.id = ca.call_id
      WHERE ca.lead_id = ${c}.lead_id AND ac.conversation_id = ${c}.id AND ca.result = 'choice' AND ca.created_at > ${c}.created_at
      UNION ALL
      SELECT ic.created_at FROM calls ic
      WHERE ic.lead_id = ${c}.lead_id AND ic.direction = 'inbound' AND ic.created_at > ${c}.created_at
      UNION ALL
      SELECT st.created_at FROM call_ai_turns st JOIN calls sc ON sc.id = st.call_id
      WHERE sc.conversation_id = ${c}.id AND st.who = 'lead' AND st.created_at > ${c}.created_at
        AND NOT COALESCE(sc.script_result = 'voicemail_left' OR (sc.script_result = 'unanswered' AND sc.answered_by = 'fax'), false)
    ) pt
  )`;
}

/**
 * `phoneTookOverAtSql` for the screens: only when the questions were still
 * running at the time - the conversation (alias `c`) still open, or expired
 * after the call. A conversation that completed, went to review or was
 * stopped got there before any such call: none can get there after one, since
 * the replies that would take it there are no longer read.
 */
export function phoneStoppedQuestionsAtSql(c: string): string {
  const at = phoneTookOverAtSql(c);
  return `(CASE WHEN ${c}.status = 'open' OR (${c}.status = 'expired' AND ${at} < ${c}.expires_at) THEN ${at} END)`;
}
