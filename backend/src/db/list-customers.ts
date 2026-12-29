/**
 * One list customer, as their page shows them - C22, docs/CALL-LISTS.md, "The
 * customer's page" - and the notes taken there. The tables are SCHEMA.md's
 * `list_customers`, `list_customer_details`, `list_customer_notes`, `list_texts`.
 *
 * A form's code never leaves here: the text's words come back with the code in
 * their link as `••••`, so no one signed in can open the customer's form.
 */
import type { CustomerStatus, ListState, SetAsideReason } from '../core/call-lists';
import { DETAILS_FIELDS, type ContactBy, type DetailsField, type RepDetails } from '../core/list-form';
import type { ListResult } from '../core/list-tries';
import { activityInsertWithCustomerSql, recordActivity } from './activity';
import { blockNumber, DNC_REASONS, isBlockedNow } from './dnc';
import { pool } from './pool';
import { inTransaction, LIST_DUE_PARTS } from './list-dial';
import type { PoolClient } from 'pg';
import { finishListCustomerCallbacks } from './callbacks';
import { SERI_COLUMNS, SERI_JOINS, seriPart, type SeriPart } from './seri-part';
import { customerEmail, type Heard } from '../core/heard-details';

/** What stands in a form text's link for its code. */
export const HIDDEN_CODE = '••••';

/** The form's link: sent and waiting, filled in at least once, or past its month unfilled. */
export type FormLinkState = 'sent' | 'filled' | 'expired';

export interface ListCustomerPage {
  customer: {
    id: number;
    /** Its line in the file. */
    row: number;
    customerId: string | null;
    firstName: string | null;
    /** The file's email, never overwritten. */
    email: string | null;
    /** As read, E.164; none for a bad number - `phoneGiven` is what the file said. */
    phone: string | null;
    phoneGiven: string | null;
    product: string | null;
    setAside: SetAsideReason | null;
    tries: number;
    nextTryAt: string | null;
    result: ListResult | null;
    status: CustomerStatus | null;
    /** Who set the status: a rep, or the customer on the form. */
    statusFrom: 'rep' | 'form' | null;
    /** The rep's name, when a rep set it. */
    statusBy: string | null;
    statusAt: string | null;
    /** The email a rep confirmed, by whom and when (C24). */
    emailChecked: { email: string; by: string; at: string } | null;
    /** Their phone on the DNC list now: the page's Call button is off (E11). */
    blocked: boolean;
  };
  list: { id: number; name: string; state: ListState; bucket: { key: string; name: string } };
  /** None until the customer pressed 2. */
  form: { state: FormLinkState; expiresAt: string } | null;
  /** The form's texts, oldest first - the code in each link hidden. */
  texts: { id: number; at: string; state: 'sending' | 'sent' | 'failed' | 'blocked'; body: string }[];
  /** Every call placed to them - the robot's, a rep's (E11) - and every call back of theirs (E09), oldest first - one Twilio never placed is no try, and not here. */
  calls: {
    id: number;
    /** `automated` - the robot's; `inbound` - they rang us (E09); `outbound` - a rep called them from their page (E11). */
    direction: 'automated' | 'inbound' | 'outbound';
    at: string;
    outcome: string | null;
    durationSec: number | null;
    scriptResult: string | null;
    keyPressed: '1' | '2' | null;
    answeredBy: string | null;
    /** The rep who took a 1 or their call back, or who called them. */
    agent: string | null;
    /** The rep's side and the customer's, when the call was recorded. */
    transcript: { status: string; lines: unknown[] } | null;
    /** Seri's part, on a call she was on - her own, or a call to us (F17): what was said, her comeback, what she heard. */
    seri: SeriPart | null;
  }[];
  /** Every version of their details, newest first. */
  details: {
    id: number;
    at: string;
    /** The form, a rep, or Seri on a call to us (F15). */
    source: 'form' | 'rep' | 'seri';
    /** The rep who saved them; none for the form or Seri. */
    by: string | null;
    phone: string | null;
    email: string | null;
    street: string | null;
    apt: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    contactBy: ContactBy | null;
  }[];
  /** Newest first. */
  notes: ListCustomerNote[];
  /** Every record naming them, oldest first. */
  history: { id: number; at: string; action: string; actor: string | null; detail: Record<string, unknown> }[];
}

export interface ListCustomerNote {
  id: number;
  at: string;
  author: string;
  body: string;
}

const iso = (v: Date | null): string | null => (v ? new Date(v).toISOString() : null);

/**
 * A list customer's page - null for no such customer. One read per part, each by
 * the customer's own index; the text's code is hidden in the statement, so it
 * never reaches the route.
 */
export async function listCustomerPage(id: number): Promise<ListCustomerPage | null> {
  const { rows: found } = await pool.query(
    `SELECT lc.id, lc.row_number, lc.customer_id, lc.first_name, lc.email, lc.phone, lc.phone_given, lc.product,
            lc.set_aside, lc.tries, lc.next_try_at, lc.result, lc.status, lc.status_from, lc.status_at,
            su.name AS status_by, lc.email_checked, eu.name AS email_checked_by, lc.email_checked_at,
            lc.form_expires_at,
            EXISTS (SELECT 1 FROM list_customer_details d WHERE d.list_customer_id = lc.id AND d.source = 'form') AS form_filled,
            lc.form_expires_at <= now() AS form_expired,
            ${LIST_DUE_PARTS.blocked} AS blocked,
            l.id AS list_id, l.name AS list_name, l.state AS list_state, b.key AS bucket_key, b.name AS bucket_name
     FROM list_customers lc
     JOIN call_lists l ON l.id = lc.list_id
     JOIN buckets b ON b.id = l.bucket_id
     LEFT JOIN users su ON su.id = lc.status_by
     LEFT JOIN users eu ON eu.id = lc.email_checked_by
     WHERE lc.id = $1`,
    [id]
  );
  const c = found[0];
  if (!c) return null;

  const [texts, calls, details, notes, history] = await Promise.all([
    pool.query(
      `SELECT t.id, t.created_at, t.state,
              CASE WHEN lc.form_code IS NULL THEN t.body ELSE replace(t.body, lc.form_code, $2) END AS body
       FROM list_texts t JOIN list_customers lc ON lc.id = t.list_customer_id
       WHERE t.list_customer_id = $1
       ORDER BY t.created_at, t.id`,
      [id, HIDDEN_CODE]
    ),
    pool.query(
      `SELECT c.id, c.direction, COALESCE(c.started_at, c.created_at) AS at, c.outcome, c.duration_sec, c.script_result,
              c.key_pressed, c.answered_by, u.name AS agent, t.status AS transcript_status, t.sentences AS transcript_lines,
              ${SERI_COLUMNS}
       FROM calls c
       LEFT JOIN users u ON u.id = c.agent_id
       LEFT JOIN LATERAL (
         SELECT ct.status, ct.sentences FROM call_transcripts ct WHERE ct.call_id = c.id ORDER BY ct.id DESC LIMIT 1
       ) t ON true${SERI_JOINS}
       WHERE c.list_customer_id = $1 AND c.script_result IS DISTINCT FROM 'not_placed'
       ORDER BY COALESCE(c.started_at, c.created_at), c.id`,
      [id]
    ),
    pool.query(
      `SELECT d.id, d.created_at, d.source, u.name AS by, d.phone, d.email, d.street, d.apt, d.city, d.state, d.zip, d.contact_by
       FROM list_customer_details d LEFT JOIN users u ON u.id = d.user_id
       WHERE d.list_customer_id = $1
       ORDER BY d.created_at DESC, d.id DESC`,
      [id]
    ),
    pool.query(
      `SELECT n.id, n.created_at, u.name AS author, n.body
       FROM list_customer_notes n JOIN users u ON u.id = n.author_id
       WHERE n.list_customer_id = $1
       ORDER BY n.created_at DESC, n.id DESC`,
      [id]
    ),
    pool.query(
      `SELECT a.id, a.at, a.action, u.name AS actor, a.detail
       FROM activity_log a LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.list_customer_id = $1
       ORDER BY a.at, a.id`,
      [id]
    ),
  ]);

  return {
    customer: {
      id: c.id,
      row: c.row_number,
      customerId: c.customer_id,
      firstName: c.first_name,
      email: c.email,
      phone: c.phone,
      phoneGiven: c.phone_given,
      product: c.product,
      setAside: c.set_aside,
      tries: c.tries,
      nextTryAt: iso(c.next_try_at),
      result: c.result,
      status: c.status,
      statusFrom: c.status_from,
      statusBy: c.status_by,
      statusAt: iso(c.status_at),
      emailChecked: c.email_checked ? { email: c.email_checked, by: c.email_checked_by, at: iso(c.email_checked_at)! } : null,
      blocked: c.blocked,
    },
    list: { id: c.list_id, name: c.list_name, state: c.list_state, bucket: { key: c.bucket_key, name: c.bucket_name } },
    form: c.form_expires_at
      ? { state: c.form_filled ? 'filled' : c.form_expired ? 'expired' : 'sent', expiresAt: iso(c.form_expires_at)! }
      : null,
    texts: texts.rows.map((t) => ({ id: t.id, at: iso(t.created_at)!, state: t.state, body: t.body })),
    calls: calls.rows.map((r) => ({
      id: r.id,
      direction: r.direction,
      at: iso(r.at)!,
      outcome: r.outcome,
      durationSec: r.duration_sec,
      scriptResult: r.script_result,
      keyPressed: r.key_pressed,
      answeredBy: r.answered_by,
      agent: r.agent,
      transcript: r.transcript_status ? { status: r.transcript_status, lines: r.transcript_lines ?? [] } : null,
      seri: r.seri ? seriPart(r) : null,
    })),
    details: details.rows.map((d) => ({
      id: d.id,
      at: iso(d.created_at)!,
      source: d.source,
      by: d.by,
      phone: d.phone,
      email: d.email,
      street: d.street,
      apt: d.apt,
      city: d.city,
      state: d.state,
      zip: d.zip,
      contactBy: d.contact_by,
    })),
    notes: notes.rows.map((n) => ({ id: n.id, at: iso(n.created_at)!, author: n.author, body: n.body })),
    history: history.rows.map((a) => ({ id: Number(a.id), at: iso(a.at)!, action: a.action, actor: a.actor, detail: a.detail ?? {} })),
  };
}

/**
 * A note on a list customer, by someone signed in - and
 * `list_customer.note_added`, naming the customer and the note, in the same
 * statement (AUDIT.md): either both are kept or neither. The record points at
 * the note rather than copying it, as a lead's does. Null for no such customer.
 */
export async function addListCustomerNote(listCustomerId: number, authorId: number, body: string): Promise<ListCustomerNote | null> {
  const { rows } = await pool.query(
    `WITH added AS (
       INSERT INTO list_customer_notes (list_customer_id, author_id, body)
       SELECT id, $2, $3 FROM list_customers WHERE id = $1
       RETURNING id, list_customer_id, created_at
     ),
     logged AS (
       ${activityInsertWithCustomerSql}
       SELECT $2, 'list_customer.note_added', NULL, NULL,
              jsonb_build_object('noteId', a.id, 'listId', lc.list_id), a.list_customer_id
       FROM added a JOIN list_customers lc ON lc.id = a.list_customer_id
     )
     SELECT a.id, a.created_at, u.name AS author FROM added a JOIN users u ON u.id = $2`,
    [listCustomerId, authorId, body]
  );
  const n = rows[0];
  return n ? { id: n.id, at: iso(n.created_at)!, author: n.author, body } : null;
}

/**
 * Locks a list customer's row for the caller's transaction and reads it - the
 * lock first, the read in a second statement, so the read sees whatever the
 * holder of the lock wrote (C12's lesson). Null for no such customer.
 */
async function lockCustomer(
  q: PoolClient,
  id: number
): Promise<{ listId: number; phone: string | null; status: CustomerStatus | null; statusFrom: 'rep' | 'form' | null; statusBy: number | null; emailChecked: string | null; emailCheckedBy: number | null; emailCheckedAt: Date | null; fileEmail: string | null } | null> {
  const locked = await q.query(`SELECT id FROM list_customers WHERE id = $1 FOR UPDATE`, [id]);
  if (locked.rows.length === 0) return null;
  const { rows } = await q.query(
    `SELECT list_id, phone, status, status_from, status_by, email_checked, email_checked_by, email_checked_at, email
     FROM list_customers WHERE id = $1`,
    [id]
  );
  const r = rows[0];
  return {
    listId: r.list_id,
    phone: r.phone,
    status: r.status,
    statusFrom: r.status_from,
    statusBy: r.status_by,
    emailChecked: r.email_checked,
    emailCheckedBy: r.email_checked_by,
    emailCheckedAt: r.email_checked_at,
    fileEmail: r.email,
  };
}

/**
 * A rep sets a list customer's status - SMS, Email or Remove from list (C24,
 * `CALL-LISTS.md`, "The customer's page"). One transaction, the row locked: the
 * status, from a rep, by whom and when; `list_customer.status_set` with what it
 * replaced and who or what set that. Remove puts the number on the DNC list in
 * the same transaction (`list_removed`, naming the customer) - unless it is on it
 * already, which keeps its own reason - so nothing in the app calls or texts it
 * again; a customer with no number has nothing to block. Setting the status a rep
 * already set changes and records nothing. Changing it later never takes a number
 * off the list. Null for no such customer.
 */
export async function setListStatus(id: number, status: CustomerStatus, by: number): Promise<{ changed: boolean; blocked: boolean } | null> {
  return inTransaction(async (q) => {
    const c = await lockCustomer(q, id);
    if (!c) return null;
    if (c.status === status && c.statusFrom === 'rep') return { changed: false, blocked: false };

    await q.query(`UPDATE list_customers SET status = $2, status_from = 'rep', status_by = $3, status_at = now() WHERE id = $1`, [id, status, by]);
    let blocked = false;
    if (status === 'remove' && c.phone !== null && !(await isBlockedNow(q, c.phone))) {
      await blockNumber(q, c.phone, DNC_REASONS.listRemoved, by, id);
      blocked = true;
    }
    await recordActivity(q, {
      action: 'list_customer.status_set',
      actorId: by,
      listCustomerId: id,
      detail: {
        listId: c.listId,
        from: c.status,
        ...(c.statusFrom ? { fromWho: c.statusFrom } : {}),
        ...(c.statusBy !== null ? { fromBy: c.statusBy } : {}),
        to: status,
        ...(status === 'remove' ? { blocked } : {}),
      },
    });
    // Someone has their answer: their callback is done (F08).
    await finishListCustomerCallbacks(q, id, by, 'status_set');
    return { changed: true, blocked };
  });
}

/**
 * The newest email the list customer `customer` (an SQL expression for its id) has
 * given in a version of their details - null when none has one; the file's is the
 * caller's to fall back on. Shared with Seri's call (`startAiCall`, F09).
 */
export function newestGivenEmailSql(customer: string): string {
  return `(SELECT d.email FROM list_customer_details d
           WHERE d.list_customer_id = ${customer} AND d.email IS NOT NULL ORDER BY d.created_at DESC, d.id DESC LIMIT 1)`;
}

/** The newest email a list customer has given: their newest version with one, else the file's. */
const NEWEST_EMAIL_SQL = `SELECT ${newestGivenEmailSql('$1')} AS email`;

/**
 * A rep confirms a list customer's newest email (C24): `email_checked` names the
 * email confirmed, with who and when, so a newer one shows as not confirmed;
 * `list_customer.email_checked` keeps the confirmation it replaced. The file's
 * email is never written. `no_email` when there is none to confirm; the same
 * email confirmed again changes and records nothing. Null for no such customer.
 */
export async function confirmEmail(id: number, by: number): Promise<{ email: string; changed: boolean } | { refused: 'no_email' } | null> {
  return inTransaction(async (q) => {
    const c = await lockCustomer(q, id);
    if (!c) return null;
    const newest: string | null = (await q.query(NEWEST_EMAIL_SQL, [id])).rows[0]?.email ?? c.fileEmail;
    if (!newest) return { refused: 'no_email' as const };
    if (c.emailChecked === newest) return { email: newest, changed: false };

    await q.query(`UPDATE list_customers SET email_checked = $2, email_checked_by = $3, email_checked_at = now() WHERE id = $1`, [id, newest, by]);
    await recordActivity(q, {
      action: 'list_customer.email_checked',
      actorId: by,
      listCustomerId: id,
      detail: {
        listId: c.listId,
        email: newest,
        ...(c.emailChecked
          ? { previous: { email: c.emailChecked, by: c.emailCheckedBy, at: c.emailCheckedAt ? new Date(c.emailCheckedAt).toISOString() : null } }
          : {}),
      },
    });
    return { email: newest, changed: true };
  });
}

/**
 * A rep saves a version of a list customer's details (C24) - checked already
 * (`checkRepDetails`). Every version is kept: a new row, `source` `rep`, beside
 * the form's; `list_customer.details_saved` names it and each field that differs
 * from the newest version before - from the file's phone and email when there is
 * none yet. Nothing different, nothing written or recorded. Null for no such
 * customer.
 */
export async function saveDetails(
  id: number,
  details: RepDetails,
  by: number
): Promise<{ detailsId: number | null; changed: DetailsField[] } | null> {
  return inTransaction(async (q) => {
    const c = await lockCustomer(q, id);
    if (!c) return null;
    const { rows } = await q.query(
      `SELECT phone, email, street, apt, city, state, zip FROM list_customer_details
       WHERE list_customer_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [id]
    );
    const before: RepDetails = rows[0] ?? { phone: null, email: null, street: null, apt: null, city: null, state: null, zip: null };
    const changed = DETAILS_FIELDS.filter((field) => before[field] !== details[field]);
    // With no version yet, a rep confirming the file's own phone and email is
    // still a version: the first one a person has checked.
    if (changed.length === 0 && rows.length > 0) return { detailsId: null, changed: [] };

    const detailsId: number = (
      await q.query(
        `INSERT INTO list_customer_details (list_customer_id, source, user_id, phone, email, street, apt, city, state, zip)
         VALUES ($1, 'rep', $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [id, by, details.phone, details.email, details.street, details.apt, details.city, details.state, details.zip]
      )
    ).rows[0].id;
    await recordActivity(q, {
      action: 'list_customer.details_saved',
      actorId: by,
      listCustomerId: id,
      detail: {
        listId: c.listId,
        detailsId,
        changed: Object.fromEntries(changed.map((field) => [field, { from: before[field], to: details[field] }])),
      },
    });
    return { detailsId, changed };
  });
}

/**
 * A list customer's email Seri heard on the call `callId`, as a new version of their
 * details - F15, CALL-LISTS.md, "The customer's page" - in the caller's transaction,
 * the one that kept the detail (`saveHeard`). The customer locked; the email is
 * `customerEmail`'s - read back and confirmed, theirs, and not the newest they have
 * given (else the file's). The new version: `source` `seri`, naming the call, no
 * user; its other fields copied from their newest version - the file's phone when
 * there is none. `list_customer.details_saved`, by nobody, `by: 'seri'`, the email
 * from and to. A name stays in what she heard: the file is kept as uploaded. The new
 * version's id, or null when nothing was written.
 */
export async function saveHeardEmail(
  q: PoolClient,
  id: number,
  callId: number,
  heard: Heard,
  heardFirst: string | null
): Promise<number | null> {
  const c = await lockCustomer(q, id);
  if (!c) return null;
  const firstName: string | null = (await q.query(`SELECT first_name FROM list_customers WHERE id = $1`, [id])).rows[0].first_name;
  const newestEmail: string | null = (await q.query(NEWEST_EMAIL_SQL, [id])).rows[0]?.email ?? c.fileEmail;
  const email = customerEmail(heard, { firstName, newestEmail }, heardFirst);
  if (email === null) return null;

  const { rows } = await q.query(
    `SELECT phone, street, apt, city, state, zip FROM list_customer_details
     WHERE list_customer_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
    [id]
  );
  const kept = rows[0] ?? { phone: c.phone, street: null, apt: null, city: null, state: null, zip: null };
  const detailsId: number = (
    await q.query(
      `INSERT INTO list_customer_details (list_customer_id, source, call_id, phone, email, street, apt, city, state, zip)
       VALUES ($1, 'seri', $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [id, callId, kept.phone, email, kept.street, kept.apt, kept.city, kept.state, kept.zip]
    )
  ).rows[0].id;
  await recordActivity(q, {
    action: 'list_customer.details_saved',
    actorId: null,
    listCustomerId: id,
    detail: { listId: c.listId, detailsId, by: 'seri', callId, changed: { email: { from: newestEmail, to: email } } },
  });
  return detailsId;
}
