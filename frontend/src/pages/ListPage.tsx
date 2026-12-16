import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toApiError } from '../api/client';
import {
  changeLines,
  CUSTOMER_STATUSES,
  getList,
  getListCustomers,
  getListLines,
  LINE_NAMES,
  type CustomerStatus,
  type ListAction,
  type ListSummary,
  type ListWords,
  type ResultFilter,
} from '../api/call-lists';
import { usePolling } from '../api/usePolling';
import { Badge } from '../components/Badge';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { LiveStatus } from '../components/LiveStatus';
import { Spinner } from '../components/Spinner';
import { formatDateTime, formatPhone } from '../lib/format';
import { readListView, writeListView, type ListView } from '../lib/list-view';
import { LISTS_POLL_MS } from './ListsPage';
import { LinesFields, linesRefusalText } from './lists/LinesFields';
import { useListMoves } from './lists/useListMoves';
import {
  ACTION_LABEL,
  LINES,
  MOVES_FROM,
  RESULT_FILTER_OPTIONS,
  resultText,
  setAsideParts,
  STATE_LABEL,
  STATE_TONE,
  STATUS_LABEL,
  statusParts,
} from './lists/words';

const count = (n: number) => n.toLocaleString('en-US');

/** Each move's button: Start and Resume call, so they lead; Cancel list is for good. */
const MOVE_VARIANT: Record<ListAction, 'primary' | 'secondary' | 'danger-ghost'> = {
  start: 'primary',
  resume: 'primary',
  pause: 'secondary',
  cancel: 'danger-ghost',
};

/** A list's numbers, as its page shows them: every row, to call, each result, stopped, set aside, the statuses. */
export function listNumbers(list: ListSummary): { label: string; value: number; sub: string | null }[] {
  const r = list.results;
  const stopped = [r.stoppedDnc > 0 ? `${count(r.stoppedDnc)} DNC` : null, r.stoppedLead > 0 ? `${count(r.stoppedLead)} became a lead` : null];
  const aside = setAsideParts(list);
  const statuses = statusParts(list);
  return [
    { label: 'Rows', value: list.rows, sub: list.fileName },
    { label: 'To call', value: list.toCall, sub: null },
    { label: 'Reached', value: r.reached, sub: null },
    { label: 'Form sent', value: r.formSent, sub: null },
    { label: 'Form filled', value: r.formFilled, sub: null },
    { label: 'Not reached', value: r.notReached, sub: null },
    { label: 'Stopped', value: r.stoppedDnc + r.stoppedLead, sub: stopped.filter(Boolean).join(' · ') || null },
    { label: 'Set aside', value: aside.reduce((sum, p) => sum + p.count, 0), sub: aside.map((p) => `${count(p.count)} ${p.label}`).join(' · ') || null },
    { label: 'Statuses', value: list.statuses.sms + list.statuses.email + list.statuses.remove, sub: statuses.join(' · ') || null },
  ];
}

/** A line as it reads, each placeholder marked where it sits. */
function withPlaceholders(text: string): ReactNode {
  return text.split(/(\{[a-z_]+\})/).map((part, i) => {
    const name = /^\{([a-z_]+)\}$/.exec(part)?.[1];
    return name ? (
      <mark key={i} className="config-msg__var">
        {name.replace(/_/g, ' ')}
      </mark>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    );
  });
}

/**
 * A list's page - `/lists/:id`, docs/CALL-LISTS.md, "The Lists page" (C21). Its
 * numbers and its moves, polled every 30 seconds; its caller's name and lines,
 * with Edit; and its customers, 50 a page, by Result and status and searched by
 * first name or Customer ID - the view in the address, so Back from a customer
 * returns to it. A customer's row opens their page (C22). Download results gives
 * the results file, at any state (C25).
 */
export function ListPage() {
  const navigate = useNavigate();
  const { id: rawId } = useParams();
  const id = Number(rawId);
  const known = Number.isInteger(id) && id > 0;

  const summaryFetcher = useCallback(() => getList(id), [id]);
  const summary = usePolling(summaryFetcher, { intervalMs: LISTS_POLL_MS, enabled: known });

  const [params, setParams] = useSearchParams();
  const view = readListView(params);
  const { result, status, q: query, page } = view;
  const latest = useRef(view);
  latest.current = view;
  const show = useCallback(
    (changes: Partial<ListView>) => setParams(writeListView({ ...latest.current, ...changes }), { replace: true }),
    [setParams]
  );

  // What is typed, ahead of the search that has been sent.
  const [search, setSearch] = useState(query);
  useEffect(() => {
    const next = search.trim();
    if (next === query) return;
    const timer = setTimeout(() => show({ q: next, page: 1 }), 300);
    return () => clearTimeout(timer);
  }, [search, query, show]);

  const customersFetcher = useCallback(
    () => getListCustomers(id, { page, result: result || undefined, status: status || undefined, q: query || undefined }),
    [id, page, result, status, query]
  );
  const customers = usePolling(customersFetcher, { intervalMs: LISTS_POLL_MS, enabled: known, keepPreviousData: true });

  const refreshSummary = summary.refresh;
  const refreshCustomers = customers.refresh;
  const moves = useListMoves(
    useCallback(async () => {
      await Promise.all([refreshSummary(), refreshCustomers()]);
    }, [refreshSummary, refreshCustomers])
  );

  if (!known) {
    return (
      <div className="list-page">
        <BackToLists />
        <Banner tone="error">No such list.</Banner>
      </div>
    );
  }

  const list = summary.data;
  const shown = customers.data;
  const totalPages = shown ? Math.max(1, Math.ceil(shown.total / shown.pageSize)) : 1;

  return (
    <div className="list-page">
      <BackToLists />

      {list ? (
        <div className="page-header">
          <div>
            <div className="list-page__title">
              <h1 className="page-title">{list.name}</h1>
              <Badge tone={STATE_TONE[list.state]}>{STATE_LABEL[list.state]}</Badge>
            </div>
            <p className="page-subtitle">
              {list.bucket.name} · uploaded by {list.uploadedBy.name}, {formatDateTime(new Date(list.createdAt))}
              {list.startedAt ? ` · started ${formatDateTime(new Date(list.startedAt))}` : ''}
              {list.doneAt ? ` · done ${formatDateTime(new Date(list.doneAt))}` : ''}
            </p>
          </div>
          <div className="page-header__status">
            <LiveStatus updatedAt={summary.updatedAt} paused={Boolean(summary.error)} />
            <div className="list-page__actions">
              {/* The results file (C25): a plain link, so the browser downloads it with the session's cookie. */}
              <a className="btn btn--secondary" href={`/api/call-lists/${list.id}/results.csv`} download>
                Download results
              </a>
              {MOVES_FROM[list.state].map((action) => (
                <Button key={action} variant={MOVE_VARIANT[action]} onClick={() => moves.choose(list, action)}>
                  {ACTION_LABEL[action]}
                </Button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {moves.flash ? <Banner tone="success">{moves.flash}</Banner> : null}
      {moves.error ? <Banner tone="error">{moves.error}</Banner> : null}
      {summary.error && list ? <Banner tone="warning">{summary.error} Showing the last update.</Banner> : null}
      {summary.error && !list ? <Banner tone="error">Could not load the list. {summary.error}</Banner> : null}
      {summary.loading ? <Spinner label="Loading the list" /> : null}

      {list ? (
        <>
          <section className="card table-card list-numbers" aria-label="The numbers">
            {listNumbers(list).map((n) => (
              <div key={n.label} className="stats__item">
                <span className="stats__label">{n.label}</span>
                <span className="stats__value tabular">{count(n.value)}</span>
                {n.sub ? <span className="stats__sub">{n.sub}</span> : null}
              </div>
            ))}
          </section>

          <ListLinesCard listId={list.id} />

          <section className="card table-card" aria-label="Customers">
            <div className="card-head">
              <h2 className="card-head__title">Customers</h2>
              {shown ? <span className="card-head__meta">{count(shown.total)} in this view</span> : null}
            </div>
            <div className="table-card__toolbar">
              <input
                className="search-input table-card__search"
                type="search"
                placeholder="Search first name or Customer ID"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search customers"
              />
              <select
                className="select-input"
                value={result}
                onChange={(e) => show({ result: e.target.value as ResultFilter | '', page: 1 })}
                aria-label="Result"
              >
                <option value="">All results</option>
                {RESULT_FILTER_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              <select
                className="select-input"
                value={status}
                onChange={(e) => show({ status: e.target.value as CustomerStatus | '', page: 1 })}
                aria-label="Status"
              >
                <option value="">All statuses</option>
                {CUSTOMER_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
            </div>

            {customers.error ? <Banner tone="warning">{customers.error}</Banner> : null}
            {!shown ? (
              <div className="loading-block">
                <Spinner />
              </div>
            ) : shown.customers.length === 0 ? (
              <p className="table-card__empty">No customers in this view.</p>
            ) : (
              <div className={`table-wrap${customers.switching ? ' is-switching' : ''}`}>
                <table className="table data-table">
                  <thead>
                    <tr>
                      <th className="list-page__row-number">Row</th>
                      <th>First name</th>
                      <th>Customer ID</th>
                      <th>Phone</th>
                      <th>Tries</th>
                      <th>Result</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.customers.map((c) => (
                      <tr key={c.id} className="data-table__row" onClick={() => navigate(`/lists/customers/${c.id}`)}>
                        <td className="cell-muted tabular list-page__row-number">{c.row}</td>
                        <td>
                          {/* A link, so the keyboard opens it too; the row's click is the mouse's. */}
                          <Link className="cell-name" to={`/lists/customers/${c.id}`} onClick={(e) => e.stopPropagation()}>
                            {c.firstName || 'No name'}
                          </Link>
                        </td>
                        <td>{c.customerId ?? ''}</td>
                        <td className="tabular">
                          {c.phone ? formatPhone(c.phone) : <span className="cell-muted">{c.phoneGiven || 'No phone'}</span>}
                        </td>
                        <td className="tabular">{c.tries}</td>
                        <td className={c.setAside ? 'cell-muted' : undefined}>{resultText(c)}</td>
                        <td>{c.status ? STATUS_LABEL[c.status] : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {shown && totalPages > 1 ? (
              <div className="table-card__pager">
                <Button variant="secondary" disabled={page <= 1} onClick={() => show({ page: page - 1 })}>
                  Previous
                </Button>
                <span>
                  Page {page} of {totalPages}
                </span>
                <Button variant="secondary" disabled={page >= totalPages} onClick={() => show({ page: page + 1 })}>
                  Next
                </Button>
              </div>
            ) : null}
          </section>
        </>
      ) : null}

      {moves.dialog}
    </div>
  );
}

function BackToLists() {
  const navigate = useNavigate();
  return (
    <Button variant="ghost" className="list-page__back" onClick={() => navigate('/lists')}>
      &larr; Back to lists
    </Button>
  );
}

/**
 * A list's caller's name and lines - read once, not polled, so an edit is never
 * written over - with Edit: saved through the same check as at upload, any
 * state (C09), then read back as stored.
 */
function ListLinesCard({ listId }: { listId: number }) {
  const [words, setWords] = useState<ListWords | null>(null);
  const [editing, setEditing] = useState<ListWords | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    getListLines(listId).then(
      (found) => live && setWords(found),
      (err: unknown) => live && setError(`Could not load the lines. ${toApiError(err).message}`)
    );
    return () => {
      live = false;
    };
  }, [listId]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editing || busy) return;
    setError(null);
    setBusy(true);
    try {
      const { changed } = await changeLines(listId, editing);
      setWords(await getListLines(listId));
      setEditing(null);
      setSaved(changed.length > 0 ? 'Lines saved.' : 'Nothing changed.');
    } catch (err) {
      setError(linesRefusalText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card table-card list-lines" aria-label="Lines">
      <div className="card-head">
        <h2 className="card-head__title">Lines</h2>
        {words && !editing ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setEditing(words);
              setSaved(null);
              setError(null);
            }}
          >
            Edit
          </Button>
        ) : null}
      </div>
      {error || saved ? (
        <div className="list-lines__note">
          {error ? <Banner tone="error">{error}</Banner> : null}
          {saved ? <Banner tone="success">{saved}</Banner> : null}
        </div>
      ) : null}
      {!words && !error ? (
        <div className="loading-block">
          <Spinner />
        </div>
      ) : null}
      {editing ? (
        <form className="upload-list list-lines__form" onSubmit={save} noValidate>
          <LinesFields words={editing} onChange={setEditing} idPrefix="list-lines" />
          <div className="list-lines__buttons">
            <Button variant="secondary" onClick={() => setEditing(null)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save
            </Button>
          </div>
        </form>
      ) : words ? (
        <ul className="config-msgs">
          <li className="config-msg">
            <span className="config-msg__name">Caller&apos;s name</span>
            <p className="config-msg__body">{words.callerName}</p>
          </li>
          {LINE_NAMES.map((line) => (
            <li key={line} className="config-msg">
              <div>
                <span className="config-msg__name">{LINES[line].label}</span>
                <span className="config-msg__when">{LINES[line].when}</span>
              </div>
              <p className="config-msg__body">{withPlaceholders(words.lines[line])}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
