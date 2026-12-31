import type { CanvasSize, Project, SlideBackground, SlideContent } from '@billboard/schema';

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
  /** Which of `SHAPES` it is. Empty when it is none of them. */
  shape: string;
}

export interface EditorState {
  /** Top layer first. */
  layers: ElementInfo[];
  selected: SelectedElement | null;
}

export type EditorDocument = Project['editorDocument'];

export interface EditorOptions {
  container: HTMLElement;
  canvas: CanvasSize;
  document: EditorDocument;
  onState(state: EditorState): void;
  onEdit(): void;
  /** Undo was asked for, but the open slide has nothing left to undo. */
  onNothingToUndo(): void;
  /** Keys pressed inside the canvas, which don't reach the rest of Studio. */
  onKey(event: KeyboardEvent): void;
}

export interface SlideEditor {
  /** Applies any text still being typed. Call before `getDocument` or `exportSlides`. */
  finishEditing(): Promise<void>;
  getDocument(): EditorDocument;
  /** Every slide, in no particular order. Playback order belongs to the project. */
  exportSlides(): SlideContent[];
  /** In a free place on the slide, in black or white, whichever reads better there. */
  addText(): void;
  /** One of `SHAPES`. */
  addShape(id: string): void;
  /** Changes the selected shape, which keeps its place, size and colour. */
  setShape(id: string): void;
  addImage(image: { src: string; width: number; height: number }): void;
  /** Swaps the selected image, which keeps its place and size. */
  replaceImage(src: string): void;
  /** Adds a slide, opens it and returns its ID. It starts empty, or as a copy of a one-slide document. */
  addSlide(from?: EditorDocument): string;
  /** One slide as a document of its own, for duplicating or keeping as a template. */
  getSlide(id: string): EditorDocument;
  openSlide(id: string): void;
  removeSlide(id: string): void;
  /** Shows the open slide's background. It belongs to the project, not the editor document. */
  showBackground(background: SlideBackground): void;
  /** `null` selects nothing, which shows the slide's own settings. */
  select(id: string | null): void;
  /** Applies at once. Quick changes in a row, such as typing a number, undo as one step. */
  setStyle(name: StyleName, value: string): void;
  moveLayer(move: LayerMove): void;
  /** Moves an element to a position in the layer list, where 0 is the top. */
  placeLayer(id: string, position: number): void;
  /** Copies the selected element, on the same slide. */
  duplicate(): void;
  remove(): void;
  undo(): void;
  redo(): void;
  fit(): void;
  destroy(): void;
}

export { SHAPES } from './shapes.ts';
export { READY_MADE_BRANDS } from './brand.ts';
export { builtInTemplates } from './templates.ts';
export { createGrapesEditor as createSlideEditor } from './grapes.ts';
