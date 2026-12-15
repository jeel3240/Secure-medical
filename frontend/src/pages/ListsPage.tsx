import { useCallback, useState } from 'react';
import { toApiError } from '../api/client';
import { getLists, moveList, type ListAction, type ListSummary } from '../api/call-lists';
import { usePolling } from '../api/usePolling';
import { Badge } from '../components/Badge';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { LiveStatus } from '../components/LiveStatus';
import { RowMenu } from '../components/RowMenu';
import { Spinner } from '../components/Spinner';
import { formatDateTime } from '../lib/format';
import { UploadListModal } from './lists/UploadListModal';
import { ACTION_LABEL, MOVES_FROM, progressParts, STATE_LABEL, STATE_TONE, statusParts } from './lists/words';

/** Lists change as their calls go, not second by second: every 30 seconds (C20). */
export const LISTS_POLL_MS = 30_000;

/** What a refused move says. */
function moveRefusal(err: unknown): string {
  const { code, message } = toApiError(err);
  if (code === 'lists_off') return 'List calls are off on this server, so a list cannot start or resume.';
  if (code === 'wrong_state') return 'The list has moved on since this page loaded. It now shows where it is.';
  return message;
}

/** A move that asks first: starting rings customers, cancelling is for good. */
const ASKS_FIRST: Partial<Record<ListAction, { title: string; body: string; label: string; danger?: boolean }>> = {
  start: { title: 'Start this list?', body: 'Its customers are called from now on, within the calling hours.', label: 'Start' },
  cancel: { title: 'Cancel this list?', body: 'It is kept, and never called. A cancelled list cannot start again.', label: 'Cancel list', danger: true },
};

/**
 * The Lists page - `/lists`, docs/CALL-LISTS.md, "The Lists page" (C20). Every
 * list, newest first, with its state and progress, for everyone signed in; the
 * upload; and each list's moves from where it is.
 */
export function ListsPage() {
  const fetcher = useCallback(() => getLists(), []);
  const { data, loading, error, refresh, updatedAt } = usePolling(fetcher, { intervalMs: LISTS_POLL_MS });
  const [uploading, setUploading] = useState(false);
  const [asking, setAsking] = useState<{ list: ListSummary; action: ListAction } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function move(list: ListSummary, action: ListAction) {
    setFlash(null);
    setActionError(null);
    try {
      await moveList(list.id, action);
      setFlash(`"${list.name}": ${ACTION_LABEL[action].toLowerCase()} done.`);
    } catch (err) {
      setActionError(moveRefusal(err));
    } finally {
      await refresh();
    }
  }

  function choose(list: ListSummary, action: ListAction) {
    if (ASKS_FIRST[action]) setAsking({ list, action });
    else void move(list, action);
  }

  const ask = asking ? ASKS_FIRST[asking.action] : undefined;

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Lists</h1>
          <p className="page-subtitle">Uploaded customer lists, called by the robot.</p>
        </div>
        <div className="page-header__status">
          <LiveStatus updatedAt={updatedAt} paused={Boolean(error)} />
          <Button onClick={() => setUploading(true)}>Upload list</Button>
        </div>
      </div>

      <div className="lists">
        {data && !data.listsOn ? (
          <Banner tone="info">List calls are off on this server: a list can be uploaded and checked, but not started.</Banner>
        ) : null}
        {flash ? <Banner tone="success">{flash}</Banner> : null}
        {actionError ? <Banner tone="error">{actionError}</Banner> : null}
        {error && data ? <Banner tone="warning">{error} Showing the last update.</Banner> : null}
        {error && !data ? <Banner tone="error">Could not load the lists. {error}</Banner> : null}

        <section className="card table-card">
          <div className="table-wrap">
            <table className="table data-table">
              <thead>
                <tr>
                  <th>List</th>
                  <th>Bucket</th>
                  <th>Uploaded</th>
                  <th>State</th>
                  <th>Progress</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={6}>
                      <Spinner label="Loading lists" />
                    </td>
                  </tr>
                ) : null}
                {data && data.lists.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="table-card__empty">
                      No lists yet. Upload one to start.
                    </td>
                  </tr>
                ) : null}
                {data?.lists.map((list) => {
                  const statuses = statusParts(list);
                  const moves = MOVES_FROM[list.state];
                  return (
                    <tr key={list.id} className="data-table__row">
                      <td>
                        <span className="cell-name">{list.name}</span>
                        {list.fileName ? <span className="lists__file">{list.fileName}</span> : null}
                      </td>
                      <td>{list.bucket.name}</td>
                      <td className="cell-muted">
                        <span className="lists__who">{list.uploadedBy.name}</span>
                        <span className="lists__when">{formatDateTime(new Date(list.createdAt))}</span>
                      </td>
                      <td>
                        <Badge tone={STATE_TONE[list.state]}>{STATE_LABEL[list.state]}</Badge>
                      </td>
                      <td>
                        <span className="lists__progress tabular">{progressParts(list).join(' · ')}</span>
                        {statuses.length > 0 ? <span className="lists__statuses tabular">{statuses.join(' · ')}</span> : null}
                      </td>
                      <td className="lists__actions">
                        {moves.length > 0 ? (
                          <RowMenu
                            label={`Actions for ${list.name}`}
                            items={moves.map((action) => ({
                              label: ACTION_LABEL[action],
                              danger: action === 'cancel',
                              onSelect: () => choose(list, action),
                            }))}
                          />
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {uploading ? (
        <UploadListModal
          onClose={() => setUploading(false)}
          onDone={(message) => {
            setUploading(false);
            setFlash(message);
            setActionError(null);
            void refresh();
          }}
        />
      ) : null}

      {asking && ask ? (
        <ConfirmDialog
          title={ask.title}
          confirmLabel={ask.label}
          danger={ask.danger}
          onClose={() => setAsking(null)}
          onConfirm={async () => {
            const { list, action } = asking;
            setAsking(null);
            await move(list, action);
          }}
        >
          <p>
            <strong>{asking.list.name}</strong> - {ask.body}
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
