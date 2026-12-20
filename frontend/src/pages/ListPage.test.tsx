/**
 * A list's page (C21), docs/CALL-LISTS.md, "The Lists page". The requests are
 * replaced: the numbers, each state's buttons, the customers and their filters,
 * search and pages, and the lines edited and saved.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, type AxiosResponse } from 'axios';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListCustomerRow, ListState, ListSummary } from '../api/call-lists';
import { readListView, writeListView } from '../lib/list-view';
import { ListPage, listNumbers } from './ListPage';
import { resultText } from './lists/words';

const getList = vi.fn();
const getListCustomers = vi.fn();
const getListLines = vi.fn();
const changeLines = vi.fn();
const moveList = vi.fn();
vi.mock('../api/call-lists', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/call-lists')>()),
  getList: (...a: unknown[]) => getList(...a),
  getListCustomers: (...a: unknown[]) => getListCustomers(...a),
  getListLines: (...a: unknown[]) => getListLines(...a),
  changeLines: (...a: unknown[]) => changeLines(...a),
  moveList: (...a: unknown[]) => moveList(...a),
}));

const failed = (status: number, data: unknown = {}) =>
  new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, undefined, { status, data } as AxiosResponse);

const LINES = {
  message: 'Hi {first_name}, this is {caller_name} with eDrugstore.',
  ask: 'Press 1 to talk to someone now. Press 2 for an SMS link to fill out the form.',
  formSent: 'Thank you. Goodbye.',
  voicemail: 'Hi, I will call you back {next_call}.',
  lastVoicemail: 'Hi, thank you.',
  goodbye: 'Goodbye.',
  formText: 'eDrugstore: {link}',
};

function summary(state: ListState, values: Partial<ListSummary> = {}): ListSummary {
  return {
    id: 7,
    name: 'December customers',
    bucket: { key: 'antibiotics', name: 'Antibiotics' },
    fileName: 'december.csv',
    state,
    uploadedBy: { id: 4, name: 'Rep' },
    createdAt: '2026-12-15T17:00:00.000Z',
    startedAt: null,
    doneAt: null,
    rows: 135,
    toCall: 61,
    results: { reached: 30, formSent: 12, formFilled: 4, notReached: 8, stoppedDnc: 1, stoppedLead: 2 },
    setAside: { dnc: 2, bad_number: 3, duplicate: 0, already_lead: 0, other_list: 0 },
    statuses: { sms: 3, email: 2, remove: 1 },
    ...values,
  };
}

function customer(id: number, values: Partial<ListCustomerRow> = {}): ListCustomerRow {
  return {
    id,
    row: id,
    customerId: `C-${id}`,
    firstName: `Name ${id}`,
    phone: `+1555555${String(100 + id).padStart(4, '0')}`,
    phoneGiven: '555-555-0101',
    tries: 0,
    result: null,
    setAside: null,
    status: null,
    ...values,
  };
}

const page = (customers: ListCustomerRow[], total = customers.length, at = 1) => ({ customers, total, page: at, pageSize: 50 });

beforeEach(() => {
  getList.mockReset().mockResolvedValue(summary('calling'));
  getListCustomers.mockReset().mockResolvedValue(
    page([
      customer(1, { firstName: 'Test', customerId: 'C-001', phone: '+15555550101', tries: 2, result: 'reached', status: 'sms' }),
      customer(2, { firstName: 'Sample', result: 'stopped_lead' }),
      customer(3, { firstName: 'Bad', phone: null, phoneGiven: 'not a phone', setAside: 'bad_number' }),
      customer(4, { firstName: null }),
    ])
  );
  getListLines.mockReset().mockResolvedValue({ lines: LINES });
  changeLines.mockReset().mockResolvedValue({ changed: ['message'] });
  moveList.mockReset().mockResolvedValue(summary('paused'));
});
afterEach(cleanup);

/** Where the page is now - its path and its address's filters. */
function Where() {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}

function open(at = '/lists/7') {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/lists/:id" element={<ListPage />} />
        <Route path="/lists/customers/:id" element={<p>A customer's page</p>} />
        <Route path="/lists" element={<p>The Lists page</p>} />
      </Routes>
      <Where />
    </MemoryRouter>
  );
}

const where = () => screen.getByTestId('where').textContent;

describe('the list', () => {
  it('its name, state, bucket, who uploaded it, and every number - each result, stopped, set aside and the statuses', async () => {
    open();
    expect(await screen.findByRole('heading', { name: 'December customers' })).toBeTruthy();
    expect(getList).toHaveBeenCalledWith(7);
    expect(screen.getByText('Calling')).toBeTruthy();
    expect(screen.getByText(/Antibiotics · uploaded by Rep/)).toBeTruthy();
    const numbers = within(screen.getByRole('region', { name: 'The numbers' }));
    const shown = numbers.getAllByText(/./, { selector: '.stats__label' }).map((label) => {
      const item = label.parentElement!;
      return [label.textContent, item.querySelector('.stats__value')!.textContent, item.querySelector('.stats__sub')?.textContent ?? null];
    });
    expect(shown).toEqual([
      ['Rows', '135', 'december.csv'],
      ['To call', '61', null],
      ['Reached', '30', null],
      ['Form sent', '12', null],
      ['Form filled', '4', null],
      ['Not reached', '8', null],
      ['Stopped', '3', '1 DNC · 2 became a lead'],
      ['Set aside', '5', '2 DNC · 3 Bad number'],
      ['Statuses', '6', 'SMS 3 · Email 2 · Remove 1'],
    ]);
  });

  it('none stopped, set aside or chosen: no words under those', () => {
    const quiet = summary('draft', {
      results: { reached: 0, formSent: 0, formFilled: 0, notReached: 0, stoppedDnc: 0, stoppedLead: 0 },
      setAside: { dnc: 0, bad_number: 0, duplicate: 0, already_lead: 0, other_list: 0 },
      statuses: { sms: 0, email: 0, remove: 0 },
    });
    expect(listNumbers(quiet).filter((n) => n.label !== 'Rows').map((n) => n.sub)).toEqual(Array(8).fill(null));
  });

  it('no such list: says so', async () => {
    getList.mockRejectedValue(failed(404, { error: 'not_found', message: 'No such list.' }));
    open();
    expect(await screen.findByText('Could not load the list. No such list.')).toBeTruthy();
  });

  it('an id that is no list: says so, nothing asked', async () => {
    open('/lists/x');
    expect(await screen.findByText('No such list.')).toBeTruthy();
    expect(getList).not.toHaveBeenCalled();
    expect(getListCustomers).not.toHaveBeenCalled();
  });

  it('Download results: the columns picked first, then the results file, in any state (C25, C30)', async () => {
    window.localStorage.clear();
    getList.mockResolvedValue(summary('done'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Download results' }));
    const dialog = screen.getByRole('dialog', { name: 'Download results' });
    const link = within(dialog).getByRole('link', { name: 'Download' });
    expect(link.getAttribute('href')).toBe('/api/call-lists/7/results.csv');
    expect(link.hasAttribute('download')).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Back to lists', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: '← Back to lists' }));
    expect(where()).toBe('/lists');
  });
});

describe('its buttons, by state', () => {
  const buttonsFor = async (state: ListState) => {
    getList.mockResolvedValue(summary(state));
    open();
    await screen.findByRole('heading', { name: 'December customers' });
    const header = screen.getByRole('heading', { name: 'December customers' }).closest('.page-header') as HTMLElement;
    const names = within(header)
      .queryAllByRole('button')
      .map((b) => b.textContent);
    cleanup();
    return names;
  };

  it('a draft: Start and Cancel list; calling: Pause; paused: Resume; done and cancelled: none - Download results in every state', async () => {
    expect(await buttonsFor('draft')).toEqual(['Download results', 'Start', 'Cancel list']);
    expect(await buttonsFor('calling')).toEqual(['Download results', 'Pause']);
    expect(await buttonsFor('paused')).toEqual(['Download results', 'Resume']);
    expect(await buttonsFor('done')).toEqual(['Download results']);
    expect(await buttonsFor('cancelled')).toEqual(['Download results']);
  });

  it('Start asks first, then starts the list and reads it again', async () => {
    getList.mockResolvedValue(summary('draft'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    expect(moveList).not.toHaveBeenCalled();
    const confirm = await screen.findByRole('dialog');
    expect(within(confirm).getByText(/Its customers are called from now on/)).toBeTruthy();
    const reads = getList.mock.calls.length;
    fireEvent.click(within(confirm).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(moveList).toHaveBeenCalledWith(7, 'start'));
    await waitFor(() => expect(getList.mock.calls.length).toBeGreaterThan(reads));
    expect(screen.queryByText(/start done/)).toBeNull();
  });

  it('Cancel list asks first too', async () => {
    getList.mockResolvedValue(summary('draft'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel list' }));
    const confirm = await screen.findByRole('dialog');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel list' }));
    await waitFor(() => expect(moveList).toHaveBeenCalledWith(7, 'cancel'));
  });

  it('Pause goes at once: a list must stop when asked', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(moveList).toHaveBeenCalledWith(7, 'pause'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a refused Resume in words: list calls off', async () => {
    getList.mockResolvedValue(summary('paused'));
    moveList.mockRejectedValue(failed(409, { error: 'lists_off', message: 'List calls are off on this server.' }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Resume' }));
    expect(await screen.findByText('List calls are off on this server, so a list cannot start or resume.')).toBeTruthy();
  });
});

describe('its customers', () => {
  it('each with its row, first name, Customer ID, phone, tries, result and status - a bad number as the file gave it', async () => {
    open();
    await screen.findByText('Test');
    expect(getListCustomers).toHaveBeenCalledWith(7, { page: 1, result: undefined, status: undefined, q: undefined });
    const rows = within(screen.getByRole('region', { name: 'Customers' })).getAllByRole('row').slice(1);
    const cells = rows.map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
    expect(cells).toEqual([
      ['1', 'Test', 'C-001', '(555) 555-0101', '2', 'Reached', 'SMS'],
      ['2', 'Sample', 'C-2', '(555) 555-0102', '0', 'Stopped · became a lead', ''],
      ['3', 'Bad', 'C-3', 'not a phone', '0', 'Set aside · Bad number', ''],
      ['4', 'No name', 'C-4', '(555) 555-0104', '0', 'To call', ''],
    ]);
    expect(screen.getByText('4 in this view')).toBeTruthy();
  });

  it("a row opens the customer's page", async () => {
    open();
    fireEvent.click(await screen.findByText('Sample'));
    expect(where()).toBe('/lists/customers/2');
  });

  it('a Result and a status chosen: asked for, from page 1, and kept in the address', async () => {
    open('/lists/7?page=2');
    await screen.findByText('Test');
    fireEvent.change(screen.getByLabelText('Result'), { target: { value: 'form_sent' } });
    await waitFor(() => expect(getListCustomers).toHaveBeenLastCalledWith(7, { page: 1, result: 'form_sent', status: undefined, q: undefined }));
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'email' } });
    await waitFor(() => expect(getListCustomers).toHaveBeenLastCalledWith(7, { page: 1, result: 'form_sent', status: 'email', q: undefined }));
    expect(where()).toBe('/lists/7?result=form_sent&status=email');
  });

  it("each reason set aside is a Result to choose; the Status's choices are the three", async () => {
    open();
    await screen.findByText('Test');
    const results = Array.from((screen.getByLabelText('Result') as HTMLSelectElement).options).map((o) => o.textContent);
    expect(results).toEqual([
      'All results',
      'To call',
      'Reached',
      'Form sent',
      'Form filled',
      'Not reached',
      'Stopped · DNC',
      'Stopped · became a lead',
      'Set aside · DNC',
      'Set aside · Bad number',
      'Set aside · Duplicate',
      'Set aside · Already a lead',
      'Set aside · In another list',
    ]);
    const statuses = Array.from((screen.getByLabelText('Status') as HTMLSelectElement).options).map((o) => o.textContent);
    expect(statuses).toEqual(['All statuses', 'SMS', 'Email', 'Remove from list']);
  });

  it('a search, once typing stops: sent trimmed, from page 1', async () => {
    open('/lists/7?page=3');
    await screen.findByText('Test');
    fireEvent.change(screen.getByLabelText('Search customers'), { target: { value: '  C-00 ' } });
    await waitFor(() => expect(getListCustomers).toHaveBeenLastCalledWith(7, { page: 1, result: undefined, status: undefined, q: 'C-00' }));
    expect(where()).toBe('/lists/7?q=C-00');
  });

  it('a view in the address is the view asked for', async () => {
    open('/lists/7?result=dnc&status=remove&q=Test&page=2');
    await screen.findByText('Test');
    expect(getListCustomers).toHaveBeenCalledWith(7, { page: 2, result: 'dnc', status: 'remove', q: 'Test' });
    expect((screen.getByLabelText('Search customers') as HTMLInputElement).value).toBe('Test');
  });

  it('pages: 120 customers are 3 pages; Next asks for the next', async () => {
    getListCustomers.mockResolvedValue(page([customer(1)], 120));
    open();
    expect(await screen.findByText('Page 1 of 3')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(getListCustomers).toHaveBeenLastCalledWith(7, { page: 2, result: undefined, status: undefined, q: undefined }));
    expect(where()).toBe('/lists/7?page=2');
  });

  it('none in the view: says so', async () => {
    getListCustomers.mockResolvedValue(page([]));
    open();
    expect(await screen.findByText('No customers in this view.')).toBeTruthy();
  });
});

describe('its lines', () => {
  it("the seven lines, each with when it is said - no caller's name: every list's is Seri's (Jeel, 2026-12-16)", async () => {
    open();
    const lines = within(await screen.findByRole('region', { name: 'Lines' }));
    expect(await lines.findByText('Form text')).toBeTruthy();
    expect(getListLines).toHaveBeenCalledWith(7);
    const names = lines.getAllByText(/./, { selector: '.config-msg__name' }).map((n) => n.textContent);
    expect(names).toEqual(['Message', 'Ask', 'Form sent', 'Voicemail', 'Last voicemail', 'Goodbye', 'Form text']);
    expect(lines.getByText('A machine answers on the last try')).toBeTruthy();
    // A placeholder marked where it sits.
    expect(lines.getByText('caller name', { selector: 'mark' })).toBeTruthy();
  });

  it('Edit, then Save: the lines as edited are saved, then read back as stored', async () => {
    open();
    const card = await screen.findByRole('region', { name: 'Lines' });
    fireEvent.click(await within(card).findByRole('button', { name: 'Edit' }));
    expect(within(card).queryByLabelText("Caller's name")).toBeNull();
    fireEvent.change(within(card).getByLabelText('Message'), { target: { value: 'Hi {first_name}, Seri here.' } });
    getListLines.mockResolvedValue({ lines: { ...LINES, message: 'Hi {first_name}, Seri here, again.' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(changeLines).toHaveBeenCalledWith(7, { lines: { ...LINES, message: 'Hi {first_name}, Seri here.' } }));
    expect(await within(card).findByText('Seri here, again.', { exact: false })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Save' })).toBeNull();
    expect(within(card).queryByText('Lines saved.')).toBeNull();
  });

  it('Save with nothing changed: the form closes, nothing said', async () => {
    changeLines.mockResolvedValue({ changed: [] });
    open();
    const card = await screen.findByRole('region', { name: 'Lines' });
    fireEvent.click(await within(card).findByRole('button', { name: 'Edit' }));
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(within(card).queryByRole('button', { name: 'Save' })).toBeNull());
    expect(within(card).queryByText('Nothing changed.')).toBeNull();
  });

  it('lines the server refuses: the line and its fault in words, still editing', async () => {
    changeLines.mockRejectedValue(failed(400, { error: 'invalid_lines', line: 'formText', fault: 'form_text_no_link', message: 'x' }));
    open();
    const card = await screen.findByRole('region', { name: 'Lines' });
    fireEvent.click(await within(card).findByRole('button', { name: 'Edit' }));
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }));
    expect(await within(card).findByText('Form text must hold {link}.')).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'Save' })).toBeTruthy();
  });

  it('Cancel: nothing saved, the lines as they were', async () => {
    open();
    const card = await screen.findByRole('region', { name: 'Lines' });
    fireEvent.click(await within(card).findByRole('button', { name: 'Edit' }));
    fireEvent.change(within(card).getByLabelText('Goodbye'), { target: { value: 'Something else.' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Cancel' }));
    expect(changeLines).not.toHaveBeenCalled();
    expect(within(card).queryByText('Something else.')).toBeNull();
    expect(within(card).getByText(LINES.goodbye)).toBeTruthy();
  });
});

describe('the words and the address', () => {
  it("a customer's Result: the reason set aside first, then the result, else to call", () => {
    expect(resultText({ setAside: 'other_list', result: null })).toBe('Set aside · In another list');
    expect(resultText({ setAside: null, result: 'form_filled' })).toBe('Form filled');
    expect(resultText({ setAside: null, result: 'stopped_dnc' })).toBe('Stopped · DNC');
    expect(resultText({ setAside: null, result: null })).toBe('To call');
  });

  it('the view read from the address: anything unknown is its default', () => {
    expect(readListView(new URLSearchParams('result=answered&status=phone&q=%20x%20&page=0'))).toEqual({ result: '', status: '', q: 'x', page: 1 });
    expect(readListView(new URLSearchParams('result=to_call&status=sms&page=4'))).toEqual({ result: 'to_call', status: 'sms', q: '', page: 4 });
  });

  it('written to it: the defaults left out', () => {
    expect(writeListView({ result: '', status: '', q: '', page: 1 }).toString()).toBe('');
    expect(writeListView({ result: 'bad_number', status: 'remove', q: 'C-1', page: 2 }).toString()).toBe('result=bad_number&status=remove&q=C-1&page=2');
  });
});
