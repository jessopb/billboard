import type { CanvasSize } from '@billboard/schema';

/** Where to put something new, and how to keep it readable there. This file must not import GrapesJS: tests load it. */
export interface Box { x: number; y: number; width: number; height: number }

const GAP = 20;
const STEP = 20;
const MARGIN = 120;

/** The free place closest to the middle, or else the one that covers the least. */
export function freeSpot(canvas: CanvasSize, size: CanvasSize, taken: Box[]): { x: number; y: number } {
  // Something that fills most of the slide is a backdrop, meant to have things on top.
  const others = taken.filter(({ width, height }) => width * height < canvas.width * canvas.height * 0.6);
  const middle = { x: Math.round((canvas.width - size.width) / 2), y: Math.round((canvas.height - size.height) / 2) };
  const across = [middle.x, MARGIN, canvas.width - size.width - MARGIN].filter((x) => x >= 0);
  const spots = [middle];
  for (const x of across) {
    for (let away = 0; away <= middle.y - GAP; away += STEP) spots.push({ x, y: middle.y + away }, { x, y: middle.y - away });
  }
  const covered = ({ x, y }: { x: number; y: number }) =>
    others.reduce((sum, other) => {
      const width = Math.min(x + size.width, other.x + other.width) - Math.max(x, other.x) + GAP;
      const height = Math.min(y + size.height, other.y + other.height) - Math.max(y, other.y) + GAP;
      return sum + (width > 0 && height > 0 ? width * height : 0);
    }, 0);
  const cost = (spot: { x: number; y: number }) => covered(spot) * 1e6 + Math.hypot(spot.x - middle.x, spot.y - middle.y);
  return spots.reduce((best, spot) => (cost(spot) < cost(best) ? spot : best));
}

/** How light a colour looks, from 0 to 1, as defined by WCAG. */
export function lightness(red: number, green: number, blue: number): number {
  const [r, g, b] = [red, green, blue].map((value) => (value <= 10 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Whether white text reads better than the usual near-black, judged by the worst spot behind it. */
export function needsWhiteText(behind: number[]): boolean {
  const dark = lightness(17, 17, 17);
  const onWhite = Math.min(...behind.map((light) => 1.05 / (light + 0.05)));
  const onDark = Math.min(...behind.map((light) => (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05)));
  return onWhite > onDark;
}
