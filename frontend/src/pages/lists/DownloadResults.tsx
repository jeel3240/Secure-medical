/**
 * Download results, with the columns picked (C30, docs/CALL-LISTS.md, "The
 * results"): every column ticked the first time; the ticks kept in this browser
 * for the next download, any list's. The file is a plain link, so the browser
 * downloads it with the session's cookie (C25).
 */
import { useState } from 'react';
import { ALL_RESULT_COLUMNS, RESULT_COLUMNS, resultsUrl, type ResultColumn } from '../../api/call-lists';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { RESULT_COLUMN_GROUPS } from './words';

/** Where the ticks are kept - the browser's own, a convenience: nothing else reads it. */
export const PICKED_COLUMNS_KEY = 'lists.resultsColumns';

const NAME: Record<ResultColumn, string> = Object.fromEntries(RESULT_COLUMNS.map((c) => [c.key, c.name])) as Record<ResultColumn, string>;

/** The columns last downloaded in this browser - every one when none kept, or storage is closed. */
export function readPickedColumns(): ResultColumn[] {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(PICKED_COLUMNS_KEY) ?? 'null');
    const picked = Array.isArray(kept) ? ALL_RESULT_COLUMNS.filter((k) => kept.includes(k)) : [];
    return picked.length > 0 ? picked : [...ALL_RESULT_COLUMNS];
  } catch {
    return [...ALL_RESULT_COLUMNS];
  }
}

function keepPickedColumns(columns: readonly ResultColumn[]): void {
  try {
    window.localStorage.setItem(PICKED_COLUMNS_KEY, JSON.stringify(columns));
  } catch {
    // Storage closed - a private window: the next download starts with every column.
  }
}

export function DownloadResults({ listId, onClose }: { listId: number; onClose: () => void }) {
  const [picked, setPicked] = useState<ResultColumn[]>(readPickedColumns);
  const toggle = (key: ResultColumn) =>
    setPicked((now) => (now.includes(key) ? now.filter((k) => k !== key) : ALL_RESULT_COLUMNS.filter((k) => k === key || now.includes(k))));

  return (
    <Modal
      title="Download results"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {picked.length > 0 ? (
            <a
              className="btn btn--primary"
              href={resultsUrl(listId, picked)}
              download
              onClick={() => {
                keepPickedColumns(picked);
                // After the click has started the download.
                window.setTimeout(onClose, 0);
              }}
            >
              Download
            </a>
          ) : (
            <Button disabled>Download</Button>
          )}
        </>
      }
    >
      <div className="results-columns">
        <div className="results-columns__bar">
          <span className="results-columns__count tabular">
            {picked.length} of {ALL_RESULT_COLUMNS.length} columns
          </span>
          <Button variant="ghost" size="sm" onClick={() => setPicked([...ALL_RESULT_COLUMNS])}>
            All
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setPicked([])}>
            None
          </Button>
        </div>
        {RESULT_COLUMN_GROUPS.map((group) => (
          <fieldset key={group.title} className="results-columns__group">
            <legend className="results-columns__legend">{group.title}</legend>
            <div className="results-columns__items">
              {group.columns.map((key) => (
                <label key={key} className="results-columns__item">
                  <input type="checkbox" checked={picked.includes(key)} onChange={() => toggle(key)} />
                  {NAME[key]}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
    </Modal>
  );
}
