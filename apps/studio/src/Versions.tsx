import { useEffect, useRef, useState } from 'react';
import { MonitorCheck, MonitorUp, Trash2, X } from 'lucide-react';
import type { Version } from '@billboard/schema';
import { deleteVersion, filesBase, loadVersions, showVersion } from './api.ts';
import { Picture } from './Thumbnail.tsx';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Everything published so far, to put an earlier version back on screen. The draft is never touched. */
export function Versions({ onClose }: { onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (failed: string, action?: () => Promise<unknown>) => {
    setBusy(true);
    setProblem('');
    try {
      await action?.();
      setVersions(await loadVersions());
    } catch (error) {
      setProblem(`${failed}: ${(error as Error).message}`);
    }
    setBusy(false);
  };
  useEffect(() => {
    dialog.current!.showModal();
    void run('The versions could not be loaded');
  }, []);

  return (
    // A click on the dialog itself is a click outside its content.
    <dialog ref={dialog} className="gallery versions" aria-label="Published versions" onClose={onClose} onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
      <div>
        <div className="heading">
          <h2>Published versions</h2>
          <button className="quiet icon" aria-label="Close" onClick={() => dialog.current?.close()}><X /></button>
        </div>
        <p>Choose which version the TV shows. The slides you are editing in Studio stay as they are.</p>
        {problem && <p role="alert">{problem}</p>}
        {versions?.length === 0 && <p>Nothing has been published yet.</p>}
        <ul>
          {versions?.map(({ revisionId, publishedAt, title, canvas, slides, active }) => {
            const date = dateFormat.format(new Date(publishedAt));
            const [first] = slides;
            const base = `${filesBase}revisions/${revisionId}/`;
            return (
              <li key={revisionId} aria-current={active ? 'true' : undefined}>
                <Picture canvas={canvas} src={base + first!.path} video={first!.backgroundVideo && base + first!.backgroundVideo} />
                <div>
                  <strong>{date}</strong>
                  <p>{title}, {slides.length} {slides.length === 1 ? 'slide' : 'slides'}</p>
                </div>
                {active ? (
                  <span className="now"><MonitorCheck />Current version</span>
                ) : (
                  <span className="group">
                    <button disabled={busy} onClick={() => run('Not changed', () => showVersion(revisionId))}><MonitorUp />Show on TV</button>
                    <button
                      className="quiet icon"
                      disabled={busy}
                      aria-label={`Delete the version from ${date}`}
                      title="Delete this version"
                      onClick={() => confirm(`Delete the version published ${date}? This cannot be undone.`) && run('Not deleted', () => deleteVersion(revisionId))}
                    >
                      <Trash2 />
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </dialog>
  );
}
