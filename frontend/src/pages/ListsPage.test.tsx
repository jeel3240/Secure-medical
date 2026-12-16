/**
 * The Lists page and the upload (C20), docs/CALL-LISTS.md, "The Lists page" and
 * "A list's life". The requests are replaced: what the page shows of each list,
 * the upload's steps, and each refusal in words.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, type AxiosResponse } from 'axios';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListState, ListSummary } from '../api/call-lists';
import { ListsPage } from './ListsPage';
import { nameFromFile } from './lists/UploadListModal';
import { progressParts, statusParts } from './lists/words';

const getLists = vi.fn();
const getListBuckets = vi.fn();
const uploadList = vi.fn();
const getListLines = vi.fn();
const changeLines = vi.fn();
const moveList = vi.fn();
vi.mock('../api/call-lists', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/call-lists')>()),
  getLists: () => getLists(),
  getListBuckets: () => getListBuckets(),
  uploadList: (...a: unknown[]) => uploadList(...a),
  getListLines: (...a: unknown[]) => getListLines(...a),
  changeLines: (...a: unknown[]) => changeLines(...a),
  moveList: (...a: unknown[]) => moveList(...a),
}));

const failed = (status: number, data: unknown = {}) =>
  new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, undefined, { status, data } as AxiosResponse);

const LINES = {
  message: 'Hi, this is {caller_name} with eDrugstore.',
  ask: 'Press 1 to talk to someone now. Press 2 for an SMS link to fill out the form.',
  formSent: 'Thank you. Goodbye.',
  voicemail: 'Hi, I will call you back {next_call}.',
  lastVoicemail: 'Hi, thank you.',
  goodbye: 'Goodbye.',
  formText: 'eDrugstore: {link}',
};

function list(id: number, state: ListState, values: Partial<ListSummary> = {}): ListSummary {
  return {
    id,
    name: `List ${id}`,
    bucket: { key: 'antibiotics', name: 'Antibiotics' },
    fileName: `list-${id}.csv`,
    state,
    uploadedBy: { id: 4, name: 'Rep' },
    createdAt: '2026-12-15T17:00:00.000Z',
    startedAt: null,
    doneAt: null,
    rows: 135,
    toCall: 120,
    results: { reached: 0, formSent: 0, formFilled: 0, notReached: 0, stoppedDnc: 0, stoppedLead: 0 },
    setAside: { dnc: 0, bad_number: 0, duplicate: 0, already_lead: 0, other_list: 0 },
    statuses: { sms: 0, email: 0, remove: 0 },
    ...values,
  };
}

const UPLOADED = list(12, 'draft', { name: 'December customers', setAside: { dnc: 4, bad_number: 9, duplicate: 2, already_lead: 0, other_list: 0 } });

beforeEach(() => {
  getLists.mockReset().mockResolvedValue({ lists: [], listsOn: true });
  getListBuckets.mockReset().mockResolvedValue([{ key: 'antibiotics', name: 'Antibiotics' }]);
  uploadList.mockReset().mockResolvedValue(UPLOADED);
  getListLines.mockReset().mockResolvedValue({ lines: LINES, callerName: 'Test caller' });
  changeLines.mockReset().mockResolvedValue({ changed: [] });
  moveList.mockReset().mockResolvedValue(UPLOADED);
});
afterEach(cleanup);

function open() {
  return render(
    <MemoryRouter>
      <ListsPage />
    </MemoryRouter>
  );
}

/** Opens the upload, picks a file and types the caller's name. */
async function pickFile(fileName = 'December customers.csv') {
  fireEvent.click(await screen.findByRole('button', { name: 'Upload list' }));
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(getListBuckets).toHaveBeenCalled());
  const file = new File(['Phone,First Name\n5555550101,Test\n'], fileName, { type: 'text/csv' });
  fireEvent.change(within(dialog).getByLabelText('CSV file'), { target: { files: [file] } });
  fireEvent.change(within(dialog).getByLabelText("Caller's name"), { target: { value: ' Test caller ' } });
  return { dialog, file };
}

describe('every list', () => {
  it("each state's badge, and the progress in words - each result that has happened, the statuses chosen", async () => {
    getLists.mockResolvedValue({
      listsOn: true,
      lists: [
        list(1, 'draft'),
        list(2, 'calling', {
          toCall: 61,
          results: { reached: 30, formSent: 12, formFilled: 4, notReached: 8, stoppedDnc: 1, stoppedLead: 1 },
          setAside: { dnc: 2, bad_number: 3, duplicate: 0, already_lead: 0, other_list: 0 },
          statuses: { sms: 3, email: 2, remove: 1 },
        }),
        list(3, 'paused'),
        list(4, 'done'),
        list(5, 'cancelled'),
      ],
    });
    open();
    await screen.findByText('List 1');
    const rows = screen.getAllByRole('row');
    const states = rows.slice(1).map((r) => within(r).getAllByRole('cell')[3].textContent);
    expect(states).toEqual(['Draft', 'Calling', 'Paused', 'Done', 'Cancelled']);
    expect(screen.getByText('61 to call · 30 reached · 12 form sent · 4 form filled · 8 not reached · 2 stopped · 5 set aside')).toBeTruthy();
    expect(screen.getByText('SMS 3 · Email 2 · Remove 1')).toBeTruthy();
    expect(within(rows[1]).getByText('List 1')).toBeTruthy();
    expect(within(rows[1]).getByText('list-1.csv')).toBeTruthy();
    expect(within(rows[1]).getByText('Rep')).toBeTruthy();
  });

  it("a list's name, or its row, opens the list's page (C21); its menu does not", async () => {
    getLists.mockResolvedValue({ listsOn: true, lists: [list(1, 'calling'), list(2, 'draft')] });
    const Where = () => <output data-testid="where">{useLocation().pathname}</output>;
    render(
      <MemoryRouter initialEntries={['/lists']}>
        <Routes>
          <Route path="/lists" element={<ListsPage />} />
          <Route path="/lists/:id" element={<p>A list's page</p>} />
        </Routes>
        <Where />
      </MemoryRouter>
    );
    const name = await screen.findByRole('link', { name: 'List 1' });
    expect(name.getAttribute('href')).toBe('/lists/1');
    const rows = screen.getAllByRole('row').slice(1);
    fireEvent.click(within(rows[1]).getByRole('button', { name: /Actions for/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Start' }));
    expect(screen.getByTestId('where').textContent).toBe('/lists');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(rows[1]).getByText('list-2.csv'));
    expect(screen.getByTestId('where').textContent).toBe('/lists/2');
  });

  it('list calls off on the server: says so', async () => {
    getLists.mockResolvedValue({ lists: [list(1, 'draft')], listsOn: false });
    open();
    expect(await screen.findByText(/List calls are off on this server/)).toBeTruthy();
  });

  it('on: no notice; no lists: says how to start', async () => {
    open();
    expect(await screen.findByText('No lists yet. Upload one to start.')).toBeTruthy();
    expect(screen.queryByText(/List calls are off/)).toBeNull();
  });

  it("a draft's moves are Start and Cancel list, a calling list's Pause, a paused one's Resume, none for a done one - Start asks first", async () => {
    getLists.mockResolvedValue({ listsOn: true, lists: [list(1, 'draft'), list(2, 'calling'), list(3, 'paused'), list(4, 'done')] });
    open();
    await screen.findByText('List 1');
    const rows = screen.getAllByRole('row').slice(1);
    const menuOf = (row: HTMLElement) => within(row).queryByRole('button', { name: /Actions for/ });
    expect(menuOf(rows[3])).toBeNull();

    fireEvent.click(menuOf(rows[1])!);
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Pause']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pause' }));
    await waitFor(() => expect(moveList).toHaveBeenCalledWith(2, 'pause'));

    fireEvent.click(menuOf(rows[0])!);
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Start', 'Cancel list']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Start' }));
    expect(moveList).toHaveBeenCalledTimes(1);
    const confirm = await screen.findByRole('dialog');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(moveList).toHaveBeenCalledWith(1, 'start'));
  });

  it('a refused move in words: list calls off', async () => {
    getLists.mockResolvedValue({ listsOn: false, lists: [list(3, 'paused')] });
    moveList.mockRejectedValue(failed(409, { error: 'lists_off', message: 'List calls are off on this server.' }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for List 3' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Resume' }));
    expect(await screen.findByText('List calls are off on this server, so a list cannot start or resume.')).toBeTruthy();
  });
});

describe('the upload', () => {
  it("posts the file with its name - the file's own to start - the bucket and the caller's name, then shows the check's numbers and the lines", async () => {
    open();
    const { dialog, file } = await pickFile();
    expect((within(dialog).getByLabelText('List name') as HTMLInputElement).value).toBe('December customers');
    expect(within(dialog).queryByLabelText('Bucket')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText('to call, of', { exact: false })).toBeTruthy();
    expect(uploadList).toHaveBeenCalledWith(file, { name: 'December customers', bucket: 'antibiotics', callerName: 'Test caller' });
    const check = screen.getByLabelText('The check');
    expect(check.textContent).toContain('120 to call, of 135 rows');
    expect(within(check).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '4 set aside · DNC',
      '9 set aside · Bad number',
      '2 set aside · Duplicate',
    ]);
    expect((screen.getByLabelText('Ask') as HTMLTextAreaElement).value).toBe(LINES.ask);
    expect((screen.getByLabelText("Caller's name") as HTMLInputElement).value).toBe('Test caller');
  });

  it('a bucket picker only with more than one bucket', async () => {
    getListBuckets.mockResolvedValue([
      { key: 'antibiotics', name: 'Antibiotics' },
      { key: 'weightloss', name: 'Weight loss' },
    ]);
    open();
    const { dialog, file } = await pickFile();
    const picker = await within(dialog).findByLabelText('Bucket');
    fireEvent.change(picker, { target: { value: 'weightloss' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(uploadList).toHaveBeenCalledWith(file, expect.objectContaining({ bucket: 'weightloss' })));
  });

  it('Start saves the lines as edited, then starts the list', async () => {
    open();
    const { dialog } = await pickFile();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    fireEvent.change(await screen.findByLabelText('Goodbye'), { target: { value: 'Thanks, goodbye.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(moveList).toHaveBeenCalledWith(12, 'start'));
    expect(changeLines).toHaveBeenCalledWith(12, { lines: { ...LINES, goodbye: 'Thanks, goodbye.' }, callerName: 'Test caller' });
    expect(changeLines.mock.invocationCallOrder[0]).toBeLessThan(moveList.mock.invocationCallOrder[0]);
    expect(await screen.findByText('"December customers" has started.')).toBeTruthy();
  });

  it('Save as draft saves the lines and does not start it', async () => {
    open();
    const { dialog } = await pickFile();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save as draft' }));
    expect(await screen.findByText('"December customers" is saved as a draft.')).toBeTruthy();
    expect(changeLines).toHaveBeenCalledTimes(1);
    expect(moveList).not.toHaveBeenCalled();
  });

  it('Cancel list cancels the draft; nothing saved of the lines', async () => {
    open();
    const { dialog } = await pickFile();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel list' }));
    await waitFor(() => expect(moveList).toHaveBeenCalledWith(12, 'cancel'));
    expect(changeLines).not.toHaveBeenCalled();
  });

  it("lines the server refuses: the line and its fault in words, the list not started", async () => {
    changeLines.mockRejectedValue(failed(400, { error: 'invalid_lines', line: 'ask', fault: 'ask_keys', message: 'These lines cannot be saved.' }));
    open();
    const { dialog } = await pickFile();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    expect(await screen.findByText('Ask must name both keys, 1 and 2.')).toBeTruthy();
    expect(moveList).not.toHaveBeenCalled();
  });

  it('list calls off at Start: said in words, the list kept as a draft to save', async () => {
    moveList.mockRejectedValue(failed(409, { error: 'lists_off', message: 'List calls are off on this server.' }));
    open();
    const { dialog } = await pickFile();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    expect(await screen.findByText('List calls are off on this server, so the list cannot start. Save it as a draft.')).toBeTruthy();
  });

  it.each([
    [{ error: 'no_phone_column' }, 'The file has no Phone column.'],
    [{ error: 'value_too_long', line: 7 }, 'A value is over 500 characters (line 7).'],
    [{ error: 'not_csv', line: 3 }, 'This file cannot be read as a CSV - a quote opened on line 3 is never closed.'],
  ])("a file's fault in words: %j", async (body, words) => {
    uploadList.mockRejectedValue(failed(400, { ...body, message: 'This file cannot be read.' }));
    open();
    const { dialog } = await pickFile();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    expect(await within(dialog).findByText(words)).toBeTruthy();
    expect(getListLines).not.toHaveBeenCalled();
  });

  it('a file over 20 MB: 413 in words', async () => {
    uploadList.mockRejectedValue(failed(413, { error: 'too_large' }));
    open();
    const { dialog } = await pickFile();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    expect(await within(dialog).findByText('The file is over 20 MB.')).toBeTruthy();
  });

  it('no file, or no caller\'s name: asked for before anything is sent', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Upload list' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(getListBuckets).toHaveBeenCalled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    expect(await within(dialog).findByText('Choose a CSV file.')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('CSV file'), { target: { files: [new File(['x'], 'a.csv')] } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    expect(await within(dialog).findByText("The caller's name must be 1 to 50 characters.")).toBeTruthy();
    expect(uploadList).not.toHaveBeenCalled();
  });
});

describe('the words', () => {
  it("a list's name from its file: the extension off", () => {
    expect(nameFromFile('December customers.csv')).toBe('December customers');
    expect(nameFromFile('list.v2.csv')).toBe('list.v2');
    expect(nameFromFile(`${'a'.repeat(120)}.csv`)).toHaveLength(100);
  });

  it('the progress: to call always, each result only once it has happened; the statuses only once chosen', () => {
    expect(progressParts(list(1, 'draft'))).toEqual(['120 to call']);
    expect(progressParts(list(1, 'calling', { toCall: 1234 }))).toEqual(['1,234 to call']);
    expect(statusParts(list(1, 'draft'))).toEqual([]);
  });
});
