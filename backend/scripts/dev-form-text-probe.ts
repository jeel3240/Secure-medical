/**
 * Local testing only: what a list customer's form text leaves on the EZ Texting
 * test account - C17's probe, docs/EZTEXTING-API.md, "Findings". A form text goes
 * to a number the account may never have held, an old customer being no lead. If
 * the send put that number in a group the poller reads, the poller would take a
 * list customer in as a lead - so it is checked once, before list calls go.
 *
 *   cd backend && node --env-file=../.env -r ts-node/register/transpile-only scripts/dev-form-text-probe.ts check
 *   cd backend && DATABASE_URL=postgres://app:app@127.0.0.1:5433/leads node --env-file=../.env -r ts-node/register/transpile-only scripts/dev-form-text-probe.ts send 2
 *
 * `send` reads the database - `dnc_list` before the text, the buckets' groups after -
 * so from the laptop it needs Postgres at its host port, not `.env`'s `postgres`.
 * Stop the worker for the run (`docker compose stop worker`), or its poller may move
 * the contact before it is read. Run 2026-12-15: `EZTEXTING-API.md`, "Findings".
 *
 * `check` reads, for each of `AUTO_CALL_TEST_NUMBERS` - our own phones - whether the
 * account holds it, and sends nothing: a phone it holds already proves nothing.
 * `send <n>` texts the nth of them, only if the account does not hold it: one text,
 * the default form text with a link that opens nothing yet (the form is C19). Then
 * it reads the contact the send left - its groups, source and opt-out - against
 * every bucket's groups in the database the poller reads. It never prints a phone
 * number or the text's words. The contact is left on the account: it is our own
 * phone's.
 *
 * Three or four requests of the account's 200 a minute. Refuses in production, as
 * every dev script does.
 */
import { pool } from '../src/db/pool';
import { readAutoCallTestNumbers } from '../src/auto-calls-settings';
import { formLink, newFormCode } from '../src/core/list-form';
import { DEFAULT_LIST_LINES, fillLine } from '../src/core/list-lines';
import { readContact, sendMessage } from '../src/integrations/ezt-client';

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    console.error('Refusing: a dev script, and NODE_ENV is production.');
    process.exit(1);
  }
  const phones = [...(readAutoCallTestNumbers(process.env, false).only ?? [])];
  if (phones.length === 0) {
    console.error('AUTO_CALL_TEST_NUMBERS holds no number: nothing to probe with.');
    process.exit(1);
  }
  const [mode, which] = process.argv.slice(2);

  if (mode === 'check') {
    for (const [i, phone] of phones.entries()) {
      const contact = await readContact(phone);
      console.log(
        `test number ${i + 1} of ${phones.length}: ${contact ? `held - groups ${JSON.stringify(contact.groups.map((g) => g.name))}, source ${contact.source}` : 'not held - can be used'}`
      );
    }
    return;
  }

  const n = Number(which);
  const phone = mode === 'send' && Number.isInteger(n) ? phones[n - 1] : undefined;
  if (!phone) {
    console.error('Usage: check | send <n>, n from 1 to the count of AUTO_CALL_TEST_NUMBERS.');
    process.exit(1);
  }
  if (await readContact(phone)) {
    console.error(`Refusing: the account holds test number ${n} already - its result would prove nothing. Use one it does not hold.`);
    process.exit(1);
  }
  const body = fillLine(DEFAULT_LIST_LINES.formText, {
    callerName: '',
    firstName: null,
    product: null,
    nextCall: '',
    link: formLink(process.env.FORM_PUBLIC_URL || process.env.PUBLIC_URL || 'https://app.example.com', newFormCode()),
  });
  const sent = await sendMessage([phone], body);
  console.log(`sent: EZ Texting's id ${sent.id}`);
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const left = await readContact(phone);
  if (!left) {
    console.log('left on the account: no contact');
    return;
  }
  const groups = left.groups.map((g) => ({ id: String(g.id), name: g.name }));
  console.log(`left on the account: a contact - groups ${JSON.stringify(groups.map((g) => g.name))}, source ${left.source}, optOut ${left.optOut}`);
  const { rows } = await pool.query<{ key: string; main_id: string | null; main: string | null; in_app_id: string | null; in_app: string | null }>(
    `SELECT key, ezt_group_id AS main_id, ezt_group_name AS main, ezt_in_app_group_id AS in_app_id, ezt_in_app_group_name AS in_app FROM buckets ORDER BY id`
  );
  const read = rows.flatMap((b) => [
    { bucket: b.key, id: b.main_id, name: b.main },
    { bucket: b.key, id: b.in_app_id, name: b.in_app },
  ]).filter((g) => g.id !== null || g.name !== null);
  const clash = groups.filter((g) => read.some((r) => r.id === g.id || r.name === g.name));
  console.log(
    clash.length === 0
      ? `in none of the ${read.length} group(s) the buckets read here - the poller cannot take it in`
      : `STOP: in a group a bucket reads - ${JSON.stringify(clash.map((g) => g.name))}: the poller would take a list customer in as a lead`
  );
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
