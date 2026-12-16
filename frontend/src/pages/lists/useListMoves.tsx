import { useState, type ReactNode } from 'react';
import { toApiError } from '../../api/client';
import { moveList, type ListAction, type ListSummary } from '../../api/call-lists';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ACTION_LABEL, ASKS_FIRST, moveRefusalText } from './words';

/**
 * A list's moves - Start, Pause, Resume, Cancel list - as the Lists page (C20)
 * and a list's page (C21) both make them: Start and Cancel list ask first
 * (`ASKS_FIRST`), Pause and Resume go at once; what happened is said, a refusal
 * in words, and the page is read again either way.
 */
export function useListMoves(refresh: () => Promise<void>): {
  /** A move chosen: asked first, or made. */
  choose: (list: ListSummary, action: ListAction) => void;
  /** The question, while one is asked - rendered by the page. */
  dialog: ReactNode;
  flash: string | null;
  error: string | null;
  /** Something done elsewhere on the page, said the same way. */
  say: (message: string) => void;
} {
  const [asking, setAsking] = useState<{ list: ListSummary; action: ListAction } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function move(list: ListSummary, action: ListAction) {
    setFlash(null);
    setError(null);
    try {
      await moveList(list.id, action);
      setFlash(`"${list.name}": ${ACTION_LABEL[action].toLowerCase()} done.`);
    } catch (err) {
      const { code, message } = toApiError(err);
      setError(moveRefusalText(code, message));
    } finally {
      await refresh();
    }
  }

  function choose(list: ListSummary, action: ListAction) {
    if (ASKS_FIRST[action]) setAsking({ list, action });
    else void move(list, action);
  }

  const ask = asking ? ASKS_FIRST[asking.action] : undefined;
  const dialog =
    asking && ask ? (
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
    ) : null;

  return {
    choose,
    dialog,
    flash,
    error,
    say: (message) => {
      setFlash(message);
      setError(null);
    },
  };
}
