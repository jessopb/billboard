import { expect, test } from 'vitest';
import { freeSpot, lightness, needsWhiteText } from '../../apps/studio/src/editor/placing.ts';

const canvas = { width: 1920, height: 1080 };
const size = { width: 800, height: 86 };
const middle = { x: 560, y: 497 };

test('new text goes to the middle, or the nearest free place', () => {
  expect(freeSpot(canvas, size, [])).toEqual(middle);
  expect(freeSpot(canvas, size, [{ x: 0, y: 0, ...canvas }])).toEqual(middle);
  const below = freeSpot(canvas, size, [{ ...middle, ...size }]);
  expect(below.x).toBe(middle.x);
  expect(Math.abs(below.y - middle.y)).toBeGreaterThanOrEqual(size.height + 20);
  // A column down the middle leaves the sides.
  const beside = freeSpot(canvas, size, [{ x: 940, y: 0, width: 200, height: 1080 }]);
  expect(beside).toEqual({ x: 120, y: middle.y });
  // Nowhere free: still on the slide.
  const full = freeSpot(canvas, size, [0, 1, 2].map((i) => ({ x: i * 640, y: 0, width: 640, height: 1080 })));
  expect(full.x).toBeGreaterThanOrEqual(0);
  expect(full.y + size.height).toBeLessThanOrEqual(1080);
});

test('text is white where that reads better', () => {
  const on = (...colours: [number, number, number][]) => needsWhiteText(colours.map((colour) => lightness(...colour)));
  expect(on([255, 255, 255])).toBe(false);
  expect(on([242, 193, 78])).toBe(false);
  expect(on([18, 52, 59])).toBe(true);
  expect(on([201, 40, 62])).toBe(true);
  expect(on([0, 0, 0], [18, 52, 59])).toBe(true);
});
