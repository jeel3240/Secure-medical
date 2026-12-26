/**
 * The lead's name and email on its header (E06, PAY-PER-CALL.md "Name and
 * email"): only the agent holding it may edit them; Save sends what was typed and
 * the page reads the lead again; a refusal shows under its box; Cancel keeps
 * nothing.
 */
import { AxiosError, AxiosHeaders } from 'axios';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LeadDetail } from '../../api/workspace';
import { LeadHeader } from './LeadHeader';
import type { LeadCall } from './useLeadCall';

vi.mock('./CallControl', () => ({ CallControl: () => null }));
const saveLeadDetails = vi.fn();
vi.mock('../../api/workspace', async (original) => ({
  ...(await original<typeof import('../../api/workspace')>()),
  saveLeadDetails: (...a: unknown[]) => saveLeadDetails(...a),
}));

const NOW = new Date('2026-12-22T19:00:00Z');
const CALL = {} as LeadCall;
const CALLER: LeadDetail = {
  id: 7,
  phone: '+15550000142',
  firstName: null,
  lastName: null,
  email: null,
  source: 'called_in',
  receivedAt: '2026-12-22T18:59:00Z',
  conversation: null,
  chips: [],
  breakdown: [],
  buckets: [{ key: 'antibiotics', name: 'Antibiotics', current: true, held: false }],
  bucketCount: 1,
  claimedBy: null,
  closed: null,
  aiCallback: null,
  flags: { dnc: false, needsReview: false, unread: false, expired: false, missedCall: false, missedYes: false, mayText: true },
};

/** A 400 `invalid_details`, as the server answers one. */
function refused(faults: Record<string, string>) {
  const response = { status: 400, statusText: 'Bad Request', headers: {}, config: { headers: new AxiosHeaders() }, data: { error: 'invalid_details', faults, message: 'Check the name and email.' } };
  return new AxiosError('Request failed', 'ERR_BAD_REQUEST', undefined, undefined, response);
}

beforeEach(() => saveLeadDetails.mockReset());

describe("a lead's name and email (E06)", () => {
  it('a caller with a number alone: the number as the name, and "Called in"', () => {
    render(<LeadHeader lead={CALLER} mine now={NOW} call={CALL} />);
    expect(screen.getByRole('heading', { name: '(555) 000-0142' })).toBeDefined();
    expect(screen.getByText('Called in')).toBeDefined();
  });

  it('the email, once there is one, on the line under the name', () => {
    render(<LeadHeader lead={{ ...CALLER, email: 'priya@example.com' }} mine now={NOW} call={CALL} />);
    expect(screen.getByText('priya@example.com')).toBeDefined();
  });

  it('Edit only for the agent holding the lead', () => {
    render(<LeadHeader lead={CALLER} mine={false} now={NOW} call={CALL} />);
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('Save sends what was typed, closes the form, and has the page read the lead again', async () => {
    saveLeadDetails.mockResolvedValue(undefined);
    const saved = vi.fn();
    render(<LeadHeader lead={CALLER} mine now={NOW} call={CALL} onDetailsSaved={saved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'Priya' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'priya@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(saveLeadDetails).toHaveBeenCalledWith(7, { firstName: 'Priya', lastName: '', email: 'priya@example.com' });
    expect(screen.queryByRole('form', { name: 'Edit name and email' })).toBeNull();
  });

  it('refused: the fault under its box, the form kept open', async () => {
    saveLeadDetails.mockRejectedValueOnce(refused({ email: 'invalid' }));
    const saved = vi.fn();
    render(<LeadHeader lead={CALLER} mine now={NOW} call={CALL} onDetailsSaved={saved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'priya at example' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter an email address.')).toBeDefined();
    expect(saved).not.toHaveBeenCalled();
    expect(screen.getByRole('form', { name: 'Edit name and email' })).toBeDefined();
  });

  it('Cancel keeps nothing', () => {
    render(<LeadHeader lead={CALLER} mine now={NOW} call={CALL} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'Priya' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(saveLeadDetails).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: '(555) 000-0142' })).toBeDefined();
  });
});
