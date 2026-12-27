import type { Editor } from 'grapesjs';

const SNAP_SCREEN_PX = 6;
const DRAG = 'core:component-drag';

/**
 * GrapesJS measures snap guides in screen pixels but applies them to slide pixels, so at any
 * zoom other than 100% elements land beside the guide. This measures in slide pixels instead.
 * Its distance labels assume the old units, so they are switched off.
 */
export function fixSnapping(editor: Editor): void {
  const { run } = editor.Commands.get(DRAG)!.constructor.prototype;
  editor.Commands.extend(DRAG, {
    run(ed: Editor, sender: unknown, options?: object) {
      const distance = SNAP_SCREEN_PX / ed.Canvas.getZoomDecimal();
      return run.call(this, ed, sender, {
        ...options,
        skipGuidesRender: true,
        dragger: { snapGuides: { x: distance, y: distance } },
      });
    },
    getElementPos(el: HTMLElement) {
      const rect = { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
      return { ...rect, rect };
    },
  });
}
