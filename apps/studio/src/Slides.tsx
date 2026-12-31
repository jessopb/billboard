import { useEffect, useRef } from 'react';
import { ChevronDown, ChevronUp, Copy, Plus, Trash2, Undo2, Video, X } from 'lucide-react';
import type { CanvasSize, Slide, SlideContent } from '@billboard/schema';
import { Thumbnail } from './Thumbnail.tsx';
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
  /** The last deleted slide, while it can still come back. */
  deleted?: string;
  onRestore(): void;
  /** Stops offering to bring deleted slides back. */
  onForget(): void;
  onChange(slides: Slide[]): void;
}

export function Slides({ disabled, canvas, slides, contents, openId, onOpen, onAdd, onDuplicate, onRemove, deleted, onRestore, onForget, onChange }: Props) {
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
              <Thumbnail canvas={canvas} content={contents.get(slide.id)} background={slide} />
              <span className="badge">{slide.backgroundVideo && <Video aria-label="Has a background video" />}{slide.durationMs / 1000}s</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="deleted" aria-live="polite">
        {deleted !== undefined && (
          <>
            <span title={deleted}>Slide deleted</span>
            <button className="quiet" aria-label="Undo delete slide" onClick={onRestore}><Undo2 />Undo</button>
            <button className="quiet icon" aria-label="Dismiss" title="Dismiss" onClick={onForget}><X /></button>
          </>
        )}
      </div>
      <button className="add" disabled={disabled} onClick={onAdd}><Plus />Add slide</button>
    </nav>
  );
}
