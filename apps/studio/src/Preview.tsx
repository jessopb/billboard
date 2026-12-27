import { useEffect, useRef } from 'react';
import { mountSlide } from '@billboard/renderer';
import type { CanvasSize } from '@billboard/schema';

interface Props { html: string; canvas: CanvasSize; videoUrl?: string; onClose(): void }

/** Shows the exported slide exactly as the Player does, with no editor involved. */
export function Preview({ html, canvas, videoUrl, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    dialog.current!.showModal();
    const slide = mountSlide({ srcdoc: html }, canvas, videoUrl);
    const fit = () => slide.fit({ width: innerWidth, height: innerHeight });
    fit();
    dialog.current!.prepend(slide.element);
    slide.start();
    addEventListener('resize', fit);
    return () => {
      removeEventListener('resize', fit);
      slide.stop();
      slide.element.remove();
    };
  }, [html, canvas, videoUrl]);

  return (
    <dialog ref={dialog} className="preview" aria-label="Preview" onClose={onClose}>
      <button onClick={() => dialog.current?.close()}>Close</button>
    </dialog>
  );
}
