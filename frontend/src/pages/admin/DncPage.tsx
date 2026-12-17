import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { getDnc, type DncResult, type DncState } from '../../api/admin';
import { usePolling } from '../../api/usePolling';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { LiveStatus } from '../../components/LiveStatus';
import { Segmented } from '../../components/Segmented';
import { Spinner } from '../../components/Spinner';
import { StatusIcon } from '../../components/StatusIcon';
import { readDncView, writeDncView, type DncView } from '../../lib/dnc-view';
import { formatPhone, formatReceived } from '../../lib/format';

/**
 * Admin > DNC list. DESIGN-PROMPT.md 6e; ADMIN.md. Phase 3 task 25.
 *
 * **Read-only, with no manual add and no delete** - Jeel, 2026-09-23. A number
 * reaches this list through an agent's DNC disposition, an SMS STOP, an EZ
 * Texting opt-out found by the poller, or a stop said on the automated call
 * (T13); it leaves only by the lead texting START. The design brief calls it a compliance record, so nothing here deletes
 * a row.
 *
 * **Released rows are shown as released, not hidden.** Hiding them would stop
 * the list matching who is actually blocked, and the dates are the record of
 * what happened.
 *
 * **Built like Admin > Leads - Jeel, 2026-09-28**, for consistency: one card
 * with the queue's navy switcher, the same table, the phone under the name, the
 * state as an icon and words, and "Live · updated" in the header. The blue
 * explainer box became a quiet note at the foot of the card. A row with a lead
 * opens that lead's timeline.
 */

const TABS: { key: DncState; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'blocked', label: 'Blocked' },
  { key: 'released', label: 'Released' },
];

/** Why a number was blocked, in words rather than the stored code. */
const REASON: Record<string, string> = {
  sms_stop: 'Texted STOP',
  ezt_opt_out: 'Opted out on EZ Texting',
  agent_disposition: 'Agent set DNC',
  call_opt_out: 'Said stop on automated call',
  // A rep set a list customer's status to Remove from list (C24): often no lead.
  list_removed: 'Removed from a list',
};

const RELEASE_REASON: Record<string, string> = {
  sms_start: 'Texted START',
};

export function DncPage() {
  const navigate = useNavigate();

  // The tab, the search and the page are in the address, as on Admin > Leads
  // (`lib/dnc-view.ts`, review Q8, 2026-11-23): opening a lead and coming Back
  // returns to the same list. Replaced, not added to the history, so Back from
  // the list leaves it rather than stepping through every tab clicked.
  const [params, setParams] = useSearchParams();
  const view = readDncView(params);
  const { state, q: query, page } = view;
  const latest = useRef(view);
  latest.current = view;
  const show = useCallback(
    (changes: Partial<DncView>) => setParams(writeDncView({ ...latest.current, ...changes }), { replace: true }),
    [setParams]
  );

  // What is typed, ahead of the search that has been sent.
  const [search, setSearch] = useState(query);

  useEffect(() => {
    const next = search.trim();
    if (next === query) return;
    const id = setTimeout(() => show({ q: next, page: 1 }), 300);
    return () => clearTimeout(id);
  }, [search, query, show]);

  const fetcher = useCallback(
    () => getDnc({ state, q: query || undefined, page }),
    [state, query, page]
  );
  const { data, loading, error, updatedAt, switching } = usePolling<DncResult>(fetcher, {
    // The switcher and the search change rows, not the page: keep the old rows
    // faded and unclickable until the new ones land - Jeel, 2026-09-28.
    keepPreviousData: true,
  });

  const counts = data?.counts ?? { all: 0, blocked: 0, released: 0 };
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Do-not-call list</h1>
          <p className="page-subtitle">
            Every number ever blocked, and whether the block is still live.
          </p>
        </div>
        <LiveStatus updatedAt={updatedAt} paused={Boolean(error)} />
      </div>

      {error && <Banner tone="warning">{error} Showing the last update.</Banner>}

      <div className="card table-card">
        <div className="table-card__toolbar">
          <Segmented
            label="State"
            value={state}
            onChange={(next: DncState) => show({ state: next, page: 1 })}
            options={TABS.map((tab) => ({ value: tab.key, label: tab.label, count: counts[tab.key] }))}
          />
          <input
            className="search-input table-card__search"
            type="search"
            placeholder="Search number or name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search the do-not-call list"
          />
          {data && <span className="table-card__count">{data.total} numbers</span>}
        </div>

        {loading ? (
          <div className="loading-block">
            <Spinner />
          </div>
        ) : !data || data.rows.length === 0 ? (
          <p className="table-card__empty">No numbers in this view.</p>
        ) : (
          <div className={`table-wrap${switching ? ' is-switching' : ''}`}>
            <table className="table data-table">
              <thead>
                <tr>
                  <th>Lead</th>
                  <th>Reason</th>
                  <th>Added</th>
                  <th>State</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => {
                  const lead = row.lead;
                  return (
                    <tr
                      key={row.phone}
                      className={lead ? 'data-table__row' : undefined}
                      onClick={lead ? () => navigate(`/leads/${lead.id}/timeline`) : undefined}
                      title={lead ? 'Open the timeline' : undefined}
                    >
                      <td>
                        {/* A number can be blocked before we hold a lead for it -
                            that is what protects a later partner delivery. */}
                        {lead ? (
                          // A link, so the keyboard can open it too; the row's click stays for the mouse.
                          <Link className="cell-name" to={`/leads/${lead.id}/timeline`} onClick={(e) => e.stopPropagation()}>
                            {lead.name}
                          </Link>
                        ) : (
                          <span className="cell-name dnc__no-lead">No lead</span>
                        )}
                        <span className="cell-sub">{formatPhone(row.phone)}</span>
                      </td>
                      <td>{REASON[row.reason] ?? row.reason}</td>
                      <td className="cell-muted">{formatReceived(row.addedAt)}</td>
                      <td>
                        {row.blocked ? (
                          <span className="status status--danger">
                            <StatusIcon name="ban" />
                            Blocked
                          </span>
                        ) : (
                          <>
                            <span className="status status--muted">
                              <StatusIcon name="check" />
                              Released
                            </span>
                            <span className="dnc__released">
                              {RELEASE_REASON[row.releasedReason ?? ''] ?? row.releasedReason}
                              {row.releasedAt && ` · ${formatReceived(row.releasedAt)}`}
                            </span>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {data && totalPages > 1 && (
          <div className="table-card__pager">
            <Button variant="secondary" disabled={page <= 1} onClick={() => show({ page: page - 1 })}>
              Previous
            </Button>
            <span>
              Page {page} of {totalPages}
            </span>
            <Button
              variant="secondary"
              disabled={page >= totalPages}
              onClick={() => show({ page: page + 1 })}
            >
              Next
            </Button>
          </div>
        )}

        <p className="card-note">
          Numbers are added by a STOP reply, an EZ Texting opt-out, an agent's DNC, a stop said on the
          automated call, or a list customer removed from a list, and released only when the number texts
          START. Nothing is added or removed here.
        </p>
      </div>
    </section>
  );
}
