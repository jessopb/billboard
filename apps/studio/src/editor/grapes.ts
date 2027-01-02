import grapesjs, { type Component, type ProjectData } from 'grapesjs';
import 'grapesjs/dist/css/grapes.min.css';
import './editor.css';
import { SLIDE_ROOT_CLASS, slideBackgroundCss, slideBaseCss, styleBackgroundVideo } from '@billboard/renderer';
import { ELEMENT_TYPES, kindOf, registerElements } from './elements.ts';
import { freeSpot, lightness, needsWhiteText } from './placing.ts';
import { SHAPES, shapeOf } from './shapes.ts';
import { fixSnapping } from './snapping.ts';
import type { SlideBackground } from '@billboard/schema';
import type { EditorDocument, EditorOptions, ElementInfo, ElementKind, SelectedElement, SlideEditor, StyleName } from './index.ts';

const ENGINE = 'grapesjs';

type ElementCopy = Record<string, unknown> & { style?: Record<string, string> };
interface SavedElement { attributes?: Record<string, unknown>; components?: SavedElement[]; [key: string]: unknown }
interface SavedSlides {
  pages: { id: string; frames: { component?: SavedElement }[] }[];
  styles: { selectors: string[]; style: Record<string, string> }[];
}

/** The elements of a one-slide document, without their IDs, ready to add to another slide. */
function copiesFrom({ engine, data }: EditorDocument): ElementCopy[] {
  if (engine !== ENGINE) throw new Error(`Unsupported editor document: ${engine}`);
  const { pages, styles } = data as unknown as SavedSlides;
  const copy = ({ attributes = {}, components, ...rest }: SavedElement): ElementCopy => {
    const { id, ...others } = attributes;
    const style = Object.assign({}, ...styles.filter((rule) => rule.selectors.includes(`#${id}`)).map((rule) => rule.style)) as Record<string, string>;
    return {
      ...rest,
      ...(Object.keys(others).length ? { attributes: others } : {}),
      ...(components ? { components: components.map(copy) } : {}),
      ...(Object.keys(style).length ? { style } : {}),
    };
  };
  return (pages[0]?.frames[0]?.component?.components ?? []).map(copy);
}

export function createGrapesEditor({ container, canvas, document, onState, onEdit, onNothingToUndo, onKey }: EditorOptions): SlideEditor {
  if (document.engine !== ENGINE) throw new Error(`Unsupported editor document: ${document.engine}`);

  const editor = grapesjs.init({
    container,
    height: '100%',
    width: '100%',
    // GrapesJS defaults that contact other servers.
    telemetry: false,
    cssIcons: '',
    storageManager: false,
    // Studio supplies its own panels.
    customUI: true,
    panels: { defaults: [] },
    dragMode: 'absolute',
    // An absolute-mode drag moves only one element, so don't offer multi-selection yet.
    multipleSelection: false,
    // The same base styles as the exported slide, in place of GrapesJS's own.
    protectedCss: '',
    canvas: { frameStyle: slideBaseCss(canvas), infiniteCanvas: true },
    deviceManager: {
      default: 'slide',
      // widthMedia is blank so positions are never saved inside a media query.
      devices: [{ id: 'slide', name: 'Slide', width: `${canvas.width}px`, height: `${canvas.height}px`, widthMedia: '' }],
    },
    richTextEditor: {
      actions: ['bold', 'italic', 'underline', 'strikethrough'],
      // Paste words only. Copied web pages bring tables and images hosted on other sites.
      onPaste({ ev }: { ev: ClipboardEvent }) {
        ev.preventDefault();
        const text = ev.clipboardData?.getData('text/plain') ?? '';
        (ev.target as Node).ownerDocument?.execCommand('insertText', false, text);
      },
    },
    plugins: [registerElements, fixSnapping],
    projectData: document.data as ProjectData,
  });

  const root = () => editor.getWrapper()!;
  const elements = () => root().components().models.filter((c) => kindOf(c.get('type')!));
  const find = (id: string) => elements().find((c) => c.getId() === id);
  const selectedElement = () => {
    const component = editor.getSelected();
    return component && kindOf(component.get('type')!) ? component : undefined;
  };

  function info(component: Component): ElementInfo {
    const kind = kindOf(component.get('type')!)!;
    const text = kind === 'text' ? component.getEl()?.textContent?.trim() : '';
    const shape = kind === 'shape' ? shapeOf(component.getStyle())?.name : '';
    return { id: component.getId(), kind, label: text || shape || component.getName() };
  }

  function describe(component: Component): SelectedElement | null {
    const el = component.getEl();
    if (!el) return null;
    const style = el.ownerDocument.defaultView!.getComputedStyle(el);
    return {
      ...info(component),
      x: Math.round(el.offsetLeft),
      y: Math.round(el.offsetTop),
      width: Math.round(el.offsetWidth),
      height: Math.round(el.offsetHeight),
      fontFamily: style.fontFamily.split(',')[0]!.replace(/"/g, ''),
      fontSize: Math.round(parseFloat(style.fontSize)),
      bold: Number(style.fontWeight) >= 600,
      align: style.textAlign,
      color: toHex(style.color),
      background: toHex(style.backgroundColor),
      shape: shapeOf(component.getStyle())?.id ?? '',
    };
  }

  let ready = false;
  let scheduled = 0;
  function emitState(): void {
    cancelAnimationFrame(scheduled);
    // Wait a frame, so that measurements include the change that triggered this.
    scheduled = requestAnimationFrame(() => {
      const selected = selectedElement();
      onState({ layers: elements().map(info).reverse(), selected: selected ? describe(selected) : null });
    });
  }

  function fit(): void {
    editor.Canvas.fitViewport({ gap: 40 });
    editor.refresh({ tools: true });
  }

  /** The slide itself is the page, not an element. */
  function prepareRoot(): void {
    root().set({ selectable: false, hoverable: false, highlightable: false, stylable: false, removable: false, copyable: false });
    root().getEl()?.classList.add(SLIDE_ROOT_CLASS);
    drawBackground();
    // Shows typing in the layer list straight away.
    root().getEl()?.ownerDocument.body.addEventListener('input', onTyping);
    root().getEl()?.ownerDocument.addEventListener('keydown', onKey);
  }
  const onTyping = () => {
    emitState();
    onEdit();
  };

  /** Placed beside the slide in the canvas, so it is never part of the editor document. */
  let background: SlideBackground = {};
  /** The background picture once more, to see how light it is. */
  let backdrop: { src: string; image: HTMLImageElement } | undefined;
  function drawBackground(): void {
    const el = root().getEl();
    const body = el?.ownerDocument.body;
    if (!el || !body) return;
    let style = body.querySelector<HTMLStyleElement>('style[data-background]');
    if (!style) {
      style = el.ownerDocument.createElement('style');
      style.dataset.background = '';
      // Last, so it wins over the base styles GrapesJS puts in the body.
      body.append(style);
    }
    style.textContent = slideBackgroundCss(background);
    const picture = background.backgroundImage;
    if (picture !== backdrop?.src) {
      backdrop = picture ? { src: picture, image: new Image() } : undefined;
      if (backdrop) backdrop.image.src = picture!;
    }

    const src = background.backgroundVideo;
    const shown = body.querySelector<HTMLVideoElement>('video[data-background]');
    if (shown?.getAttribute('src') === src) return;
    shown?.remove();
    if (!src) return;
    const video = el.ownerDocument.createElement('video');
    video.dataset.background = '';
    styleBackgroundVideo(video, canvas);
    video.src = src;
    body.prepend(video);
    video.play().catch(() => {});
  }

  editor.on('component:selected component:deselected component:add component:remove component:styleUpdate component:resize rte:disable undo redo', emitState);
  // The change counter resets on load, so it marks real edits only.
  editor.on('update', () => {
    unreported = false;
    if (ready) onEdit();
  });
  // GrapesJS reports a change a little after making it, and later still on a busy computer.
  let unreported = false;
  editor.on('updateBefore', () => (unreported = true));
  editor.on('canvas:frame:load:body', prepareRoot);
  // GrapesJS sets this private flag to swallow the click after a drag. Chrome doesn't send
  // that click for direct drags, so the flag would swallow the user's next one instead.
  editor.on('component:drag:end', () => setTimeout(() => editor.getModel().unset('_cmpDrag')));

  /** A style being changed live, with the value to go back to on undo. */
  let live: { component: Component; name: StyleName; before: string | undefined; timer: number } | undefined;

  function setStyle(name: StyleName, value: string): void {
    const component = selectedElement();
    if (!component) return;
    if (live?.component !== component || live.name !== name) {
      finishLive();
      live = { component, name, before: component.getStyle()[name] as string | undefined, timer: 0 };
    }
    clearTimeout(live!.timer);
    live!.timer = window.setTimeout(finishLive, 600);
    component.addStyle({ [name]: value }, { avoidStore: true });
    editor.refresh({ tools: true });
  }

  /** Records a run of live changes as one undo step, from the first value to the last. */
  function finishLive(): void {
    if (!live) return;
    const { component, name, before, timer } = live;
    live = undefined;
    clearTimeout(timer);
    const { [name]: after, ...others } = component.getStyle();
    if (after === before) return;
    component.setStyle(before === undefined ? others : { ...others, [name]: before }, { avoidStore: true });
    component.addStyle({ [name]: after });
  }
  editor.on('component:deselected component:drag:start component:resize:start command:run:before:core:undo command:run:before:core:redo', finishLive);

  /** `to` counts from the back. */
  function reorder(component: Component, to: number): void {
    const from = component.index();
    if (to === from || to < 0 || to >= root().components().length) return;
    finishLive();
    // `at` counts positions before the element is taken out, so moving up needs one more.
    component.move(root(), { at: to > from ? to + 1 : to });
    editor.select(component);
    emitState();
  }

  /** GrapesJS would also undo slide changes, so history covers only the open slide. */
  function changeSlides(change: () => unknown): void {
    finishLive();
    editor.select();
    editor.UndoManager.skip(change);
    editor.UndoManager.clear();
    prepareRoot();
    emitState();
    onEdit();
  }

  /** How light the slide is at a point, below any text. */
  function lightnessAt(x: number, y: number): number {
    const frame = root().getEl()!.ownerDocument;
    const colourOf = (el: Element) => (frame.defaultView!.getComputedStyle(el).backgroundColor.match(/[\d.]+/g) ?? []).map(Number);
    for (const el of frame.elementsFromPoint(x, y)) {
      const kind = kindOf(find(el.id)?.get('type') ?? '');
      if (kind === 'image') return averageLightness(el as HTMLImageElement);
      const [red, green, blue, alpha = 1] = colourOf(el);
      if (kind === 'shape' && alpha > 0.5) return lightness(red!, green!, blue!);
    }
    const video = frame.querySelector<HTMLVideoElement>('video[data-background]');
    if (video ?? backdrop) return averageLightness(video ?? backdrop!.image);
    const [red = 255, green = 255, blue = 255] = colourOf(root().getEl()!);
    return lightness(red, green, blue);
  }

  function addElement(kind: ElementKind, width: number, height: number | null, props: object, style: object = {}): void {
    finishLive();
    const [added] = root().append({
      type: ELEMENT_TYPES[kind],
      ...props,
      style: {
        position: 'absolute',
        left: `${Math.round((canvas.width - width) / 2)}px`,
        top: `${Math.round((canvas.height - (height ?? 100)) / 2)}px`,
        width: `${width}px`,
        ...(height === null ? {} : { height: `${height}px` }),
        ...style,
      },
    });
    if (added) editor.select(added);
  }

  /** Everything needed to make the same element again, on any slide. Leaves out IDs, which must be unique. */
  function copyOf(component: Component): ElementCopy {
    const { attributes, components, ...rest } = JSON.parse(JSON.stringify(component)) as Record<string, unknown>;
    if (rest.type === 'textnode') return rest;
    const { id: _id, ...others } = (attributes ?? {}) as Record<string, unknown>;
    const style = component.getStyle();
    return {
      ...rest,
      ...(Object.keys(others).length ? { attributes: others } : {}),
      ...(components ? { components: component.components().map(copyOf) } : {}),
      ...(Object.keys(style).length ? { style: { ...style } as Record<string, string> } : {}),
    };
  }

  /** Adds a copy at the same place, or a little further down if something is already exactly there. */
  function addCopy(copy: ElementCopy): void {
    finishLive();
    let [left, top] = [parseFloat(copy.style?.left ?? '0'), parseFloat(copy.style?.top ?? '0')];
    const taken = new Set(elements().map((c) => `${parseFloat(String(c.getStyle().left))},${parseFloat(String(c.getStyle().top))}`));
    while (taken.has(`${left},${top}`)) [left, top] = [left + 40, top + 40];
    const [added] = root().append({ ...copy, style: { ...copy.style, left: `${left}px`, top: `${top}px` } });
    if (added) editor.select(added);
  }

  let clipboard: ElementCopy | undefined;
  const copySelected = () => {
    const component = selectedElement();
    return component && copyOf(component);
  };
  const duplicate = () => {
    const copy = copySelected();
    if (copy) addCopy(copy);
  };
  // In place of GrapesJS's own, which paste exactly on top of the original.
  editor.Keymaps.remove('core:copy');
  editor.Keymaps.remove('core:paste');
  editor.Keymaps.add('slide:copy', '⌘+c, ctrl+c', () => void (clipboard = copySelected() ?? clipboard));
  editor.Keymaps.add('slide:paste', '⌘+v, ctrl+v', () => void (clipboard && addCopy(clipboard)));
  const undo = () => {
    finishLive();
    if (editor.UndoManager.hasUndo()) editor.UndoManager.undo();
    else onNothingToUndo();
  };
  // In place of GrapesJS's own. While typing, the browser undoes the words.
  editor.Keymaps.remove('core:undo');
  editor.Keymaps.add('slide:undo', '⌘+z, ctrl+z', () => !editor.getEditing() && undo(), { prevent: false });
  editor.Keymaps.add('slide:duplicate', '⌘+d, ctrl+d', duplicate, { prevent: true });

  const nudge = (dx: number, dy: number) => () => {
    const component = selectedElement();
    const el = component?.getEl();
    if (component && el && !editor.getEditing()) {
      finishLive();
      component.addStyle({ left: `${el.offsetLeft + dx}px`, top: `${el.offsetTop + dy}px` });
      editor.refresh({ tools: true });
    }
  };
  const directions = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] } as const;
  for (const [key, [dx, dy]] of Object.entries(directions)) {
    editor.Keymaps.add(`slide:nudge-${key}`, key, nudge(dx, dy), { prevent: true });
    editor.Keymaps.add(`slide:nudge-${key}-far`, `shift+${key}`, nudge(dx * 10, dy * 10), { prevent: true });
  }
  // GrapesJS maps these letters to tree navigation, which has no meaning on a slide.
  for (const id of ['core:component-next', 'core:component-prev', 'core:component-enter', 'core:component-exit']) {
    editor.Keymaps.remove(id);
  }

  editor.Keymaps.add('slide:deselect', 'escape', () => {
    // Escape may be closing a menu or finishing a text edit instead.
    if (!editor.getEditing() && !container.ownerDocument.querySelector(':popover-open')) editor.select();
  });
  // A click beside the slide.
  const onClick = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.matches('.gjs-cv-canvas, .gjs-cv-canvas__frames, .gjs-frames')) editor.select();
  };
  container.addEventListener('click', onClick);
  // GrapesJS hides the resize handles on any press outside the slide, even though the element stays selected.
  const { body } = container.ownerDocument;
  const keepHandles = (event: PointerEvent) => {
    if (!container.contains(event.target as Node)) event.stopPropagation();
  };
  body.addEventListener('pointerdown', keepHandles);

  const resizeObserver = new ResizeObserver(() => ready && fit());
  editor.onReady(() => {
    prepareRoot();
    fit();
    ready = true;
    resizeObserver.observe(container);
    emitState();
  });

  return {
    async finishEditing() {
      finishLive();
      const view = editor.getEditing()?.getView() as { disableEditing?(): Promise<void> } | undefined;
      await view?.disableEditing?.();
      // Otherwise a change that is about to be saved would count as a newer one. Gives up after a second.
      const until = Date.now() + 1000;
      do await new Promise((resolve) => setTimeout(resolve, 20));
      while (unreported && Date.now() < until);
    },
    getDocument: () => ({ engine: ENGINE, data: editor.getProjectData() }),

    exportSlides: () =>
      editor.Pages.getAll().map((page) => {
        const component = page.getMainComponent();
        return {
          id: page.getId(),
          html: component.getInnerHTML(),
          css: editor.getCss({ component, avoidProtected: true }) ?? '',
        };
      }),

    addText() {
      const size = { width: 800, height: 86 };
      const taken = elements().flatMap((component) => {
        const el = component.getEl();
        return el ? [{ x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight }] : [];
      });
      const { x, y } = freeSpot(canvas, size, taken);
      const behind = [0.05, 0.25, 0.5, 0.75, 0.95].map((part) => lightnessAt(x + size.width * part, y + size.height / 2));
      const style = { left: `${x}px`, top: `${y}px`, 'font-size': '72px', ...(needsWhiteText(behind) ? { color: '#ffffff' } : {}) };
      addElement('text', size.width, null, { components: [{ type: 'textnode', content: 'Double-click to edit' }] }, style);
    },
    addShape(id) {
      const { width, height, style } = SHAPES.find((shape) => shape.id === id)!;
      addElement('shape', width, height, {}, { 'background-color': '#f2c14e', ...style });
    },
    setShape(id) {
      const component = selectedElement();
      if (!component || kindOf(component.get('type')!) !== 'shape') return;
      finishLive();
      const { 'clip-path': _path, 'border-radius': _radius, ...others } = component.getStyle();
      component.setStyle({ ...others, ...SHAPES.find((shape) => shape.id === id)!.style });
      editor.refresh({ tools: true });
    },
    addImage({ src, width, height }) {
      const scale = Math.min(1, (canvas.width * 0.6) / width, (canvas.height * 0.6) / height);
      addElement('image', Math.round(width * scale), Math.round(height * scale), { attributes: { src, alt: '' } });
    },

    replaceImage(src) {
      const component = selectedElement();
      if (!component || kindOf(component.get('type')!) !== 'image') return;
      finishLive();
      component.set({ src });
      component.addAttributes({ src });
      component.addStyle({ 'object-fit': 'cover' });
      editor.refresh({ tools: true });
    },

    addSlide(from) {
      // Not randomUUID, which browsers leave out when Studio is opened over plain HTTP from another computer.
      const id = `slide-${[...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
      changeSlides(() => {
        editor.Pages.add({ id }, { select: true });
        if (from) root().append(copiesFrom(from));
      });
      return id;
    },
    getSlide(id) {
      finishLive();
      const { pages, styles } = JSON.parse(JSON.stringify(editor.getProjectData())) as SavedSlides;
      const page = pages.find((candidate) => candidate.id === id)!;
      const used = new Set<string>();
      const walk = (component: SavedElement) => {
        used.add(`#${component.attributes?.id}`);
        component.components?.forEach(walk);
      };
      page.frames.forEach((frame) => frame.component && walk(frame.component));
      return { engine: ENGINE, data: { assets: [], pages: [page], styles: styles.filter((rule) => rule.selectors.every((name) => used.has(name))) } };
    },
    openSlide(id) {
      if (editor.Pages.getSelected()?.getId() !== id) changeSlides(() => editor.Pages.select(id));
    },
    showBackground(next) {
      background = next;
      drawBackground();
    },
    removeSlide: (id) => changeSlides(() => editor.Pages.remove(id)),

    select: (id) => void editor.select(id === null ? undefined : find(id)),

    setStyle,

    moveLayer(move) {
      const component = selectedElement();
      if (!component) return;
      const from = component.index();
      const last = root().components().length - 1;
      reorder(component, { front: last, forward: Math.min(from + 1, last), backward: Math.max(from - 1, 0), back: 0 }[move]);
    },
    placeLayer(id, position) {
      const component = find(id);
      if (component) reorder(component, root().components().length - 1 - position);
    },

    duplicate,
    remove: () => void selectedElement()?.remove(),
    undo,
    redo() {
      finishLive();
      editor.UndoManager.redo();
    },
    fit,

    destroy() {
      ready = false;
      clearTimeout(live?.timer);
      cancelAnimationFrame(scheduled);
      resizeObserver.disconnect();
      container.removeEventListener('click', onClick);
      body.removeEventListener('pointerdown', keepHandles);
      editor.destroy();
    },
  };
}

/** Of a whole picture or video frame. One that hasn't loaded counts as medium, where white text reads best. */
function averageLightness(source: HTMLImageElement | HTMLVideoElement): number {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [16, 16];
  const context = canvas.getContext('2d')!;
  try {
    context.drawImage(source, 0, 0, 16, 16);
  } catch {
    return 0.15;
  }
  const { data } = context.getImageData(0, 0, 16, 16);
  let [sum, seen] = [0, 0];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < 128) continue;
    sum += lightness(data[i]!, data[i + 1]!, data[i + 2]!);
    seen += 1;
  }
  return seen ? sum / seen : 0.15;
}

function toHex(color: string): string {
  const parts = color.match(/[\d.]+/g)?.map(Number) ?? [];
  if (parts.length < 3 || parts[3] === 0) return '';
  return `#${parts.slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
}
