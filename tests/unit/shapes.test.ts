import { expect, test } from 'vitest';
import { checkEditorDocument } from '@billboard/editor-document';
import type { Project } from '@billboard/schema';
import { SHAPES, shapeOf } from '../../apps/studio/src/editor/shapes.ts';

const project = (style: object): Project => ({
  schemaVersion: 1,
  id: 'p',
  title: 'Shapes',
  canvas: { width: 1920, height: 1080 },
  slides: [{ id: 's', name: 'One', durationMs: 1000 }],
  editorDocument: { engine: 'grapesjs', data: { styles: [{ selectors: ['#a'], style }], pages: [{ id: 's', frames: [{ component: { type: 'wrapper', components: [{ type: 'slide-shape', attributes: { id: 'a' } }] } }] }] } },
});

test.each(SHAPES)('the shape "$name" can be published, and is recognised again', ({ id, style }) => {
  checkEditorDocument(project({ 'background-color': '#f2c14e', ...style }));
  // Every number lies inside the box, so nothing is cut off.
  for (const [number] of (style['clip-path'] ?? '').matchAll(/-?[\d.]+(?=%)/g)) {
    expect(Number(number)).toBeGreaterThanOrEqual(0);
    expect(Number(number)).toBeLessThanOrEqual(100);
  }
  expect(shapeOf({ width: '10px', ...style })?.id).toBe(id === 'line' ? 'rectangle' : id);
});

test('an outline that is not ours is just a shape', () => {
  expect(shapeOf({ 'clip-path': 'circle(20%)' })).toBeUndefined();
  expect(() => checkEditorDocument(project({ 'clip-path': 'url(https://example.com/x.svg#a)' }))).toThrow();
});
