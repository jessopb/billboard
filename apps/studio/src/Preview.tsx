import { useEffect, useRef, useState } from 'react';
import { fitSlide } from '@billboard/renderer';
import type { CanvasSize } from '@billboard/schema';

/** Shows the exported slide with no editor involved: no scripts and no access to Studio. */
export function Preview({ html, canvas, onClose }: { html: string; canvas: CanvasSize; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [viewport, setViewport] = useState({ width: innerWidth, height: innerHeight });

  useEffect(() => {
    dialog.current?.showModal();
    const onResize = () => setViewport({ width: innerWidth, height: innerHeight });
    addEventListener('resize', onResize);
    return () => removeEventListener('resize', onResize);
  }, []);

  const { scale, x, y } = fitSlide(canvas, viewport);
  return (
    <dialog ref={dialog} className="preview" aria-label="Preview" onClose={onClose}>
      <iframe
        title="Slide preview"
        sandbox=""
        srcDoc={html}
        style={{ width: canvas.width, height: canvas.height, transform: `translate(${x}px, ${y}px) scale(${scale})` }}
      />
      <button onClick={() => dialog.current?.close()}>Close</button>
    </dialog>
  );
}
