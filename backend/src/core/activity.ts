/**
 * Everything the activity log records - docs/AUDIT.md.
 *
 * The company keeps data as proof (Jeel, 2026-10-01), so every action a person
 * or the system takes is one row in `activity_log`, written with the action
 * itself. This is the list of actions; a new one is added here first, so the
 * log's vocabulary stays in one place and a typo is a compile error.
 *
 * Named `area.verb`. The verb is past tense: a row says what happened.
 */
export const ACTIVITY_ACTIONS = [
  // A lead being worked.
  'lead.picked_up',
  'lead.released',
  /**
   * An agent typed a lead's name or email - `detail.changed`, each field with
   * what it was and became (E06, PAY-PER-CALL.md "Name and email"): the old
   * value is kept here, where the lead's row no longer has it.
   */
  'lead.details_saved',
  'reply.read',
  'note.added',
  'outcome.set',
  // Callbacks. A reschedule and a reopen overwrite the row; the log keeps both sides.
  'callback.booked',
  // A call back Seri booked, taken by the first agent to pick the lead up (A16).
  'callback.taken',
  'callback.rescheduled',
  'callback.done',
  'callback.reopened',
  // An agent's own text.
  'sms.sent',
  'sms.failed',
  'sms.blocked',
  // Calls. A refused call leaves no `calls` row, so this is its only record;
  // so does an incoming call from a number we hold no lead for.
  'call.started',
  'call.ended',
  'call.refused',
  'call.incoming',
  'call.missed',
  /**
   * A call's outcome put right, in a migration - `detail.from` and `to`, and what
   * else it held (`durationSecWas`): 056 turned calls to us that nobody took,
   * saved as answered, into missed (E12, TWILIO.md "Calls whose end never came").
   */
  'call.outcome_corrected',
  /**
   * A person took a lead's call that rang everyone free - `detail.callId`
   * (T19, AUTO-CALL-TRANSFER.md "A lead calling back"). Once per call: the first to
   * accept; the call is theirs from then.
   */
  'call.taken',
  /**
   * A call to us rung with nobody picking up, handed to Seri (F20, MISSED-CALLS.md)
   * - `detail.callId`, and `rang`, the agent it rang alone, let go of it here so
   * they are free again; null for a ring to everyone free.
   */
  'call.to_seri',
  /**
   * A call to us that named nobody - a hidden number - now names its caller (F24):
   * the number Seri read back and they confirmed - `detail.callId`, `phone`, and
   * `newLead` when it made the lead.
   */
  'call.caller_named',
  /**
   * The grants an event should have written and did not, written late by the
   * worker (F30, PERMISSIONS.md "Caught up") - an arrival, an upload or a 2 the
   * code from before F01 took in during a deploy. One row per event:
   * `detail.arrivalId` or `callId`, `phone`, `source`, `kinds`. The system's doing.
   */
  'permission.caught_up',
  /**
   * A person took an automated call's transfer - `detail.callId`, and
   * `tookOverFrom` when the lead was someone else's (T15a, AUTO-CALLS.md).
   * Written once per call, whoever held the lead before.
   */
  'call.transferred',
  /**
   * A "yes" nobody could take went on hold, waiting for someone on a call -
   * `detail.callId` (T16, AUTO-CALL-TRANSFER.md "The hold line"). The system's doing.
   */
  'call.held',
  /** Twilio's verdict on who picked up a call we placed - a person or a machine. */
  'call.answered_by',
  /** A call's recording is in, and its transcript is in line. */
  'call.recorded',
  'call.transcribed',
  'call.transcript_failed',
  // The do-not-call list. Re-blocking a number overwrites its row.
  'dnc.blocked',
  'dnc.released',
  /**
   * The "Taking calls" switch went on or off - `detail.on`, and `detail.why`:
   * `by_hand`, `sign_in` or `sign_out` (T10, AUTO-CALL-TRANSFER.md "Who is free"), or
   * `missed_transfer` - the server turned it off after a transfer's ring was let
   * run out (T15c) - or `missed_ring` - after a call to us was (F06), each with
   * `detail.callId`.
   */
  'calls.availability_changed',
  /**
   * The worker started placing automated calls after they were off - or for
   * the first time: `detail.since`, the new start, and `previousSince`, the
   * one it replaced (T20 review, AUTO-CALLS.md "When a lead is called"). The
   * system's doing - someone set `AUTO_CALLS=on`.
   */
  'auto_calls.switched_on',
  /**
   * Seri, the AI agent, switched on or off for a bucket - `detail.bucketId`
   * (B35), `from`, what its switch said before, `to`, and `via`: `command` - run
   * on the server, so no actor - or `website`, the superadmin who clicked on
   * Admin > Configuration (2026-11-24). Before B35 there was one switch,
   * `settings.ai_agent`: no `bucketId`, and `from` null when it was never set.
   * No longer written since B58: a bucket's calls switch is hers too
   * (`bucket.switched`, `which: 'calls'`); kept for the rows that carry it.
   * AI-AGENT.md section 7.
   */
  'ai_agent.switched',
  /**
   * A bucket's switch changed - `detail.bucketId`, `which` (`calls`, B34, or
   * `texts`, B26), `from` and `to`, and `via`: `command` - run on the server, so
   * no actor - or `website`, Admin > Configuration (B32), by the superadmin who
   * clicked. Switching calls on overwrites `buckets.calls_since`,
   * so `since` and `previousSince` keep both (AUTO-CALLS.md, "When a lead is
   * called"). Only when it really changed. Since B58 a bucket's calls switch is
   * Seri's too: on, she calls its leads.
   */
  'bucket.switched',
  /**
   * A bucket's two calls switches joined into one - B58, by migration 044, once
   * per bucket: `detail.bucketId`, `callsOn` and `seriOn`, its calls switch and
   * Seri's for it as they were, and `callsOnNow`, on only if both were - nothing
   * off was switched on. Seri's (`buckets.ai_agent_on`) went with it, so this is
   * its last record. The system's doing.
   */
  'bucket.switches_joined',
  /**
   * A bucket's voice changed - the voice Twilio says its calls' own lines in,
   * not Seri's (`buckets.voice`): `detail.bucketId`, `from` and `to`, and `via`:
   * `migration` - 050 moving every bucket on Google's "Kore" to "Leda" (Jeel,
   * 2026-12-16, by ear in C28's walk). The system's doing, so no actor; the only
   * record of the voice it replaced.
   */
  'bucket.voice_changed',
  /**
   * A bucket's EZ Texting group was set - `detail.bucketId`, `which` (`main` or
   * `in_app`), `groupId` and `groupName`, `from` - the `{ id, name }` it
   * replaced, null when it had none - and `via`: `command` (`npm run bucket --
   * group`, run on the server, so no actor) or `found` (the in-app group already
   * on the account under its name). Past rows also carry `environment`: the
   * worker filling antibiotics' main group from `EZT_GROUP`, once, until B55.
   * B21, BUCKETS.md.
   */
  'bucket.group_set',
  /**
   * The app created a bucket's in-app group on the EZ Texting account -
   * `detail.bucketId`, `groupId`, `groupName`, and `from`, the `{ id, name }`
   * of a gone one it replaced, else null. The system's doing (B21; first done by
   * the switch-over, B25).
   */
  'bucket.in_app_group_created',
  /**
   * One of a bucket's groups carries a new name on the account, and the bucket
   * follows it - `detail.bucketId`, `which`, `groupId`, `from` and `to`. Found by
   * the worker's check, by id. The system's doing (B21).
   */
  'bucket.group_renamed',
  /**
   * One of a bucket's groups is gone from the account - its id no longer listed:
   * `detail.bucketId`, `which`, `groupId`, `groupName`. Its intake waits until a
   * group is set again (B24); health says so. The system's doing (B21).
   */
  'bucket.group_missing',
  /**
   * A group recorded gone is listed again - `detail.bucketId`, `which`,
   * `groupId`, `groupName`, `missingSince`. The system's doing (B21).
   */
  'bucket.group_found',
  /**
   * A cycle of a bucket's switch-over (B25, POLLER.md "The switch-over"): people
   * in its main group from before the two-group read moved to its in-app group
   * without a text - `detail.bucketId`, `moved`, `takenIn` (contacts newer than
   * the old checkpoint taken in as on any read), `fromGroupId`, `toGroupId`.
   * Who they were is not kept: most the app never took in. The system's doing;
   * only for a cycle that moved or took in someone.
   */
  'bucket.switch_over_moved',
  /**
   * A bucket's switch-over finished, once - `detail.bucketId`, `checkpoint` (the
   * old poller's last `ezt_poll_checkpoint`, null when there was none - the
   * only record of it once that row goes, B55), `moved` and `takenIn` (its
   * cycles' totals) and `settled` (old arrivals of people no longer in the
   * group, marked moved). With `buckets.switched_over_at`. The system's doing.
   */
  'bucket.switched_over',
  /**
   * Seri took an automated call: the relay's `setup` - `detail.callId` and
   * `knowledgeVersion`, the version of her knowledge files (A10, AI-AGENT.md
   * section 9). The system's doing. Once per call.
   */
  'ai_agent.started',
  /**
   * How Seri's part of a call ended - `detail.callId`, `action` (one of her
   * five, or `fallback`), and for `end_call` its `reason` (A11, AI-AGENT.md
   * section 9). The system's doing. Once per call, with `calls.ai_ended_with`.
   */
  'ai_agent.ended',
  /**
   * The line to our server dropped on a call of Seri's - a restart of the api,
   * or the network - and Twilio opened the relay again: the call was picked
   * back up where it was - `detail.callId`, `attempt` (Twilio's count on this
   * call, null when it gave none), and `ended`: she had already chosen her
   * action, which was then carried out (AI-AGENT.md section 2, "When the line
   * drops"). The system's doing. Up to five per call.
   */
  'ai_agent.reconnected',
  /**
   * A local test script changed a test lead's rows - never on production, where
   * the scripts refuse to run. `detail.what`: `ask_again` (dev-ask-again: the
   * open conversation expired and a new one started, `expired` its ids),
   * `number_moved` (dev-auto-call --again: this lead's number given to a fresh
   * test lead, `phone` the number it had, `now` the one it has, `freshLeadId`),
   * or `conversation_given` (dev-auto-call: a lead with none given one, nothing
   * texted). Run from a laptop, so no actor. Review Q9, 2026-11-23: these wrote
   * with no record, and the number move overwrote the only record of the
   * number a lead had.
   */
  'dev.test_reset',
  // Call lists (Phase 9, CALL-LISTS.md). A list is named in `detail.listId`.
  /**
   * A file uploaded as a list, a draft (C07) - `detail.listId`, `fileName`, how
   * many `rows`, how many `toCall`, and each reason rows were `setAside`.
   */
  'list.uploaded',
  /**
   * A person moved a list (C08) - `detail.listId`, `from` and `to`; a start also
   * how many rows it `setAside`, waiting in another list since the upload.
   */
  'list.started',
  'list.paused',
  'list.resumed',
  'list.cancelled',
  /**
   * A list calling or paused with nobody left to call - every customer set aside
   * or with a result - became done by itself (C11): `detail.listId`, `from`. The
   * system's doing.
   */
  'list.done',
  /** A list customer pressed a key on their call - `detail.callId`, `key` (C15). The customer's doing; no actor. */
  'list_call.pressed',
  'list_customer.form_sent',
  'list_customer.form_failed',
  /**
   * A list customer's form submitted through their link (C18) - `detail.listId`,
   * `detailsId`, `contactBy`, and the `status` and `result` each `from` and `to`.
   * The customer's own doing; no actor.
   */
  'list_customer.form_filled',
  /**
   * A submission through a list customer's link refused (C18) - `detail.listId`
   * and `why`: `expired`, the link past its month; `too_many`, its 20 taken.
   * Nothing saved, so a late answer leaves its trace. No actor.
   */
  'list_customer.form_refused',
  /**
   * A list call's end turned into its customer's try (C10), once a call -
   * `detail.callId`, `tries`, `notPlaced`, `result` and `nextTryAt` after it,
   * naming the list customer. The system's doing.
   */
  'list_customer.settled',
  /**
   * A waiting list customer no longer called (C10): `detail.listId` and `why` -
   * `dnc`, the number on the DNC list (`stopped_dnc`); `lead`, the number now a
   * lead's (`stopped_lead`); or `tries`, the tries setting used up (`not_reached`).
   */
  'list_customer.stopped',
  /**
   * A note on a list customer's page (C22) - `detail.noteId`, `listId`; the note
   * is its own row, add-only, so the record points at it. Who wrote it is the actor.
   */
  'list_customer.note_added',
  /**
   * A rep set a list customer's status (C24) - `detail.listId`, `from` and `to`,
   * and who set the one replaced, `fromWho` (`rep` or `form`) and `fromBy`; a
   * Remove's block, `blocked`, is the same transaction's `dnc.blocked`.
   */
  'list_customer.status_set',
  /** A rep confirmed a list customer's newest email (C24) - `detail.listId`, the `email`, and the confirmation it replaced. */
  'list_customer.email_checked',
  /** A rep saved a version of a list customer's details (C24) - `detail.listId`, `detailsId`, and each field `changed`, `from` and `to`. */
  'list_customer.details_saved',
  /**
   * A list's lines changed - `detail.listId`, and each that changed, `from` and
   * `to`, under `lines` (C09). Words that are overwritten, so the record keeps
   * both. Rows before 2026-12-16 may hold `callerName` too: the caller's name
   * was typed then, and is Seri's on every list since.
   */
  'list.lines_changed',
  /** A list's results file downloaded (C25) - `detail.listId` and how many `rows`. Phone numbers left the app in it. */
  'list.downloaded',
  // Sign-in.
  'auth.signed_in',
  'auth.sign_in_failed',
  'auth.signed_out',
  'auth.password_changed',
  // Agent accounts, changed by a superadmin.
  'user.created',
  'user.updated',
  'user.password_reset',
] as const;

export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

/**
 * Who changed a switch: the server command, run by no user of the app, or a
 * superadmin on the website - the actor. A bucket's texts (`switchTexts`) and
 * calls (`switchCalls`); Seri's own until B58.
 */
export type SwitchedBy = { via: 'command' } | { via: 'website'; userId: number };

export interface ActivityEntry {
  action: ActivityAction;
  /** Who did it. Null when the system did - the poller, a webhook, Twilio. */
  actorId: number | null;
  leadId?: number | null;
  /** The list customer it was done to (`activity_log.list_customer_id`, C04) - a list customer is never a lead. */
  listCustomerId?: number | null;
  /** The user it was done to, when that is not the actor. */
  subjectUserId?: number | null;
  /** What would otherwise be lost. Never a password, a token or a message body. */
  detail?: Record<string, unknown>;
}
