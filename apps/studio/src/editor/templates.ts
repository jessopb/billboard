import type { SlideBackground, Template } from '@billboard/schema';

/**
 * The built-in slide templates, for a 1920×1080 slide. They use only bundled fonts and the
 * placeholder picture, so they work offline. This file must not import GrapesJS: tests load it.
 */
type Style = Record<string, string>;
interface Item { type: 'slide-text' | 'slide-shape' | 'slide-image'; style: Style; text?: string }

const PLACEHOLDER = 'assets/placeholder.png';
const WHITE = '#ffffff';

const at = (x: number, y: number, width: number, height?: number): Style => ({
  position: 'absolute',
  left: `${x}px`,
  top: `${y}px`,
  width: `${width}px`,
  ...(height === undefined ? {} : { height: `${height}px` }),
});
/** `pre-line` keeps the line breaks in lists. */
const text = (content: string, x: number, y: number, width: number, font: string, size: number, color: string, more: Style = {}): Item => ({
  type: 'slide-text',
  text: content,
  style: { ...at(x, y, width), 'font-family': font, 'font-size': `${size}px`, color, 'white-space': 'pre-line', ...more },
});
const shape = (x: number, y: number, width: number, height: number, color: string): Item => ({
  type: 'slide-shape',
  style: { ...at(x, y, width, height), 'background-color': color },
});
const picture = (x: number, y: number, width: number, height: number): Item => ({ type: 'slide-image', style: { ...at(x, y, width, height), 'object-fit': 'cover' } });

const BOLD = { 'font-weight': '700' };
const CENTRE = { 'text-align': 'center' };
const RIGHT = { 'text-align': 'right' };
const LIST = { 'line-height': '1.7' };

function template(id: string, name: string, background: SlideBackground, items: Item[]): Template {
  const ids = items.map((_, index) => `${id}-${index + 1}`);
  const attributes = (item: Item, index: number) => ({ id: ids[index]!, ...(item.type === 'slide-image' ? { src: PLACEHOLDER, alt: '' } : {}) });
  return {
    id,
    name,
    project: {
      schemaVersion: 1,
      id,
      title: name,
      canvas: { width: 1920, height: 1080 },
      slides: [{ id, name, durationMs: 8000, ...background }],
      editorDocument: {
        engine: 'grapesjs',
        data: {
          assets: [],
          styles: items.map((item, index) => ({ selectors: [`#${ids[index]}`], style: item.style })),
          pages: [{
            id,
            frames: [{
              component: {
                type: 'wrapper',
                components: items.map((item, index) => ({
                  type: item.type,
                  attributes: attributes(item, index),
                  ...(item.text ? { components: [{ type: 'textnode', content: item.text }] } : {}),
                })),
              },
            }],
          }],
        },
      },
    },
    // The words above are our own and hold no markup, so they need no escaping.
    content: {
      id,
      html: items.map((item, index) => (item.type === 'slide-image' ? `<img id="${ids[index]}" src="${PLACEHOLDER}" alt="">` : `<div id="${ids[index]}">${item.text ?? ''}</div>`)).join(''),
      css: items.map((item, index) => `#${ids[index]}{${Object.entries(item.style).map(([key, value]) => `${key}:${value}`).join(';')}}`).join(''),
    },
  };
}

export const BUILT_IN_TEMPLATES: Template[] = [
  template('headline', 'Big headline', { backgroundColor: '#c9283e' }, [
    text('BIG SALE', 120, 270, 1680, 'Oswald', 330, WHITE, { ...BOLD, ...CENTRE }),
    text('This week only', 120, 720, 1680, 'Montserrat', 84, '#ffe3c2', CENTRE),
  ]),
  template('product', 'Product and price', { backgroundColor: '#fff6e9' }, [
    picture(0, 0, 960, 1080),
    text('Product name', 1060, 190, 760, 'Montserrat', 92, '#22252b', BOLD),
    text('A short line about why it is worth buying.', 1060, 450, 740, 'Montserrat', 46, '#5b6069', { 'line-height': '1.4' }),
    text('19.99', 1060, 650, 760, 'Oswald', 230, '#c9283e', BOLD),
  ]),
  template('picture-text', 'Picture and text', { backgroundColor: '#12343b' }, [
    text('Tell people something good', 130, 300, 820, 'Merriweather', 100, WHITE, BOLD),
    text('Add a detail or two here.', 130, 620, 820, 'Montserrat', 50, '#f2c14e'),
    picture(1060, 140, 720, 800),
  ]),
  template('price-list', 'Menu or price list', { backgroundColor: '#201c18' }, [
    text('Our menu', 160, 90, 1600, 'Lobster', 150, '#f2c14e', CENTRE),
    text('First item\nSecond item\nThird item\nFourth item\nFifth item', 260, 370, 1000, 'Montserrat', 64, WHITE, LIST),
    text('3.50\n4.25\n4.75\n5.50\n6.00', 1260, 370, 400, 'Montserrat', 64, '#f2c14e', { ...LIST, ...RIGHT, ...BOLD }),
  ]),
  template('hours', 'Opening hours', { backgroundColor: '#f3ecdf' }, [
    shape(0, 0, 40, 1080, '#2f6f5e'),
    text('Opening hours', 180, 130, 1560, 'Merriweather', 130, '#2f6f5e', BOLD),
    text('Monday to Friday\nSaturday\nSunday', 180, 450, 900, 'Montserrat', 76, '#2b2b2b', LIST),
    text('9 to 6\n10 to 5\nClosed', 1140, 450, 600, 'Montserrat', 76, '#2b2b2b', { ...LIST, ...RIGHT, ...BOLD }),
  ]),
  template('full-picture', 'Full-screen picture', { backgroundImage: PLACEHOLDER }, [
    shape(0, 820, 1920, 260, '#16191d'),
    text('Your caption goes here', 120, 890, 1680, 'Montserrat', 92, WHITE, BOLD),
  ]),
];
