/**
 * When the poller last read EZ Texting - B06; docs/POLLER.md, "A cycle".
 *
 * One `settings` row the poller writes at the end of every poll that read EZ
 * Texting, failed contacts or not: `ezt_last_read_at`. What the health check and
 * Admin > Leads' "Synced" call the last poll (`LAST_READ_AT_SQL`).
 *
 * Before B06 the two read the date-based poller's checkpoint row's `updated_at`,
 * which told a poll that read the account but kept its checkpoint back from a
 * stopped worker only by accident. The checkpoint was read since B24 only by the
 * switch-over, and went with it in B55 (migration 046).
 */
import { pool } from './pool';

export const EZT_LAST_READ_KEY = 'ezt_last_read_at';

/** When EZ Texting was last read - the `ezt_last_read_at` row's time. Null before the first poll. */
export const LAST_READ_AT_SQL = `(SELECT updated_at FROM settings WHERE key = '${EZT_LAST_READ_KEY}')`;

/** Records that a poll read EZ Texting, now. */
export async function markEztRead(): Promise<void> {
  await pool.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [EZT_LAST_READ_KEY, new Date().toISOString()]
  );
}
