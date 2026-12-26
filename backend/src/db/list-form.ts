/**
 * The form's server side - C18, docs/CALL-LISTS.md, "The form". A list customer
 * who pressed 2 was texted their own link (C17); whoever holds it opens the form
 * with no sign-in, so only the link's code says whose it is.
 *
 * What the form shows is kept to what the holder of the link may see - an old
 * customer's number may be someone else's now ("Why no name, and the email
 * hidden"): never the first name; an email or an address in full only when it
 * was sent through this same link; the phone we called, which rang the phone that
 * holds the link; and the email we hold only partly hidden (`maskEmail`).
 *
 * A submission is one transaction, the customer locked first: the details kept
 * as a new version, the status set by the form - unless a rep set Remove, which
 * stands - Form sent become Form filled, and the submission recorded, with no
 * person as the actor. A late or a 21st answer is refused and recorded, naming
 * the customer (`AUDIT.md`).
 */

import type { PoolClient } from 'pg';
import { FORM_MAX_SUBMISSIONS, maskEmail, type ContactBy, type FormAnswers } from '../core/list-form';
import { recordActivity } from './activity';
import { inTransaction } from './list-dial';
import { pool } from './pool';
import { finishListCustomerCallbacks } from './callbacks';

/** What the form shows: the answers last sent through this link, else the phone we called. */
export interface FormShown {
  phone: string | null;
  email: string | null;
  street: string | null;
  apt: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  contactBy: ContactBy | null;
}

/** A link's form: no such code, past its month, or open - with what it shows. */
export type FormView =
  | { kind: 'unknown' }
  | { kind: 'expired' }
  | {
      kind: 'open';
      expiresAt: Date;
      /** It took `FORM_MAX_SUBMISSIONS` already: the page says it can take no more. */
      full: boolean;
      /** The email we hold, partly hidden - the newest version's that holds one, else the file's. */
      emailHint: string | null;
      /** The list's bucket's knowledge pack, whose brand the page shows (C19); none before its pack is written. */
      knowledgeKey: string | null;
      shown: FormShown;
    };

/** Whose form a link opens, and what it shows - see the module's comment. Reads only. */
export async function formFor(code: string): Promise<FormView> {
  const { rows } = await pool.query<{
    expired: boolean;
    expires_at: Date;
    knowledge_key: string | null;
    phone: string | null;
    held_email: string | null;
    submissions: number;
    sent: boolean;
    f_phone: string | null;
    f_email: string | null;
    street: string | null;
    apt: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    contact_by: ContactBy | null;
  }>(
    `SELECT lc.form_expires_at <= now() AS expired, lc.form_expires_at AS expires_at, b.knowledge_key, lc.phone,
            COALESCE(
              (SELECT d.email FROM list_customer_details d
               WHERE d.list_customer_id = lc.id AND d.email IS NOT NULL
               ORDER BY d.created_at DESC, d.id DESC LIMIT 1),
              lc.email) AS held_email,
            (SELECT count(*)::int FROM list_customer_details d WHERE d.list_customer_id = lc.id AND d.source = 'form') AS submissions,
            f.id IS NOT NULL AS sent,
            f.phone AS f_phone, f.email AS f_email, f.street, f.apt, f.city, f.state, f.zip, f.contact_by
     FROM list_customers lc
     JOIN call_lists cl ON cl.id = lc.list_id
     JOIN buckets b ON b.id = cl.bucket_id
     LEFT JOIN LATERAL (
       SELECT d.id, d.phone, d.email, d.street, d.apt, d.city, d.state, d.zip, d.contact_by
       FROM list_customer_details d
       WHERE d.list_customer_id = lc.id AND d.source = 'form'
       ORDER BY d.created_at DESC, d.id DESC
       LIMIT 1
     ) f ON true
     WHERE lc.form_code = $1`,
    [code]
  );
  const row = rows[0];
  if (!row) return { kind: 'unknown' };
  if (row.expired) return { kind: 'expired' };
  const shown: FormShown = row.sent
    ? {
        phone: row.f_phone,
        email: row.f_email,
        street: row.street,
        apt: row.apt,
        city: row.city,
        state: row.state,
        zip: row.zip,
        contactBy: row.contact_by,
      }
    : { phone: row.phone, email: null, street: null, apt: null, city: null, state: null, zip: null, contactBy: null };
  return {
    kind: 'open',
    expiresAt: row.expires_at,
    full: row.submissions >= FORM_MAX_SUBMISSIONS,
    emailHint: maskEmail(row.held_email),
    knowledgeKey: row.knowledge_key,
    shown,
  };
}

/** What became of a submission. Refused ones save nothing; `expired` and `too_many` are recorded. */
export type FormSaved =
  | { kind: 'unknown' }
  | { kind: 'expired' | 'too_many'; listCustomerId: number }
  | { kind: 'saved'; listCustomerId: number; detailsId: number };

/**
 * Saves a checked submission (`checkFormAnswers`) through the link `code` - see the
 * module's comment. The customer is locked by its code before anything is read, so
 * two submissions at once are counted one after the other, and the 21st is refused
 * whichever comes last.
 */
export async function saveFormAnswers(code: string, answers: FormAnswers): Promise<FormSaved> {
  return inTransaction(async (q: PoolClient) => {
    const locked = await q.query<{ id: number }>(`SELECT id FROM list_customers WHERE form_code = $1 FOR UPDATE`, [code]);
    const id = locked.rows[0]?.id;
    if (id === undefined) return { kind: 'unknown' };
    // Read after the lock, in a statement of its own: one that waited for the lock
    // would read the details from its old snapshot, missing the submission it waited on.
    const { rows } = await q.query<{ list_id: number; expired: boolean; submissions: number; status: string | null; result: string | null }>(
      `SELECT lc.list_id, lc.form_expires_at <= now() AS expired, lc.status, lc.result,
              (SELECT count(*)::int FROM list_customer_details d WHERE d.list_customer_id = lc.id AND d.source = 'form') AS submissions
       FROM list_customers lc WHERE lc.id = $1`,
      [id]
    );
    const customer = rows[0];
    const refuse = async (why: 'expired' | 'too_many'): Promise<FormSaved> => {
      await recordActivity(q, {
        action: 'list_customer.form_refused',
        actorId: null,
        listCustomerId: id,
        detail: { listId: customer.list_id, why },
      });
      return { kind: why, listCustomerId: id };
    };
    if (customer.expired) return refuse('expired');
    if (customer.submissions >= FORM_MAX_SUBMISSIONS) return refuse('too_many');

    const detailsId = (
      await q.query<{ id: number }>(
        `INSERT INTO list_customer_details (list_customer_id, source, phone, email, street, apt, city, state, zip, contact_by)
         VALUES ($1, 'form', $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [id, answers.phone, answers.email, answers.street, answers.apt, answers.city, answers.state, answers.zip, answers.contactBy]
      )
    ).rows[0].id;
    // Remove from list is a rep's, on a call, and has put the number on the DNC
    // list: the form never undoes it (CALL-LISTS.md, "The form").
    const statusTo = customer.status === 'remove' ? 'remove' : answers.contactBy;
    const resultTo = customer.result === 'form_sent' ? 'form_filled' : customer.result;
    await q.query(
      `UPDATE list_customers
       SET status = $2, status_from = CASE WHEN $3 THEN status_from ELSE 'form' END,
           status_by = CASE WHEN $3 THEN status_by END, status_at = CASE WHEN $3 THEN status_at ELSE now() END,
           result = $4
       WHERE id = $1`,
      [id, statusTo, customer.status === 'remove', resultTo]
    );
    await recordActivity(q, {
      action: 'list_customer.form_filled',
      actorId: null,
      listCustomerId: id,
      detail: {
        listId: customer.list_id,
        detailsId,
        contactBy: answers.contactBy,
        status: { from: customer.status, to: statusTo },
        result: { from: customer.result, to: resultTo },
      },
    });
    // They gave their answer: their callback is done (F08).
    await finishListCustomerCallbacks(q, id, null, 'form_filled');
    return { kind: 'saved', listCustomerId: id, detailsId };
  });
}
