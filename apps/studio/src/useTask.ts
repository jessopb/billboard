import { useCallback, useEffect, useRef, useState } from 'react';
import { isReloading } from './leaving.ts';

export interface Status { text: string; tone: '' | 'busy' | 'unsaved' | 'draft' | 'done' | 'failed' }

/** Without a `done` message, the task itself counts as an edit. With `brief`, how things stand afterwards already says it. */
interface Messages { doing: string; done?: string; brief?: boolean; failed: string }

const DONE_SHOWN_MS = 5000;

/** Shows how a task went and keeps track of unsaved edits. Doesn't stop two from overlapping: controls that start one are disabled while `busy`. */
export function useTask() {
  /** About the last task. Without one, the caller shows how things stand. */
  const [message, setMessage] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const edits = useRef(0);
  const savedEdits = useRef(0);

  const edited = useCallback(() => {
    edits.current += 1;
    setUnsaved(true);
    setMessage(null);
  }, []);

  useEffect(() => {
    const onLeave = (event: BeforeUnloadEvent) => {
      if (edits.current !== savedEdits.current && !isReloading()) event.preventDefault();
    };
    addEventListener('beforeunload', onLeave);
    return () => removeEventListener('beforeunload', onLeave);
  }, []);

  useEffect(() => {
    if (message?.tone !== 'done') return;
    const timer = setTimeout(() => setMessage(null), DONE_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [message]);

  const fail = useCallback((what: string, error: unknown) => setMessage({ text: `${what}: ${(error as Error).message}`, tone: 'failed' }), []);

  /** The task calls `saved` once everything edited before it started is safe. */
  const run = async (messages: Messages, task: (saved: () => void) => Promise<unknown>) => {
    setBusy(true);
    setMessage({ text: messages.doing, tone: 'busy' });
    const before = edits.current;
    try {
      await task(() => {
        savedEdits.current = before;
        setUnsaved(edits.current !== before);
      });
      // Edits made meanwhile are not part of what was just saved.
      if (!messages.done) edited();
      else if (edits.current !== before) setMessage({ text: `${messages.done}. Newer changes are not saved.`, tone: 'unsaved' });
      else setMessage(messages.brief ? null : { text: messages.done, tone: 'done' });
    } catch (error) {
      fail(messages.failed, error);
    } finally {
      setBusy(false);
    }
  };

  return { message, unsaved, fail, busy, edited, run };
}
