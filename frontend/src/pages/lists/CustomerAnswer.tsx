import { useEffect, useState, type FormEvent } from 'react';
import { toApiError } from '../../api/client';
import {
  confirmListCustomerEmail,
  CUSTOMER_STATUSES,
  detailsFaults,
  saveListCustomerDetails,
  setListCustomerStatus,
  type CustomerStatus,
  type DetailsFaults,
  type DetailsField,
  type ListCustomerPage,
} from '../../api/call-lists';
import { US_STATES } from '../../api/list-form';
import { Badge } from '../../components/Badge';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { formatDateTime, formatPhone } from '../../lib/format';
import { faultText, shownZip } from '../FormPage';
import { STATUS_LABEL } from './words';

/**
 * What a rep sets on a list customer's page - C24, docs/CALL-LISTS.md, "The
 * customer's page": the status, the email confirmed or changed, and a new version
 * of their details. Each saved on its own and recorded by the server with what it
 * replaced; the page is read again after each.
 */

const when = (at: string) => formatDateTime(new Date(at));

/** The newest email they have given: their newest version with one, else the file's. */
export function newestEmail(page: Pick<ListCustomerPage, 'details' | 'customer'>): string | null {
  return page.details.find((d) => d.email)?.email ?? page.customer.email;
}

/** The status's three buttons, the one set pressed; Remove from list asks first - it puts the number on the DNC list. */
export function StatusButtons({ page, refresh }: { page: ListCustomerPage; refresh: () => Promise<void> }) {
  const c = page.customer;
  const [busy, setBusy] = useState<CustomerStatus | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function set(status: CustomerStatus) {
    setBusy(status);
    setError(null);
    try {
      await setListCustomerStatus(c.id, status);
      await refresh();
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setBusy(null);
    }
  }

  const source = !c.statusAt
    ? null
    : c.statusFrom === 'form'
      ? `From the form, ${when(c.statusAt)}`
      : `Set by ${c.statusBy ?? 'a rep'}, ${when(c.statusAt)}`;

  return (
    <div className="list-customer__answer-value">
      <div className="list-customer__choices" role="group" aria-label="Status">
        {CUSTOMER_STATUSES.map((status) => (
          <Button
            key={status}
            size="sm"
            variant={c.status === status ? 'primary' : 'secondary'}
            aria-pressed={c.status === status}
            loading={busy === status}
            disabled={busy !== null}
            onClick={() => (status === 'remove' ? setAsking(true) : void set(status))}
          >
            {STATUS_LABEL[status]}
          </Button>
        ))}
      </div>
      {source ? <span className="list-customer__answer-note">{source}</span> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      {asking ? (
        <ConfirmDialog
          title="Remove from list?"
          confirmLabel="Remove from list"
          danger
          onClose={() => setAsking(false)}
          onConfirm={async () => {
            await setListCustomerStatus(c.id, 'remove', true);
            setAsking(false);
            await refresh();
          }}
        >
          <p>
            Their number goes on the do-not-call list: nothing in the app calls or texts it again. Changing the status later does not
            take it off.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/** The newest email, confirmed - by whom and when - or with Correct and Change; none yet, Add. */
export function EmailLine({ page, refresh, onChange }: { page: ListCustomerPage; refresh: () => Promise<void>; onChange: () => void }) {
  const email = newestEmail(page);
  const checked = page.customer.emailChecked;
  const confirmed = Boolean(email && checked && checked.email === email);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function correct() {
    setBusy(true);
    setError(null);
    try {
      await confirmListCustomerEmail(page.customer.id);
      await refresh();
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="list-customer__answer-value">
      <span className="list-customer__email">{email ?? <span className="cell-muted">No email</span>}</span>
      {confirmed && checked ? (
        <span className="list-customer__answer-note">
          <Badge tone="success">Confirmed</Badge> by {checked.by}, {when(checked.at)}
        </span>
      ) : (
        <div className="list-customer__choices">
          {email ? (
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void correct()}>
              Correct
            </Button>
          ) : null}
          <Button size="sm" variant="secondary" onClick={onChange} disabled={busy}>
            {email ? 'Change' : 'Add'}
          </Button>
        </div>
      )}
      {error ? <Banner tone="error">{error}</Banner> : null}
    </div>
  );
}

const FIELDS: { field: DetailsField; label: string; type?: string; autoComplete?: string }[] = [
  { field: 'phone', label: 'Phone', type: 'tel' },
  { field: 'email', label: 'Email', type: 'email' },
  { field: 'street', label: 'Street' },
  { field: 'apt', label: 'Apt' },
  { field: 'city', label: 'City' },
  { field: 'state', label: 'State' },
  { field: 'zip', label: 'ZIP' },
];

const inputId = (field: DetailsField) => `list-details-${field}`;

/** The boxes to start from: the newest version, else the file's phone and email. */
export function startingDetails(page: Pick<ListCustomerPage, 'details' | 'customer'>): Record<DetailsField, string> {
  const d = page.details[0];
  if (d) {
    return {
      phone: d.phone ? formatPhone(d.phone) : '',
      email: d.email ?? '',
      street: d.street ?? '',
      apt: d.apt ?? '',
      city: d.city ?? '',
      state: d.state ?? '',
      zip: d.zip ? shownZip(d.zip) : '',
    };
  }
  return {
    phone: page.customer.phone ? formatPhone(page.customer.phone) : '',
    email: page.customer.email ?? '',
    street: '',
    apt: '',
    city: '',
    state: '',
    zip: '',
  };
}

/** A field's fault in words; `phone` `required` is every field left empty. */
function detailsFaultText(field: DetailsField, fault: NonNullable<DetailsFaults[DetailsField]>): string {
  if (field === 'phone' && fault === 'required') return 'Fill in at least one detail.';
  return faultText(field, fault);
}

/**
 * The details form: the boxes filled from where they start, the first box - or
 * the one asked for - ready to type in, each fault under its box. Save keeps a new
 * version; Cancel keeps nothing.
 */
export function DetailsForm({
  page,
  focus,
  onDone,
  onCancel,
}: {
  page: ListCustomerPage;
  /** The box the cursor starts in. */
  focus: DetailsField;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState(() => startingDetails(page));
  const [faults, setFaults] = useState<DetailsFaults>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.getElementById(inputId(focus))?.focus();
  }, [focus]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setFaults({});
    try {
      const { detailsId } = await saveListCustomerDetails(page.customer.id, values);
      onDone(detailsId === null ? 'Nothing changed.' : 'Details saved.');
    } catch (err) {
      const found = detailsFaults(err);
      if (found) setFaults(found);
      else setError(toApiError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="list-details" onSubmit={save} noValidate aria-label="Edit details">
      {error ? <Banner tone="error">{error}</Banner> : null}
      <div className="list-details__grid">
        {FIELDS.map(({ field, label, type }) => {
          const fault = faults[field];
          return (
            <div className={`field list-details__${field}`} key={field}>
              <label className="field__label" htmlFor={inputId(field)}>
                {label}
              </label>
              {field === 'state' ? (
                <select
                  id={inputId(field)}
                  className="field__input"
                  value={values.state}
                  aria-invalid={fault ? true : undefined}
                  onChange={(e) => setValues({ ...values, state: e.target.value })}
                >
                  <option value="">-</option>
                  {US_STATES.map(([code, name]) => (
                    <option key={code} value={code}>
                      {name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={inputId(field)}
                  className="field__input"
                  type={type ?? 'text'}
                  value={values[field]}
                  maxLength={200}
                  aria-invalid={fault ? true : undefined}
                  onChange={(e) => setValues({ ...values, [field]: e.target.value })}
                />
              )}
              {fault ? <span className="field__error">{detailsFaultText(field, fault)}</span> : null}
            </div>
          );
        })}
      </div>
      <div className="list-lines__buttons">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" loading={busy}>
          Save
        </Button>
      </div>
    </form>
  );
}
