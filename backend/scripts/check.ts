/**
 * The check every live check and the end-to-end script make, one copy - review
 * Q9, 2026-11-23. Each of the 24 scripts had its own, in two kinds: two
 * compared objects whatever the order of their keys, the rest by their JSON as
 * written, so whether a check passed could depend on the order a query or a
 * JSONB column happened to give the keys.
 *
 * `scripts/live-checks.sh` counts the lines that start `ok` and reads the last
 * line, "all checks passed" or "N check(s) FAILED" (`verdict`).
 */

import type { Pool, PoolClient } from 'pg';

let checks = 0;
let failures = 0;

/** JSON with every object's keys in order: two equal values read the same however their keys were built. */
export function stable(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : inner
  );
}

/** One check: `actual` against `expected`, printed either way. */
export function check(label: string, actual: unknown, expected: unknown): void {
  checks++;
  const a = stable(actual);
  const e = stable(expected);
  if (a === e) {
    console.log(`  ok   ${label}`);
  } else {
    failures++;
    console.log(`  FAIL ${label}\n       expected ${e}\n       actual   ${a}`);
  }
}

/** How many checks have been made, and how many failed. */
export function checkCount(): number {
  return checks;
}

export function failureCount(): number {
  return failures;
}

/**
 * 'allowed', or the name of the constraint that refused what `run` wrote - else
 * the error's message, for a trigger or a rule with no name. How a check proves
 * the database says no to a row, and which of its rules did.
 */
export async function refusedBy(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return 'allowed';
  } catch (err) {
    const refused = err as { constraint?: string; message: string };
    return refused.constraint ?? refused.message;
  }
}

/**
 * Runs `fn` inside a transaction that is always rolled back, on one connection:
 * for a check that must change what the checks after it rely on - a second
 * bucket, an index dropped to see the one beside it refuse (B07). `tried` runs
 * one statement in a savepoint, so a refusal does not end the transaction, and
 * says 'allowed' or what refused it, as `refusedBy` does. `client` is the
 * transaction's connection, for the app's own functions to run on (B08).
 */
export async function rolledBack<T>(
  db: Pool,
  fn: (tried: (sql: string, values?: unknown[]) => Promise<string>, client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await db.connect();
  const tried = async (sql: string, values: unknown[] = []): Promise<string> => {
    await client.query('SAVEPOINT tried');
    const result = await refusedBy(() => client.query(sql, values));
    await client.query(result === 'allowed' ? 'RELEASE SAVEPOINT tried' : 'ROLLBACK TO SAVEPOINT tried');
    return result;
  };
  try {
    await client.query('BEGIN');
    return await fn(tried, client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/** The last line `live-checks.sh` reads. */
export function verdict(): string {
  return failures === 0 ? '\nall checks passed' : `\n${failures} check(s) FAILED`;
}

/**
 * Reads `read` until `done` holds, 5 seconds at most, and returns the last
 * value read - whether or not it held, so the check that follows says what was
 * wrong. For work done after a response has gone - a text sent, a switch turned
 * off - and for a time the api's clock set that the database reads: "due now"
 * is the api's now, and the database's clock may be a moment behind
 * (`CALLBACKS.md`, "Seri's call backs").
 */
export async function eventually<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const until = Date.now() + 5000;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > until) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
