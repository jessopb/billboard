import type { ReactNode, RefObject } from 'react';
import {
  AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, Bold, ChevronLeft, Copy, Image, LayoutTemplate, Shapes, Trash2, Type, Video,
} from 'lucide-react';
import { FONT_FAMILIES } from '@billboard/fonts';
import type { Slide } from '@billboard/schema';
import type { EditorState, ElementKind, LayerMove, SelectedElement, SlideEditor, StyleName } from './editor/index.ts';
import { FileButton } from './FileButton.tsx';
import { Layers } from './Layers.tsx';
import { ShapeButtons } from './ShapeButtons.tsx';
import { NumberField } from './NumberField.tsx';
import { IMAGE_TYPES, VIDEO_TYPES } from './TopBar.tsx';

const ICONS: Record<ElementKind, ReactNode> = { text: <Type />, image: <Image />, shape: <Shapes /> };
// Each icon is used on its own, in a button that has a key.
/* oxlint-disable react/jsx-key */
const MOVES: [LayerMove, string, ReactNode][] = [
  ['front', 'To front', <ArrowUpToLine />],
  ['forward', 'Forward', <ArrowUp />],
  ['backward', 'Backward', <ArrowDown />],
  ['back', 'To back', <ArrowDownToLine />],
];
const ALIGN: [string, ReactNode][] = [['left', <AlignLeft />], ['center', <AlignCenter />], ['right', <AlignRight />]];
/* oxlint-enable react/jsx-key */

interface Props {
  state: EditorState;
  editor: RefObject<SlideEditor | null>;
  slide?: Slide;
  number: number;
  busy: boolean;
  onSlide(changes: Partial<Slide>): void;
  onVideo(file: File): void;
  onBackgroundImage(file: File): void;
  onReplaceImage(file: File): void;
  /** Saves the open slide as a template. */
  onKeep(): void;
}

/** Settings for whatever is being worked on: the selected element, or else the slide. */
export function Inspector({ state: { selected, layers }, editor, slide, number, busy, onSlide, onVideo, onBackgroundImage, onReplaceImage, onKeep }: Props) {
  return (
    <aside>
      {selected ? <ElementSettings {...{ selected, editor, busy, onReplaceImage }} /> : slide && <SlideSettings key={slide.id} {...{ slide, number, busy, onSlide, onVideo, onBackgroundImage, onKeep }} />}
      <section aria-label="Layers">
        <h2>Layers</h2>
        {layers.length === 0 && <p>This slide is empty. Add text, a picture or a shape from the top bar.</p>}
        <Layers
          layers={layers}
          selectedId={selected?.id}
          icon={(layer) => ICONS[layer.kind]}
          onSelect={(id) => editor.current?.select(id)}
          onPlace={(id, position) => editor.current?.placeLayer(id, position)}
        />
      </section>
    </aside>
  );
}

function SlideSettings({ slide, number, busy, onSlide, onVideo, onBackgroundImage, onKeep }: Omit<Props, 'state' | 'editor' | 'slide' | 'onReplaceImage'> & { slide: Slide }) {
  const { backgroundColor = '#ffffff', backgroundImage, backgroundVideo } = slide;
  return (
    <section aria-label="Slide settings">
      <h2>Slide {number}</h2>
      <NumberField label="Seconds on screen" min={1} value={slide.durationMs / 1000} onChange={(seconds) => onSlide({ durationMs: seconds * 1000 })} />
      <h3>Background</h3>
      {!backgroundVideo && (
        <label className="colour">Colour<input type="color" value={backgroundColor} onChange={(e) => onSlide({ backgroundColor: e.target.value })} /><code>{backgroundColor}</code></label>
      )}
      <div className="group">
        <FileButton label={backgroundImage ? 'Replace background picture' : 'Add background picture'} inputLabel="Background picture file" accept={IMAGE_TYPES} disabled={busy} onFile={onBackgroundImage}>
          <Image />{backgroundImage ? 'Replace picture' : 'Picture'}
        </FileButton>
        <FileButton label={backgroundVideo ? 'Replace background video' : 'Add background video'} inputLabel="Background video file" accept={VIDEO_TYPES} disabled={busy} onFile={onVideo}>
          <Video />{backgroundVideo ? 'Replace video' : 'Video'}
        </FileButton>
        {backgroundImage && <button onClick={() => onSlide({ backgroundImage: undefined })}><Trash2 />Remove picture</button>}
        {backgroundVideo && <button onClick={() => onSlide({ backgroundVideo: undefined })}><Trash2 />Remove video</button>}
      </div>
      {backgroundVideo && <p>Plays without sound behind everything.</p>}
      {(backgroundImage || backgroundVideo) && <p>A full-size shape or picture on the slide will hide it.</p>}
      <button disabled={busy} onClick={onKeep}><LayoutTemplate />Save as template</button>
    </section>
  );
}

function ElementSettings({ selected, editor, busy, onReplaceImage }: Pick<Props, 'editor' | 'busy' | 'onReplaceImage'> & { selected: SelectedElement }) {
  const set = (name: StyleName, value: string) => editor.current?.setStyle(name, value);
  const colour = (label: string, name: StyleName, value: string) => (
    <label className="colour">{label}<input type="color" value={value} onChange={(e) => set(name, e.target.value)} /><code>{value}</code></label>
  );
  return (
    <section aria-label="Selected element">
      <button className="quiet back" onClick={() => editor.current?.select(null)}><ChevronLeft />Slide settings</button>
      <div className="heading">
        {ICONS[selected.kind]}
        <h2>{selected.label}</h2>
        <button className="quiet icon" aria-label="Duplicate" title="Duplicate (Ctrl+D)" onClick={() => editor.current?.duplicate()}><Copy /></button>
        <button className="quiet icon" aria-label="Delete" title="Delete (Del)" onClick={() => editor.current?.remove()}><Trash2 /></button>
      </div>

      {selected.kind === 'text' && (
        <>
          <h3>Text</h3>
          <label>
            Font
            <select value={selected.fontFamily} onChange={(e) => set('font-family', e.target.value)}>
              {FONT_FAMILIES.map((family) => <option key={family}>{family}</option>)}
            </select>
          </label>
          <div className="grid">
            <NumberField label="Font size" min={1} value={selected.fontSize} onChange={(n) => set('font-size', `${n}px`)} />
            <div className="group end">
              <button className="icon" aria-label="Bold" title="Bold" aria-pressed={selected.bold} onClick={() => set('font-weight', selected.bold ? '400' : '700')}><Bold /></button>
            </div>
          </div>
          <div className="segments" role="group" aria-label="Alignment">
            {ALIGN.map(([align, icon]) => (
              <button key={align} aria-label={`Align ${align}`} title={`Align ${align}`} aria-pressed={selected.align === align || (align === 'left' && selected.align === 'start')} onClick={() => set('text-align', align)}>{icon}</button>
            ))}
          </div>
          {colour('Colour', 'color', selected.color || '#111111')}
        </>
      )}
      {selected.kind === 'image' && (
        <FileButton label="Replace picture" inputLabel="Replacement picture file" accept={IMAGE_TYPES} disabled={busy} onFile={onReplaceImage}><Image />Replace picture</FileButton>
      )}
      {selected.kind === 'shape' && (
        <>
          <h3>Shape</h3>
          <div className="shapes" role="group" aria-label="Shape">
            <ShapeButtons verb="Change to" current={selected.shape} exclude="line" onChoose={(id) => editor.current?.setShape(id)} />
          </div>
          {colour('Fill', 'background-color', selected.background || '#ffffff')}
        </>
      )}

      <h3>Position and size</h3>
      <div className="grid">
        <NumberField label="X" value={selected.x} onChange={(n) => set('left', `${n}px`)} />
        <NumberField label="Y" value={selected.y} onChange={(n) => set('top', `${n}px`)} />
        <NumberField label="Width" min={10} value={selected.width} onChange={(n) => set('width', `${n}px`)} />
        <NumberField label="Height" min={10} value={selected.height} onChange={(n) => set('height', `${n}px`)} />
      </div>

      <h3>Order</h3>
      <div className="segments" role="group" aria-label="Order">
        {MOVES.map(([move, label, icon]) => <button key={move} aria-label={label} title={label} onClick={() => editor.current?.moveLayer(move)}>{icon}</button>)}
      </div>
    </section>
  );
}
