import { FONTS } from './data.ts';

/** Used wherever a slide doesn't choose a font. It has the same letter widths as Arial. */
export const DEFAULT_FONT = 'Arimo';
export const FONT_FAMILIES = FONTS.map((font) => font.family);

/** Declares every bundled font. Browsers load only those in use, from `fonts/` beside the slides. */
export const fontFaceCss = FONTS.flatMap(({ family, faces }) =>
  faces.map(
    ({ file, style, weight, unicodeRange }) =>
      `@font-face { font-family: "${family}"; font-style: ${style}; font-weight: ${weight}; font-display: block; src: url("fonts/${file}") format("woff2"); unicode-range: ${unicodeRange}; }`,
  ),
).join('\n');

/** Files needed by these families, always including the default. */
export function fontFiles(families: Iterable<string>): string[] {
  const wanted = new Set([DEFAULT_FONT, ...families]);
  return FONTS.filter(({ family }) => wanted.has(family)).flatMap(({ faces }) => faces.map((face) => face.file));
}
