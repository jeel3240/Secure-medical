/**
 * The SMS box on the lead's page: shut for a number on the DNC list, and for a lead
 * with no permission to be texted - one who called us (F03, docs/PERMISSIONS.md) -
 * each with its one line and nothing to type in; open otherwise.
 */
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { LeadDetail } from '../../api/workspace';
import { SmsCompose } from './SmsCompose';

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

const flags = (over: Partial<LeadDetail['flags']>) => ({ flags: { ...lead().flags, ...over } });
const box = (detail: LeadDetail) => render(<SmsCompose lead={detail} refresh={async () => undefined} canAct />).container;

describe('the SMS box', () => {
  it('a lead who may be texted: a box to type in', () => {
    const shown = box(lead());
    expect(shown.querySelector('textarea')).not.toBeNull();
    expect(shown.querySelector('.composer__blocked')).toBeNull();
  });

  it('a lead with no permission to be texted - one who called us: shut, saying why', () => {
    const shown = box(lead(flags({ mayText: false })));
    expect(shown.querySelector('textarea')).toBeNull();
    expect(shown.querySelector('.composer__blocked')?.textContent).toBe('Texting is off - no permission to text this number.');
  });

  it('a number on the DNC list: shut for that, first', () => {
    const shown = box(lead(flags({ dnc: true, mayText: false })));
    expect(shown.querySelector('textarea')).toBeNull();
    expect(shown.querySelector('.composer__blocked')?.textContent).toBe('Texting is blocked - this number is on the do-not-call list.');
  });
});
