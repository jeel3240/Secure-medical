/**
 * A list customer's form link - C17, docs/CALL-LISTS.md, "The form". Pure but for
 * the random bytes a new code is made of: no database, no network.
 *
 * A customer who presses 2 is texted their own link: the form's address, `/f/`,
 * and a code of 16 random bytes as base64url - 22 characters nobody can guess. The
 * code is stored on the customer (`list_customers.form_code`) with the moment the
 * link stops working, `FORM_LINK_LIFETIME` after the text.
 */

import { randomBytes } from 'node:crypto';
import { FORM_CODE_LENGTH } from './list-lines';

/** How long a link works after its text: a month (Jeel, 2026-12-14). A Postgres interval. */
export const FORM_LINK_LIFETIME = '1 month';

/** The path a form link opens, before its code. */
export const FORM_PATH = '/f/';

/** A new code: 16 random bytes as base64url - `FORM_CODE_LENGTH` characters. */
export function newFormCode(): string {
  return randomBytes(16).toString('base64url');
}

const FORM_CODE_SHAPE = new RegExp(`^[A-Za-z0-9_-]{${FORM_CODE_LENGTH}}$`);

/** Whether `s` has a code's shape - what the form's page and route check before any read (C18). */
export function isFormCode(s: unknown): s is string {
  return typeof s === 'string' && FORM_CODE_SHAPE.test(s);
}

/** The link a customer is texted: the form's address, no trailing slash, `/f/`, the code. */
export function formLink(baseUrl: string, code: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${FORM_PATH}${code}`;
}
