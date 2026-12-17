import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { toApiError } from '../api/client';
import {
  formFaults,
  getForm,
  sendForm,
  US_STATES,
  type ContactBy,
  type FormFaults,
  type FormFault,
  type FormField,
  type FormSubmission,
} from '../api/list-form';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Spinner } from '../components/Spinner';
import { formatPhone } from '../lib/format';
import edrugstoreLogo from '../assets/brands/edrugstore.png';

/**
 * A list customer's form - `/f/:code`, docs/CALL-LISTS.md, "The form" (C19).
 *
 * The app's one page for someone who is not signed in, read on a phone: outside
 * `RequireAuth` and the app shell, with no menu and no name but the client's -
 * the brand the customer heard on the call (Jeel, 2026-12-15), as its logo where
 * we hold one (Jeel, 2026-12-16). Whoever holds an old customer's number now may
 * not be the customer, so the page greets no one and fills each field only from
 * what the server sends: the answers last sent through this link, else the phone
 * we called; the email we hold only as a hint.
 */

/**
 * Each client's logo, by the brand the server sends (its knowledge pack's
 * `campaign.brand`). A brand with none here shows its name instead.
 */
const BRAND_LOGOS: ReadonlyMap<string, string> = new Map([['eDrugstore', edrugstoreLogo]]);

type View = 'loading' | 'form' | 'thanks' | 'gone' | 'full' | 'busy' | 'error';

const EMPTY: FormSubmission = { contactBy: null, phone: '', email: '', street: '', apt: '', city: '', state: '', zip: '' };

/** What each fault says under its field - from the server's 400, or found before sending. */
export function faultText(field: FormField, fault: FormFault): string {
  if (fault === 'too_long') return '200 characters at most.';
  if (fault === 'required') {
    if (field === 'contactBy') return 'Choose SMS or Email.';
    if (field === 'phone') return 'Needed for SMS.';
    if (field === 'email') return 'Needed for Email.';
    return 'Needed.';
  }
  switch (field) {
    case 'phone':
      return 'Enter a US phone number.';
    case 'email':
      return 'Enter a full email address.';
    case 'state':
      return 'Choose a state from the list.';
    case 'zip':
      return 'Enter a 5-digit ZIP, or ZIP+4.';
    case 'contactBy':
      return 'Choose SMS or Email.';
    default:
      return 'Check this.';
  }
}

/** A ZIP as a person writes it: a ZIP+4, stored as 9 digits, with its dash back. */
export function shownZip(zip: string): string {
  return /^\d{9}$/.test(zip) ? `${zip.slice(0, 5)}-${zip.slice(5)}` : zip;
}

/** The two needs checked before sending: a way chosen, and its phone or email. The server checks everything again. */
export function localFaults(answers: FormSubmission): FormFaults {
  if (!answers.contactBy) return { contactBy: 'required' };
  if (answers.contactBy === 'sms' && !answers.phone.trim()) return { phone: 'required' };
  if (answers.contactBy === 'email' && !answers.email.trim()) return { email: 'required' };
  return {};
}

/** The page's order, top to bottom - the first fault gets the focus. */
const ORDER: FormField[] = ['phone', 'email', 'street', 'apt', 'city', 'state', 'zip', 'contactBy'];
const inputId = (field: FormField) => `form-${field}`;

/** Kept out of search results, and the link kept from any other site, while the page is open. */
function usePrivatePage(brand: string | null) {
  useEffect(() => {
    const added = [
      ['robots', 'noindex'],
      ['referrer', 'no-referrer'],
    ].map(([name, content]) => {
      const meta = document.createElement('meta');
      meta.name = name;
      meta.content = content;
      document.head.appendChild(meta);
      return meta;
    });
    const title = document.title;
    return () => {
      added.forEach((meta) => meta.remove());
      document.title = title;
    };
  }, []);
  useEffect(() => {
    document.title = brand ? `${brand} - Your details` : 'Your details';
  }, [brand]);
}

export function FormPage() {
  const { code = '' } = useParams();
  const [view, setView] = useState<View>('loading');
  const [answers, setAnswers] = useState<FormSubmission>(EMPTY);
  const [emailHint, setEmailHint] = useState<string | null>(null);
  const [brand, setBrand] = useState<string | null>(null);
  const [faults, setFaults] = useState<FormFaults>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  usePrivatePage(brand);

  useEffect(() => {
    let live = true;
    getForm(code).then(
      (form) => {
        if (!live) return;
        setBrand(form.brand);
        setEmailHint(form.email ? null : form.emailHint);
        setAnswers({
          contactBy: form.contactBy,
          phone: form.phone ? formatPhone(form.phone) : '',
          email: form.email ?? '',
          street: form.street ?? '',
          apt: form.apt ?? '',
          city: form.city ?? '',
          state: form.state ?? '',
          zip: form.zip ? shownZip(form.zip) : '',
        });
        setView(form.full ? 'full' : 'form');
      },
      (err: unknown) => {
        if (!live) return;
        const { status } = toApiError(err);
        setView(status === 404 || status === 410 ? 'gone' : status === 429 ? 'busy' : 'error');
      }
    );
    return () => {
      live = false;
    };
  }, [code]);

  function set(field: Exclude<FormField, 'contactBy'>, value: string) {
    setAnswers((a) => ({ ...a, [field]: value }));
    setFaults((f) => ({ ...f, [field]: undefined }));
  }

  function choose(contactBy: ContactBy) {
    setAnswers((a) => ({ ...a, contactBy }));
    setFaults((f) => ({ ...f, contactBy: undefined, phone: undefined, email: undefined }));
  }

  function showFaults(found: FormFaults) {
    setFaults(found);
    const first = ORDER.find((field) => found[field]);
    if (first) document.getElementById(inputId(first))?.focus();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    setNotice(null);
    const found = localFaults(answers);
    if (Object.keys(found).length > 0) {
      showFaults(found);
      return;
    }
    setSending(true);
    try {
      await sendForm(code, answers);
      setFaults({});
      setView('thanks');
    } catch (err) {
      const fromServer = formFaults(err);
      const { status, message } = toApiError(err);
      if (fromServer) showFaults(fromServer);
      else if (status === 404 || status === 410) setView('gone');
      else if (status === 409) setView('full');
      else if (status === 429) setNotice('Please try again in a few minutes.');
      else setNotice(message);
    } finally {
      setSending(false);
    }
  }

  const fault = (field: FormField) => {
    const f = faults[field];
    return f ? faultText(field, f) : null;
  };

  let content;
  if (view === 'loading') {
    content = (
      <div className="form-page__status">
        <Spinner label="Loading" />
      </div>
    );
  } else if (view === 'gone' || view === 'full' || view === 'busy' || view === 'error') {
    const words = {
      gone: 'This link no longer works',
      full: "This link can't take more answers",
      busy: 'Please try again in a few minutes',
      error: 'Something went wrong. Please try again later',
    }[view];
    content = <h1 className="form-page__title">{words}</h1>;
  } else if (view === 'thanks') {
    content = (
      <>
        <h1 className="form-page__title">Thank you</h1>
        <p className="form-page__text">Your details are saved.</p>
      </>
    );
  } else {
    content = (
      <>
        <h1 className="form-page__title">Please check your details</h1>
        <form className="form-page__form" onSubmit={submit} noValidate>
          {notice ? <Banner tone="error">{notice}</Banner> : null}
          <Field field="phone" label="Phone" error={fault('phone')}>
            <input
              {...inputProps('phone', fault('phone'))}
              type="tel"
              autoComplete="tel"
              value={answers.phone}
              onChange={(e) => set('phone', e.target.value)}
            />
          </Field>
          <Field field="email" label="Email" error={fault('email')} above={emailHint ? `We have ${emailHint}` : null}>
            <input
              {...inputProps('email', fault('email'), emailHint ? 'form-email-held' : null)}
              type="email"
              autoComplete="email"
              value={answers.email}
              onChange={(e) => set('email', e.target.value)}
            />
          </Field>

          <fieldset className="form-page__group">
            <legend className="form-page__legend">
              Mailing address <span className="form-page__optional">(optional)</span>
            </legend>
            <Field field="street" label="Street" error={fault('street')}>
              <input
                {...inputProps('street', fault('street'))}
                autoComplete="address-line1"
                value={answers.street}
                onChange={(e) => set('street', e.target.value)}
              />
            </Field>
            <Field field="apt" label="Apt, suite" error={fault('apt')}>
              <input
                {...inputProps('apt', fault('apt'))}
                autoComplete="address-line2"
                value={answers.apt}
                onChange={(e) => set('apt', e.target.value)}
              />
            </Field>
            <Field field="city" label="City" error={fault('city')}>
              <input
                {...inputProps('city', fault('city'))}
                autoComplete="address-level2"
                value={answers.city}
                onChange={(e) => set('city', e.target.value)}
              />
            </Field>
            <Field field="state" label="State" error={fault('state')}>
              <select
                {...inputProps('state', fault('state'))}
                autoComplete="address-level1"
                value={answers.state}
                onChange={(e) => set('state', e.target.value)}
              >
                <option value="">Choose a state</option>
                {US_STATES.map(([stateCode, name]) => (
                  <option key={stateCode} value={stateCode}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
            <Field field="zip" label="ZIP" error={fault('zip')}>
              <input
                {...inputProps('zip', fault('zip'))}
                autoComplete="postal-code"
                inputMode="numeric"
                value={answers.zip}
                onChange={(e) => set('zip', e.target.value)}
              />
            </Field>
          </fieldset>

          <fieldset className="form-page__group" aria-describedby={fault('contactBy') ? 'form-contactBy-error' : undefined}>
            <legend className="form-page__legend">How would you like to hear from us?</legend>
            <div className="form-page__options">
              {(
                [
                  ['sms', 'SMS'],
                  ['email', 'Email'],
                ] as const
              ).map(([value, label], i) => (
                <label key={value} className="form-page__option">
                  <input
                    id={i === 0 ? inputId('contactBy') : undefined}
                    type="radio"
                    name="contactBy"
                    value={value}
                    checked={answers.contactBy === value}
                    onChange={() => choose(value)}
                  />
                  {label}
                </label>
              ))}
            </div>
            {fault('contactBy') ? (
              <span id="form-contactBy-error" className="field__error">
                {fault('contactBy')}
              </span>
            ) : null}
          </fieldset>

          <Button type="submit" size="lg" block loading={sending}>
            Submit
          </Button>
        </form>
      </>
    );
  }

  return (
    <main className="form-page">
      {brand ? (
        <header className="form-page__brand">
          {BRAND_LOGOS.has(brand) ? <img className="form-page__logo" src={BRAND_LOGOS.get(brand)} alt={brand} /> : brand}
        </header>
      ) : null}
      <div className="form-page__body">
        <div className="form-page__card">{content}</div>
      </div>
    </main>
  );
}

/** An input's id, class and the text that describes it: a hint above, a fault below. */
function inputProps(field: FormField, error: string | null, heldId: string | null = null) {
  const describedBy = [heldId, error ? `${inputId(field)}-error` : null].filter(Boolean).join(' ');
  return {
    id: inputId(field),
    className: 'field__input',
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy || undefined,
  };
}

/** A field: its label, a line above the box when there is one ("We have m•••@gmail.com"), the box, its fault. */
function Field({
  field,
  label,
  error,
  above = null,
  children,
}: {
  field: FormField;
  label: string;
  error: string | null;
  above?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={inputId(field)}>
        {label}
      </label>
      {above ? (
        <span id={`${inputId(field)}-held`} className="field__hint">
          {above}
        </span>
      ) : null}
      {children}
      {error ? (
        <span id={`${inputId(field)}-error`} className="field__error">
          {error}
        </span>
      ) : null}
    </div>
  );
}
