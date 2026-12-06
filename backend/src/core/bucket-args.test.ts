import { callsRefusal, callsRefusalText, parseBucketArgs } from './bucket-args';

describe('parseBucketArgs - the bucket command (B34, B21, B26)', () => {
  it('reads texts on and off for a bucket (B26)', () => {
    expect(parseBucketArgs(['texts', 'weightloss', 'on'])).toEqual({ which: 'texts', key: 'weightloss', on: true });
    expect(parseBucketArgs(['texts', 'Weightloss', 'off'])).toEqual({ which: 'texts', key: 'weightloss', on: false });
  });

  it('reads calls on and off for a bucket', () => {
    expect(parseBucketArgs(['calls', 'antibiotics', 'on'])).toEqual({ which: 'calls', key: 'antibiotics', on: true });
    expect(parseBucketArgs(['calls', 'antibiotics', 'off'])).toEqual({ which: 'calls', key: 'antibiotics', on: false });
  });

  it('takes the key in lower case, as keys are written', () => {
    expect(parseBucketArgs(['calls', 'Antibiotics', 'on'])).toEqual({ which: 'calls', key: 'antibiotics', on: true });
  });

  it('reads a main group for a bucket (B21): the name as given, its ends trimmed, the key in lower case', () => {
    expect(parseBucketArgs(['group', 'Antibiotics', 'Antibiotics'])).toEqual({ which: 'group', key: 'antibiotics', groupName: 'Antibiotics' });
    expect(parseBucketArgs(['group', 'weightloss', ' Weight loss '])).toEqual({ which: 'group', key: 'weightloss', groupName: 'Weight loss' });
  });

  it('refuses anything else, so the usage is printed rather than a guess acted on', () => {
    for (const args of [
      [],
      ['calls'],
      ['calls', 'antibiotics'],
      ['calls', 'antibiotics', 'ON'],
      ['calls', 'antibiotics', 'yes'],
      ['calls', ' ', 'on'],
      ['texts', 'antibiotics', 'ON'],
      ['texts', 'antibiotics'],
      ['text', 'antibiotics', 'on'],
      ['calls', 'antibiotics', 'on', 'now'],
      ['group', 'antibiotics'],
      ['group', 'antibiotics', '  '],
      ['group', ' ', 'Antibiotics'],
      ['group', 'antibiotics', 'Bucket', 'test'],
    ]) {
      expect(parseBucketArgs(args)).toBeNull();
    }
  });
});

describe('callsRefusal - why calls cannot be switched on (B58)', () => {
  it('on without the key, or for a bucket with no pack: refused - the key first', () => {
    expect(callsRefusal(true, false, { packed: true })).toBe('no_key');
    expect(callsRefusal(true, false, { packed: false })).toBe('no_key');
    expect(callsRefusal(true, true, { packed: false })).toBe('no_pack');
  });

  it('on with both: allowed; off: always allowed - calls can always be stopped', () => {
    expect(callsRefusal(true, true, { packed: true })).toBeNull();
    expect(callsRefusal(false, false, { packed: false })).toBeNull();
  });
});

describe('callsRefusalText - what the command and the website say (B58)', () => {
  it('no key: Seri cannot take the bucket\'s calls', () => {
    expect(callsRefusalText('no_key', 'Hair care')).toBe("OPENAI_API_KEY is not set on the server, so Seri cannot take the Hair care calls.");
  });

  it('no pack: she cannot take them without one', () => {
    expect(callsRefusalText('no_pack', 'Hair care')).toBe("Hair care has no knowledge pack: its calls are Seri's, and she cannot take them without one.");
  });
});
