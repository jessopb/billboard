import { useCallback, useRef, useState } from 'react';

export interface Status { text: string; tone: '' | 'busy' | 'unsaved' | 'done' | 'failed' }

/** Without a `done` message, the task itself counts as an edit. */
interface Messages { doing: string; done?: string; failed: string }

/** Shows how a task went and keeps track of unsaved edits. Doesn't stop two from overlapping: controls that start one are disabled while `busy`. */
export function useTask() {
  const [status, setStatus] = useState<Status>({ text: '', tone: '' });
  const [busy, setBusy] = useState(false);
  const edits = useRef(0);

  const edited = useCallback(() => {
    edits.current += 1;
    setStatus({ text: 'Unsaved changes', tone: 'unsaved' });
  }, []);

  const fail = useCallback((what: string, error: unknown) => setStatus({ text: `${what}: ${(error as Error).message}`, tone: 'failed' }), []);

  const run = async (messages: Messages, task: () => Promise<unknown>) => {
    setBusy(true);
    setStatus({ text: messages.doing, tone: 'busy' });
    const before = edits.current;
    try {
      await task();
      // Edits made meanwhile are not part of what was just saved.
      if (!messages.done) edited();
      else if (edits.current === before) setStatus({ text: messages.done, tone: 'done' });
      else setStatus({ text: `${messages.done}. Newer changes are not saved.`, tone: 'unsaved' });
    } catch (error) {
      fail(messages.failed, error);
    } finally {
      setBusy(false);
    }
  };

  return { status, fail, busy, edited, run };
}
