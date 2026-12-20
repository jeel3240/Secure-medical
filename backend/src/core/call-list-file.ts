/**
 * Reading an uploaded call list - C06, docs/CALL-LISTS.md, "The file". Pure: no
 * database, no network.
 *
 * The file is a CSV as RFC 4180 writes it, which is what Excel and Google Sheets
 * save: values in double quotes may hold commas, line breaks and doubled quotes;
 * lines end CRLF or LF. Its first line names the columns, matched by name with
 * case and spaces ignored; only five are read. The app holds no CSV package, and
 * this is small enough not to need one.
 *
 * A file that cannot be read is refused whole (`FileError`), so nothing of it is
 * stored. A row with no phone, or one that is not a US number, is still a row:
 * the upload keeps it, set aside as a bad number (C07).
 */

/** At most this many rows in one list (`CALL-LISTS.md`, "The file"). */
export const MAX_LIST_ROWS = 100_000;

/** A value read longer than this is no customer's: the file is refused (`value_too_long`). */
export const MAX_VALUE_LENGTH = 500;

/** One row of the file - its values as given, each trimmed, an empty one none - and its phone as read. */
export interface FileRow {
  /** Its line in the file, counting from 1 after the header - the file's order (`list_customers.row_number`). */
  line: number;
  customerId: string | null;
  firstName: string | null;
  email: string | null;
  phoneGiven: string | null;
  /** E.164 (`readPhone`); none when the row's phone is not a US number. */
  phone: string | null;
  product: string | null;
}

/** Why a file was refused whole. */
export type FileError =
  /** A quote never closed: the rest of the file would be one value. */
  | 'not_csv'
  /** No row after the header - or no header either. */
  | 'empty'
  | 'no_phone_column'
  | 'no_first_name_column'
  /** More than `MAX_LIST_ROWS` rows. */
  | 'too_many_rows'
  /** A value read longer than `MAX_VALUE_LENGTH` characters. */
  | 'value_too_long';

export type FileRead = { rows: FileRow[] } | { error: FileError; line?: number };

/** The five columns read, by the name each is matched to - lower case, no spaces. */
const COLUMNS = {
  customerId: 'customerid',
  firstName: 'firstname',
  email: 'email',
  phoneGiven: 'phone',
  product: 'product',
} as const;

type Column = keyof typeof COLUMNS;

/** A column's name as it is matched: lower case, every space gone. */
function columnKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, '');
}

/**
 * The file's records, each its values as written, with the line each began on
 * (0 the header) - or the line a quote was opened on and never closed.
 */
function records(text: string): { values: string[][] } | { unclosedAt: number } {
  const out: string[][] = [];
  let record: string[] = [];
  let value = '';
  let quoted = false;
  let quoteOpenedAt = 0;
  let afterValue = false;
  let i = 0;
  const end = () => {
    record.push(value);
    value = '';
    afterValue = false;
  };
  const endRecord = () => {
    end();
    out.push(record);
    record = [];
  };
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          value += '"';
          i += 2;
          continue;
        }
        quoted = false;
        afterValue = true;
      } else {
        value += ch;
      }
      i++;
      continue;
    }
    if (ch === '"' && value.trim() === '' && !afterValue) {
      // A quote opening a value; spaces before it are not part of it.
      quoted = true;
      quoteOpenedAt = out.length;
      value = '';
    } else if (ch === ',') {
      end();
    } else if (ch === '\r' || ch === '\n') {
      endRecord();
      if (ch === '\r' && text[i + 1] === '\n') i++;
    } else {
      // Text after a closing quote, or a quote inside an unquoted value
      // (`5'10"`), is kept as written rather than refusing the file.
      value += ch;
    }
    i++;
  }
  if (quoted) return { unclosedAt: quoteOpenedAt };
  if (value !== '' || record.length > 0) endRecord();
  return { values: out };
}

/** A value as read: trimmed, and none when empty. */
function valueOf(raw: string | undefined): string | null {
  const v = (raw ?? '').trim();
  return v === '' ? null : v;
}

/**
 * Reads the file's text into its rows, or says why it cannot be read. A line with
 * no value at all - a blank line, or one of commas only, as a spreadsheet saves
 * its empty rows - is no customer and is skipped; the rows keep their own line
 * numbers.
 */
export function readCustomerCsv(text: string): FileRead {
  const read = records(text.replace(/^\uFEFF/, ''));
  if ('unclosedAt' in read) return read.unclosedAt === 0 ? { error: 'not_csv' } : { error: 'not_csv', line: read.unclosedAt };
  const [header, ...body] = read.values;
  if (!header || header.every((v) => v.trim() === '')) return { error: 'empty' };

  const keys = header.map(columnKey);
  const at = Object.fromEntries(
    (Object.keys(COLUMNS) as Column[]).map((column) => [column, keys.indexOf(COLUMNS[column])])
  ) as Record<Column, number>;
  if (at.phoneGiven < 0) return { error: 'no_phone_column' };
  if (at.firstName < 0) return { error: 'no_first_name_column' };

  const rows: FileRow[] = [];
  for (let n = 0; n < body.length; n++) {
    const values = body[n];
    if (values.every((v) => v.trim() === '')) continue;
    const line = n + 1;
    if (rows.length === MAX_LIST_ROWS) return { error: 'too_many_rows' };
    const row = {} as Record<Column, string | null>;
    for (const column of Object.keys(COLUMNS) as Column[]) {
      const value = at[column] < 0 ? null : valueOf(values[at[column]]);
      if (value !== null && value.length > MAX_VALUE_LENGTH) return { error: 'value_too_long', line };
      row[column] = value;
    }
    rows.push({ line, ...row, phone: readPhone(row.phoneGiven) });
  }
  if (rows.length === 0) return { error: 'empty' };
  return { rows };
}

/**
 * The area codes that share +1 but are not the United States' fifty states and
 * DC, or are no one's own line - from the North American Numbering Plan's table
 * (its list on Wikipedia, "List of North American Numbering Plan area codes", read
 * 2026-12-15). A call to one is refused by Twilio from our number (21215, which
 * does not count against the number) or is not a customer's phone, so each such
 * call would pause the robot or waste a try (C06). A code added to the plan after
 * that date reads as a US one until it is added here.
 */
export const NOT_US_AREA_CODES: ReadonlySet<string> = new Set([
  // Canada: in service, and assigned or reserved for it.
  '204', '226', '236', '249', '250', '257', '263', '273', '289', '306', '343', '354', '365', '367', '368', '382',
  '387', '403', '416', '418', '428', '431', '437', '438', '450', '460', '468', '474', '487', '506', '514', '519',
  '537', '548', '568', '579', '581', '584', '587', '600', '604', '613', '622', '633', '638', '639', '644', '647',
  '655', '672', '677', '683', '688', '705', '709', '742', '753', '778', '780', '782', '807', '819', '825', '851',
  '867', '871', '873', '879', '902', '905', '942',
  // The Caribbean's other members, and Bermuda.
  '242', '246', '264', '268', '284', '345', '441', '473', '649', '658', '664', '721', '758', '767', '784', '809',
  '829', '849', '868', '869', '876',
  // The US territories: Puerto Rico and the US Virgin Islands; Guam, the Northern
  // Mariana Islands and American Samoa in the Pacific.
  '787', '939', '340', '671', '670', '684',
  // No one's own line: toll-free, and premium-rate.
  '800', '822', '833', '844', '855', '866', '877', '880', '881', '882', '883', '884', '885', '886', '887', '888',
  '889', '900',
]);

/** Only digits, spaces, dots, dashes and brackets, with a `+` at the front. */
const PHONE_SHAPE = /^\+?[\d\s().-]+$/;

/**
 * A phone number as written, read into E.164 - or none when it is not a US
 * number. 10 digits, or 11 starting with 1, with spaces, dots, dashes, brackets
 * and a leading `+` allowed; the area code and the exchange each start 2 to 9 and
 * are not a service code (`211` to `911`), the area code's middle digit is not 9
 * (kept for the plan's growth), and the area code is not one of
 * `NOT_US_AREA_CODES`.
 */
export function readPhone(given: string | null): string | null {
  if (given === null || !PHONE_SHAPE.test(given.trim())) return null;
  let digits = given.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  if (digits.length !== 10) return null;
  const area = digits.slice(0, 3);
  const exchange = digits.slice(3, 6);
  const plan = (code: string) => /^[2-9]\d\d$/.test(code) && code.slice(1) !== '11';
  if (!plan(area) || !plan(exchange) || area[1] === '9') return null;
  if (NOT_US_AREA_CODES.has(area)) return null;
  return `+1${digits}`;
}

/**
 * A phone read by `readPhone`, as people write one: `(602) 555-0105`. The results
 * file writes every read phone so (`CALL-LISTS.md`, "The results"), whatever
 * shape the client's file gave it in - `6025550105`, `602 555 0105` and
 * `+1-602-555-0105` all come back alike. One that is not +1 and ten digits is
 * written as it is.
 */
export function readablePhone(phone: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : phone;
}

/** A phone as the app writes one, E.164: `+` and digits only - written as it is (C25). */
const E164_SHAPE = /^\+\d+$/;
/** What a spreadsheet reads as the start of a formula. */
const FORMULA_START = /^[=+\-@]/;

/**
 * One value of the results file (C25): none is empty; an E.164 phone as it is,
 * so the client's phones stay clean; anything else starting `=`, `+`, `-` or `@`
 * with a `'` before it, so a spreadsheet shows it rather than running it; quoted,
 * its quotes doubled, when it holds a comma, a quote or a line break.
 */
export function csvValue(value: string | number | null): string {
  if (value === null) return '';
  let text = String(value);
  if (!E164_SHAPE.test(text) && FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * The results file (C25, `CALL-LISTS.md`, "The results"): the header, then a line
 * a row, each `csvValue`, lines ending CRLF as RFC 4180 has them - and a byte-order
 * mark first, so Excel reads it as UTF-8 and a name with an accent, or the `·` in
 * a result, shows as it is.
 */
export function writeResultsCsv(header: readonly string[], rows: readonly (readonly (string | number | null)[])[]): string {
  const line = (values: readonly (string | number | null)[]) => values.map(csvValue).join(',');
  return `\uFEFF${[line(header), ...rows.map(line)].join('\r\n')}\r\n`;
}

/**
 * The results file's columns, in its order (`CALL-LISTS.md`, "The results"): each
 * one's key - what a download names it by (C30) - its header, and whether it is a
 * date, written in the calling time zone and named with it in its header.
 */
export const RESULT_COLUMNS = [
  { key: 'customer_id', name: 'Customer ID', dated: false },
  { key: 'first_name', name: 'First Name', dated: false },
  { key: 'phone', name: 'Phone', dated: false },
  { key: 'email', name: 'Email', dated: false },
  { key: 'product', name: 'Product', dated: false },
  { key: 'result', name: 'Result', dated: false },
  { key: 'tries', name: 'Tries', dated: false },
  { key: 'last_call', name: 'Last Call', dated: true },
  { key: 'form_sent', name: 'Form Sent', dated: true },
  { key: 'form_filled', name: 'Form Filled', dated: true },
  { key: 'status', name: 'Status', dated: false },
  { key: 'status_by', name: 'Status Set By', dated: false },
  { key: 'status_at', name: 'Status Set At', dated: true },
  { key: 'details_phone', name: 'Details Phone', dated: false },
  { key: 'details_email', name: 'Details Email', dated: false },
  { key: 'street', name: 'Street', dated: false },
  { key: 'apt', name: 'Apt', dated: false },
  { key: 'city', name: 'City', dated: false },
  { key: 'state', name: 'State', dated: false },
  { key: 'zip', name: 'ZIP', dated: false },
  { key: 'details_from', name: 'Details From', dated: false },
  { key: 'details_at', name: 'Details At', dated: true },
  { key: 'email_confirmed_by', name: 'Email Confirmed By', dated: false },
  { key: 'email_confirmed_at', name: 'Email Confirmed At', dated: true },
  { key: 'on_dnc', name: 'On DNC Now', dated: false },
] as const;

export type ResultColumn = (typeof RESULT_COLUMNS)[number]['key'];

/** Every column's key, in the file's order: a download that picks none of them out. */
export const ALL_RESULT_COLUMNS: readonly ResultColumn[] = RESULT_COLUMNS.map((c) => c.key);

/**
 * The columns a download asked for (C30): keys separated by commas, in any order
 * and any number of times, given back in the file's order. Null when one is not a
 * column, or none is given - a file of no columns is no file.
 */
export function readResultColumns(raw: string): ResultColumn[] | null {
  const asked = raw.split(',').map((k) => k.trim());
  if (asked.some((k) => !(ALL_RESULT_COLUMNS as readonly string[]).includes(k))) return null;
  const picked = ALL_RESULT_COLUMNS.filter((k) => asked.includes(k));
  return picked.length > 0 ? picked : null;
}
