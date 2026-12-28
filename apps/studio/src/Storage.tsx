import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Usage } from '@billboard/schema';
import { loadUsage, removeUnused } from './api.ts';
import { inMB } from './format.ts';

/** What this customer uses and may use, and how to make room. */
export function Storage({ onVersions, onClose }: { onVersions(): void; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    dialog.current!.showModal();
    loadUsage().then(setUsage, (error: Error) => setProblem(`Not loaded: ${error.message}`));
  }, []);

  const clean = async () => {
    if (!confirm('Delete pictures and videos you no longer use?\n\nWhat is on your saved slides, in your templates and in published versions stays. Save first, or files that are only on unsaved slides may be deleted.')) return;
    setBusy(true);
    setProblem('');
    try {
      const after = await removeUnused();
      const freed = usage!.bytes - after.bytes;
      setMessage(freed > 0 ? `Freed ${inMB(freed)}.` : 'There was nothing to delete. Files added in the last hour are kept.');
      setUsage(after);
    } catch (error) {
      setProblem(`Not deleted: ${(error as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <dialog ref={dialog} className="gallery screens" aria-label="Storage" onClose={onClose} onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
      <div>
        <div className="heading">
          <h2>Storage</h2>
          <button className="quiet icon" aria-label="Close" onClick={() => dialog.current?.close()}><X /></button>
        </div>
        {usage && (
          <>
            {usage.plan && <p>Your plan: {usage.plan}</p>}
            <p>{inMB(usage.bytes)} {usage.maxBytes === null ? 'used' : `of ${inMB(usage.maxBytes)} used`}</p>
            {usage.maxBytes !== null && <progress aria-label="Storage used" max={Math.max(1, usage.maxBytes)} value={usage.bytes} />}
            <p>{usage.screens} {usage.maxScreens === null ? '' : `of ${usage.maxScreens} `}{(usage.maxScreens ?? usage.screens) === 1 ? 'screen' : 'screens'}</p>
            <h3>Free up space</h3>
            <p>Every version you published keeps its own pictures. Delete the ones you don't need, then the files you no longer use.</p>
            <div className="group">
              <button onClick={() => { dialog.current?.close(); onVersions(); }}>Published versions…</button>
              <button disabled={busy} onClick={clean}>Delete unused files</button>
            </div>
            <p role="status">{message}</p>
          </>
        )}
        {problem && <p role="alert">{problem}</p>}
      </div>
    </dialog>
  );
}
