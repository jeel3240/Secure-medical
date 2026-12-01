/**
 * The person's buckets as badges (B30): with more than one bucket only; the
 * current one first and plain, the others quieter, a held one marked.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { LeadBucket } from '../api/workspace';
import { BucketBadges, bucketBadgeLabel } from './BucketBadges';

const WEIGHT: LeadBucket = { key: 'weightloss', name: 'Weight loss', current: true, held: false };
const ANTIBIOTICS: LeadBucket = { key: 'antibiotics', name: 'Antibiotics', current: false, held: false };
const HELD: LeadBucket = { key: 'skincare', name: 'Skin care', current: false, held: true };

describe('the person\'s buckets', () => {
  it('one bucket in all: nothing - the card as it was', () => {
    const { container } = render(<BucketBadges buckets={[{ ...ANTIBIOTICS, current: true }]} bucketCount={1} />);
    expect(container.innerHTML).toBe('');
  });

  it('several buckets: a badge each, in the order given - the current one plain, the others quieter, a held one marked', () => {
    const { container } = render(<BucketBadges buckets={[WEIGHT, ANTIBIOTICS, HELD]} bucketCount={3} />);
    const badges = [...container.querySelectorAll('.badge')].map((b) => [b.textContent, b.className]);
    expect(badges).toEqual([
      ['Weight loss', 'badge badge--neutral'],
      ['Antibiotics', 'badge badge--muted'],
      ['Skin care · held', 'badge badge--warning'],
    ]);
  });

  it('a person in one bucket of several: its one badge', () => {
    render(<BucketBadges buckets={[WEIGHT]} bucketCount={2} />);
    expect(screen.getByText('Weight loss')).toBeTruthy();
  });

  it('none to show - no arrival, no conversation: nothing', () => {
    const { container } = render(<BucketBadges buckets={[]} bucketCount={2} />);
    expect(container.innerHTML).toBe('');
  });

  it('the label: its name, "held" after it when held', () => {
    expect([bucketBadgeLabel(WEIGHT), bucketBadgeLabel(HELD)]).toEqual(['Weight loss', 'Skin care · held']);
  });
});
