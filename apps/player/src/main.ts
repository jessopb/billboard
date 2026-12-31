import { mountSlide, type MountedSlide } from '@billboard/renderer';
import type { Manifest, Playback } from '@billboard/schema';

const CHECK_EVERY_MS = 3000;
/** Nothing at all arriving for this long means it never will. */
const STALLED_MS = 60_000;
const message = document.getElementById('message')!;

const pairingNote = document.getElementById('pairing')!;
interface Pairing { code: string | null; host: string }

/** Only while the central server doesn't know this screen. Large with nothing to play, and a note in the corner otherwise: it never interrupts the slides. */
function showPairing(pairing?: Pairing | null): void {
  if (!pairing) return pairingNote.replaceChildren();
  if (!pairing.code) return pairingNote.replaceChildren(`This screen isn't linked to an account at ${pairing.host}`);
  const code = document.createElement('b');
  code.textContent = pairing.code;
  const line = (className: string, ...parts: (string | Node)[]) => {
    const element = document.createElement('p');
    element.className = className;
    element.append(...parts);
    return element;
  };
  const strong = (text: string) => Object.assign(document.createElement('strong'), { textContent: text });
  pairingNote.replaceChildren(
    line('note', `Add this screen at ${pairing.host}, under Screens`),
    line('steps', 'To use this screen, sign in at ', strong(pairing.host), document.createElement('br'), 'Choose ', strong('Screens'), ' and enter this code'),
    code,
  );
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

/**
 * Loads every slide up front and keeps it, so playback never needs the network again.
 * Slow is fine, as a big video can take minutes. Without any progress it fails, to be tried again.
 */
async function load(manifest: Manifest, filesBase: string): Promise<Show> {
  const base = `${filesBase}revisions/${manifest.revisionId}/`;
  const stop = new AbortController();
  let stalled: ReturnType<typeof setTimeout> | undefined;
  const progress = () => {
    clearTimeout(stalled);
    stalled = setTimeout(() => stop.abort(new Error('Loading the revision got stuck')), STALLED_MS);
  };
  const slides: MountedSlide[] = [];
  const videos = new Map<string, string>();
  const release = () => {
    slides.forEach((slide) => slide.element.remove());
    videos.forEach((url) => URL.revokeObjectURL(url));
  };
  progress();
  try {
    const videoFiles = new Map<string, Blob>();
    const videoPaths = new Set(manifest.slides.map((slide) => slide.backgroundVideo));
    // Everything except the editable project, which playback doesn't use.
    await Promise.all(
      manifest.files.filter((file) => file.path !== 'project.json').map(async ({ path }) => {
        const response = await fetch(base + path, { signal: stop.signal });
        if (!response.ok) throw new Error('The revision is incomplete');
        progress();
        // Browsers stream videos bit by bit, so keep a full copy.
        if (videoPaths.has(path)) videoFiles.set(path, await readAll(response, progress));
      }),
    );
    // Only once everything is here: an address keeps its video in memory, and a failed load is tried again and again.
    videoFiles.forEach((file, path) => videos.set(path, URL.createObjectURL(file)));
    for (const slide of manifest.slides) {
      const mounted = mountSlide({ src: base + slide.path }, manifest.canvas, slide.backgroundVideo && videos.get(slide.backgroundVideo));
      mounted.element.classList.add('slide');
      mounted.fit(screen());
      slides.push(mounted);
    }
    document.body.append(...slides.map((slide) => slide.element));
    progress();
    await Promise.race([
      Promise.all(slides.map((slide) => slide.ready.then(progress))),
      new Promise((_, reject) => stop.signal.addEventListener('abort', () => reject(stop.signal.reason))),
    ]);
  } catch (error) {
    release();
    const reason: unknown = stop.signal.aborted ? stop.signal.reason : error;
    // The other downloads would only get in the way of the next try.
    stop.abort();
    throw reason;
  } finally {
    clearTimeout(stalled);
  }
  return { manifest, slides, release };
}

/** The whole answer, noting each part that arrives. */
function readAll(response: Response, progress: () => void): Promise<Blob> {
  const noting = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(part, controller) {
      progress();
      controller.enqueue(part);
    },
  });
  return new Response(response.body!.pipeThrough(noting), { headers: response.headers }).blob();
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
  document.body.classList.add('playing');
  setTimeout(() => play((index + 1) % slides.length), manifest.slides[index]!.durationMs);
}

async function check(): Promise<void> {
  try {
    const response = await fetch('/api/active', { signal: AbortSignal.timeout(STALLED_MS) });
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
  setTimeout(check, CHECK_EVERY_MS);
}

// Reporting runs on its own clock, not after a check: loading a new revision can take a long
// time (a background video is read completely first), the old slides keep playing throughout,
// and the kiosk's watchdog must not mistake that for a frozen browser. Whatever is on screen
// keeps being reported, with any problem, until the new revision takes over.
if (isScreen) setInterval(report, CHECK_EVERY_MS);

addEventListener('resize', () => [current, next].forEach((show) => show?.slides.forEach((slide) => slide.fit(screen()))));
void check();
