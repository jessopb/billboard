import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { buildSlideDocument, fitSlide } from '@billboard/renderer';

const canvas = { width: 1920, height: 1080 };

test('only the editor adapter uses GrapesJS, and only the document checker knows its format', () => {
  const files = globSync(['apps/*/src/**/*.{ts,tsx}', 'packages/*/src/**/*.ts']);
  const users = files.filter((file) => /grapes/i.test(readFileSync(file, 'utf8')));
  expect(files.length).toBeGreaterThan(5);
  expect(users.filter((file) => !file.startsWith('apps/studio/src/editor/'))).toEqual(['packages/editor-document/src/index.ts']);
  expect(readFileSync('packages/editor-document/src/index.ts', 'utf8')).not.toMatch(/from 'grapesjs/);
});

test('slides scale to fit and are centred, never distorted', () => {
  expect(fitSlide(canvas, { width: 3840, height: 2160 })).toEqual({ scale: 2, x: 0, y: 0 });
  expect(fitSlide(canvas, { width: 1920, height: 1200 })).toEqual({ scale: 1, x: 0, y: 60 });
  expect(fitSlide(canvas, { width: 2400, height: 1080 })).toEqual({ scale: 1, x: 240, y: 0 });
});

test('slide CSS cannot break out of its style element', () => {
  const html = buildSlideDocument({ id: 'a', html: '', css: '</style><script>alert(1)</script>' }, canvas, {});
  expect(html).not.toContain('</style><script>');
});
