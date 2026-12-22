import { describe, expect, it } from 'vitest';
import { sourceLabel } from './source';

describe('a source in words', () => {
  it.each([
    ['WEBINTERFACE', 'Web interface'],
    ['API', 'API'],
    ['pay_per_call', 'Pay per call'],
    ['CORE-G-27', 'CORE-G-27'],
  ])('%s -> %s', (raw, words) => {
    expect(sourceLabel(raw)).toBe(words);
  });

  it('none is none', () => {
    expect(sourceLabel(null)).toBeNull();
  });
});
