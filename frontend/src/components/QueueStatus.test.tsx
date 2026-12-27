/**
 * The queue's statuses, each an icon and the words - Jeel,
 * 2026-09-28. The icon says which status it is; Inbound reply is also bold,
 * because a lead has written to us and nobody has read it.
 */
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { QueueTag } from '../api/leads';
import { QueueStatus, tagText } from './QueueStatus';
import { TierSignal } from './TierSignal';

const renderTag = (tag: QueueTag) => {
  const { container } = render(<QueueStatus tag={tag} />);
  const status = container.querySelector('.status')!;
  const icon = container.querySelector('svg.status__icon');
  return {
    text: status.textContent,
    icon: [...(icon?.classList ?? [])].find((c) => c.startsWith('status__icon--'))?.replace('status__icon--', ''),
    bold: status.classList.contains('status--strong'),
  };
};

describe('statuses', () => {
  it.each<[string, QueueTag, string, string, boolean]>([
    ['someone working it', { kind: 'working', agentId: 2, agentName: 'nora' }, 'Working – nora', 'half', false],
    ['an unread reply', { kind: 'inbound_reply' }, 'Inbound reply', 'inbound', true],
    ['a call nobody answered', { kind: 'missed_call' }, 'Missed call', 'missed', true],
    ['a lead who asked to hear from a rep', { kind: 'wants_call' }, 'Wants a call', 'phone', false],
    ['replies nobody understood', { kind: 'needs_review' }, 'Needs review', 'warning', false],
    ['held for a second bucket (B28): a review too, so its triangle', { kind: 'two_buckets' }, 'Needs review · 2 buckets', 'warning', false],
    ['a callback booked', { kind: 'callback', agentId: 21, agentName: 'Maya Chen' }, 'Callback – Maya Chen', 'clock', false],
    ['a call back Seri booked, nobody\'s yet (A16)', { kind: 'callback' }, 'Callback', 'clock', false],
    ['one whose time has come: bold, like a call we owe', { kind: 'callback', due: true }, 'Callback', 'clock', true],
  ])('%s: its own icon, and the words', (_, tag, text, icon, bold) => {
    expect(renderTag(tag)).toEqual({ text, icon, bold });
  });

  it('draws no dot any more', () => {
    const { container } = render(<QueueStatus tag={{ kind: 'needs_review' }} />);
    expect(container.querySelector('.status__mark')).toBeNull();
  });

  it('gives a callback today just the time, and another day the date too', () => {
    const today = new Date();
    today.setHours(20, 13, 0, 0);
    expect(tagText({ kind: 'callback', agentName: 'Maya Chen', at: today.toISOString() })).toMatch(
      /^Callback – Maya Chen · 8:13\sPM$/
    );
    const later = new Date(today);
    later.setDate(later.getDate() + 3);
    expect(tagText({ kind: 'callback', agentName: 'Maya Chen', at: later.toISOString() })).toMatch(
      /^Callback – Maya Chen · [A-Z][a-z]{2} \d{1,2}, 8:13\sPM$/
    );
  });

  it('Wants a call with the time they gave Seri - the day and the hour, the minutes only when not on it (F16)', () => {
    const now = new Date();
    const at = new Date(now);
    at.setDate(at.getDate() + 2);
    at.setHours(10, 0, 0, 0);
    const day = at.toLocaleDateString(undefined, { weekday: 'short' });
    expect(tagText({ kind: 'wants_call', at: at.toISOString() })).toMatch(new RegExp(`^Wants a call · ${day} 10\\sAM$`));
    at.setMinutes(30);
    expect(tagText({ kind: 'wants_call', at: at.toISOString() })).toMatch(new RegExp(`^Wants a call · ${day} 10:30\\sAM$`));
    const far = new Date(now);
    far.setDate(far.getDate() + 10);
    far.setHours(10, 0, 0, 0);
    expect(tagText({ kind: 'wants_call', at: far.toISOString() })).toMatch(/^Wants a call · [A-Z][a-z]{2} \d{1,2}, 10\sAM$/);
  });

  it('their time come: bold, as a call we owe', () => {
    expect(renderTag({ kind: 'wants_call', at: new Date().toISOString(), due: true }).bold).toBe(true);
    expect(renderTag({ kind: 'wants_call', at: new Date().toISOString() }).bold).toBe(false);
  });

  it('a call back Seri booked with nobody\'s name yet: the time alone (A16)', () => {
    const today = new Date();
    today.setHours(15, 0, 0, 0);
    expect(tagText({ kind: 'callback', at: today.toISOString(), due: true })).toMatch(/^Callback · 3:00\sPM$/);
  });

  it('names the holder with an en dash, as drawn', () => {
    expect(tagText({ kind: 'working', agentId: 2, agentName: 'nora' })).toBe('Working – nora');
  });
});

describe('tier signal', () => {
  it.each([
    ['HOT', 3, 'Hot'],
    ['WARM', 2, 'Warm'],
    ['LOW', 1, 'Low'],
  ])('%s lights %i of 3 bars and says %s', (tier, lit, word) => {
    const { container } = render(<TierSignal tier={tier} />);
    expect(container.querySelectorAll('.tier-signal__bar')).toHaveLength(3);
    expect(container.querySelectorAll('.tier-signal__bar--on')).toHaveLength(lit);
    expect(container.textContent).toBe(word);
  });

  it('shows a hyphen when there is no tier', () => {
    const { container } = render(<TierSignal tier={null} />);
    expect(container.textContent).toBe('-');
    expect(container.querySelector('svg')).toBeNull();
  });
});
