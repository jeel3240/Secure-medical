import axios from 'axios';
import { toApiError } from '../../api/client';
import { LINE_NAMES, type LineFault, type LineName, type ListWords } from '../../api/call-lists';
import { LINES, lineFaultText } from './words';

/**
 * A list's seven lines, to type in - the upload's check (C20) and a list's page
 * (C21). Each line with its name and when it is said. No caller's name: every
 * list's calls give Seri's (Jeel, 2026-12-16).
 */
export function LinesFields({ words, onChange, idPrefix }: { words: ListWords; onChange: (words: ListWords) => void; idPrefix: string }) {
  return (
    <>
      {LINE_NAMES.map((line) => (
        <div className="field" key={line}>
          <label className="field__label" htmlFor={`${idPrefix}-${line}`}>
            {LINES[line].label}
          </label>
          <span className="field__hint">{LINES[line].when}</span>
          <textarea
            id={`${idPrefix}-${line}`}
            className="field__input upload-list__line"
            rows={line === 'message' || line.endsWith('oicemail') ? 4 : 2}
            value={words.lines[line]}
            onChange={(e) => onChange({ ...words, lines: { ...words.lines, [line]: e.target.value } })}
          />
        </div>
      ))}
    </>
  );
}

/** Why lines were not saved, in words: the line and its fault, or the server's own words. */
export function linesRefusalText(err: unknown): string {
  const { code, message } = toApiError(err);
  const body = axios.isAxiosError(err) ? (err.response?.data as { line?: unknown; fault?: LineFault } | undefined) : undefined;
  if (code === 'invalid_lines' && typeof body?.line === 'string' && body.fault) {
    return `${LINES[body.line as LineName]?.label ?? body.line} ${lineFaultText(body.fault)}`;
  }
  return message;
}
