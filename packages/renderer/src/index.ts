import type { CanvasSize } from '@billboard/schema';

/** What the editor hands over for one slide. No editor-specific data. */
export interface SlideContent {
  id: string;
  /** Markup placed inside the slide root. */
  html: string;
  css: string;
}

export const SLIDE_ROOT_CLASS = 'slide-root';

/**
 * Base styles for a slide. The editor canvas and the exported document both use this,
 * so they start from the same defaults.
 */
export function slideBaseCss({ width, height }: CanvasSize): string {
  return `
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; width: ${width}px; height: ${height}px; overflow: hidden; }
.${SLIDE_ROOT_CLASS} { position: relative; width: ${width}px; height: ${height}px; overflow: hidden;
  background-color: #ffffff; color: #111111; font: 400 48px/1.2 Arial, "Liberation Sans", Helvetica, sans-serif; }
.${SLIDE_ROOT_CLASS} img { display: block; }
`;
}

const CSP = "default-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'unsafe-inline'";

/** Builds a standalone page for one slide. It needs no scripts and no editor runtime. */
export function buildSlideDocument(slide: SlideContent, canvas: CanvasSize): string {
  // Stop slide CSS from closing its own <style> element.
  const css = slide.css.replace(/<\/style/gi, '<\\/style');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<style>${slideBaseCss(canvas)}</style>
<style>${css}</style>
</head>
<body><div class="${SLIDE_ROOT_CLASS}">${slide.html}</div></body>
</html>
`;
}

/** Largest scale at which the whole slide fits, plus the offsets that centre it. */
export function fitSlide(canvas: CanvasSize, viewport: CanvasSize): { scale: number; x: number; y: number } {
  const scale = Math.min(viewport.width / canvas.width, viewport.height / canvas.height);
  // Whole-pixel offsets keep the slide's top and left edges sharp.
  return {
    scale,
    x: Math.round((viewport.width - canvas.width * scale) / 2),
    y: Math.round((viewport.height - canvas.height * scale) / 2),
  };
}
