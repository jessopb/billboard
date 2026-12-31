/**
 * The shapes to choose from. Each is an ordinary box cut to an outline in percentages, so it
 * stretches with the box. This file must not import GrapesJS: tests load it.
 *
 * Slides are recognised by these exact outlines. Changing one leaves existing slides as they
 * look now, but their layer is then just called "Shape".
 */
export interface Shape {
  id: string;
  name: string;
  /** Size of a new one, in slide pixels. */
  width: number;
  height: number;
  style: { 'clip-path'?: string; 'border-radius'?: string };
}

type Point = [number, number];
const outline = (points: Point[]) => `polygon(${points.map((point) => point.map((n) => `${Math.round(n * 100) / 100}%`).join(' ')).join(', ')})`;
/** A star, with every second point closer to the centre. */
const star = (points: number, inner: number) =>
  outline(Array.from({ length: points * 2 }, (_, i): Point => {
    const [angle, radius] = [(Math.PI * i) / points, i % 2 ? inner : 50];
    return [50 + radius * Math.sin(angle), 50 - radius * Math.cos(angle)];
  }));
/** A quarter of an ellipse. Angles are in quarter turns, clockwise from the top. */
const corner = (x: number, y: number, rx: number, ry: number, from: number) =>
  Array.from({ length: 9 }, (_, i): Point => {
    const angle = ((from + i / 8) * Math.PI) / 2;
    return [x + rx * Math.sin(angle), y - ry * Math.cos(angle)];
  });

const cut = (id: string, name: string, width: number, height: number, clipPath: string): Shape => ({ id, name, width, height, style: { 'clip-path': clipPath } });
const round = (id: string, name: string, width: number, height: number, radius: string): Shape => ({ id, name, width, height, style: { 'border-radius': radius } });

export const SHAPES: Shape[] = [
  { id: 'rectangle', name: 'Rectangle', width: 600, height: 400, style: {} },
  round('rounded', 'Rounded rectangle', 600, 400, '48px'),
  round('pill', 'Pill', 600, 200, '9999px'),
  round('circle', 'Circle', 400, 400, '50%'),
  cut('triangle', 'Triangle', 460, 400, outline([[50, 0], [100, 100], [0, 100]])),
  cut('diamond', 'Diamond', 400, 400, outline([[50, 0], [100, 50], [50, 100], [0, 50]])),
  cut('hexagon', 'Hexagon', 460, 400, outline([[25, 0], [75, 0], [100, 50], [75, 100], [25, 100], [0, 50]])),
  cut('star', 'Star', 420, 420, star(5, 21)),
  cut('burst', 'Price burst', 420, 420, star(16, 41)),
  cut('bubble', 'Speech bubble', 600, 420, outline([
    ...corner(92, 11, 8, 11, 0), ...corner(92, 69, 8, 11, 1), [40, 80], [18, 100], [22, 80], ...corner(8, 69, 8, 11, 2), ...corner(8, 11, 8, 11, 3),
  ])),
  cut('ribbon', 'Ribbon', 800, 180, outline([[0, 0], [100, 0], [94, 50], [100, 100], [0, 100], [6, 50]])),
  // A plain box as well, so the name of its layer is Rectangle.
  { id: 'line', name: 'Line', width: 800, height: 10, style: {} },
  cut('arrow-right', 'Right arrow', 500, 300, outline([[0, 28], [60, 28], [60, 0], [100, 50], [60, 100], [60, 72], [0, 72]])),
  cut('arrow-left', 'Left arrow', 500, 300, outline([[100, 28], [40, 28], [40, 0], [0, 50], [40, 100], [40, 72], [100, 72]])),
  cut('arrow-up', 'Up arrow', 300, 500, outline([[28, 100], [28, 40], [0, 40], [50, 0], [100, 40], [72, 40], [72, 100]])),
  cut('arrow-down', 'Down arrow', 300, 500, outline([[28, 0], [28, 60], [0, 60], [50, 100], [100, 60], [72, 60], [72, 0]])),
];

/** The shape something has now, from its styles. */
export function shapeOf(style: Record<string, unknown>): Shape | undefined {
  return SHAPES.find((shape) => (['clip-path', 'border-radius'] as const).every((name) => (style[name] ?? '') === (shape.style[name] ?? '')));
}
