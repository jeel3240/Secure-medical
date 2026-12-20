import {
  ALL_RESULT_COLUMNS,
  csvValue,
  type FileRow,
  MAX_LIST_ROWS,
  NOT_US_AREA_CODES,
  readablePhone,
  readCustomerCsv,
  readPhone,
  readResultColumns,
  RESULT_COLUMNS,
  writeResultsCsv,
} from './call-list-file';

const HEADER = 'Customer ID,First Name,Email,Phone,Product';

/** The rows of a file that reads, or the test fails with why it did not. */
function rowsOf(text: string): FileRow[] {
  const read = readCustomerCsv(text);
  if (!('rows' in read)) throw new Error(`refused: ${read.error}`);
  return read.rows;
}

describe('readCustomerCsv', () => {
  it('reads each row, its values and its phone, with its line from 1 after the header', () => {
    expect(rowsOf(`${HEADER}\nC-1,Ann,ann@example.com,(555) 555-0101,Amoxicillin\nC-2,Bo,,555.555.0102,`)).toEqual([
      { line: 1, customerId: 'C-1', firstName: 'Ann', email: 'ann@example.com', phoneGiven: '(555) 555-0101', phone: '+15555550101', product: 'Amoxicillin' },
      { line: 2, customerId: 'C-2', firstName: 'Bo', email: null, phoneGiven: '555.555.0102', phone: '+15555550102', product: null },
    ]);
  });

  it('matches the columns by name, in any order, any case, spaces ignored; other columns ignored', () => {
    const rows = rowsOf('PHONE, notes ,first  name,customerid,E MAIL,Last Order,PRODUCT\n5555550103,call after 5,Cy,C-3,cy@example.com,2025,Doxy');
    expect(rows).toEqual([
      { line: 1, customerId: 'C-3', firstName: 'Cy', email: 'cy@example.com', phoneGiven: '5555550103', phone: '+15555550103', product: 'Doxy' },
    ]);
  });

  it('reads only the columns there are: no Email, Customer ID or Product column gives none', () => {
    expect(rowsOf('First Name,Phone\nDee,5555550104')).toEqual([
      { line: 1, customerId: null, firstName: 'Dee', email: null, phoneGiven: '5555550104', phone: '+15555550104', product: null },
    ]);
  });

  it('reads quoted values: commas, doubled quotes and line breaks inside them', () => {
    const rows = rowsOf(`${HEADER}\n"C-4","Smith, Ed","ed@example.com","555-555-0105","The ""big"" pack\nand a refill"`);
    expect(rows[0]).toMatchObject({ customerId: 'C-4', firstName: 'Smith, Ed', product: 'The "big" pack\nand a refill', phone: '+15555550105' });
  });

  it('numbers a row by where it is in the file, a line break inside a value not counting', () => {
    const rows = rowsOf(`${HEADER}\nC-1,"Fay\nFay",,5555550106,\nC-2,Gil,,5555550107,`);
    expect(rows.map((r) => [r.line, r.firstName])).toEqual([
      [1, 'Fay\nFay'],
      [2, 'Gil'],
    ]);
  });

  it('reads a byte-order mark, CRLF line ends and a blank last line', () => {
    const rows = rowsOf(`\uFEFF${HEADER}\r\nC-5,Hal,,5555550108,\r\nC-6,Ida,,5555550109,\r\n`);
    expect(rows.map((r) => [r.line, r.customerId, r.phone])).toEqual([
      [1, 'C-5', '+15555550108'],
      [2, 'C-6', '+15555550109'],
    ]);
  });

  it('reads a file saved with old Mac line ends (CR alone)', () => {
    expect(rowsOf(`${HEADER}\rC-7,Jo,,5555550110,`).map((r) => r.firstName)).toEqual(['Jo']);
  });

  it('trims each value; an empty or blank one is none', () => {
    expect(rowsOf(`${HEADER}\n  C-8 ,  Kim  ,   , 555 555 0111 ,  `)[0]).toEqual({
      line: 1,
      customerId: 'C-8',
      firstName: 'Kim',
      email: null,
      phoneGiven: '555 555 0111',
      phone: '+15555550111',
      product: null,
    });
  });

  it('skips blank lines and lines of commas only, the rows after keeping their own line', () => {
    const rows = rowsOf(`${HEADER}\nC-9,Lu,,5555550112,\n\n,,,,\nC-10,Mo,,5555550113,`);
    expect(rows.map((r) => [r.line, r.customerId])).toEqual([
      [1, 'C-9'],
      [4, 'C-10'],
    ]);
  });

  it('keeps a row with no phone, or one that is not a US number, with its phone none', () => {
    const rows = rowsOf(`${HEADER}\nC-11,Ned,,,\nC-12,Oz,,876-555-0114,\nC-13,Pam,,call me,`);
    expect(rows.map((r) => [r.customerId, r.phoneGiven, r.phone])).toEqual([
      ['C-11', null, null],
      ['C-12', '876-555-0114', null],
      ['C-13', 'call me', null],
    ]);
  });

  it('a short row: the columns it lacks are none', () => {
    expect(rowsOf(`Phone,First Name,Email\n5555550115,Quin`)[0]).toMatchObject({ phone: '+15555550115', firstName: 'Quin', email: null });
  });

  it('keeps a quote inside an unquoted value, and text after a closing quote, as written', () => {
    const rows = rowsOf(`${HEADER}\nC-14,Ray 5'10",,5555550116,"Doxy" 100mg`);
    expect([rows[0].firstName, rows[0].product]).toEqual(['Ray 5\'10"', 'Doxy 100mg']);
  });

  describe('refused whole', () => {
    it('a quote never closed: not_csv, with the line it opened on', () => {
      expect(readCustomerCsv(`${HEADER}\nC-1,Ann,,5555550101,\nC-2,"Bo,,5555550102,\nC-3,Cy,,5555550103,`)).toEqual({ error: 'not_csv', line: 2 });
    });

    it('one never closed in the header: not_csv, no line', () => {
      expect(readCustomerCsv(`"Customer ID,First Name,Phone\nC-1,Ann,5555550101`)).toEqual({ error: 'not_csv' });
    });

    it('nothing at all, a header alone, or a header with blank lines: empty', () => {
      expect(readCustomerCsv('')).toEqual({ error: 'empty' });
      expect(readCustomerCsv('\uFEFF\n\n')).toEqual({ error: 'empty' });
      expect(readCustomerCsv(HEADER)).toEqual({ error: 'empty' });
      expect(readCustomerCsv(`${HEADER}\n\n,,,,\n`)).toEqual({ error: 'empty' });
    });

    it('no Phone column', () => {
      expect(readCustomerCsv('Customer ID,First Name,Mobile\nC-1,Ann,5555550101')).toEqual({ error: 'no_phone_column' });
    });

    it('no First Name column', () => {
      expect(readCustomerCsv('Customer ID,Name,Phone\nC-1,Ann,5555550101')).toEqual({ error: 'no_first_name_column' });
    });

    it(`more than ${MAX_LIST_ROWS} rows: too_many_rows - and exactly that many read`, () => {
      const file = (n: number) => `${HEADER}\n${Array.from({ length: n }, () => 'C,A,,5555550101,').join('\n')}`;
      expect(rowsOf(file(MAX_LIST_ROWS))).toHaveLength(MAX_LIST_ROWS);
      expect(readCustomerCsv(file(MAX_LIST_ROWS + 1))).toEqual({ error: 'too_many_rows' });
    });

    it('a value over 500 characters: value_too_long, with its line', () => {
      expect(readCustomerCsv(`${HEADER}\nC-1,Ann,,5555550101,\nC-2,${'x'.repeat(501)},,5555550102,`)).toEqual({ error: 'value_too_long', line: 2 });
    });

    it('500 is not too long; nor is a long value in a column not read', () => {
      expect(rowsOf(`${HEADER},Notes\nC-1,${'x'.repeat(500)},,5555550101,,${'y'.repeat(2000)}`)[0].firstName).toHaveLength(500);
    });
  });

  it('reads 100,000 rows in under two seconds', () => {
    const lines = Array.from({ length: MAX_LIST_ROWS }, (_, i) => `C-${i},"Name ${i}",n${i}@example.com,(555) 555-${String(100 + (i % 100)).padStart(4, '0')},Amoxicillin`);
    const file = `${HEADER}\r\n${lines.join('\r\n')}\r\n`;
    const started = Date.now();
    const rows = rowsOf(file);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(rows).toHaveLength(MAX_LIST_ROWS);
    expect(rows[MAX_LIST_ROWS - 1]).toMatchObject({ line: MAX_LIST_ROWS, phone: '+15555550199' });
  });
});

describe('readPhone', () => {
  it.each([
    ['5555550101', '+15555550101'],
    ['15555550101', '+15555550101'],
    ['+1 555 555 0101', '+15555550101'],
    ['(555) 555-0101', '+15555550101'],
    ['555.555.0101', '+15555550101'],
    ['1-555-555-0101', '+15555550101'],
    ['  555 555 0101  ', '+15555550101'],
  ])('%s is %s', (given, read) => {
    expect(readPhone(given)).toBe(read);
  });

  it.each([
    ['none', null],
    ['too short', '555555010'],
    ['too long', '555555501011'],
    ['11 digits not starting 1', '25555550101'],
    ['an area code starting 0', '0555550101'],
    ['an area code starting 1, 10 digits', '1555550101'],
    ['an exchange starting 0', '5550550101'],
    ['an exchange starting 1', '5551550101'],
    ['a service code for an area code', '9115550101'],
    ['a service code for an exchange', '5554110101'],
    ['an area code kept for growth, its middle digit 9', '5955550101'],
    ['letters', '555-555-CALL'],
    ['an extension', '555-555-0101 x12'],
    ['a plus not at the front', '555+5550101'],
  ])('%s: none', (_why, given) => {
    expect(readPhone(given)).toBeNull();
  });

  it.each([
    ['Jamaica', '876'],
    ['the Dominican Republic', '809'],
    ['Puerto Rico', '787'],
    ['Guam', '671'],
    ['Toronto', '416'],
    ['British Columbia, the newest', '257'],
    ['toll-free', '800'],
    ['premium-rate', '900'],
  ])('%s (%s), sharing +1: none', (_where, area) => {
    expect(readPhone(`${area}5550101`)).toBeNull();
    expect(readPhone(`1${area}5550101`)).toBeNull();
  });

  it('a US area code beside them reads', () => {
    expect(readPhone('6025550101')).toBe('+16025550101');
  });

  it('every listed code is three digits', () => {
    expect([...NOT_US_AREA_CODES].every((c) => /^\d{3}$/.test(c))).toBe(true);
  });
});

describe('writing the results file (C25)', () => {
  it('a plain value as it is; none empty; a number as its digits', () => {
    expect([csvValue('Test'), csvValue(null), csvValue(3)]).toEqual(['Test', '', '3']);
  });

  it('a comma, a quote or a line break: quoted, its quotes doubled', () => {
    expect(csvValue('Testville, AZ')).toBe('"Testville, AZ"');
    expect(csvValue('the "best"')).toBe('"the ""best"""');
    expect(csvValue('line one\nline two')).toBe('"line one\nline two"');
    expect(csvValue('a\r\nb')).toBe('"a\r\nb"');
  });

  it('every read phone in one shape, whatever shape the file gave it in', () => {
    const given = ['5555550101', '555 555 0101', '555-555-0101', '(555) 555-0101', '555.555.0101', '+1 555 555 0101', '1-555-555-0101'];
    expect(given.map((g) => readablePhone(readPhone(g)!))).toEqual(given.map(() => '(555) 555-0101'));
  });

  it('a phone not +1 and ten digits written as it is', () => {
    expect(readablePhone('+445555550101')).toBe('+445555550101');
  });

  it('a readable phone needs no guard: nothing a spreadsheet would run, no comma', () => {
    expect(csvValue(readablePhone('+15555550101'))).toBe('(555) 555-0101');
  });

  it('an E.164 phone written with its + and nothing before it', () => {
    expect(csvValue('+15555550101')).toBe('+15555550101');
  });

  it("anything else a spreadsheet would run - =, +, -, @ first - gets a ' before it", () => {
    expect(csvValue('=SUM(A1:A9)')).toBe("'=SUM(A1:A9)");
    expect(csvValue('+1 555 555 0101')).toBe("'+1 555 555 0101");
    expect(csvValue('-5')).toBe("'-5");
    expect(csvValue('@handle')).toBe("'@handle");
    expect(csvValue('+15555550101x')).toBe("'+15555550101x");
    // Guarded, then quoted when it needs it.
    expect(csvValue('=HYPERLINK("x","y")')).toBe(`"'=HYPERLINK(""x"",""y"")"`);
  });

  it('a value with = or @ inside, not first, is left alone', () => {
    expect(csvValue('a=b')).toBe('a=b');
    expect(csvValue('test@example.com')).toBe('test@example.com');
  });

  it('the file: a byte-order mark, the header, then a line a row, each ending CRLF', () => {
    expect(writeResultsCsv(['Customer ID', 'Phone'], [['C-1', '+15555550101'], [null, '=1+1']])).toBe(
      "﻿Customer ID,Phone\r\nC-1,+15555550101\r\n,'=1+1\r\n"
    );
  });
});

describe('readResultColumns (C30)', () => {
  it('the keys asked for, in the file\'s order, each once', () => {
    expect(readResultColumns('result,customer_id')).toEqual(['customer_id', 'result']);
    expect(readResultColumns(' phone , phone,on_dnc')).toEqual(['phone', 'on_dnc']);
  });

  it('every key: every column', () => {
    expect(readResultColumns(ALL_RESULT_COLUMNS.join(','))).toEqual(ALL_RESULT_COLUMNS);
  });

  it('a key that is no column, or none at all: null', () => {
    expect(readResultColumns('customer_id,salary')).toBeNull();
    expect(readResultColumns('Customer ID')).toBeNull();
    expect(readResultColumns('')).toBeNull();
    expect(readResultColumns(',')).toBeNull();
  });

  it('25 columns, each key once, six of them dates', () => {
    expect(RESULT_COLUMNS).toHaveLength(25);
    expect(new Set(ALL_RESULT_COLUMNS).size).toBe(25);
    expect(RESULT_COLUMNS.filter((c) => c.dated).map((c) => c.key)).toEqual(['last_call', 'form_sent', 'form_filled', 'status_at', 'details_at', 'email_confirmed_at']);
  });
});
