/**
 * Seri's part of a call, for the pages that show calls - a lead's timeline and
 * workspace (A19, docs/TIMELINE.md) and a list customer's page (F17,
 * docs/CALL-LISTS.md, "The customer's page"). Her own automated call or a call to
 * us she took (F07) reads the same:
 *
 * - **what was said**, the caller's words and hers in order, and how her part ended;
 * - **her comeback** (F10): after a transfer nobody took she came back on the same
 *   call - the turns from `ai_back_at` on, and how that part ended
 *   (`ai_back_ended_with`), apart from the first;
 * - **what she heard** (F13): the newest of each detail - a detail said again,
 *   spelled out or corrected, is the one the screen shows; every row stays in
 *   `call_details_heard` - with whether she read it back and they confirmed it, and
 *   whether it was saved to the record (F15): a lead's empty field filled from it,
 *   or a list customer's new version of their details holding it.
 *
 * Each page's query over `calls c` selects `SERI_COLUMNS` with `SERI_JOINS`, and
 * hands the row to `seriPart`.
 */

import { fallbackHandoff, fromHandoff, type Handoff } from '../ai/actions';

/** The detail's lead field, in `lead.details_saved`'s `changed` (F15). */
const CHANGED_KEY = `CASE sh.field WHEN 'first_name' THEN 'firstName' WHEN 'last_name' THEN 'lastName' ELSE sh.field END`;

/**
 * Whether the detail `sh` was saved to the record from this call: the lead's
 * field set to it on this call (`lead.details_saved`, naming the call), or the
 * list customer's version from this call holding it - case and spaces aside, as
 * the fill compares them (`core/heard-details.ts`). Read by the lead's index on the
 * log, and the version's call.
 */
const SAVED_SQL = `(
  EXISTS (SELECT 1 FROM activity_log sa
          WHERE sa.lead_id = c.lead_id AND sa.action = 'lead.details_saved' AND sa.detail->>'callId' = c.id::text
            AND lower(sa.detail->'changed'->(${CHANGED_KEY})->>'to') = lower(btrim(sh.value)))
  OR EXISTS (SELECT 1 FROM list_customer_details sd
             WHERE sd.call_id = c.id AND sh.field = 'email' AND lower(sd.email) = lower(btrim(sh.value))))`;

/** The columns `seriPart` reads, for a query over `calls c` with `SERI_JOINS`. */
export const SERI_COLUMNS = `c.ai_started_at IS NOT NULL AS seri, c.ai_ended_with,
       c.ai_back_at IS NOT NULL AS seri_back, c.ai_back_ended_with,
       seri_t.turns AS seri_turns, seri_h.details AS seri_heard`;

/** Her turns, each marked whether it came in her comeback, and what she heard - empty for a call she was not on. */
export const SERI_JOINS = `
      LEFT JOIN LATERAL (
        SELECT json_agg(json_build_object(
                 'who', st.who, 'text', st.text,
                 'back', c.ai_back_at IS NOT NULL AND st.created_at >= c.ai_back_at
               ) ORDER BY st.id) AS turns
        FROM call_ai_turns st
        WHERE st.call_id = c.id AND st.who IN ('lead', 'seri', 'action')
      ) seri_t ON true
      LEFT JOIN LATERAL (
        SELECT json_agg(json_build_object(
                 'field', sh.field, 'value', sh.value, 'confirmed', sh.confirmed, 'saved', ${SAVED_SQL}
               ) ORDER BY sh.id) AS details
        FROM (
          SELECT DISTINCT ON (hd.field) hd.id, hd.field, hd.value, hd.confirmed
          FROM call_details_heard hd
          WHERE hd.call_id = c.id
          ORDER BY hd.field, hd.id DESC
        ) sh
      ) seri_h ON true`;

/** A detail as the screen reads it. */
export interface SeriHeard {
  field: 'first_name' | 'last_name' | 'email' | 'callback_number';
  value: string;
  /** Read back and confirmed (F12). */
  confirmed: boolean;
  /** Saved to the record from this call (F15). */
  saved: boolean;
}

/** One stretch of hers: what was said, and how it ended. */
export interface SeriStretch {
  turns: { who: 'lead' | 'seri'; text: string }[];
  ended: Handoff | null;
}

/** Her part, as the pages send it: the first stretch, her comeback when she came back, what she heard when she heard any. */
export type SeriPart = SeriStretch & { back?: SeriStretch; heard?: SeriHeard[] };

/** The row's columns `SERI_COLUMNS` selects. */
export interface SeriRow {
  ai_ended_with?: string | null;
  seri_back?: boolean;
  ai_back_ended_with?: string | null;
  seri_turns?: { who: string; text: string; back?: boolean }[] | null;
  seri_heard?: SeriHeard[] | null;
}

/**
 * One stretch of hers: the caller's words and hers in the order said, and how it
 * ended - the action she ended with, as she chose it (a call back with its time),
 * or null when she ended with none: the caller hung up, or the voicemail message
 * took the call. `endedWith` is the record: an action she chose but never carried
 * out is not shown as how it ended. A fallback Twilio's side caused has no action
 * turn of hers.
 */
function stretch(turns: { who: string; text: string }[], endedWith: string | null): SeriStretch {
  const chosen = turns.filter((t) => t.who === 'action').map((t) => fromHandoff(t.text)).at(-1);
  const ended: Handoff | null = endedWith
    ? chosen?.action === endedWith
      ? chosen
      : endedWith === 'fallback'
        ? fallbackHandoff('twilio_failed')
        : ({ action: endedWith } as Handoff)
    : null;
  return {
    turns: turns
      .filter((t): t is { who: 'lead' | 'seri'; text: string } => t.who === 'lead' || t.who === 'seri')
      .map((t) => ({ who: t.who, text: t.text })),
    ended,
  };
}

/** Her part of a call she was on, for the screen. */
export function seriPart(row: SeriRow): SeriPart {
  const turns = row.seri_turns ?? [];
  const part: SeriPart = stretch(
    turns.filter((t) => !t.back),
    row.ai_ended_with ?? null
  );
  if (row.seri_back) part.back = stretch(turns.filter((t) => t.back), row.ai_back_ended_with ?? null);
  const heard = row.seri_heard ?? [];
  if (heard.length > 0) part.heard = heard;
  return part;
}
