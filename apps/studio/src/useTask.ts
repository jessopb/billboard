import { useCallback, useRef, useState } from 'react';

/** Without a `done` message, the task itself counts as an edit. */
interface Messages { doing: string; done?: string; failed: string }

/** Runs one task at a time, shows how it went and keeps track of unsaved edits. */
export function useTask() {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const edits = useRef(0);

  const edited = useCallback(() => {
    edits.current += 1;
    setStatus('Unsaved changes');
  }, []);

  const run = async (messages: Messages, task: () => Promise<unknown>) => {
    setBusy(true);
    setStatus(messages.doing);
    const before = edits.current;
    try {
      await task();
      // Edits made meanwhile are not part of what was just saved.
      if (!messages.done) edited();
      else setStatus(edits.current === before ? messages.done : `${messages.done}. Newer changes are not saved.`);
    } catch (error) {
      setStatus(`${messages.failed}: ${(error as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return { status, setStatus, busy, edited, run };
}
