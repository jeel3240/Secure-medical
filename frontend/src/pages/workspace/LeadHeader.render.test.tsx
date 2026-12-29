/**
 * The header card, the timeline page's summary and the SMS box with buckets
 * (B30): the person's buckets under the phone line and as a summary row, and the
 * warning naming whose questions a text would stop - only with more than one
 * bucket, so today's single-bucket pages are as they were.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { LeadDetail } from '../../api/workspace';
import { SummaryBuckets } from '../LeadTimelinePage';
import { LeadHeader } from './LeadHeader';
import { SmsCompose } from './SmsCompose';
import type { LeadCall } from './useLeadCall';

// The Call button reads the server's call settings and the incoming-call state; neither is this test's.
vi.mock('./CallControl', () => ({ CallControl: () => null }));

const NOW = new Date('2026-12-01T19:00:00Z');
const CALL = {} as LeadCall;

const lead = (over: Partial<LeadDetail> = {}): LeadDetail => ({
  id: 7,
  phone: '+15550000142',
  firstName: 'Jordan',
  lastName: 'Meyer',
  email: null,
  source: 'API',
  receivedAt: '2026-12-01T18:00:00Z',
  conversation: {
    id: 3,
    status: 'open',
    step: 10,
    score: 10,
    tier: null,
    expiresAt: null,
    agentTookOverAt: null,
    phoneTookOverAt: null,
    question: 'Q1',
    flow: 'weightloss',
    endOutcome: null,
  },
  chips: [],
  breakdown: [],
  buckets: [
    { key: 'weightloss', name: 'Weight loss', current: true, held: false },
    { key: 'antibiotics', name: 'Antibiotics', current: false, held: false },
  ],
  bucketCount: 2,
  claimedBy: null,
  closed: null,
  aiCallback: null,
  flags: { dnc: false, needsReview: false, unread: false, expired: false, missedCall: false, missedYes: false, mayText: true },
  ...over,
});

const one = { buckets: [{ key: 'antibiotics', name: 'Antibiotics', current: true, held: false }], bucketCount: 1 };

describe('the header card', () => {
  it('several buckets: the person\'s as badges, the current one first', () => {
    const { container } = render(<LeadHeader lead={lead()} mine now={NOW} call={CALL} />);
    expect([...container.querySelectorAll('.lead-head__who .badge')].map((b) => b.textContent)).toEqual(['Weight loss', 'Antibiotics']);
  });

  it('one bucket in all: no badge - the card as it was', () => {
    const { container } = render(<LeadHeader lead={lead(one)} mine now={NOW} call={CALL} />);
    expect(container.querySelectorAll('.badge')).toHaveLength(0);
    expect(screen.getByRole('heading', { name: 'Jordan Meyer' })).toBeTruthy();
  });
});

describe('the SMS box\'s warning', () => {
  const typed = (detail: LeadDetail) => {
    render(<SmsCompose lead={detail} refresh={async () => undefined} canAct />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'Hi' } });
  };

  it('several buckets: whose questions it stops - the current bucket\'s', () => {
    typed(lead());
    expect(screen.getByText(/Sending stops the automated Weight loss questions for this lead\./)).toBeTruthy();
  });

  it('one bucket in all: as it always said', () => {
    typed(lead(one));
    expect(screen.getByText(/Sending stops the automated questions for this lead\./)).toBeTruthy();
  });
});

describe('the timeline page\'s summary', () => {
  it('several buckets: a Buckets row, the badges in it', () => {
    const { container } = render(<dl><SummaryBuckets lead={lead()} /></dl>);
    expect([...container.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['Buckets']);
    expect([...container.querySelectorAll('dd .badge')].map((b) => b.textContent)).toEqual(['Weight loss', 'Antibiotics']);
  });

  it('one bucket in all, or none to show: no row', () => {
    expect(render(<dl><SummaryBuckets lead={one} /></dl>).container.querySelectorAll('dt')).toHaveLength(0);
    expect(render(<dl><SummaryBuckets lead={{ buckets: [], bucketCount: 2 }} /></dl>).container.querySelectorAll('dt')).toHaveLength(0);
  });
});
