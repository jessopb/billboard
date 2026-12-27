import { useEffect, useMemo, useRef } from 'react';
import { ChevronDown, ChevronUp, Copy, Plus, Trash2, Video } from 'lucide-react';
import { buildSlideDocument, mountSlide } from '@billboard/renderer';
import type { CanvasSize, Slide, SlideContent } from '@billboard/schema';
import { useReorder } from './useReorder.ts';

interface Props {
  disabled: boolean;
  canvas: CanvasSize;
  slides: Slide[];
  contents: ReadonlyMap<string, SlideContent>;
  openId: string;
  onOpen(id: string): void;
  onAdd(): void;
  onDuplicate(): void;
  onRemove(id: string): void;
  onChange(slides: Slide[]): void;
}

export function Slides({ disabled, canvas, slides, contents, openId, onOpen, onAdd, onDuplicate, onRemove, onChange }: Props) {
  const list = useRef<HTMLOListElement>(null);
  const index = slides.findIndex((slide) => slide.id === openId);
  const place = (from: number, to: number) => {
    const moved = [...slides];
    moved.splice(to, 0, ...moved.splice(from, 1));
    onChange(moved);
  };
  const { list: listProps, item } = useReorder(slides.length, place);

  useEffect(() => {
    list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [openId, index]);

  return (
    <nav aria-label="Slides">
      <div className="heading">
        <h2>Slides</h2>
        <button className="quiet icon" aria-label="Move up" title="Move this slide earlier" disabled={disabled || index <= 0} onClick={() => place(index, index - 1)}><ChevronUp /></button>
        <button className="quiet icon" aria-label="Move down" title="Move this slide later" disabled={disabled || index === slides.length - 1} onClick={() => place(index, index + 1)}><ChevronDown /></button>
        <button className="quiet icon" aria-label="Duplicate slide" title="Duplicate this slide" disabled={disabled} onClick={onDuplicate}><Copy /></button>
        <button className="quiet icon" aria-label="Delete slide" title="Delete this slide" disabled={disabled || slides.length < 2} onClick={() => onRemove(openId)}><Trash2 /></button>
      </div>
      <ol ref={list} {...listProps}>
        {slides.map((slide, i) => (
          <li key={slide.id} {...item(i)}>
            <button
              className="thumbnail"
              aria-label={`${i + 1}. ${slide.name}`}
              aria-current={slide.id === openId ? 'true' : undefined}
              onClick={() => onOpen(slide.id)}
            >
              <span className="number">{i + 1}</span>
              <Thumbnail canvas={canvas} content={contents.get(slide.id)} slide={slide} />
              <span className="badge">{slide.backgroundVideo && <Video aria-label="Has a background video" />}{slide.durationMs / 1000}s</span>
            </button>
          </li>
        ))}
      </ol>
      <button className="add" disabled={disabled} onClick={onAdd}><Plus />Add slide</button>
    </nav>
  );
}

/** The real slide, scaled down. The old picture stays until the new one is ready, so it never flickers. */
function Thumbnail({ canvas, content, slide: { backgroundColor, backgroundImage, backgroundVideo: video } }: { canvas: CanvasSize; content?: SlideContent; slide: Slide }) {
  const box = useRef<HTMLSpanElement>(null);
  const html = useMemo(() => content && buildSlideDocument(content, canvas, { backgroundColor, backgroundImage, backgroundVideo: video }),
    [content?.html, content?.css, canvas, backgroundColor, backgroundImage, video]);

  useEffect(() => {
    if (!html || !box.current) return;
    const holder = box.current;
    let drop = () => {};
    // Waits a moment, as choosing a colour sends many changes a second.
    const timer = setTimeout(() => {
      const slide = mountSlide({ srcdoc: html }, canvas, video);
      // Slightly too large, so rounding never leaves a gap at the edge.
      const fit = () => slide.fit({ width: holder.clientWidth + 2, height: holder.clientHeight + 2 });
      fit();
      const old = [...holder.children];
      let current = true;
      slide.element.style.visibility = 'hidden';
      holder.append(slide.element);
      void slide.ready.then(() => {
        if (!current) return;
        slide.element.style.visibility = '';
        old.forEach((element) => element.remove());
      });
      const resized = new ResizeObserver(fit);
      resized.observe(holder);
      drop = () => {
        current = false;
        resized.disconnect();
        // Finished pictures are removed by their replacement.
        if (slide.element.style.visibility === 'hidden') slide.element.remove();
      };
    }, 100);
    return () => {
      clearTimeout(timer);
      drop();
    };
  }, [html, canvas, video]);

  return <span ref={box} className="picture" style={{ aspectRatio: `${canvas.width} / ${canvas.height}` }} inert />;
}
