import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { listAdminLeads, type AdminLeadBucket, type AdminLeadsResponse } from '../../api/leads';
import { usePolling } from '../../api/usePolling';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { LeadStatus } from '../../components/LeadStatus';
import { LiveStatus } from '../../components/LiveStatus';
import { Segmented } from '../../components/Segmented';
import { Spinner } from '../../components/Spinner';
import { SyncStatus } from '../../components/SyncStatus';
import { TierSignal } from '../../components/TierSignal';
import { namesBuckets } from '../../lib/buckets';
import { CALL_FILTERS, leadCallText } from '../../lib/call-results';
import { formatPhone, formatReceived, formatRelative, leadName } from '../../lib/format';
import { readLeadsView, writeLeadsView, type LeadsView } from '../../lib/leads-view';
import { sourceLabel } from '../../lib/source';

/**
 * Admin > Leads: every lead the poller has pulled in, replied or not.
 * `ADMIN-LEADS.md` is the page's doc.
 *
 * **Redesigned to match the queue - Jeel, 2026-09-28.** One card holding the
 * status tabs, the filters and the table, under a grey header band; the tier
 * as signal bars, the score a plain number, each status an icon and words; the
 * phone under the name. The pieces are the queue's own - `TierSignal`,
 * `StatusIcon`, `LiveStatus` - so the two screens cannot drift apart.
 *
 * A row opens the lead's timeline, read-only - the brief always asked for it,
 * and it waited on that page existing.
 *
 * **Buckets - B29.** With more than one, a Bucket column after Lead - the
 * bucket of each lead's newest conversation - and a Bucket filter after
 * Source, as on the queue (B27). A person held for a second bucket reads Needs
 * review (`STATUS_SQL`, backend/src/db/leads.ts).
 */

/** A hyphen for an empty cell, as on the queue. */
const EMPTY = '-';

/**
 * In the order a lead lives them - Awaiting reply, Answering, Ready,
 * Working, Closed - with Offers and Not interested after Ready - then the
 * three other ways the SMS part can end. Working
 * and Closed were added, and In progress and Completed renamed, by Jeel on
 * 2026-09-28: ADMIN-LEADS.md, "Status".
 */
const TABS: { key: string; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'awaiting_reply', label: 'Awaiting reply' },
  { key: 'answering', label: 'Answering' },
  { key: 'ready', label: 'Ready' },
  { key: 'offers', label: 'Offers' },
  { key: 'declined', label: 'Not interested' },
  { key: 'working', label: 'Working' },
  { key: 'closed', label: 'Closed' },
  { key: 'needs_review', label: 'Needs review' },
  { key: 'opted_out', label: 'Opted out' },
  { key: 'expired', label: 'Expired' },
];

const SINCE: { key: string; label: string }[] = [
  { key: '1h', label: 'Last hour' },
  { key: '24h', label: 'Last 24 hours' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'all', label: 'All time' },
];

/** An answer, and whether a bucket in the address was held back from it - its rows not this view's. */
type Answer = AdminLeadsResponse & { heldBack: boolean };

const ALLOWED = {
  statuses: TABS.map((tab) => tab.key),
  sinces: SINCE.map((s) => s.key),
  calls: CALL_FILTERS.map((c) => c.key),
};

export function LeadsPage() {
  const navigate = useNavigate();

  // Every bucket, as the server last listed them (B29) - null until its first
  // answer. What the Bucket filter offers, and what a bucket in the address is
  // checked against.
  const [buckets, setBuckets] = useState<AdminLeadBucket[] | null>(null);
  const knownBuckets = useMemo(() => buckets?.map((b) => b.key) ?? null, [buckets]);

  // The tab, the filters, the search and the page are in the address, not in
  // this component - `lib/leads-view.ts`. So opening a lead and coming Back
  // returns to the same list; in memory, it came back as All, page one.
  const [params, setParams] = useSearchParams();
  const view = readLeadsView(params, { ...ALLOWED, buckets: knownBuckets });
  const { status, since, source, bucket, call, q: query, page } = view;

  // A bucket in the address waits until the buckets are known, never sent
  // unchecked: the first answer is asked without it, used only to learn them,
  // and not shown - the spinner stays until the bucket's own list lands. One
  // that is not a bucket is then dropped, as any unrecognised filter.
  const heldBack = bucket !== '' && knownBuckets === null;
  const sentBucket = heldBack ? '' : bucket;

  // Replaces the address rather than adding to the history: Back from a lead
  // goes to the list as it was left, and Back from the list leaves it, instead
  // of stepping through every tab that was clicked.
  const latest = useRef(view);
  latest.current = view;
  const show = useCallback(
    (changes: Partial<LeadsView>) => setParams(writeLeadsView({ ...latest.current, ...changes }), { replace: true }),
    [setParams]
  );

  // What is typed, ahead of the search that has been sent.
  const [search, setSearch] = useState(query);

  // Ids seen in this view so far, so genuinely new rows can be highlighted
  // rather than every row flashing on each refresh.
  const seen = useRef<Set<number>>(new Set());
  const [fresh, setFresh] = useState<Set<number>>(new Set());

  // Polling lives in one place now - api/usePolling.ts, Phase 3 task 14. This
  // screen had its own 5s interval before that, and copying it to every live
  // screen is how several different refresh behaviours get shipped.
  const fetcher = useCallback(
    async (): Promise<Answer> => ({
      ...(await listAdminLeads({
        status,
        since,
        source: source ? [source] : undefined,
        bucket: sentBucket ? [sentBucket] : undefined,
        call: call || undefined,
        q: query || undefined,
        page,
      })),
      heldBack,
    }),
    [status, since, source, sentBucket, heldBack, call, query, page]
  );

  const { data, error, updatedAt, switching } = usePolling<Answer>(fetcher, {
    // The switcher and the search change rows, not the page: keep the old rows
    // faded and unclickable until the new ones land - Jeel, 2026-09-28.
    keepPreviousData: true,
  });
  // The answer this view shows - not one a bucket was held back from.
  const shown = data && !data.heldBack ? data : null;

  // Kept only when they change, so a poll's answer does not render the page again.
  useEffect(() => {
    if (data) setBuckets((known) => (JSON.stringify(known) === JSON.stringify(data.buckets) ? known : data.buckets));
  }, [data]);

  // Highlight rows that were not in the previous response. Driven off the answer
  // rather than the fetch, so it works the same whichever tick delivered them.
  // Another view - a tab, a filter, a page, a search - is another list, not new
  // rows: it starts the record over, as a first load does. Until 2026-11-22
  // the record kept every id ever shown, and every switch flashed all of the
  // new view's rows (review M30).
  const seenFor = useRef<typeof fetcher | null>(null);
  const flashing = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!shown || switching) return;
    if (seenFor.current !== fetcher) {
      seenFor.current = fetcher;
      seen.current = new Set(shown.leads.map((l) => l.id));
      return;
    }
    const newIds = new Set(shown.leads.filter((l) => !seen.current.has(l.id)).map((l) => l.id));
    if (newIds.size > 0) {
      setFresh(newIds);
      window.clearTimeout(flashing.current);
      flashing.current = window.setTimeout(() => setFresh(new Set()), 600);
    }
    shown.leads.forEach((l) => seen.current.add(l.id));
  }, [shown, switching, fetcher]);
  useEffect(() => () => window.clearTimeout(flashing.current), []);

  // Sent once the typing pauses. Only when it differs from what is showing:
  // run on every mount, this used to put the list back on page one.
  useEffect(() => {
    const next = search.trim();
    if (next === query) return;
    const id = setTimeout(() => show({ q: next, page: 1 }), 300);
    return () => clearTimeout(id);
  }, [search, query, show]);

  const counts = shown?.counts ?? {};
  const totalPages = shown ? Math.max(1, Math.ceil(shown.total / shown.pageSize)) : 1;
  // A Bucket column and filter only with more than one bucket: with one, every
  // row would say the same, and the page stays as it was (B29).
  const bucketsNamed = buckets !== null && namesBuckets(buckets.length);

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Leads</h1>
          <p className="page-subtitle">
            Every lead pulled from EZ Texting, including those who never replied.
          </p>
        </div>
        <div className="page-header__status">
          <LiveStatus updatedAt={updatedAt} paused={Boolean(error)} />
          {data && <SyncStatus at={data.poll.at} intervalSeconds={data.poll.intervalSeconds} />}
        </div>
      </div>

      {error && <Banner tone="error">{error}</Banner>}

      <div className="card table-card">
        {/* The queue's tier switcher, so the chosen status is the brand navy
            and slides the same way - Jeel, 2026-09-28. The underline tabs it
            replaces used the brighter link blue. Eleven options: dense, and on
            a screen too narrow for them the row scrolls - it never wraps. */}
        <div className="table-card__toolbar table-card__toolbar--scroll">
          <Segmented
            label="Status"
            dense
            value={status}
            onChange={(next) => show({ status: next, page: 1 })}
            options={TABS.map((tab) => ({ value: tab.key, label: tab.label, count: counts[tab.key] ?? 0 }))}
          />
        </div>

        <div className="table-card__toolbar">
          <input
            className="search-input table-card__search"
            type="search"
            placeholder="Search name or phone"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search leads"
          />
          <select
            className="select-input"
            value={source}
            onChange={(e) => show({ source: e.target.value, page: 1 })}
            aria-label="Source"
          >
            <option value="">All sources</option>
            {(shown?.sources ?? []).map((s) => (
              <option key={s} value={s}>
                {sourceLabel(s)}
              </option>
            ))}
          </select>
          {bucketsNamed && (
            <select
              className="select-input"
              value={bucket}
              onChange={(e) => show({ bucket: e.target.value, page: 1 })}
              aria-label="Bucket"
            >
              <option value="">All buckets</option>
              {buckets!.map((b) => (
                <option key={b.key} value={b.key}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
          {/* The robot's call (T23): a second track beside the status - a lead
              can be Awaiting reply and Voicemail left at once. */}
          <select
            className="select-input"
            value={call}
            onChange={(e) => show({ call: e.target.value, page: 1 })}
            aria-label="Call"
          >
            {CALL_FILTERS.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
          <select
            className="select-input"
            value={since}
            onChange={(e) => show({ since: e.target.value, page: 1 })}
            aria-label="Received"
          >
            {SINCE.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
          {shown && <span className="table-card__count">{shown.total} leads</span>}
        </div>

        {!shown ? (
          <div className="loading-block">
            <Spinner />
          </div>
        ) : shown.leads.length === 0 ? (
          <p className="table-card__empty">No leads in this view.</p>
        ) : (
          <div className={`table-wrap${switching ? ' is-switching' : ''}`}>
            <table className="table data-table">
              <thead>
                <tr>
                  <th>Tier</th>
                  <th>Lead</th>
                  {bucketsNamed && <th>Bucket</th>}
                  <th>Status</th>
                  <th>Step</th>
                  <th>Call</th>
                  <th className="right">Score</th>
                  <th>Source</th>
                  <th>Received</th>
                  <th>Last activity</th>
                </tr>
              </thead>
              <tbody>
                {shown.leads.map((lead) => (
                  <tr
                    key={lead.id}
                    className={`data-table__row${fresh.has(lead.id) ? ' data-table__row--new' : ''}`}
                    onClick={() => navigate(`/leads/${lead.id}/timeline`)}
                    title="Open the timeline"
                  >
                    <td>
                      <TierSignal tier={lead.tier} />
                    </td>
                    <td>
                      {/* A link, so the keyboard can open it too; the row's click stays for the mouse. */}
                      <Link className="cell-name" to={`/leads/${lead.id}/timeline`} onClick={(e) => e.stopPropagation()}>
                        {leadName(lead)}
                      </Link>
                      <span className="cell-sub">{formatPhone(lead.phone)}</span>
                    </td>
                    {bucketsNamed && <td>{lead.bucket?.name ?? EMPTY}</td>}
                    <td>{lead.status ? <LeadStatus status={lead.status} /> : EMPTY}</td>
                    {/* "Q2" and "Q1-a" in the code face, as before; "Done", and a
                        question that goes by its heading, are words. */}
                    <td className={lead.step && /^Q\d/.test(lead.step) ? 'mono' : undefined}>
                      {lead.step === 'done' ? 'Done' : (lead.step ?? EMPTY)}
                    </td>
                    <td>{lead.call ? leadCallText(lead.call) : EMPTY}</td>
                    <td className="right tabular cell-strong">{lead.score ?? EMPTY}</td>
                    <td className="mono cell-code">{sourceLabel(lead.source) ?? EMPTY}</td>
                    <td className="cell-muted">{formatReceived(lead.receivedAt)}</td>
                    <td className="cell-muted">
                      {lead.lastActivityAt ? (
                        <>
                          <span aria-label={lead.lastActivityDirection === 'inbound' ? 'From the lead' : 'To the lead'}>
                            {lead.lastActivityDirection === 'inbound' ? '← ' : '→ '}
                          </span>
                          {formatRelative(lead.lastActivityAt)}
                        </>
                      ) : (
                        EMPTY
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {shown && totalPages > 1 && (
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
        )}
      </div>
    </section>
  );
}
