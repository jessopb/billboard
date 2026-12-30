import { DEFAULT_FONT, fontFaceCss } from '@billboard/fonts';
import type { CanvasSize, SlideBackground, SlideContent } from '@billboard/schema';

export const SLIDE_ROOT_CLASS = 'slide-root';

/**
 * Base styles for a slide. The editor canvas and the exported document both use this,
 * so they start from the same defaults.
 */
export function slideBaseCss({ width, height }: CanvasSize): string {
  return `${fontFaceCss}
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; width: ${width}px; height: ${height}px; overflow: hidden; }
.${SLIDE_ROOT_CLASS} { position: relative; width: ${width}px; height: ${height}px; overflow: hidden;
  background-color: #ffffff; color: #111111; font: 400 48px/1.2 ${DEFAULT_FONT}, sans-serif; }
.${SLIDE_ROOT_CLASS} img { display: block; }
`;
}

/** A video plays behind the slide, so there the slide itself is see-through. */
export function slideBackgroundCss({ backgroundColor, backgroundImage, backgroundVideo }: SlideBackground): string {
  if (backgroundVideo) return `.${SLIDE_ROOT_CLASS} { background: transparent; }`;
  const image = backgroundImage ? `url("${backgroundImage}") center / cover no-repeat ` : '';
  return `.${SLIDE_ROOT_CLASS} { background: ${image}${backgroundColor ?? '#ffffff'}; }`;
}

export const SLIDE_CSP = "default-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'unsafe-inline'";

/**
 * Builds a standalone page for one slide. It needs no scripts and no editor runtime.
 * `base` is where `assets/` and `fonts/` live, relative to the page.
 */
export function buildSlideDocument(slide: SlideContent, canvas: CanvasSize, background: SlideBackground, base?: string): string {
  // Stop slide CSS from closing its own <style> element.
  const css = slide.css.replace(/<\/style/gi, '<\\/style');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${SLIDE_CSP}">${base ? `\n<base href="${base}">` : ''}
<style>${slideBaseCss(canvas)}${slideBackgroundCss(background)}</style>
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

/** Makes a video fill the slide without controls or sound. */
export function styleBackgroundVideo(video: HTMLVideoElement, canvas: CanvasSize): void {
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.style.cssText = `position: absolute; left: 0; top: 0; width: ${canvas.width}px; height: ${canvas.height}px; object-fit: cover; pointer-events: none;`;
}

/** The video is already here or on this machine, so one that takes longer than this won't play. */
const VIDEO_WAIT_MS = 30_000;

export interface MountedSlide {
  element: HTMLElement;
  /** Settles once everything is ready to show. A broken or stuck video never blocks the slide. */
  ready: Promise<void>;
  start(): void;
  stop(): void;
  fit(viewport: CanvasSize): void;
}

/** Shows one slide. The Player and Studio's preview both use this, so they can't drift apart. */
export function mountSlide(page: { src: string } | { srcdoc: string }, canvas: CanvasSize, videoUrl?: string): MountedSlide {
  const element = document.createElement('div');
  element.style.cssText = `position: absolute; left: 0; top: 0; width: ${canvas.width}px; height: ${canvas.height}px; overflow: hidden; background: #000; transform-origin: 0 0;`;
  const waiting: Promise<unknown>[] = [];

  let video: HTMLVideoElement | undefined;
  if (videoUrl) {
    // Outside the slide's frame, which isn't allowed to start videos.
    video = document.createElement('video');
    styleBackgroundVideo(video, canvas);
    waiting.push(Promise.race([settled(video, 'loadeddata', 'error'), new Promise((resolve) => setTimeout(resolve, VIDEO_WAIT_MS))]));
    video.src = videoUrl;
    element.append(video);
  }

  const frame = document.createElement('iframe');
  frame.title = 'Slide';
  // No permissions: slides can't run scripts or reach the API.
  frame.setAttribute('sandbox', '');
  // A dark page would otherwise paint a solid background behind the slide and hide the video.
  frame.style.cssText = 'position: absolute; left: 0; top: 0; width: 100%; height: 100%; border: 0; color-scheme: light;';
  waiting.push(settled(frame, 'load'));
  if ('src' in page) frame.src = page.src;
  else frame.srcdoc = page.srcdoc;
  element.append(frame);

  return {
    element,
    ready: Promise.all(waiting).then(() => {}),
    start() {
      if (!video) return;
      video.currentTime = 0;
      video.play().catch((error) => console.warn('The background video could not play', error));
    },
    stop: () => video?.pause(),
    fit(viewport) {
      const { scale, x, y } = fitSlide(canvas, viewport);
      element.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    },
  };
}

const settled = (target: EventTarget, ...events: string[]) =>
  new Promise<void>((resolve) => events.forEach((event) => target.addEventListener(event, () => resolve(), { once: true })));
