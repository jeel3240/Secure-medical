/**
 * A list customer's form (C19), docs/CALL-LISTS.md, "The form". The requests are
 * replaced: what the page shows from what the server sends, what it checks before
 * sending, and each of the server's answers.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, type AxiosResponse } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormValues } from '../api/list-form';
import { faultText, FormPage, localFaults, shownZip } from './FormPage';

const getForm = vi.fn();
const sendForm = vi.fn();
vi.mock('../api/list-form', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/list-form')>()),
  getForm: (code: string) => getForm(code),
  sendForm: (code: string, answers: unknown) => sendForm(code, answers),
}));

const CODE = 'AbCdEfGhIjKlMnOpQrStUv';
const FRESH: FormValues = {
  phone: '+15555550101',
  email: null,
  street: null,
  apt: null,
  city: null,
  state: null,
  zip: null,
  contactBy: null,
  emailHint: 't•••@example.com',
  brand: 'eDrugstore',
  expiresAt: '2027-01-15T18:00:00.000Z',
  full: false,
};

/** A failed request as axios gives it: `status`, and the server's body. */
const failed = (status: number, data: unknown = {}) =>
  new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, undefined, { status, data } as AxiosResponse);

function open() {
  return render(
    <MemoryRouter initialEntries={[`/f/${CODE}`]}>
      <Routes>
        <Route path="/f/:code" element={<FormPage />} />
      </Routes>
    </MemoryRouter>
  );
}

/** A box by its label - not the Email choice, which shares the word. */
const box = (label: string) => screen.getByLabelText(label, { selector: 'input:not([type=radio])' }) as HTMLInputElement;
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

beforeEach(() => {
  getForm.mockReset().mockResolvedValue(FRESH);
  sendForm.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('the form as it opens', () => {
  it('"Please check your details", the phone we called filled in, the Email box empty under the hint, nothing chosen', async () => {
    open();
    await screen.findByText('Please check your details');
    expect(getForm).toHaveBeenCalledWith(CODE);
    expect(box('Phone').value).toBe('(555) 555-0101');
    expect(box('Email').value).toBe('');
    expect(screen.getByText('We have t•••@example.com')).toBeTruthy();
    expect(box('Email').getAttribute('aria-describedby')).toBe('form-email-held');
    for (const label of ['Street', 'Apt, suite', 'City', 'ZIP']) expect(box(label).value).toBe('');
    expect((screen.getByLabelText('State') as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText('SMS') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText('Email', { selector: 'input[type=radio]' }) as HTMLInputElement).checked).toBe(false);
  });

  it("the client's logo at the top - the brand the customer heard - and its name in the page's title; no name of ours", async () => {
    open();
    await screen.findByText('Please check your details');
    const logo = within(screen.getByRole('banner')).getByRole('img', { name: 'eDrugstore' });
    expect(logo.getAttribute('src')).toMatch(/edrugstore\.png/);
    // The title is set in an effect, run just after the page is drawn: waited for, as the page is.
    await waitFor(() => expect(document.title).toBe('eDrugstore - Your details'));
    expect(document.body.textContent).not.toMatch(/SM Call Center|Secure Medical/);
  });

  it('a brand we hold no logo for: its name at the top, as text', async () => {
    getForm.mockResolvedValue({ ...FRESH, brand: 'Another Pharmacy' });
    open();
    await screen.findByText('Please check your details');
    expect(screen.getByRole('banner').textContent).toBe('Another Pharmacy');
    expect(within(screen.getByRole('banner')).queryByRole('img')).toBeNull();
  });

  it('no brand from the server: no bar at the top', async () => {
    getForm.mockResolvedValue({ ...FRESH, brand: null });
    open();
    await screen.findByText('Please check your details');
    expect(screen.queryByRole('banner')).toBeNull();
    await waitFor(() => expect(document.title).toBe('Your details'));
  });

  it('a past answer sent through this link: every field filled from it, the box holding its email, no hint', async () => {
    getForm.mockResolvedValue({
      ...FRESH,
      phone: '+15555550102',
      email: 'new.address@example.com',
      street: '1 Main St',
      apt: '4B',
      city: 'Phoenix',
      state: 'AZ',
      zip: '850041234',
      contactBy: 'email',
    });
    open();
    await screen.findByText('Please check your details');
    expect(box('Phone').value).toBe('(555) 555-0102');
    expect(box('Email').value).toBe('new.address@example.com');
    expect(screen.queryByText(/We have/)).toBeNull();
    expect([box('Street').value, box('Apt, suite').value, box('City').value, box('ZIP').value]).toEqual(['1 Main St', '4B', 'Phoenix', '85004-1234']);
    expect((screen.getByLabelText('State') as HTMLSelectElement).value).toBe('AZ');
    expect((screen.getByLabelText('Email', { selector: 'input[type=radio]' }) as HTMLInputElement).checked).toBe(true);
  });

  it('no name anywhere - whatever else a server might send', async () => {
    getForm.mockResolvedValue({ ...FRESH, firstName: 'Maria', lastName: 'Kowalski', name: 'Maria' });
    open();
    await screen.findByText('Please check your details');
    expect(document.body.textContent).not.toMatch(/Maria|Kowalski/);
    expect(document.body.innerHTML).not.toMatch(/Maria|Kowalski/);
  });

  it('kept out of search results, and the link kept from other sites, while open - put back after', async () => {
    const { unmount } = open();
    await screen.findByText('Please check your details');
    expect(document.head.querySelector('meta[name=robots]')?.getAttribute('content')).toBe('noindex');
    expect(document.head.querySelector('meta[name=referrer]')?.getAttribute('content')).toBe('no-referrer');
    unmount();
    expect(document.head.querySelector('meta[name=robots]')).toBeNull();
    expect(document.head.querySelector('meta[name=referrer]')).toBeNull();
  });
});

describe('sending it', () => {
  it('nothing chosen: "Choose SMS or Email.", nothing sent', async () => {
    open();
    await screen.findByText('Please check your details');
    submit();
    expect(await screen.findByText('Choose SMS or Email.')).toBeTruthy();
    expect(sendForm).not.toHaveBeenCalled();
  });

  it('SMS with no phone, Email with no email: each needed before anything is sent', async () => {
    open();
    await screen.findByText('Please check your details');
    fireEvent.change(box('Phone'), { target: { value: '' } });
    fireEvent.click(screen.getByLabelText('SMS'));
    submit();
    expect(await screen.findByText('Needed for SMS.')).toBeTruthy();
    expect(box('Phone').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(box('Phone'));
    fireEvent.click(screen.getByLabelText('Email', { selector: 'input[type=radio]' }));
    expect(screen.queryByText('Needed for SMS.')).toBeNull();
    submit();
    expect(await screen.findByText('Needed for Email.')).toBeTruthy();
    expect(sendForm).not.toHaveBeenCalled();
  });

  it("the server's faults under their fields, the first given the focus", async () => {
    sendForm.mockRejectedValue(failed(400, { error: 'invalid_answers', faults: { email: 'invalid', zip: 'invalid', street: 'too_long' } }));
    open();
    await screen.findByText('Please check your details');
    fireEvent.click(screen.getByLabelText('Email', { selector: 'input[type=radio]' }));
    fireEvent.change(box('Email'), { target: { value: 'not an email' } });
    submit();
    expect(await screen.findByText('Enter a full email address.')).toBeTruthy();
    expect(screen.getByText('Enter a 5-digit ZIP, or ZIP+4.')).toBeTruthy();
    expect(screen.getByText('200 characters at most.')).toBeTruthy();
    expect(box('ZIP').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(box('Email'));
  });

  it('Submit sends every field as typed, then the thank-you, with nothing to press (Jeel, 2026-12-16)', async () => {
    open();
    await screen.findByText('Please check your details');
    fireEvent.change(box('Email'), { target: { value: 'test@example.com' } });
    fireEvent.change(box('Street'), { target: { value: '1 Main St' } });
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'AZ' } });
    fireEvent.change(box('ZIP'), { target: { value: '85004' } });
    fireEvent.click(screen.getByLabelText('SMS'));
    submit();
    expect(await screen.findByText('Thank you')).toBeTruthy();
    expect(screen.getByText('Your details are saved.')).toBeTruthy();
    expect(sendForm).toHaveBeenCalledWith(CODE, {
      contactBy: 'sms',
      phone: '(555) 555-0101',
      email: 'test@example.com',
      street: '1 Main St',
      apt: '',
      city: '',
      state: 'AZ',
      zip: '85004',
    });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('Change my answers')).toBeNull();
  });

  it('a 429 while sending: asked to wait, the answers kept', async () => {
    sendForm.mockRejectedValue(failed(429, { error: 'too_many_requests' }));
    open();
    await screen.findByText('Please check your details');
    fireEvent.click(screen.getByLabelText('SMS'));
    submit();
    expect(await screen.findByText('Please try again in a few minutes.')).toBeTruthy();
    expect(box('Phone').value).toBe('(555) 555-0101');
  });

  it("a 409: the link can't take more answers; a 410 while sending: the link no longer works", async () => {
    sendForm.mockRejectedValueOnce(failed(409, { error: 'too_many' }));
    open();
    await screen.findByText('Please check your details');
    fireEvent.click(screen.getByLabelText('SMS'));
    submit();
    expect(await screen.findByText("This link can't take more answers")).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    cleanup();

    sendForm.mockRejectedValueOnce(failed(410, { error: 'link_expired' }));
    open();
    await screen.findByText('Please check your details');
    fireEvent.click(screen.getByLabelText('SMS'));
    submit();
    expect(await screen.findByText('This link no longer works')).toBeTruthy();
  });
});

describe('a link that opens no form', () => {
  it.each([
    [404, 'link_not_valid'],
    [410, 'link_expired'],
  ])('%i: "This link no longer works", and nothing else', async (status, error) => {
    getForm.mockRejectedValue(failed(status, { error }));
    open();
    expect(await screen.findByText('This link no longer works')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('main').textContent).toBe('This link no longer works');
  });

  it("its 20 answers taken already: \"This link can't take more answers\", before anyone types", async () => {
    getForm.mockResolvedValue({ ...FRESH, full: true });
    open();
    expect(await screen.findByText("This link can't take more answers")).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('429: "Please try again in a few minutes"', async () => {
    getForm.mockRejectedValue(failed(429, { error: 'too_many_requests' }));
    open();
    expect(await screen.findByText('Please try again in a few minutes')).toBeTruthy();
  });

  it('a page left before the server answers sets nothing', async () => {
    let answer: (v: FormValues) => void = () => undefined;
    getForm.mockReturnValue(new Promise<FormValues>((resolve) => (answer = resolve)));
    const { unmount } = open();
    unmount();
    await act(async () => answer(FRESH));
    await waitFor(() => expect(getForm).toHaveBeenCalledTimes(1));
  });
});

describe('the words', () => {
  it('each fault says what to do', () => {
    expect(faultText('contactBy', 'required')).toBe('Choose SMS or Email.');
    expect(faultText('phone', 'required')).toBe('Needed for SMS.');
    expect(faultText('email', 'required')).toBe('Needed for Email.');
    expect(faultText('phone', 'invalid')).toBe('Enter a US phone number.');
    expect(faultText('state', 'invalid')).toBe('Choose a state from the list.');
    expect(faultText('city', 'too_long')).toBe('200 characters at most.');
    expect(faultText('apt', 'invalid')).toBe('Check this.');
  });

  it('a ZIP+4 shown with its dash; a 5-digit one as it is', () => {
    expect(shownZip('850041234')).toBe('85004-1234');
    expect(shownZip('85004')).toBe('85004');
  });

  it('the two needs, one at a time', () => {
    const empty = { contactBy: null, phone: '', email: '', street: '', apt: '', city: '', state: '', zip: '' };
    expect(localFaults(empty)).toEqual({ contactBy: 'required' });
    expect(localFaults({ ...empty, contactBy: 'sms', phone: '  ' })).toEqual({ phone: 'required' });
    expect(localFaults({ ...empty, contactBy: 'email' })).toEqual({ email: 'required' });
    expect(localFaults({ ...empty, contactBy: 'sms', phone: '5555550101' })).toEqual({});
  });
});
