/**
 * Download results with the columns picked (C30), docs/CALL-LISTS.md, "The
 * results": every column the first time, the address naming the ones picked, none
 * refused, and the ticks kept in this browser for the next download.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_RESULT_COLUMNS, resultsUrl } from '../../api/call-lists';
import { DownloadResults, PICKED_COLUMNS_KEY, readPickedColumns } from './DownloadResults';
import { RESULT_COLUMN_GROUPS } from './words';

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = (onClose = vi.fn()) => {
  render(<DownloadResults listId={7} onClose={onClose} />);
  return { dialog: screen.getByRole('dialog', { name: 'Download results' }), onClose };
};
const box = (dialog: HTMLElement, name: string) => within(dialog).getByRole('checkbox', { name }) as HTMLInputElement;
const href = (dialog: HTMLElement) => within(dialog).getByRole('link', { name: 'Download' }).getAttribute('href');

describe('Download results (C30)', () => {
  it('the first time: every column ticked, in its group, and the address the whole file', () => {
    const { dialog } = open();
    expect(within(dialog).getAllByRole('checkbox').every((b) => (b as HTMLInputElement).checked)).toBe(true);
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(25);
    expect(within(dialog).getByText('25 of 25 columns')).toBeTruthy();
    expect(within(dialog).getAllByRole('group').map((g) => g.querySelector('legend')?.textContent)).toEqual(RESULT_COLUMN_GROUPS.map((g) => g.title));
    expect(href(dialog)).toBe('/api/call-lists/7/results.csv');
  });

  it('a column unticked: the address names the rest, in the file\'s order', () => {
    const { dialog } = open();
    fireEvent.click(box(dialog, 'Phone'));
    expect(href(dialog)).toBe(`/api/call-lists/7/results.csv?columns=${ALL_RESULT_COLUMNS.filter((k) => k !== 'phone').join(',')}`);
    expect(within(dialog).getByText('24 of 25 columns')).toBeTruthy();
  });

  it('None, then two ticked: those two alone, in the file\'s order whatever the order ticked', () => {
    const { dialog } = open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'None' }));
    fireEvent.click(box(dialog, 'Result'));
    fireEvent.click(box(dialog, 'Customer ID'));
    expect(href(dialog)).toBe('/api/call-lists/7/results.csv?columns=customer_id,result');
  });

  it('none ticked: Download cannot be pressed; All ticks every one again', () => {
    const { dialog } = open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'None' }));
    expect(within(dialog).queryByRole('link', { name: 'Download' })).toBeNull();
    expect((within(dialog).getByRole('button', { name: 'Download' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'All' }));
    expect(href(dialog)).toBe('/api/call-lists/7/results.csv');
  });

  it('Download keeps the ticks for the next time, and closes the window', async () => {
    vi.useFakeTimers();
    const { dialog, onClose } = open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'None' }));
    fireEvent.click(box(dialog, 'Customer ID'));
    fireEvent.click(box(dialog, 'On DNC Now'));
    // The browser's download itself is not jsdom's: the click's own work alone.
    dialog.addEventListener('click', (e) => e.preventDefault());
    fireEvent.click(within(dialog).getByRole('link', { name: 'Download' }));
    vi.runAllTimers();
    vi.useRealTimers();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(JSON.parse(window.localStorage.getItem(PICKED_COLUMNS_KEY)!)).toEqual(['customer_id', 'on_dnc']);
    cleanup();
    const again = open();
    expect(href(again.dialog)).toBe('/api/call-lists/7/results.csv?columns=customer_id,on_dnc');
  });

  it('Cancel keeps nothing', () => {
    const { dialog, onClose } = open();
    fireEvent.click(box(dialog, 'Phone'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(PICKED_COLUMNS_KEY)).toBeNull();
  });

  it('what was kept read with care: unknown keys dropped, nothing or rubbish read as every column, storage closed too', () => {
    window.localStorage.setItem(PICKED_COLUMNS_KEY, JSON.stringify(['salary', 'tries', 'phone']));
    expect(readPickedColumns()).toEqual(['phone', 'tries']);
    window.localStorage.setItem(PICKED_COLUMNS_KEY, JSON.stringify(['salary']));
    expect(readPickedColumns()).toEqual(ALL_RESULT_COLUMNS);
    window.localStorage.setItem(PICKED_COLUMNS_KEY, '{not json');
    expect(readPickedColumns()).toEqual(ALL_RESULT_COLUMNS);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('closed');
    });
    expect(readPickedColumns()).toEqual(ALL_RESULT_COLUMNS);
  });

  it('the address: every column is the plain file', () => {
    expect(resultsUrl(3, ALL_RESULT_COLUMNS)).toBe('/api/call-lists/3/results.csv');
    expect(resultsUrl(3, ['tries'])).toBe('/api/call-lists/3/results.csv?columns=tries');
  });
});
