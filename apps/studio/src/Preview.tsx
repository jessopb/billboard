import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react';
import { mountSlide, type MountedSlide } from '@billboard/renderer';
import type { CanvasSize } from '@billboard/schema';

export interface PreviewSlide { html: string; durationMs: number; videoUrl?: string }
interface Props { slides: PreviewSlide[]; start: number; canvas: CanvasSize; onClose(): void }

/** Plays the slides as they are now exactly as the Player does, with no editor involved. */
export function Preview({ slides, start, canvas, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const mounted = useRef<MountedSlide[]>([]);
  const [index, setIndex] = useState(start);
  const [playing, setPlaying] = useState(true);
  const move = (by: number) => setIndex((at) => (at + by + slides.length) % slides.length);

  useEffect(() => {
    dialog.current!.showModal();
    // All at once, so the next slide is ready when its turn comes.
    const all = slides.map(({ html, videoUrl }) => mountSlide({ srcdoc: html }, canvas, videoUrl));
    mounted.current = all;
    const fit = () => all.forEach((slide) => slide.fit({ width: innerWidth, height: innerHeight }));
    fit();
    dialog.current!.prepend(...all.map((slide) => slide.element));
    addEventListener('resize', fit);
    return () => {
      removeEventListener('resize', fit);
      for (const slide of all) {
        slide.stop();
        slide.element.remove();
      }
    };
  }, [slides, canvas]);

  useEffect(() => {
    const slide = mounted.current[index]!;
    for (const other of mounted.current) other.element.classList.toggle('showing', other === slide);
    slide.start();
    return () => slide.stop();
  }, [slides, canvas, index]);

  useEffect(() => {
    if (!playing || slides.length < 2) return;
    const timer = setTimeout(() => setIndex((index + 1) % slides.length), slides[index]!.durationMs);
    return () => clearTimeout(timer);
  }, [slides, index, playing]);

  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowLeft') move(-1);
    if (event.key === 'ArrowRight') move(1);
  };
  return (
    <dialog ref={dialog} className="preview" aria-label="Preview" onClose={onClose} onKeyDown={onKey}>
      <div className="controls">
        {slides.length > 1 && (
          <>
            <button className="quiet icon" aria-label="Previous slide" title="Previous slide" onClick={() => move(-1)}><ChevronLeft /></button>
            <button className="quiet icon" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Stay on this slide' : 'Play on'} onClick={() => setPlaying(!playing)}>{playing ? <Pause /> : <Play />}</button>
            <button className="quiet icon" aria-label="Next slide" title="Next slide" onClick={() => move(1)}><ChevronRight /></button>
            <span>{index + 1} of {slides.length}</span>
          </>
        )}
        <button autoFocus onClick={() => dialog.current?.close()}><X />Close</button>
      </div>
    </dialog>
  );
}
