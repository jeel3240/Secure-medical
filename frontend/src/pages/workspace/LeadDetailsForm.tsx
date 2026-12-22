import { useEffect, useState, type FormEvent } from 'react';
import { toApiError } from '../../api/client';
import { leadDetailsFaults, saveLeadDetails, type LeadDetail, type LeadDetailsFaults, type LeadDetailsField } from '../../api/workspace';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';

const FIELDS: { field: LeadDetailsField; label: string; type?: string; max: number }[] = [
  { field: 'firstName', label: 'First name', max: 100 },
  { field: 'lastName', label: 'Last name', max: 100 },
  { field: 'email', label: 'Email', type: 'email', max: 200 },
];

const inputId = (field: LeadDetailsField) => `lead-details-${field}`;

/** A fault in words, under its box. */
export function leadDetailsFaultText(field: LeadDetailsField, fault: 'invalid' | 'too_long'): string {
  if (fault === 'too_long') return field === 'email' ? '200 characters at most.' : '100 characters at most.';
  return field === 'email' ? 'Enter an email address.' : 'Letters only - no line breaks.';
}

/**
 * The lead's name and email, typed by the agent holding it - E06,
 * PAY-PER-CALL.md, "Name and email". A lead its own call made arrives with a
 * number alone. Save writes them, each change kept in the activity log; Cancel
 * keeps nothing. The save shows in place: the header reads the new name.
 */
export function LeadDetailsForm({ lead, onDone, onCancel }: { lead: LeadDetail; onDone: () => void; onCancel: () => void }) {
  const [values, setValues] = useState<Record<LeadDetailsField, string>>({
    firstName: lead.firstName ?? '',
    lastName: lead.lastName ?? '',
    email: lead.email ?? '',
  });
  const [faults, setFaults] = useState<LeadDetailsFaults>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.getElementById(inputId('firstName'))?.focus();
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setFaults({});
    try {
      await saveLeadDetails(lead.id, values);
      onDone();
    } catch (err) {
      const found = leadDetailsFaults(err);
      if (found) setFaults(found);
      else setError(toApiError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="lead-details" onSubmit={save} noValidate aria-label="Edit name and email">
      {error ? <Banner tone="error">{error}</Banner> : null}
      <div className="lead-details__grid">
        {FIELDS.map(({ field, label, type, max }) => {
          const fault = faults[field];
          return (
            <div className={`field lead-details__${field}`} key={field}>
              <label className="field__label" htmlFor={inputId(field)}>
                {label}
              </label>
              <input
                id={inputId(field)}
                className="field__input"
                type={type ?? 'text'}
                value={values[field]}
                maxLength={max}
                aria-invalid={fault ? true : undefined}
                onChange={(e) => setValues({ ...values, [field]: e.target.value })}
              />
              {fault ? <span className="field__error">{leadDetailsFaultText(field, fault)}</span> : null}
            </div>
          );
        })}
      </div>
      <div className="lead-details__buttons">
        <Button variant="secondary" size="sm" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" size="sm" loading={busy}>
          Save
        </Button>
      </div>
    </form>
  );
}
