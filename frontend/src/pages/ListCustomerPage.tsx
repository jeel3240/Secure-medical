import { useCallback, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toApiError } from '../api/client';
import { addListCustomerNote, getListCustomer, type DetailsField, type ListCustomerDetails, type ListCustomerPage as Page } from '../api/call-lists';
import { usePolling } from '../api/usePolling';
import { Badge } from '../components/Badge';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { CallTranscript } from '../components/CallTranscript';
import { LiveStatus } from '../components/LiveStatus';
import { Spinner } from '../components/Spinner';
import { formatDateTime, formatPhone } from '../lib/format';
import { LISTS_POLL_MS } from './ListsPage';
import { DetailsForm, EmailLine, StatusButtons } from './lists/CustomerAnswer';
import { FORM_STATE_LABEL, historyText, listCallText, resultText, STATUS_LABEL, TEXT_STATE_LABEL } from './lists/words';
import { NotesList } from './workspace/LeadNotes';

const when = (at: string) => formatDateTime(new Date(at));

/** A call's length, once answered: `34s`, `2:14`. */
function length(seconds: number | null): string | null {
  if (!seconds) return null;
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** An address on one line, from what a version holds: "1 Test St, Apt 2, Testville, AZ 85001". */
export function addressText(d: Pick<ListCustomerDetails, 'street' | 'apt' | 'city' | 'state' | 'zip'>): string | null {
  const zip = d.zip && d.zip.length === 9 ? `${d.zip.slice(0, 5)}-${d.zip.slice(5)}` : d.zip;
  const place = [d.state, zip].filter(Boolean).join(' ');
  const parts = [d.street, d.apt, d.city, place].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}

/**
 * A list customer's page - `/lists/customers/:id`, docs/CALL-LISTS.md, "The
 * customer's page" (C22). Who they are and where they stand; every call, with
 * its transcript once recorded; the form - its link's state and every text, the
 * code in each link hidden by the server; every version of their details; the
 * notes, with a new one; and every record naming them. Anyone signed in. Read
 * every 30 seconds, and again after a note. A rep sets the status, confirms or
 * changes the email and saves new details (C24); opened from the ring
 * (`?call=`, C23), the details are open from the start, the cursor in the first
 * box, so the rep types while the customer talks.
 */
export function ListCustomerPage() {
  const { id: rawId } = useParams();
  const id = Number(rawId);
  const known = Number.isInteger(id) && id > 0;
  const fromCall = useSearchParams()[0].has('call');

  const fetcher = useCallback(() => getListCustomer(id), [id]);
  const { data, loading, error, refresh, updatedAt } = usePolling(fetcher, { intervalMs: LISTS_POLL_MS, enabled: known });

  if (!known) {
    return (
      <div className="list-page">
        <BackTo listId={null} />
        <Banner tone="error">No such customer.</Banner>
      </div>
    );
  }

  return (
    <div className="list-page">
      <BackTo listId={data?.list.id ?? null} />
      {error && !data ? <Banner tone="error">Could not load the customer. {error}</Banner> : null}
      {error && data ? <Banner tone="warning">{error} Showing the last update.</Banner> : null}
      {loading ? <Spinner label="Loading the customer" /> : null}
      {data ? <Customer page={data} updatedAt={updatedAt} paused={Boolean(error)} refresh={refresh} fromCall={fromCall} /> : null}
    </div>
  );
}

/** Back where the page was opened from - a list's page keeps its view so - else to the customer's list. */
function BackTo({ listId }: { listId: number | null }) {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <Button
      variant="ghost"
      className="list-page__back"
      onClick={() => (location.key !== 'default' ? navigate(-1) : navigate(listId ? `/lists/${listId}` : '/lists'))}
    >
      &larr; Back
    </Button>
  );
}

function Customer({
  page,
  updatedAt,
  paused,
  refresh,
  fromCall,
}: {
  page: Page;
  updatedAt: number | null;
  paused: boolean;
  refresh: () => Promise<void>;
  /** Opened by accepting the ring: the details open from the start. */
  fromCall: boolean;
}) {
  const c = page.customer;
  const name = c.firstName || 'No name';
  // The box the details form opens at, or none while it is closed.
  const [editing, setEditing] = useState<DetailsField | null>(fromCall ? 'phone' : null);
  const [saved, setSaved] = useState<string | null>(null);

  return (
    <>
      <div className="page-header">
        <div>
          <div className="list-page__title">
            <h1 className="page-title">{name}</h1>
            <Badge tone={c.setAside ? 'muted' : c.result ? 'navy' : 'neutral'}>{resultText(c)}</Badge>
          </div>
          <p className="page-subtitle">
            {c.customerId ? `Customer ID ${c.customerId} · ` : ''}
            <Link to={`/lists/${page.list.id}`}>{page.list.name}</Link> · row {c.row}
          </p>
        </div>
        <div className="page-header__status">
          <LiveStatus updatedAt={updatedAt} paused={paused} />
        </div>
      </div>

      <div className="list-customer">
        <div className="list-customer__column">
          <section className="card table-card" aria-label="The customer">
            <div className="card-head">
              <h2 className="card-head__title">Customer</h2>
              <span className="card-head__meta">{page.list.bucket.name}</span>
            </div>
            <dl className="kv list-customer__kv">
              <Row label="Phone">{c.phone ? formatPhone(c.phone) : <span className="cell-muted">{c.phoneGiven || 'No phone'}</span>}</Row>
              <Row label="Product">{c.product}</Row>
              <Row label="Email in the file">{c.email}</Row>
              <Row label="Customer ID">{c.customerId}</Row>
              <Row label="Tries">{String(c.tries)}</Row>
              {c.nextTryAt ? <Row label="Next try">{when(c.nextTryAt)}</Row> : null}
              <Row label="Result">{resultText(c)}</Row>
            </dl>
            <div className="list-customer__answer">
              <div className="list-customer__answer-row">
                <span className="list-customer__answer-label">Status</span>
                <StatusButtons page={page} refresh={refresh} />
              </div>
              <div className="list-customer__answer-row">
                <span className="list-customer__answer-label">Email</span>
                <EmailLine
                  page={page}
                  refresh={refresh}
                  onChange={() => {
                    setSaved(null);
                    setEditing('email');
                  }}
                />
              </div>
            </div>
          </section>

          <section className="card table-card" aria-label="Details">
            <div className="card-head">
              <h2 className="card-head__title">Details</h2>
              {editing ? (
                <span className="card-head__meta">Every version is kept</span>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setSaved(null);
                    setEditing('phone');
                  }}
                >
                  Edit
                </Button>
              )}
            </div>
            {saved ? (
              <div className="list-lines__note">
                <Banner tone="success">{saved}</Banner>
              </div>
            ) : null}
            {editing ? (
              <DetailsForm
                page={page}
                focus={editing}
                onCancel={() => setEditing(null)}
                onDone={(message) => {
                  setEditing(null);
                  setSaved(message);
                  void refresh();
                }}
              />
            ) : null}
            {page.details.length === 0 ? (
              <p className="table-card__empty">No details given yet.</p>
            ) : (
              <ul className="list-customer__list">
                {page.details.map((d, i) => (
                  <li key={d.id} className="list-customer__item">
                    <p className="list-customer__meta">
                      {i === 0 ? <Badge tone="navy">Newest</Badge> : null}
                      {d.source === 'form' ? 'From the form' : `Saved by ${d.by ?? 'a rep'}`} · {when(d.at)}
                    </p>
                    <dl className="list-customer__fields">
                      <Field label="Phone">{d.phone ? formatPhone(d.phone) : null}</Field>
                      <Field label="Email">{d.email}</Field>
                      <Field label="Address">{addressText(d)}</Field>
                      {d.contactBy ? <Field label="Wants">{STATUS_LABEL[d.contactBy]}</Field> : null}
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <NotesCard customerId={c.id} notes={page.notes} refresh={refresh} />
        </div>

        <div className="list-customer__column">
          <section className="card table-card" aria-label="Calls">
            <div className="card-head">
              <h2 className="card-head__title">Calls</h2>
              <span className="card-head__meta">{page.calls.length === 1 ? '1 call' : `${page.calls.length} calls`}</span>
            </div>
            {page.calls.length === 0 ? (
              <p className="table-card__empty">Not called yet.</p>
            ) : (
              <ul className="list-customer__list">
                {page.calls.map((call) => (
                  <li key={call.id} className="list-customer__item">
                    <p className="list-customer__line">
                      <strong>{listCallText(call)}</strong>
                      {length(call.durationSec) ? <span className="cell-muted"> · {length(call.durationSec)}</span> : null}
                    </p>
                    <p className="list-customer__meta">{when(call.at)}</p>
                    <CallTranscript detail={{ transcript: call.transcript ?? undefined }} agentName={call.agent} leadName={c.firstName} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card table-card" aria-label="Form">
            <div className="card-head">
              <h2 className="card-head__title">Form</h2>
              {page.form ? (
                <Badge tone={page.form.state === 'filled' ? 'success' : page.form.state === 'expired' ? 'muted' : 'navy'}>
                  {FORM_STATE_LABEL[page.form.state]}
                </Badge>
              ) : null}
            </div>
            {!page.form ? (
              <p className="table-card__empty">No form - they have not pressed 2.</p>
            ) : (
              <>
                <p className="list-customer__note">
                  {page.form.state === 'expired' ? 'The link expired' : 'The link works until'} {when(page.form.expiresAt)}.
                </p>
                {page.texts.length > 0 ? (
                  <ul className="list-customer__list">
                    {page.texts.map((t) => (
                      <li key={t.id} className="list-customer__item">
                        <p className="list-customer__meta">
                          {TEXT_STATE_LABEL[t.state]} · {when(t.at)}
                        </p>
                        <p className="list-customer__text">{t.body}</p>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            )}
          </section>

          <section className="card table-card" aria-label="History">
            <div className="card-head">
              <h2 className="card-head__title">History</h2>
              <span className="card-head__meta">Oldest first</span>
            </div>
            {page.history.length === 0 ? (
              <p className="table-card__empty">Nothing yet.</p>
            ) : (
              <ul className="list-customer__history">
                {page.history.map((h) => (
                  <li key={h.id}>
                    <span className="list-customer__when">{when(h.at)}</span>
                    <span>
                      {historyText(h)}
                      {h.actor ? <span className="cell-muted"> · {h.actor}</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kv__row">
      <dt>{label}</dt>
      <dd>{children ?? <span className="cell-muted">-</span>}</dd>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  if (children === null || children === undefined || children === '') return null;
  return (
    <div className="list-customer__field">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The notes, as a lead's read (`NotesList`), and a new one. */
function NotesCard({ customerId, notes, refresh }: { customerId: number; notes: Page['notes']; refresh: () => Promise<void> }) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || !draft.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await addListCustomerNote(customerId, draft.trim());
      setDraft('');
      await refresh();
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card table-card" aria-label="Notes">
      <div className="card-head">
        <h2 className="card-head__title">
          Notes {notes.length > 0 ? <span className="notes-card__count">{notes.length}</span> : null}
        </h2>
      </div>
      <div className="list-customer__notes">
        <NotesList notes={notes.map((n) => ({ at: n.at, author: n.author, body: n.body }))} empty="No notes yet." />
        <form className="list-customer__note-form" onSubmit={save}>
          {error ? <Banner tone="error">{error}</Banner> : null}
          <label className="visually-hidden" htmlFor="list-customer-note">
            New note
          </label>
          <textarea
            id="list-customer-note"
            className="field__input upload-list__line"
            rows={3}
            maxLength={5000}
            placeholder="Add a note"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="list-lines__buttons">
            <Button type="submit" loading={busy} disabled={!draft.trim()}>
              Add note
            </Button>
          </div>
        </form>
      </div>
    </section>
  );
}
