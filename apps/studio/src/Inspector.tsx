import { useEffect, useState, type RefObject } from 'react';
import type { EditorState, LayerMove, SlideEditor, StyleName } from './editor/index.ts';

const MOVES: [LayerMove, string][] = [['front', 'To front'], ['forward', 'Forward'], ['backward', 'Backward'], ['back', 'To back']];

export function Inspector({ state, editor }: { state: EditorState; editor: RefObject<SlideEditor | null> }) {
  const { selected, layers } = state;
  const set = (name: StyleName, value: string) => editor.current?.setStyle(name, value);

  return (
    <aside>
      {selected ? (
        <section aria-label="Selected element">
          <h2>{selected.label}</h2>
          <div className="grid">
            <NumberField label="X" value={selected.x} onCommit={(n) => set('left', `${n}px`)} />
            <NumberField label="Y" value={selected.y} onCommit={(n) => set('top', `${n}px`)} />
            <NumberField label="Width" min={10} value={selected.width} onCommit={(n) => set('width', `${n}px`)} />
            <NumberField label="Height" min={10} value={selected.height} onCommit={(n) => set('height', `${n}px`)} />
          </div>
          {selected.kind === 'text' && (
            <>
              <div className="grid">
                <NumberField label="Font size" min={1} value={selected.fontSize} onCommit={(n) => set('font-size', `${n}px`)} />
                <label>Colour<input type="color" value={selected.color || '#111111'} onChange={(e) => set('color', e.target.value)} /></label>
              </div>
              <div className="group">
                <button aria-pressed={selected.bold} onClick={() => set('font-weight', selected.bold ? '400' : '700')}>Bold</button>
                {['left', 'center', 'right'].map((align) => (
                  <button key={align} aria-pressed={selected.align === align} onClick={() => set('text-align', align)}>{align}</button>
                ))}
              </div>
            </>
          )}
          {selected.kind === 'shape' && (
            <label>Fill<input type="color" value={selected.background || '#ffffff'} onChange={(e) => set('background-color', e.target.value)} /></label>
          )}
          <div className="group">
            {MOVES.map(([move, label]) => <button key={move} onClick={() => editor.current?.moveLayer(move)}>{label}</button>)}
          </div>
          <button onClick={() => editor.current?.remove()}>Delete</button>
        </section>
      ) : (
        <p>Select an element to change it. Double-click text to edit it.</p>
      )}
      <section aria-label="Layers">
        <h2>Layers</h2>
        <ol>
          {layers.map((layer) => (
            <li key={layer.id}>
              <button aria-pressed={layer.id === selected?.id} onClick={() => editor.current?.select(layer.id)}>{layer.label}</button>
            </li>
          ))}
        </ol>
      </section>
    </aside>
  );
}

/** Applies on Enter or when leaving the field, so half-typed numbers never reach the slide. */
function NumberField({ label, value, min, onCommit }: { label: string; value: number; min?: number; onCommit(value: number): void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const number = Math.round(Number(draft));
    if (draft.trim() === '' || !Number.isFinite(number) || (min !== undefined && number < min)) setDraft(String(value));
    else if (number !== value) onCommit(number);
  };
  return (
    <label>
      {label}
      <input type="number" value={draft} min={min} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
    </label>
  );
}
