import { callerCanBeLead, numbersBesideMain, payPerCallKey, readPayPerCallNumbers } from './pay-per-call';

const MAIN = '+14804708259';
const PPC = '+14805550100';

describe('reading TWILIO_PAY_PER_CALL_NUMBERS (E01)', () => {
  it('empty or unset is none', () => {
    expect(readPayPerCallNumbers(undefined)).toEqual([]);
    expect(readPayPerCallNumbers('   ')).toEqual([]);
  });

  it('one pair, and two, in order, spaces trimmed', () => {
    expect(readPayPerCallNumbers(`antibiotics:${PPC}`)).toEqual([{ bucketKey: 'antibiotics', number: PPC }]);
    expect(readPayPerCallNumbers(` antibiotics : ${PPC} , weight-loss:+16025550101 `)).toEqual([
      { bucketKey: 'antibiotics', number: PPC },
      { bucketKey: 'weight-loss', number: '+16025550101' },
    ]);
  });

  it('two numbers for one bucket are fine', () => {
    expect(readPayPerCallNumbers(`antibiotics:${PPC},antibiotics:+16025550101`)).toHaveLength(2);
  });

  it.each([
    ['a pair without its colon', `antibiotics ${PPC}`],
    ['a number without its country code', 'antibiotics:4805550100'],
    ['a key in capitals', `Antibiotics:${PPC}`],
    ['no key', `:${PPC}`],
    ['a stray comma', `antibiotics:${PPC},`],
    ['one number twice - a number is one bucket\'s', `antibiotics:${PPC},weight-loss:${PPC}`],
  ])('%s is malformed: null, refused whole', (_, raw) => {
    expect(readPayPerCallNumbers(raw)).toBeNull();
  });
});

describe('which bucket a call came in for', () => {
  const NUMBERS = [
    { bucketKey: 'antibiotics', number: PPC },
    { bucketKey: 'weight-loss', number: '+16025550101' },
  ];

  it('the dialled number\'s bucket', () => {
    expect(payPerCallKey(PPC, NUMBERS)).toBe('antibiotics');
    expect(payPerCallKey('+16025550101', NUMBERS)).toBe('weight-loss');
  });

  it('the main number, or none at all, is no pay-per-call', () => {
    expect(payPerCallKey(MAIN, NUMBERS)).toBeNull();
    expect(payPerCallKey('', NUMBERS)).toBeNull();
    expect(payPerCallKey(PPC, [])).toBeNull();
  });

  it('the main number can be a pay-per-call number too - a laptop\'s dev number, its only one', () => {
    expect(payPerCallKey('+14805308582', [{ bucketKey: 'antibiotics', number: '+14805308582' }])).toBe('antibiotics');
  });
});

describe('the numbers pointed and checked beside the main one', () => {
  it('every pay-per-call number but the main number, which is pointed once', () => {
    const numbers = [
      { bucketKey: 'antibiotics', number: MAIN },
      { bucketKey: 'weight-loss', number: PPC },
    ];
    expect(numbersBesideMain(MAIN, numbers)).toEqual([{ bucketKey: 'weight-loss', number: PPC }]);
    expect(numbersBesideMain(MAIN, [])).toEqual([]);
  });
});

describe('who a call can make a lead of (E04)', () => {
  it('a US or Canadian number', () => {
    expect(callerCanBeLead('+16025550147')).toBe(true);
    expect(callerCanBeLead(' +14165550187 ')).toBe(true);
  });

  it.each([
    ['Twilio\'s stand-in for a hidden number', '+266696687'],
    ['anonymous', 'anonymous'],
    ['no number at all', ''],
    ['abroad', '+442079460958'],
  ])('not %s - nobody could call them back', (_, from) => {
    expect(callerCanBeLead(from)).toBe(false);
  });
});
