/**
 * Call lists in the database - docs/CALL-LISTS.md; the tables are SCHEMA.md's
 * `call_lists` and `list_customers`.
 *
 * Every change to a list records itself in `activity_log` in the same
 * transaction, keeping what it replaced (AUDIT.md): a list's words are
 * overwritten on its row, so the record is where the old ones survive.
 */
import type { Pool, PoolClient } from 'pg';
import { LINE_NAMES, type LineName, type ListLines } from '../core/list-lines';
import { recordActivity } from './activity';
import { pool } from './pool';

/** Each line's column on `call_lists`. Names written here, never input. */
const LINE_COLUMNS: Record<LineName, string> = {
  message: 'message',
  ask: 'ask_line',
  formSent: 'form_sent_line',
  voicemail: 'voicemail_line',
  lastVoicemail: 'last_voicemail_line',
  goodbye: 'goodbye_line',
  formText: 'form_text',
};

/** A list's lines and the name its calls give. */
export interface ListWords {
  lines: ListLines;
  callerName: string;
}

const WORDS_SQL = `${LINE_NAMES.map((n) => `${LINE_COLUMNS[n]} AS "${n}"`).join(', ')}, caller_name AS "callerName"`;

function wordsOf(row: Record<string, string>): ListWords {
  const lines = {} as ListLines;
  for (const n of LINE_NAMES) lines[n] = row[n];
  return { lines, callerName: row.callerName };
}

/** A list's words - null for no such list. `forUpdate` locks its row, inside the caller's transaction. */
export async function readListWords(q: Pool | PoolClient, listId: number, forUpdate = false): Promise<ListWords | null> {
  const { rows } = await q.query(`SELECT ${WORDS_SQL} FROM call_lists WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`, [listId]);
  return rows[0] ? wordsOf(rows[0]) : null;
}

/**
 * Changes a list's lines and caller's name to these - checked already
 * (`checkLines`) - in any state (C09). Only what differs is written, and
 * `list.lines_changed` records each, from and to, with who did it; nothing
 * different, nothing written or recorded. Null for no such list; else the names
 * of what changed.
 */
export async function changeLines(
  listId: number,
  lines: ListLines,
  callerName: string,
  by: number
): Promise<{ changed: (LineName | 'callerName')[] } | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const was = await readListWords(client, listId, true);
    if (!was) {
      await client.query('ROLLBACK');
      return null;
    }
    const changed = LINE_NAMES.filter((n) => was.lines[n] !== lines[n]);
    const callerChanged = was.callerName !== callerName;
    if (changed.length === 0 && !callerChanged) {
      await client.query('COMMIT');
      return { changed: [] };
    }

    const values: unknown[] = [listId];
    const sets: string[] = [];
    for (const n of changed) {
      values.push(lines[n]);
      sets.push(`${LINE_COLUMNS[n]} = $${values.length}`);
    }
    if (callerChanged) {
      values.push(callerName);
      sets.push(`caller_name = $${values.length}`);
    }
    await client.query(`UPDATE call_lists SET ${sets.join(', ')} WHERE id = $1`, values);

    const changes: Record<string, unknown> = { listId };
    if (changed.length > 0) changes.lines = Object.fromEntries(changed.map((n) => [n, { from: was.lines[n], to: lines[n] }]));
    if (callerChanged) changes.callerName = { from: was.callerName, to: callerName };
    await recordActivity(client, { action: 'list.lines_changed', actorId: by, detail: changes });
    await client.query('COMMIT');
    return { changed: callerChanged ? [...changed, 'callerName'] : changed };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
