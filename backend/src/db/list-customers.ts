/**
 * One list customer, as their page shows them - C22, docs/CALL-LISTS.md, "The
 * customer's page" - and the notes taken there. The tables are SCHEMA.md's
 * `list_customers`, `list_customer_details`, `list_customer_notes`, `list_texts`.
 *
 * A form's code never leaves here: the text's words come back with the code in
 * their link as `••••`, so no one signed in can open the customer's form.
 */
import type { CustomerStatus, ListState, SetAsideReason } from '../core/call-lists';
import type { ContactBy } from '../core/list-form';
import type { ListResult } from '../core/list-tries';
import { activityInsertWithCustomerSql } from './activity';
import { pool } from './pool';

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
  };
  list: { id: number; name: string; state: ListState; bucket: { key: string; name: string } };
  /** None until the customer pressed 2. */
  form: { state: FormLinkState; expiresAt: string } | null;
  /** The form's texts, oldest first - the code in each link hidden. */
  texts: { id: number; at: string; state: 'sending' | 'sent' | 'failed' | 'blocked'; body: string }[];
  /** Every call placed to them, oldest first - one Twilio never placed is no try, and not here. */
  calls: {
    id: number;
    at: string;
    outcome: string | null;
    durationSec: number | null;
    scriptResult: string | null;
    keyPressed: '1' | '2' | null;
    answeredBy: string | null;
    /** The rep who took a 1. */
    agent: string | null;
    /** The rep's side and the customer's, when the call was recorded. */
    transcript: { status: string; lines: unknown[] } | null;
  }[];
  /** Every version of their details, newest first. */
  details: {
    id: number;
    at: string;
    source: 'form' | 'rep';
    /** The rep who saved them; none for the form. */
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
      `SELECT c.id, COALESCE(c.started_at, c.created_at) AS at, c.outcome, c.duration_sec, c.script_result,
              c.key_pressed, c.answered_by, u.name AS agent, t.status AS transcript_status, t.sentences AS transcript_lines
       FROM calls c
       LEFT JOIN users u ON u.id = c.agent_id
       LEFT JOIN LATERAL (
         SELECT ct.status, ct.sentences FROM call_transcripts ct WHERE ct.call_id = c.id ORDER BY ct.id DESC LIMIT 1
       ) t ON true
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
    },
    list: { id: c.list_id, name: c.list_name, state: c.list_state, bucket: { key: c.bucket_key, name: c.bucket_name } },
    form: c.form_expires_at
      ? { state: c.form_filled ? 'filled' : c.form_expired ? 'expired' : 'sent', expiresAt: iso(c.form_expires_at)! }
      : null,
    texts: texts.rows.map((t) => ({ id: t.id, at: iso(t.created_at)!, state: t.state, body: t.body })),
    calls: calls.rows.map((r) => ({
      id: r.id,
      at: iso(r.at)!,
      outcome: r.outcome,
      durationSec: r.duration_sec,
      scriptResult: r.script_result,
      keyPressed: r.key_pressed,
      answeredBy: r.answered_by,
      agent: r.agent,
      transcript: r.transcript_status ? { status: r.transcript_status, lines: r.transcript_lines ?? [] } : null,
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
