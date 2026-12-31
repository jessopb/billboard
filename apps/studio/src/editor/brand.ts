import { DEFAULT_BRAND_FONT, type Brand } from '@billboard/schema';
import { FONT_FAMILIES } from '@billboard/fonts';
import { lightness, needsWhiteText } from './placing.ts';

/** Turns a brand's two colours into everything a slide needs. This file must not import GrapesJS: tests load it. */
export interface Look {
  /** Backgrounds: the main colour, a very light and a very dark version of it. */
  main: string;
  paper: string;
  night: string;
  /** Text on each of them. The second ones stand out, in a brand colour where that can be read. */
  onMain: string;
  onMainToo: string;
  ink: string;
  soft: string;
  onPaperToo: string;
  onNight: string;
  onNightToo: string;
  font: string;
}

type Rgb = [number, number, number];
const WHITE = '#ffffff';
const BLACK = '#111111';
/** What WCAG asks of ordinary text. */
const READABLE = 4.5;

const parse = (colour: string) => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16)) as Rgb;
const light = (colour: string) => lightness(...parse(colour));
const mix = (a: string, b: string, share: number) => {
  const [from, to] = [parse(a), parse(b)];
  return `#${from.map((value, i) => Math.round(value + (to[i]! - value) * share).toString(16).padStart(2, '0')).join('')}`;
};

export function contrast(a: string, b: string): number {
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The first of these that can be read there, or else the last. */
const readable = (background: string, ...colours: string[]) => colours.find((colour) => contrast(colour, background) >= READABLE) ?? colours.at(-1)!;

export function lookOf({ main, accent, font }: Brand): Look {
  const paper = mix(main, WHITE, 0.93);
  const night = mix(main, BLACK, 0.8);
  const onMain = needsWhiteText([light(main)]) ? WHITE : BLACK;
  const ink = mix(main, BLACK, 0.85);
  return {
    main, paper, night, onMain, ink,
    onMainToo: readable(main, accent, onMain),
    soft: readable(paper, mix(ink, paper, 0.3), ink),
    onPaperToo: readable(paper, main, accent, ink),
    onNight: WHITE,
    onNightToo: readable(night, accent, WHITE),
    // A presentation from a newer version could name a font that isn't here.
    font: FONT_FAMILIES.includes(font) ? font : DEFAULT_BRAND_FONT,
  };
}

/** For people without brand colours, or as a start. */
export const READY_MADE_BRANDS: (Brand & { name: string })[] = [
  { name: 'Lagoon', main: '#12343b', accent: '#f2c14e', font: 'Montserrat' },
  { name: 'Berry', main: '#8e1d4f', accent: '#ffd1a6', font: 'Merriweather' },
  { name: 'Forest', main: '#1f5c46', accent: '#f4d58d', font: 'Merriweather' },
  { name: 'Market', main: '#b8321f', accent: '#ffe0a3', font: 'Oswald' },
  { name: 'Midnight', main: '#1d2440', accent: '#7cc4ff', font: 'Montserrat' },
  { name: 'Coffee', main: '#4a2f20', accent: '#f0bd62', font: 'Lobster' },
];
