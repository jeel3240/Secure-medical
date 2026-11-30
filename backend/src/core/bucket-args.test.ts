import { parseBucketArgs } from './bucket-args';

describe('parseBucketArgs - the bucket command (B34)', () => {
  it('reads calls on and off for a bucket', () => {
    expect(parseBucketArgs(['calls', 'antibiotics', 'on'])).toEqual({ which: 'calls', key: 'antibiotics', on: true });
    expect(parseBucketArgs(['calls', 'antibiotics', 'off'])).toEqual({ which: 'calls', key: 'antibiotics', on: false });
  });

  it('takes the key in lower case, as keys are written', () => {
    expect(parseBucketArgs(['calls', 'Antibiotics', 'on'])).toEqual({ which: 'calls', key: 'antibiotics', on: true });
  });

  it('refuses anything else, so the usage is printed rather than a guess acted on', () => {
    for (const args of [
      [],
      ['calls'],
      ['calls', 'antibiotics'],
      ['calls', 'antibiotics', 'ON'],
      ['calls', 'antibiotics', 'yes'],
      ['calls', ' ', 'on'],
      ['texts', 'antibiotics', 'on'],
      ['calls', 'antibiotics', 'on', 'now'],
    ]) {
      expect(parseBucketArgs(args)).toBeNull();
    }
  });
});
