import type { Editor } from 'grapesjs';
import type { ElementKind } from './index.ts';

export const ELEMENT_TYPES: Record<ElementKind, string> = {
  text: 'slide-text',
  image: 'slide-image',
  shape: 'slide-shape',
};

const LABELS: Record<ElementKind, string> = { text: 'Text', image: 'Image', shape: 'Shape' };

export function kindOf(type: string): ElementKind | undefined {
  return (Object.keys(ELEMENT_TYPES) as ElementKind[]).find((kind) => ELEMENT_TYPES[kind] === type);
}

/** Registers the only three element types a slide can hold. All sit directly on the slide. */
export function registerElements(editor: Editor): void {
  const common = { droppable: false, toolbar: [], stylable: true };
  const handles = { tl: true, tc: true, tr: true, cl: true, cr: true, bl: true, bc: true, br: true, minDim: 10 };

  editor.Components.addType(ELEMENT_TYPES.text, {
    extend: 'text',
    // Side handles change only the width, so text keeps growing downwards as it wraps.
    model: { defaults: { ...common, name: LABELS.text, resizable: handles } },
  });
  editor.Components.addType(ELEMENT_TYPES.image, {
    extend: 'image',
    // Corners keep proportions; side handles stretch.
    model: { defaults: { ...common, name: LABELS.image, resizable: { ...handles, ratioDefault: true } } },
    // Double-click would open GrapesJS's own asset manager.
    view: { onActive() {} },
  });
  editor.Components.addType(ELEMENT_TYPES.shape, {
    model: { defaults: { ...common, name: LABELS.shape, resizable: handles } },
  });
}
