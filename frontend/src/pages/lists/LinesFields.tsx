import axios from 'axios';
import { toApiError } from '../../api/client';
import { LINE_NAMES, type LineFault, type LineName, type ListWords } from '../../api/call-lists';
import { TextField } from '../../components/TextField';
import { LINES, lineFaultText, uploadFaultText } from './words';

/** The longest caller's name (`MAX_CALLER_NAME_LENGTH`, backend/src/api/call-lists.ts). */
const MAX_CALLER_NAME = 50;

/**
 * A list's caller's name and seven lines, to type in - the upload's check (C20)
 * and a list's page (C21). Each line with its name and when it is said.
 */
export function LinesFields({ words, onChange, idPrefix }: { words: ListWords; onChange: (words: ListWords) => void; idPrefix: string }) {
  return (
    <>
      <TextField
        label="Caller's name"
        value={words.callerName}
        maxLength={MAX_CALLER_NAME}
        onChange={(e) => onChange({ ...words, callerName: e.target.value })}
      />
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

/** Why lines were not saved, in words: the line and its fault, a caller's name too long or empty, or the server's own words. */
export function linesRefusalText(err: unknown): string {
  const { code, message } = toApiError(err);
  const body = axios.isAxiosError(err) ? (err.response?.data as { line?: unknown; fault?: LineFault } | undefined) : undefined;
  if (code === 'invalid_lines' && typeof body?.line === 'string' && body.fault) {
    return `${LINES[body.line as LineName]?.label ?? body.line} ${lineFaultText(body.fault)}`;
  }
  return code === 'invalid_caller_name' ? uploadFaultText(code) : message;
}
