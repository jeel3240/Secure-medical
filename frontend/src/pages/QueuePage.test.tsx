import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueueLead, QueueResponse } from '../api/leads';
import { answersTitle, orderText, QueuePage, showBuckets } from './QueuePage';

const listQueue = vi.fn();
vi.mock('../api/leads', () => ({
  listQueue: (query: unknown) => listQueue(query),
  claimLead: vi.fn(),
}));
vi.mock('../api/calls', () => ({ getCallConfig: () => Promise.resolve({ enabled: false, callerId: null, autoCalls: false }) }));

const answers = [
  { key: 'q1', heading: 'Requested info', label: 'Yes' },
  { key: 'q2', heading: 'Used telemedicine', label: 'No' },
  { key: 'q3', heading: 'Next step', label: 'Talk to an agent' },
];

describe('a lead\'s answers in the queue', () => {
  it('name their questions on hover', () => {
    expect(answersTitle(answers)).toBe('Requested info: Yes\nUsed telemedicine: No\nNext step: Talk to an agent');
  });

  it('name nothing when nothing has been answered', () => {
    expect(answersTitle([])).toBeUndefined();
  });
});

describe('the order, as the page states it', () => {
  it('a "yes" nobody took, a new caller nobody answered and Seri\'s due call backs first, then the tiers, newest first - T22, A16, B01, E03', () => {
    expect(orderText(true)).toBe("Missed transfers, missed new callers and Seri's due call backs first, then Hot, Warm and Low, newest first.");
  });

  it('with automated calls off, no transfers to miss - a missed new caller still first', () => {
    expect(orderText(false)).toBe('Missed new callers first, then Hot, Warm and Low, newest first.');
  });
});

const ANTIBIOTICS = { key: 'antibiotics', name: 'Antibiotics' };
const WEIGHT_LOSS = { key: 'weightloss', name: 'Weight loss' };
const row = (id: number, bucket: QueueLead['bucket']): QueueLead => ({
  id,
  phone: '+15551000001',
  firstName: 'Jordan',
  lastName: 'Miller',
  source: 'CORE-G-27',
  bucket,
  receivedAt: '2026-09-26T12:00:00.000Z',
  score: 90,
  tier: 'HOT',
  answers: [],
  conversationStatus: 'completed',
  tag: null,
});
const page = (leads: QueueLead[], buckets: QueueResponse['buckets']): QueueResponse => ({
  leads,
  counts: { all: leads.length, HOT: leads.length },
  sources: ['CORE-G-27'],
  buckets,
  total: leads.length,
  limit: 100,
});

describe('buckets on the queue (B27)', () => {
  beforeEach(() => listQueue.mockReset());

  it('named only with more than one bucket', () => {
    expect(showBuckets(undefined)).toBe(false);
    expect(showBuckets([{ ...ANTIBIOTICS, n: 4 }])).toBe(false);
    expect(showBuckets([{ ...ANTIBIOTICS, n: 4 }, { ...WEIGHT_LOSS, n: 0 }])).toBe(true);
  });

  it('one bucket: no Bucket column, no Bucket filter - the screen as it was', async () => {
    listQueue.mockResolvedValue(page([row(1, ANTIBIOTICS)], [{ ...ANTIBIOTICS, n: 1 }]));
    render(<MemoryRouter><QueuePage /></MemoryRouter>);
    await screen.findByText('Jordan M.');
    expect(screen.queryByRole('columnheader', { name: 'Bucket' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Bucket' })).toBeNull();
  });

  it('two: a Bucket column after Lead with each lead\'s, and a filter of every bucket with its count', async () => {
    listQueue.mockResolvedValue(page([row(1, ANTIBIOTICS), row(2, WEIGHT_LOSS)], [{ ...ANTIBIOTICS, n: 1 }, { ...WEIGHT_LOSS, n: 1 }]));
    render(<MemoryRouter><QueuePage /></MemoryRouter>);
    await screen.findAllByText('Jordan M.');
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers.slice(1, 3)).toEqual(['Lead', 'Bucket']);
    expect(screen.getAllByRole('cell').map((c) => c.textContent)).toEqual(expect.arrayContaining(['Antibiotics', 'Weight loss']));
    const filter = screen.getByRole('combobox', { name: 'Bucket' });
    expect([...filter.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['All buckets', 'Antibiotics (1)', 'Weight loss (1)']);
  });

  it('choosing one asks the queue for that bucket alone', async () => {
    listQueue.mockResolvedValue(page([row(1, ANTIBIOTICS), row(2, WEIGHT_LOSS)], [{ ...ANTIBIOTICS, n: 1 }, { ...WEIGHT_LOSS, n: 1 }]));
    render(<MemoryRouter><QueuePage /></MemoryRouter>);
    expect(listQueue.mock.calls[0][0]).toMatchObject({ bucket: undefined });
    fireEvent.change(await screen.findByRole('combobox', { name: 'Bucket' }), { target: { value: 'weightloss' } });
    await waitFor(() => expect(listQueue.mock.calls[listQueue.mock.calls.length - 1][0]).toMatchObject({ bucket: ['weightloss'] }));
  });
});

describe('the source in words (E05)', () => {
  beforeEach(() => listQueue.mockReset());

  it('"Called in" in the row and the filter - the filter asking by the raw value', async () => {
    listQueue.mockResolvedValue({
      ...page([{ ...row(1, ANTIBIOTICS), source: 'called_in', conversationStatus: 'called_in', score: 0, tier: null }], [{ ...ANTIBIOTICS, n: 1 }]),
      sources: ['called_in'],
    });
    render(<MemoryRouter><QueuePage /></MemoryRouter>);
    const filter = await screen.findByRole('combobox', { name: 'Source' });
    await waitFor(() => expect(screen.getAllByText('Called in').length).toBe(2));
    fireEvent.change(filter, { target: { value: 'called_in' } });
    await waitFor(() => expect(listQueue.mock.calls[listQueue.mock.calls.length - 1][0]).toMatchObject({ source: ['called_in'] }));
  });
});
