import { useCallback, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getLists } from '../api/call-lists';
import { usePolling } from '../api/usePolling';
import { Badge } from '../components/Badge';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { LiveStatus } from '../components/LiveStatus';
import { RowMenu } from '../components/RowMenu';
import { Spinner } from '../components/Spinner';
import { formatDateTime } from '../lib/format';
import { UploadListModal } from './lists/UploadListModal';
import { useListMoves } from './lists/useListMoves';
import { ACTION_LABEL, MOVES_FROM, progressParts, STATE_LABEL, STATE_TONE, statusParts } from './lists/words';

/** Lists change as their calls go, not second by second: every 30 seconds (C20). */
export const LISTS_POLL_MS = 30_000;

/**
 * The Lists page - `/lists`, docs/CALL-LISTS.md, "The Lists page" (C20). Every
 * list, newest first, with its state and progress, for everyone signed in; the
 * upload; and each list's moves from where it is. A row opens the list's page
 * (C21).
 */
export function ListsPage() {
  const navigate = useNavigate();
  const fetcher = useCallback(() => getLists(), []);
  const { data, loading, error, refresh, updatedAt } = usePolling(fetcher, { intervalMs: LISTS_POLL_MS });
  const [uploading, setUploading] = useState(false);
  const moves = useListMoves(refresh);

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
        {moves.flash ? <Banner tone="success">{moves.flash}</Banner> : null}
        {moves.error ? <Banner tone="error">{moves.error}</Banner> : null}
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
                  const allowed = MOVES_FROM[list.state];
                  return (
                    <tr key={list.id} className="data-table__row" onClick={() => navigate(`/lists/${list.id}`)}>
                      <td>
                        {/* A link, so the keyboard opens it too; the row's click is the mouse's. */}
                        <Link className="cell-name" to={`/lists/${list.id}`} onClick={(e) => e.stopPropagation()}>
                          {list.name}
                        </Link>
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
                      {/* The menu is not the row: a move never opens the list. */}
                      <td className="lists__actions" onClick={(e) => e.stopPropagation()}>
                        {allowed.length > 0 ? (
                          <RowMenu
                            label={`Actions for ${list.name}`}
                            items={allowed.map((action) => ({
                              label: ACTION_LABEL[action],
                              danger: action === 'cancel',
                              onSelect: () => moves.choose(list, action),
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
            moves.say(message);
            void refresh();
          }}
        />
      ) : null}

      {moves.dialog}
    </>
  );
}
