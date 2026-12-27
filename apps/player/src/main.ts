import { mountSlide, type MountedSlide } from '@billboard/renderer';
import type { Manifest, Playback } from '@billboard/schema';

const CHECK_EVERY_MS = 3000;
const message = document.getElementById('message')!;

const pairingNote = document.getElementById('pairing')!;
interface Pairing { code: string | null; host: string }

/** Only while the central server doesn't know this screen. It never interrupts the slides. */
function showPairing(pairing?: Pairing | null): void {
  if (!pairing) return pairingNote.replaceChildren();
  if (!pairing.code) return pairingNote.replaceChildren(`This screen isn't linked to an account at ${pairing.host}`);
  const code = document.createElement('b');
  code.textContent = pairing.code;
  pairingNote.replaceChildren(`Add this screen at ${pairing.host}, under Screens`, code);
}

interface Show { manifest: Manifest; slides: MountedSlide[]; release(): void }

let current: Show | null = null;
let next: Show | null = null;
let problem: Playback['problem'] = null;

/** The kiosk opens the Player with `?screen`. Other windows, such as a look from a laptop, don't count. */
const isScreen = new URLSearchParams(location.search).has('screen');

/** Tells the local service what is really on the screen, so the account can see it. */
function report(): void {
  if (!isScreen) return;
  const body: Playback = { playing: current?.manifest.revisionId ?? null, problem };
  fetch('/api/playback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
}

const screen = () => ({ width: innerWidth, height: innerHeight });

/** Loads every slide up front and keeps it, so playback never needs the network again. */
async function load(manifest: Manifest, filesBase: string): Promise<Show> {
  const base = `${filesBase}revisions/${manifest.revisionId}/`;
  const videoFiles = new Map<string, Blob>();
  const videoPaths = new Set(manifest.slides.map((slide) => slide.backgroundVideo));
  // Everything except the editable project, which playback doesn't use.
  await Promise.all(
    manifest.files.filter((file) => file.path !== 'project.json').map(async ({ path }) => {
      const response = await fetch(base + path);
      if (!response.ok) throw new Error('The revision is incomplete');
      // Browsers stream videos bit by bit, so keep a full copy.
      if (videoPaths.has(path)) videoFiles.set(path, await response.blob());
    }),
  );
  // Only once everything is here: an address keeps its video in memory, and a failed load is tried again and again.
  const videos = new Map([...videoFiles].map(([path, file]) => [path, URL.createObjectURL(file)]));
  const slides = manifest.slides.map((slide) => {
    const mounted = mountSlide({ src: base + slide.path }, manifest.canvas, slide.backgroundVideo && videos.get(slide.backgroundVideo));
    mounted.element.classList.add('slide');
    mounted.fit(screen());
    return mounted;
  });
  document.body.append(...slides.map((slide) => slide.element));
  await Promise.all(slides.map((slide) => slide.ready));
  return {
    manifest,
    slides,
    release() {
      slides.forEach((slide) => slide.element.remove());
      videos.forEach((url) => URL.revokeObjectURL(url));
    },
  };
}

function play(index: number): void {
  const showing = current?.slides.find((slide) => slide.element.classList.contains('showing'));
  // A new revision takes over between slides, starting from its first one.
  const old = next && current;
  if (next) {
    current = next;
    next = null;
    index = 0;
    report();
  }
  const { manifest, slides } = current!;
  const slide = slides[index]!;
  // A single slide stays up, without restarting its video.
  if (slide !== showing) {
    slide.start();
    slide.element.classList.add('showing');
    showing?.element.classList.remove('showing');
    showing?.stop();
  }
  old?.release();
  message.style.display = 'none';
  setTimeout(() => play((index + 1) % slides.length), manifest.slides[index]!.durationMs);
}

async function check(): Promise<void> {
  try {
    const response = await fetch('/api/active');
    if (!response.ok) throw new Error(`The local API answered ${response.status}`);
    const { manifest, pairing, filesBase = '/' } = (await response.json()) as { manifest: Manifest | null; pairing?: Pairing | null; filesBase?: string };
    showPairing(pairing);
    if (!manifest) {
      problem = null;
      if (!current) message.textContent = 'Nothing published yet';
    } else if (manifest.revisionId !== (next ?? current)?.manifest.revisionId) {
      const show = await load(manifest, filesBase).catch((error: Error) => {
        problem = { revisionId: manifest.revisionId, message: error.message.slice(0, 200) };
        throw error;
      });
      problem = null;
      next?.release();
      next = show;
      if (!current) play(0);
    } else problem = null;
  } catch (error) {
    // Keep playing what is already loaded.
    console.warn('Could not check for a new presentation', error);
    if (!current) message.textContent = 'Waiting for the local service…';
  }
  report();
  setTimeout(check, CHECK_EVERY_MS);
}

addEventListener('resize', () => [current, next].forEach((show) => show?.slides.forEach((slide) => slide.fit(screen()))));
void check();
