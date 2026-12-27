import type { CanvasSize, SlideContent } from '@billboard/schema';

/**
 * The Studio's view of the editor. Nothing outside this folder may import GrapesJS
 * or read the editor document, so the engine can be replaced without touching the schema.
 */
export type ElementKind = 'text' | 'image' | 'shape';
export type LayerMove = 'front' | 'forward' | 'backward' | 'back';
export type StyleName = 'left' | 'top' | 'width' | 'height' | 'font-family' | 'font-size' | 'font-weight' | 'text-align' | 'color' | 'background-color';

export interface ElementInfo {
  id: string;
  kind: ElementKind;
  label: string;
}

export interface SelectedElement extends ElementInfo {
  x: number;
  y: number;
  width: number;
  height: number;
  fontFamily: string;
  fontSize: number;
  bold: boolean;
  align: string;
  color: string;
  background: string;
}

export interface EditorState {
  /** Top layer first. */
  layers: ElementInfo[];
  selected: SelectedElement | null;
}

export interface EditorOptions {
  container: HTMLElement;
  canvas: CanvasSize;
  document: { engine: string; data: Record<string, unknown> };
  onState(state: EditorState): void;
  onEdit(): void;
}

export interface SlideEditor {
  /** Applies any text still being typed. Call before `getDocument` or `exportSlides`. */
  finishEditing(): Promise<void>;
  getDocument(): { engine: string; data: Record<string, unknown> };
  /** Every slide, in no particular order. Playback order belongs to the project. */
  exportSlides(): SlideContent[];
  addText(): void;
  addShape(): void;
  addImage(image: { src: string; width: number; height: number }): void;
  /** Adds an empty slide, opens it and returns its ID. */
  addSlide(): string;
  openSlide(id: string): void;
  removeSlide(id: string): void;
  /** Shows a video behind the open slide. It belongs to the project, not the editor document. */
  showVideo(src: string | undefined): void;
  /** `null` selects nothing, which shows the slide's own settings. */
  select(id: string | null): void;
  setStyle(name: StyleName, value: string): void;
  moveLayer(move: LayerMove): void;
  remove(): void;
  undo(): void;
  redo(): void;
  fit(): void;
  destroy(): void;
}

export { createGrapesEditor as createSlideEditor } from './grapes.ts';
