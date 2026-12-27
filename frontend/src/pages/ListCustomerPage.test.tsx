/**
 * A list customer's page (C22), docs/CALL-LISTS.md, "The customer's page". The
 * requests are replaced: each part shown, a note saved, the form's link sent,
 * filled and expired, and the words for a call and a record.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, type AxiosResponse } from 'axios';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListCustomerPage as Page } from '../api/call-lists';
import { addressText, ListCustomerPage } from './ListCustomerPage';
import { historyText, listCallText } from './lists/words';

const getListCustomer = vi.fn();
const addListCustomerNote = vi.fn();
const setListCustomerStatus = vi.fn();
const confirmListCustomerEmail = vi.fn();
const saveListCustomerDetails = vi.fn();
vi.mock('../api/call-lists', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/call-lists')>()),
  getListCustomer: (...a: unknown[]) => getListCustomer(...a),
  addListCustomerNote: (...a: unknown[]) => addListCustomerNote(...a),
  setListCustomerStatus: (...a: unknown[]) => setListCustomerStatus(...a),
  confirmListCustomerEmail: (...a: unknown[]) => confirmListCustomerEmail(...a),
  saveListCustomerDetails: (...a: unknown[]) => saveListCustomerDetails(...a),
}));

// The Call button (E11): calling set up, and the call itself replaced - what it was asked to call is what is checked.
const getCallConfig = vi.fn();
vi.mock('../api/calls', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/calls')>()),
  getCallConfig: () => getCallConfig(),
}));
const placeCall = vi.fn();
vi.mock('../lib/calling', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/calling')>()),
  placeCall: (...a: unknown[]) => placeCall(...a),
}));

const failed = (status: number, data: unknown = {}) =>
  new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, undefined, { status, data } as AxiosResponse);

function page(values: Partial<Page> = {}, customer: Partial<Page['customer']> = {}): Page {
  return {
    customer: {
      id: 40,
      row: 12,
      customerId: 'C-1012',
      firstName: 'Test',
      email: 'test@example.com',
      phone: '+15555550112',
      phoneGiven: '555-555-0112',
      product: 'Amoxicillin',
      setAside: null,
      tries: 2,
      nextTryAt: null,
      result: 'form_filled',
      status: 'email',
      statusFrom: 'form',
      statusBy: null,
      statusAt: '2026-12-15T18:00:00.000Z',
      emailChecked: null,
      blocked: false,
      ...customer,
    },
    list: { id: 7, name: 'December customers', state: 'calling', bucket: { key: 'antibiotics', name: 'Antibiotics' } },
    form: { state: 'filled', expiresAt: '2027-01-14T17:00:00.000Z' },
    texts: [{ id: 1, at: '2026-12-15T17:00:00.000Z', state: 'sent', body: 'eDrugstore: https://forms.example.com/f/••••' }],
    calls: [
      {
        id: 3,
        direction: 'automated',
        at: '2026-12-14T17:00:00.000Z',
        outcome: 'voicemail',
        durationSec: 0,
        scriptResult: 'voicemail_left',
        keyPressed: null,
        answeredBy: 'machine',
        agent: null,
        transcript: null,
        seri: null,
      },
      {
        id: 4,
        direction: 'automated',
        at: '2026-12-15T17:00:00.000Z',
        outcome: 'answered',
        durationSec: 74,
        scriptResult: 'link_sent',
        keyPressed: '2',
        answeredBy: 'human',
        agent: null,
        transcript: { status: 'completed', lines: [{ speaker: 'lead', text: 'Two.' }] },
        seri: null,
      },
    ],
    details: [
      {
        id: 9,
        at: '2026-12-15T18:00:00.000Z',
        source: 'form',
        by: null,
        phone: '+15555550113',
        email: 'new@example.com',
        street: '1 Test St',
        apt: 'Apt 2',
        city: 'Testville',
        state: 'AZ',
        zip: '850011234',
        contactBy: 'email',
      },
      {
        id: 8,
        at: '2026-12-15T10:00:00.000Z',
        source: 'rep',
        by: 'Rep',
        phone: '+15555550114',
        email: null,
        street: null,
        apt: null,
        city: null,
        state: null,
        zip: null,
        contactBy: null,
      },
    ],
    notes: [{ id: 2, at: '2026-12-15T19:00:00.000Z', author: 'Rep', body: 'Wants email only.' }],
    history: [
      { id: 10, at: '2026-12-15T17:00:10.000Z', action: 'list_call.pressed', actor: null, detail: { key: '2' } },
      { id: 11, at: '2026-12-15T17:01:00.000Z', action: 'list_customer.form_sent', actor: null, detail: { confirmed: true } },
      { id: 12, at: '2026-12-15T19:00:00.000Z', action: 'list_customer.note_added', actor: 'Rep', detail: { noteId: 2 } },
    ],
    ...values,
  };
}

beforeEach(() => {
  getListCustomer.mockReset().mockResolvedValue(page());
  addListCustomerNote.mockReset().mockResolvedValue({ id: 5, at: '2026-12-16T09:00:00.000Z', author: 'Rep', body: 'Call after 5' });
  setListCustomerStatus.mockReset().mockResolvedValue({ changed: true, blocked: false });
  confirmListCustomerEmail.mockReset().mockResolvedValue({ email: 'new@example.com', changed: true });
  saveListCustomerDetails.mockReset().mockResolvedValue({ detailsId: 20, changed: ['phone'] });
  getCallConfig.mockReset().mockResolvedValue({ enabled: true, callerId: '+14804708259', autoCalls: true });
  placeCall.mockReset().mockReturnValue(new Promise(() => undefined));
});
afterEach(cleanup);

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function open(at = '/lists/customers/40') {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/lists/customers/:id" element={<ListCustomerPage />} />
        <Route path="/lists/:id" element={<p>A list's page</p>} />
      </Routes>
      <Where />
    </MemoryRouter>
  );
}

const region = (name: string) => within(screen.getByRole('region', { name }));

describe("a list customer's page", () => {
  it('who they are: name, result, Customer ID, their list, row, and every value of the file and where they stand', async () => {
    open();
    expect(await screen.findByRole('heading', { name: 'Test' })).toBeTruthy();
    expect(getListCustomer).toHaveBeenCalledWith(40);
    expect(screen.getByRole('link', { name: 'December customers' }).getAttribute('href')).toBe('/lists/7');
    const rows = region('The customer')
      .getAllByRole('term')
      .map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
    expect(rows).toEqual([
      ['Phone', '(555) 555-0112'],
      ['Product', 'Amoxicillin'],
      ['Email in the file', 'test@example.com'],
      ['Customer ID', 'C-1012'],
      ['Tries', '2'],
      ['Result', 'Form filled'],
    ]);
  });

  it('a bad number as the file gave it; a status a rep set, with their name; an email confirmed', async () => {
    getListCustomer.mockResolvedValue(
      page(
        {},
        {
          phone: null,
          phoneGiven: 'not a phone',
          setAside: 'bad_number',
          result: null,
          status: 'remove',
          statusFrom: 'rep',
          statusBy: 'Rep',
          emailChecked: { email: 'test@example.com', by: 'Rep', at: '2026-12-15T18:00:00.000Z' },
        }
      )
    );
    open();
    await screen.findByRole('heading', { name: 'Test' });
    const card = region('The customer');
    expect(card.getByText('not a phone')).toBeTruthy();
    expect(card.getAllByText('Set aside · Bad number').length).toBeGreaterThan(0);
    expect(card.getByRole('button', { name: 'Remove from list', pressed: true })).toBeTruthy();
    expect(card.getByText(/^Set by Rep, /)).toBeTruthy();
    // The newest email is the form's, not the one confirmed: not confirmed.
    expect(card.getByRole('button', { name: 'Correct' })).toBeTruthy();
  });

  it('every call, oldest first, in words - a recorded one with its transcript', async () => {
    open();
    await screen.findByRole('heading', { name: 'Test' });
    const calls = region('Calls');
    expect(calls.getByText('2 calls')).toBeTruthy();
    const lines = Array.from(screen.getByRole('region', { name: 'Calls' }).querySelectorAll('.list-customer__line')).map((l) => l.textContent);
    expect(lines).toEqual(['Voicemail left', 'Pressed 2 · form text · 1:14']);
    expect(calls.getByText('Two.')).toBeTruthy();
  });

  it('not called yet: says so', async () => {
    getListCustomer.mockResolvedValue(page({ calls: [] }));
    open();
    await screen.findByRole('heading', { name: 'Test' });
    expect(region('Calls').getByText('Not called yet.')).toBeTruthy();
  });

  it("a call to us Seri was on: her part, the customer named, and what she heard, open - none on a call she was not on (F17)", async () => {
    getListCustomer.mockResolvedValue(
      page({
        calls: [
          ...page().calls,
          {
            id: 5,
            direction: 'inbound',
            at: '2026-12-16T17:00:00.000Z',
            outcome: 'missed',
            durationSec: 95,
            scriptResult: null,
            keyPressed: null,
            answeredBy: null,
            agent: null,
            transcript: null,
            seri: {
              turns: [
                { who: 'seri', text: 'Thanks for calling. What is your email?' },
                { who: 'lead', text: 'test dot new at example dot com' },
              ],
              ended: null,
              heard: [
                { field: 'first_name', value: 'Test', confirmed: false, saved: false },
                { field: 'email', value: 'test.new@example.com', confirmed: true, saved: true },
              ],
            },
          },
        ],
      })
    );
    open();
    await screen.findByRole('heading', { name: 'Test' });
    const calls = region('Calls');
    // One section, on her call alone.
    expect(calls.getAllByText('Seri', { selector: 'summary' })).toHaveLength(1);
    expect(calls.getByText('test dot new at example dot com').closest('li')?.textContent).toBe('Testtest dot new at example dot com');
    const heard = calls.getAllByRole('region', { name: 'What Seri heard' });
    expect(heard).toHaveLength(1);
    expect(
      within(heard[0])
        .getAllByRole('term')
        .map((dt) => [dt.textContent, dt.nextElementSibling?.textContent])
    ).toEqual([
      ['First name', 'Test'],
      ['Email', 'test.new@example.com · read back · saved'],
    ]);
  });

  it('the form: filled, and its text with the code hidden as the server sent it', async () => {
    open();
    await screen.findByRole('heading', { name: 'Test' });
    const form = region('Form');
    expect(form.getByText('Filled')).toBeTruthy();
    expect(form.getByText('eDrugstore: https://forms.example.com/f/••••')).toBeTruthy();
    expect(form.getByText(/^Sent · /)).toBeTruthy();
    expect(form.getByText(/^The link works until /)).toBeTruthy();
  });

  it('a link expired unfilled; a text refused; and no form before a 2', async () => {
    getListCustomer.mockResolvedValue(
      page({
        form: { state: 'expired', expiresAt: '2026-11-14T17:00:00.000Z' },
        texts: [{ id: 1, at: '2026-10-15T17:00:00.000Z', state: 'failed', body: 'eDrugstore: https://forms.example.com/f/••••' }],
      })
    );
    open();
    await screen.findByRole('heading', { name: 'Test' });
    expect(region('Form').getByText('Expired')).toBeTruthy();
    expect(region('Form').getByText(/^The link expired /)).toBeTruthy();
    expect(region('Form').getByText(/^Refused by EZ Texting · /)).toBeTruthy();
    cleanup();

    getListCustomer.mockResolvedValue(page({ form: null, texts: [] }));
    open();
    await screen.findByRole('heading', { name: 'Test' });
    expect(region('Form').getByText('Not sent yet.')).toBeTruthy();
  });

  it("every version of their details, newest first, with who saved each - no chip on it (Jeel, 2026-12-16) - the ZIP+4's dash put back", async () => {
    open();
    await screen.findByRole('heading', { name: 'Test' });
    const items = region('Details').getAllByRole('listitem');
    expect(within(items[0]).queryByText('Newest')).toBeNull();
    expect(within(items[0]).getByText(/From the form/)).toBeTruthy();
    expect(within(items[0]).getByText('1 Test St, Apt 2, Testville, AZ 85001-1234')).toBeTruthy();
    expect(within(items[0]).getByText('(555) 555-0113')).toBeTruthy();
    expect(within(items[1]).getByText(/Saved by Rep/)).toBeTruthy();
    expect(within(items[1]).queryByText('Address')).toBeNull();
  });

  it("a version Seri took down on a call to us: from her call, nobody's name (F15)", async () => {
    getListCustomer.mockResolvedValue(
      page({
        details: [
          { id: 10, at: '2026-12-26T18:00:00.000Z', source: 'seri', by: null, phone: '+15555550113', email: 'ana@example.com', street: null, apt: null, city: null, state: null, zip: null, contactBy: null },
        ],
      })
    );
    open();
    await screen.findByRole('heading', { name: 'Test' });
    const item = region('Details').getByRole('listitem');
    expect(within(item).getByText(/^From Seri's call · /)).toBeTruthy();
    expect(within(item).queryByText(/Saved by/)).toBeNull();
  });

  it('the history, oldest first, in words, with who did each', async () => {
    open();
    await screen.findByRole('heading', { name: 'Test' });
    const rows = region('History')
      .getAllByRole('listitem')
      .map((li) => li.lastElementChild?.textContent);
    expect(rows).toEqual(['Pressed 2', "Form's text sent", 'Note added · Rep']);
  });

  it('a note: saved trimmed, the page read again, the box emptied', async () => {
    open();
    await screen.findByRole('heading', { name: 'Test' });
    const notes = region('Notes');
    expect(notes.getByText('Wants email only.')).toBeTruthy();
    const box = notes.getByLabelText('New note') as HTMLTextAreaElement;
    expect((notes.getByRole('button', { name: 'Add note' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box, { target: { value: '  Call after 5 ' } });
    const reads = getListCustomer.mock.calls.length;
    fireEvent.click(notes.getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(addListCustomerNote).toHaveBeenCalledWith(40, 'Call after 5'));
    await waitFor(() => expect(box.value).toBe(''));
    expect(getListCustomer.mock.calls.length).toBeGreaterThan(reads);
  });

  it('a note refused: in words, the box kept', async () => {
    addListCustomerNote.mockRejectedValue(failed(400, { error: 'body_too_long', message: 'body must be 5000 characters or fewer.' }));
    open();
    await screen.findByRole('heading', { name: 'Test' });
    const notes = region('Notes');
    fireEvent.change(notes.getByLabelText('New note'), { target: { value: 'Too long' } });
    fireEvent.click(notes.getByRole('button', { name: 'Add note' }));
    expect(await notes.findByText('body must be 5000 characters or fewer.')).toBeTruthy();
    expect((notes.getByLabelText('New note') as HTMLTextAreaElement).value).toBe('Too long');
  });

  it('no such customer: says so; an id that is none: nothing asked', async () => {
    getListCustomer.mockRejectedValue(failed(404, { error: 'not_found', message: 'No such customer.' }));
    open();
    expect(await screen.findByText('Could not load the customer. No such customer.')).toBeTruthy();
    cleanup();
    getListCustomer.mockClear();
    open('/lists/customers/x');
    expect(await screen.findByText('No such customer.')).toBeTruthy();
    expect(getListCustomer).not.toHaveBeenCalled();
  });

  it('Back, opened directly: to their list', async () => {
    open();
    await screen.findByRole('heading', { name: 'Test' });
    fireEvent.click(screen.getByRole('button', { name: '← Back' }));
    expect(screen.getByTestId('where').textContent).toBe('/lists/7');
  });
});

describe('the words', () => {
  it('a list call: the key and what came of it, else how it ended', () => {
    const call = (values: Partial<Parameters<typeof listCallText>[0]>) =>
      listCallText({ keyPressed: null, scriptResult: null, outcome: null, agent: null, ...values });
    expect(call({ keyPressed: '1', scriptResult: 'transferred', agent: 'Rep' })).toBe('Pressed 1 · taken by Rep');
    expect(call({ keyPressed: '1', scriptResult: 'transfer_missed' })).toBe('Pressed 1 · nobody took it');
    expect(call({ keyPressed: '1' })).toBe('Pressed 1');
    expect(call({ keyPressed: '2', scriptResult: 'link_sent' })).toBe('Pressed 2 · form text');
    expect(call({ scriptResult: 'no_response', outcome: 'answered' })).toBe('Answered · no key pressed');
    expect(call({ scriptResult: 'unanswered', outcome: 'no_answer' })).toBe('No answer');
    expect(call({ outcome: 'busy' })).toBe('Busy');
    expect(call({})).toBe('Calling now');
  });

  it('a record: its words, from what it holds', () => {
    const say = (action: string, detail: Record<string, unknown> = {}) => historyText({ action, detail });
    expect(say('call.ended', { reason: 'not_placed' })).toBe('Call not placed');
    expect(say('call.ended', { outcome: 'no_answer' })).toBe('Call ended · no answer');
    expect(say('call.answered_by', { answeredBy: 'machine' })).toBe('A machine answered');
    expect(say('list_customer.form_sent', { confirmed: false })).toBe("Form's text sent · not confirmed");
    expect(say('list_customer.form_refused', { why: 'expired' })).toBe('Form refused · link expired');
    expect(say('list_customer.form_refused', { why: 'too_many' })).toBe('Form refused · too many submissions');
    expect(say('list_customer.settled', { tries: 3, result: 'not_reached' })).toBe('Try 3 counted · Not reached');
    expect(say('list_customer.settled', { tries: 1, result: null })).toBe('Try 1 counted');
    expect(say('list_customer.stopped', { why: 'lead' })).toBe('Stopped · became a lead');
    expect(say('list_customer.stopped', { why: 'tries' })).toBe('Stopped · no tries left');
    expect(say('dnc.blocked')).toBe('Number put on the DNC list');
    expect(say('list_customer.status_set', { from: 'email', to: 'remove' })).toBe('Status set · Remove from list · was Email');
    expect(say('list_customer.status_set', { from: null, to: 'sms' })).toBe('Status set · SMS');
    expect(say('list_customer.email_checked', { email: 'a@example.com' })).toBe('Email confirmed · a@example.com');
    expect(say('list_customer.details_saved', { changed: { phone: {}, apt: {} } })).toBe('Details saved · phone, apt');
    expect(say('list_customer.details_saved', { by: 'seri', changed: { email: {} } })).toBe("Details saved · email · from Seri's call");
    expect(say('something.new_here')).toBe('something new here');
  });

  it('an address: only what it holds, on one line', () => {
    expect(addressText({ street: '1 Test St', apt: null, city: 'Testville', state: 'AZ', zip: '85001' })).toBe('1 Test St, Testville, AZ 85001');
    expect(addressText({ street: null, apt: null, city: null, state: null, zip: null })).toBeNull();
  });
});

describe("what a rep sets (C24)", () => {
  it('the status: its three buttons, the one set pressed, with who or what set it', async () => {
    open();
    await screen.findByRole('heading', { name: 'Test' });
    const status = within(region('The customer').getByRole('group', { name: 'Status' }));
    expect(status.getAllByRole('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([
      ['SMS', 'false'],
      ['Email', 'true'],
      ['Remove from list', 'false'],
    ]);
    expect(region('The customer').getByText(/^From the form, /)).toBeTruthy();
  });

  it('SMS: set at once, the page read again', async () => {
    open();
    await screen.findByRole('heading', { name: 'Test' });
    const reads = getListCustomer.mock.calls.length;
    fireEvent.click(region('The customer').getByRole('button', { name: 'SMS' }));
    await waitFor(() => expect(setListCustomerStatus).toHaveBeenCalledWith(40, 'sms'));
    await waitFor(() => expect(getListCustomer.mock.calls.length).toBeGreaterThan(reads));
  });

  it('Remove from list asks first - the number goes on the DNC list - then sets it, confirmed', async () => {
    open();
    await screen.findByRole('heading', { name: 'Test' });
    fireEvent.click(region('The customer').getByRole('button', { name: 'Remove from list' }));
    expect(setListCustomerStatus).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/do-not-call list/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove from list' }));
    await waitFor(() => expect(setListCustomerStatus).toHaveBeenCalledWith(40, 'remove', true));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('the email: the newest - the form\'s - with Correct and Change; Correct confirms it', async () => {
    open();
    await screen.findByRole('heading', { name: 'Test' });
    const card = region('The customer');
    expect(card.getByText('new@example.com')).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: 'Correct' }));
    await waitFor(() => expect(confirmListCustomerEmail).toHaveBeenCalledWith(40));
  });

  it('confirmed: says by whom, no buttons; a newer email than the one confirmed asks again', async () => {
    getListCustomer.mockResolvedValue(page({}, { emailChecked: { email: 'new@example.com', by: 'Rep', at: '2026-12-15T19:00:00.000Z' } }));
    open();
    await screen.findByRole('heading', { name: 'Test' });
    expect(region('The customer').getByText(/^Confirmed by Rep, /)).toBeTruthy();
    expect(region('The customer').queryByRole('button', { name: 'Correct' })).toBeNull();
    cleanup();
    getListCustomer.mockResolvedValue(page({}, { emailChecked: { email: 'test@example.com', by: 'Rep', at: '2026-12-15T19:00:00.000Z' } }));
    open();
    await screen.findByRole('heading', { name: 'Test' });
    expect(region('The customer').getByRole('button', { name: 'Correct' })).toBeTruthy();
  });

  it('Change: the details open, filled with the newest version, the cursor in the email', async () => {
    open();
    await screen.findByRole('heading', { name: 'Test' });
    fireEvent.click(region('The customer').getByRole('button', { name: 'Change' }));
    const form = within(screen.getByRole('form', { name: 'Edit details' }));
    expect((form.getByLabelText('Email') as HTMLInputElement).value).toBe('new@example.com');
    expect((form.getByLabelText('Phone') as HTMLInputElement).value).toBe('(555) 555-0113');
    expect((form.getByLabelText('ZIP') as HTMLInputElement).value).toBe('85001-1234');
    expect((form.getByLabelText('State') as HTMLSelectElement).value).toBe('AZ');
    expect(document.activeElement).toBe(form.getByLabelText('Email'));
  });

  it('opened from the ring (?call=): the details open from the start, the cursor in the first box', async () => {
    open('/lists/customers/40?call=57');
    await screen.findByRole('heading', { name: 'Test' });
    const form = within(screen.getByRole('form', { name: 'Edit details' }));
    expect(document.activeElement).toBe(form.getByLabelText('Phone'));
  });

  it('opened any other way: the details show with Edit', async () => {
    open();
    await screen.findByRole('heading', { name: 'Test' });
    expect(screen.queryByRole('form', { name: 'Edit details' })).toBeNull();
    expect(region('Details').getByRole('button', { name: 'Edit' })).toBeTruthy();
  });

  it("no version yet: the boxes start from the file's phone and email", async () => {
    getListCustomer.mockResolvedValue(page({ details: [] }));
    open('/lists/customers/40?call=');
    await screen.findByRole('heading', { name: 'Test' });
    const form = within(screen.getByRole('form', { name: 'Edit details' }));
    expect((form.getByLabelText('Phone') as HTMLInputElement).value).toBe('(555) 555-0112');
    expect((form.getByLabelText('Email') as HTMLInputElement).value).toBe('test@example.com');
    expect((form.getByLabelText('Street') as HTMLInputElement).value).toBe('');
  });

  it('Save: the boxes as typed sent, the form closed, the page read again - no green box (Jeel, 2026-12-16)', async () => {
    open();
    await screen.findByRole('heading', { name: 'Test' });
    fireEvent.click(region('Details').getByRole('button', { name: 'Edit' }));
    const form = within(screen.getByRole('form', { name: 'Edit details' }));
    fireEvent.change(form.getByLabelText('Apt'), { target: { value: 'Apt 9' } });
    const reads = getListCustomer.mock.calls.length;
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(saveListCustomerDetails).toHaveBeenCalledWith(40, {
        phone: '(555) 555-0113',
        email: 'new@example.com',
        street: '1 Test St',
        apt: 'Apt 9',
        city: 'Testville',
        state: 'AZ',
        zip: '85001-1234',
      })
    );
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit details' })).toBeNull());
    await waitFor(() => expect(getListCustomer.mock.calls.length).toBeGreaterThan(reads));
    expect(region('Details').queryByText('Details saved.')).toBeNull();
  });

  it('nothing changed: the form closes, nothing said', async () => {
    saveListCustomerDetails.mockResolvedValue({ detailsId: null, changed: [] });
    open();
    await screen.findByRole('heading', { name: 'Test' });
    fireEvent.click(region('Details').getByRole('button', { name: 'Edit' }));
    fireEvent.click(within(screen.getByRole('form', { name: 'Edit details' })).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit details' })).toBeNull());
    expect(region('Details').queryByText('Nothing changed.')).toBeNull();
  });

  it("each refused field's fault under its box; every box empty, at least one asked for", async () => {
    saveListCustomerDetails.mockRejectedValueOnce(failed(400, { error: 'invalid_details', faults: { email: 'invalid', zip: 'invalid' } }));
    open();
    await screen.findByRole('heading', { name: 'Test' });
    fireEvent.click(region('Details').getByRole('button', { name: 'Edit' }));
    const form = within(screen.getByRole('form', { name: 'Edit details' }));
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    expect(await form.findByText('Enter a full email address.')).toBeTruthy();
    expect(form.getByLabelText('ZIP').getAttribute('aria-invalid')).toBe('true');
    saveListCustomerDetails.mockRejectedValueOnce(failed(400, { error: 'invalid_details', faults: { phone: 'required' } }));
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    expect(await form.findByText('Fill in at least one detail.')).toBeTruthy();
  });

  it('Cancel: nothing saved, the form closed', async () => {
    open('/lists/customers/40?call=57');
    await screen.findByRole('heading', { name: 'Test' });
    fireEvent.click(within(screen.getByRole('form', { name: 'Edit details' })).getByRole('button', { name: 'Cancel' }));
    expect(saveListCustomerDetails).not.toHaveBeenCalled();
    expect(screen.queryByRole('form', { name: 'Edit details' })).toBeNull();
  });
});

describe('calling them from their page (E11)', () => {
  const callButton = () => screen.getByRole('button', { name: /^(Call|On call)$/ }) as HTMLButtonElement;

  it('Call: on, saying the number they will see; pressed, it calls them - by their id, never their number', async () => {
    open();
    await screen.findByRole('heading', { name: 'Test' });
    await waitFor(() => expect(callButton().disabled).toBe(false));
    expect(callButton().title).toBe('The customer will see (480) 470-8259');
    fireEvent.click(callButton());
    expect(placeCall).toHaveBeenCalledTimes(1);
    expect(placeCall.mock.calls[0][0]).toEqual({ listCustomerId: 40 });
    // The call bar comes up at the foot, with their name and number.
    expect((await screen.findByRole('region', { name: 'Call' })).textContent).toContain('Test');
  });

  it('off on the DNC list, saying why', async () => {
    getListCustomer.mockResolvedValue(page({}, { blocked: true }));
    open();
    await screen.findByRole('heading', { name: 'Test' });
    expect(callButton().disabled).toBe(true);
    expect(callButton().title).toBe('This number is on the do-not-call list.');
  });

  it('off with no phone to call, saying why', async () => {
    getListCustomer.mockResolvedValue(page({}, { phone: null, phoneGiven: 'none' }));
    open();
    await screen.findByRole('heading', { name: 'Test' });
    expect(callButton().disabled).toBe(true);
    expect(callButton().title).toBe('No phone number to call.');
  });

  it('off when calling is not set up on the server', async () => {
    getCallConfig.mockResolvedValue({ enabled: false, callerId: null, autoCalls: false });
    open();
    await screen.findByRole('heading', { name: 'Test' });
    await waitFor(() => expect(callButton().title).toBe('Calling is not set up on this server.'));
    expect(callButton().disabled).toBe(true);
  });
});
