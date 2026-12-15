import axios from 'axios';
import { useEffect, useState, type FormEvent } from 'react';
import { toApiError } from '../../api/client';
import {
  changeLines,
  getListBuckets,
  getListLines,
  LINE_NAMES,
  moveList,
  uploadList,
  type LineFault,
  type LineName,
  type ListSummary,
  type ListWords,
} from '../../api/call-lists';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { TextField } from '../../components/TextField';
import { LINES, lineFaultText, setAsideParts, uploadFaultText } from './words';

/** The longest list name (`MAX_LIST_NAME_LENGTH`, backend/src/api/call-lists.ts). */
const MAX_NAME = 100;

/** A refusal as the server gave it: its code, and a file's line or a line's fault when it names one. */
function refusal(err: unknown): { status: number | null; code: string; message: string; line?: number | string; fault?: LineFault } {
  const { status, code, message } = toApiError(err);
  const body = axios.isAxiosError(err) ? (err.response?.data as { line?: number | string; fault?: LineFault } | undefined) : undefined;
  return { status, code, message, line: body?.line, fault: body?.fault };
}

/** A file's name without its extension, as the list's name to start with. */
export function nameFromFile(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').trim().slice(0, MAX_NAME);
}

/**
 * Uploading a list - docs/CALL-LISTS.md, "A list's life" (C20). Two steps: the
 * file, its name, its bucket - picked only when there is more than one - and the
 * name the calls give; then the check's numbers and the seven lines, editable,
 * and Start, Save as draft or Cancel list. The list is a draft from the upload
 * on: closing the window keeps it.
 */
export function UploadListModal({ onClose, onDone }: { onClose: () => void; onDone: (message: string) => void }) {
  const [buckets, setBuckets] = useState<{ key: string; name: string }[] | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [bucket, setBucket] = useState('');
  const [callerName, setCallerName] = useState('');
  const [list, setList] = useState<ListSummary | null>(null);
  const [words, setWords] = useState<ListWords | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'upload' | 'start' | 'draft' | 'cancel' | null>(null);

  useEffect(() => {
    let live = true;
    getListBuckets().then(
      (found) => {
        if (!live) return;
        setBuckets(found);
        setBucket((current) => current || found[0]?.key || '');
      },
      (err: unknown) => live && setError(`Could not load the buckets. ${toApiError(err).message}`)
    );
    return () => {
      live = false;
    };
  }, []);

  function pick(picked: File | null) {
    setFile(picked);
    if (picked && !nameTouched) setName(nameFromFile(picked.name));
  }

  async function upload(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (!file) return setError('Choose a CSV file.');
    if (!name.trim()) return setError(uploadFaultText('invalid_name'));
    if (!callerName.trim()) return setError(uploadFaultText('invalid_caller_name'));
    if (!bucket) return setError(uploadFaultText('unknown_bucket'));
    setBusy('upload');
    try {
      const stored = await uploadList(file, { name: name.trim(), bucket, callerName: callerName.trim() });
      setList(stored);
      setWords(await getListLines(stored.id));
    } catch (err) {
      const r = refusal(err);
      setError(r.status === 400 || r.status === 413 ? uploadFaultText(r.code, typeof r.line === 'number' ? r.line : undefined) : r.message);
    } finally {
      setBusy(null);
    }
  }

  /** The lines as edited, saved - false, with the fault shown, when they cannot be. */
  async function saveWords(): Promise<boolean> {
    if (!list || !words) return false;
    try {
      await changeLines(list.id, words);
      return true;
    } catch (err) {
      const r = refusal(err);
      if (r.code === 'invalid_lines' && typeof r.line === 'string' && r.fault) {
        setError(`${LINES[r.line as LineName]?.label ?? r.line} ${lineFaultText(r.fault)}`);
      } else setError(r.code === 'invalid_caller_name' ? uploadFaultText(r.code) : r.message);
      return false;
    }
  }

  async function finish(how: 'start' | 'draft' | 'cancel') {
    if (!list || busy) return;
    setError(null);
    setBusy(how);
    try {
      if (how === 'cancel') {
        await moveList(list.id, 'cancel');
        return onDone(`"${list.name}" was cancelled. It is kept, and never called.`);
      }
      if (!(await saveWords())) return;
      if (how === 'draft') return onDone(`"${list.name}" is saved as a draft.`);
      await moveList(list.id, 'start');
      onDone(`"${list.name}" has started.`);
    } catch (err) {
      const r = refusal(err);
      setError(r.code === 'lists_off' ? 'List calls are off on this server, so the list cannot start. Save it as a draft.' : r.message);
    } finally {
      setBusy(null);
    }
  }

  if (!list || !words) {
    return (
      <Modal
        title="Upload a list"
        onClose={busy ? undefined : onClose}
        footer={
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy !== null}>
              Close
            </Button>
            <Button type="submit" form="upload-list" loading={busy === 'upload'} disabled={buckets === null}>
              Upload
            </Button>
          </>
        }
      >
        <form id="upload-list" className="upload-list" onSubmit={upload} noValidate>
          {error ? <Banner tone="error">{error}</Banner> : null}
          <div className="field">
            <label className="field__label" htmlFor="upload-list-file">
              CSV file
            </label>
            <input
              id="upload-list-file"
              className="upload-list__file"
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => pick(e.target.files?.[0] ?? null)}
            />
            <span className="field__hint">Columns: Customer ID, First Name, Email, Phone, Product.</span>
          </div>
          <TextField
            label="List name"
            value={name}
            maxLength={MAX_NAME}
            onChange={(e) => {
              setName(e.target.value);
              setNameTouched(true);
            }}
          />
          {buckets && buckets.length > 1 ? (
            <div className="field">
              <label className="field__label" htmlFor="upload-list-bucket">
                Bucket
              </label>
              <select id="upload-list-bucket" className="field__input" value={bucket} onChange={(e) => setBucket(e.target.value)}>
                {buckets.map((b) => (
                  <option key={b.key} value={b.key}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <TextField
            label="Caller's name"
            hint="The person's name the calls give: “Hi, this is …”."
            value={callerName}
            maxLength={50}
            onChange={(e) => setCallerName(e.target.value)}
          />
        </form>
      </Modal>
    );
  }

  const setAside = setAsideParts(list);
  return (
    <Modal
      title={`Check "${list.name}"`}
      onClose={busy ? undefined : () => onDone(`"${list.name}" is saved as a draft.`)}
      footer={
        <>
          <Button variant="danger-ghost" onClick={() => void finish('cancel')} loading={busy === 'cancel'} disabled={busy !== null}>
            Cancel list
          </Button>
          <Button variant="secondary" onClick={() => void finish('draft')} loading={busy === 'draft'} disabled={busy !== null}>
            Save as draft
          </Button>
          <Button onClick={() => void finish('start')} loading={busy === 'start'} disabled={busy !== null}>
            Start
          </Button>
        </>
      }
    >
      <div className="upload-list upload-list--scroll">
        {error ? <Banner tone="error">{error}</Banner> : null}
        <div className="upload-list__check" aria-label="The check">
          <p className="upload-list__counts">
            <strong className="tabular">{list.toCall.toLocaleString('en-US')}</strong> to call, of{' '}
            <span className="tabular">{list.rows.toLocaleString('en-US')}</span> rows
          </p>
          {setAside.length > 0 ? (
            <ul className="upload-list__aside">
              {setAside.map((p) => (
                <li key={p.reason}>
                  <span className="tabular">{p.count.toLocaleString('en-US')}</span> set aside · {p.label}
                </li>
              ))}
            </ul>
          ) : (
            <p className="upload-list__none">None set aside.</p>
          )}
        </div>
        <TextField
          label="Caller's name"
          value={words.callerName}
          maxLength={50}
          onChange={(e) => setWords({ ...words, callerName: e.target.value })}
        />
        {LINE_NAMES.map((line) => (
          <div className="field" key={line}>
            <label className="field__label" htmlFor={`upload-list-${line}`}>
              {LINES[line].label}
            </label>
            <span className="field__hint">{LINES[line].when}</span>
            <textarea
              id={`upload-list-${line}`}
              className="field__input upload-list__line"
              rows={line === 'message' || line.endsWith('oicemail') ? 4 : 2}
              value={words.lines[line]}
              onChange={(e) => setWords({ ...words, lines: { ...words.lines, [line]: e.target.value } })}
            />
          </div>
        ))}
      </div>
    </Modal>
  );
}
