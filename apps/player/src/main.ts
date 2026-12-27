import { fitSlide } from '@billboard/renderer';
import type { Manifest } from '@billboard/schema';

const CHECK_EVERY_MS = 3000;
const message = document.getElementById('message')!;

interface Show { manifest: Manifest; frames: HTMLIFrameElement[] }

let current: Show | null = null;
let next: Show | null = null;

function scale({ manifest, frames }: Show): void {
  const { scale, x, y } = fitSlide(manifest.canvas, { width: innerWidth, height: innerHeight });
  for (const frame of frames) frame.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
}

/** Loads every slide up front and keeps it, so playback never needs the network again. */
async function load(manifest: Manifest): Promise<Show> {
  const base = `/revisions/${manifest.revisionId}/`;
  // Everything except the editable project, which playback doesn't use.
  const files = manifest.files.filter((file) => file.path !== 'project.json');
  const responses = await Promise.all(files.map((file) => fetch(base + file.path)));
  if (responses.some((response) => !response.ok)) throw new Error('The revision is incomplete');
  const frames = manifest.slides.map((slide) => {
    const frame = document.createElement('iframe');
    // No permissions: slides can't run scripts or reach the API.
    frame.setAttribute('sandbox', '');
    frame.width = String(manifest.canvas.width);
    frame.height = String(manifest.canvas.height);
    frame.src = base + slide.path;
    return frame;
  });
  const show = { manifest, frames };
  scale(show);
  const loaded = frames.map((frame) => new Promise((resolve) => frame.addEventListener('load', resolve, { once: true })));
  document.body.append(...frames);
  await Promise.all(loaded);
  return show;
}

function play(index: number): void {
  // A new revision takes over between slides, starting from its first one.
  if (next) {
    current?.frames.forEach((frame) => frame.remove());
    current = next;
    next = null;
    index = 0;
  }
  const { manifest, frames } = current!;
  frames.forEach((frame, i) => frame.classList.toggle('showing', i === index));
  message.style.display = 'none';
  setTimeout(() => play((index + 1) % frames.length), manifest.slides[index]!.durationMs);
}

async function check(): Promise<void> {
  try {
    const response = await fetch('/api/active');
    if (!response.ok) throw new Error(`The local API answered ${response.status}`);
    const { manifest } = (await response.json()) as { manifest: Manifest | null };
    if (!manifest) {
      if (!current) message.textContent = 'Nothing published yet';
    } else if (manifest.revisionId !== (next ?? current)?.manifest.revisionId) {
      const show = await load(manifest);
      next?.frames.forEach((frame) => frame.remove());
      next = show;
      if (!current) play(0);
    }
  } catch (error) {
    // Keep playing what is already loaded.
    console.warn('Could not check for a new presentation', error);
    if (!current) message.textContent = 'Waiting for the local service…';
  }
  setTimeout(check, CHECK_EVERY_MS);
}

addEventListener('resize', () => [current, next].forEach((show) => show && scale(show)));
void check();
