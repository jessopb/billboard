import type { ReactNode } from 'react';
import type { Slide } from '@billboard/schema';
import { NumberField } from './NumberField.tsx';

interface Props {
  disabled: boolean;
  slides: Slide[];
  openId: string;
  onOpen(id: string): void;
  onAdd(): void;
  onRemove(id: string): void;
  onChange(slides: Slide[]): void;
  children?: ReactNode;
}

export function Slides({ disabled, slides, openId, onOpen, onAdd, onRemove, onChange, children }: Props) {
  const index = slides.findIndex((slide) => slide.id === openId);
  const open = slides[index];
  const move = (by: number) => {
    const moved = [...slides];
    moved.splice(index + by, 0, ...moved.splice(index, 1));
    onChange(moved);
  };

  return (
    <nav aria-label="Slides">
      <ol>
        {slides.map((slide, i) => (
          <li key={slide.id}>
            <button aria-pressed={slide.id === openId} onClick={() => onOpen(slide.id)}>{i + 1}. {slide.name}</button>
          </li>
        ))}
      </ol>
      <button disabled={disabled} onClick={onAdd}>Add slide</button>
      {open && !disabled && (
        <section aria-label="Open slide">
          <NumberField
            key={open.id}
            label="Seconds on screen"
            min={1}
            value={open.durationMs / 1000}
            onCommit={(seconds) => onChange(slides.map((slide) => (slide === open ? { ...slide, durationMs: seconds * 1000 } : slide)))}
          />
          <div className="group">
            <button disabled={index === 0} onClick={() => move(-1)}>Move up</button>
            <button disabled={index === slides.length - 1} onClick={() => move(1)}>Move down</button>
          </div>
          <button disabled={slides.length === 1} onClick={() => onRemove(open.id)}>Delete slide</button>
        </section>
      )}
      {children}
    </nav>
  );
}
