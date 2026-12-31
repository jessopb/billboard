import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

// These share the server's one project, so they must not overlap.
test.describe.configure({ mode: 'serial' });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** Adds an empty slide through the gallery. */
const addBlank = async (page: Page) => {
  await button(page, 'Add slide').click();
  await button(page, 'Blank').click();
};

function solidPng(red: number, green: number, blue: number): Buffer {
  const png = new PNG({ width: 400, height: 200 });
  for (let i = 0; i < png.data.length; i += 4) png.data.set([red, green, blue, 255], i);
  return PNG.sync.write(png);
}

async function centreColour(page: Page): Promise<number[]> {
  const { data, width, height } = PNG.sync.read(await page.screenshot());
  const at = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
  return [...data.subarray(at, at + 3)];
}

async function setSeconds(page: Page, seconds: number) {
  const field = page.getByLabel('Seconds on screen');
  await field.fill(String(seconds));
  await field.press('Enter');
}

test('text edits are saved, survive a reload and use no outside server', async ({ page }) => {
  const outside: string[] = [];
  page.on('request', (request) => {
    if (/^(https?|wss?):/.test(request.url()) && new URL(request.url()).host !== 'localhost:3110') outside.push(request.url());
  });
  await page.goto('/');
  const subhead = page.frameLocator('main iframe.gjs-frame').locator('#subhead');
  await subhead.dblclick();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Fresh bread every morning');
  // Save while still typing: the edit must not be lost.
  await button(page, 'Save').click();
  await expect(page.getByRole('status')).toHaveText('Saved, not published');
  await page.reload();
  await expect(subhead).toHaveText('Fresh bread every morning');
  expect(outside).toEqual([]);
});

test('upload → edit → publish → loop → offline → publish again', async ({ page, context }) => {
  test.setTimeout(40_000);
  const player = await context.newPage();
  await player.goto('/player/');
  await expect(player.getByText('Nothing published yet')).toBeVisible();

  await page.goto('/');
  await setSeconds(page, 1);
  await addBlank(page);
  await setSeconds(page, 1);
  await page.getByLabel('Image file').setInputFiles({ name: 'red.png', mimeType: 'image/png', buffer: solidPng(255, 0, 0) });
  await expect(page.getByLabel('Width', { exact: true })).toHaveValue('400');
  await expect(page.getByLabel('Height', { exact: true })).toHaveValue('200');

  // The first slide is untouched by what happens on the second.
  const layers = page.getByRole('region', { name: 'Layers' }).getByRole('button');
  await button(page, '1. Welcome').click();
  await expect(layers).toHaveCount(4);
  await button(page, '2. Slide 2').click();
  await expect(layers).toHaveCount(1);

  await button(page, 'Publish').click();
  await expect(page.getByRole('status')).toHaveText('Published');

  // Both slides come round, and then round again.
  const showing = player.locator('.showing iframe');
  const slide = (number: string) => expect(showing).toHaveAttribute('src', new RegExp(`/slides/${number}\\.html$`));
  await slide('001');
  await expect(player.frameLocator('.showing iframe').getByText('Welcome to the store')).toBeVisible();
  // Unattended playback hides the pointer: the page hides its cursor and slides take no mouse.
  expect(await player.evaluate(() => getComputedStyle(document.body).cursor)).toBe('none');
  await expect(player.locator('.slide.showing')).toHaveCSS('pointer-events', 'none');
  await slide('002');
  expect(await centreColour(player)).toEqual([255, 0, 0]);
  await slide('001');

  // Playback carries on without any network.
  await context.setOffline(true);
  await slide('002');
  await slide('001');
  await slide('002');
  expect(await centreColour(player)).toEqual([255, 0, 0]);
  await context.setOffline(false);

  // Reopening the project keeps both slides; reordering and publishing reaches the player.
  await page.reload();
  await button(page, '2. Slide 2').click();
  await button(page, 'Move up').click();
  await button(page, 'Publish').click();
  await expect(page.getByRole('status')).toHaveText('Published');
  const before = (await showing.getAttribute('src'))!.split('/')[2]!;
  await expect(showing).not.toHaveAttribute('src', new RegExp(before), { timeout: 10_000 });
  await slide('001');
  expect(await centreColour(player)).toEqual([255, 0, 0]);

  // Deleting a slide opens its neighbour. It comes back in its place, with everything on it.
  const names = () => page.getByRole('navigation', { name: 'Slides' }).getByRole('listitem').getByRole('button').evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')));
  const had = [await names(), await layers.allTextContents()];
  for (const undo of [() => button(page, 'Undo delete slide').click(), () => page.keyboard.press('Control+z')]) {
    await button(page, 'Delete slide').click();
    await expect(layers).toHaveCount(4);
    await expect(button(page, 'Delete slide')).toBeDisabled();
    await undo();
    await expect(button(page, 'Undo delete slide')).toHaveCount(0);
    await expect.poll(async () => [await names(), await layers.allTextContents()]).toEqual(had);
    expect(await page.frameLocator('main iframe.gjs-frame').locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  }
  // An edit made after deleting is undone first.
  await button(page, 'Delete slide').click();
  await button(page, 'Add text').click();
  await expect(layers).toHaveCount(5);
  await button(page, 'Undo').click();
  await expect(layers).toHaveCount(4);
  await button(page, 'Undo').click();
  await expect.poll(names).toEqual(had[0]);
  await button(page, 'Delete slide').click();
  await button(page, 'Dismiss').click();
  await expect(button(page, 'Delete slide')).toBeDisabled();
});

test('an exported presentation imports as a new draft', async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/');
  const layers = page.getByRole('region', { name: 'Layers' }).getByRole('button');
  await expect(layers).toHaveCount(4);
  await button(page, 'Publish').click();
  await expect(page.getByRole('status')).toHaveText('Published');
  const slideCount = await page.getByRole('navigation', { name: 'Slides' }).getByRole('listitem').count();
  const downloading = page.waitForEvent('download');
  await button(page, 'File').click();
  await button(page, 'Export published').click();
  const file = await (await downloading).path();
  expect(Object.keys(unzipSync(readFileSync(file)))).toContain('project.json');

  await addBlank(page);
  await expect(layers).toHaveCount(0);
  await page.getByLabel('Presentation file').setInputFiles({ name: 'sample.zip', mimeType: 'application/zip', buffer: readFileSync(file) });
  await expect(page.getByRole('status')).toHaveText(/^Imported/);
  await expect(page.getByRole('navigation', { name: 'Slides' }).getByRole('listitem')).toHaveCount(slideCount);
  await expect(layers).toHaveCount(4);
  await expect.poll(() => page.frameLocator('main iframe.gjs-frame').locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(700);

  await page.getByLabel('Presentation file').setInputFiles({ name: 'bad.zip', mimeType: 'application/zip', buffer: Buffer.from('nope') });
  await expect(page.getByRole('status')).toHaveText('Not imported: That is not a readable ZIP file.');
  await expect(layers).toHaveCount(4);
});

test('scripts hidden in slides never run in Studio', async ({ page }) => {
  const project = JSON.parse(readFileSync('fixtures/sample/project.json', 'utf8'));
  const elements = project.editorDocument.data.pages[0].frames[0].component.components;
  const attack = 'top.document.title = "attacked"';
  elements.push(
    { type: 'slide-image', attributes: { id: 'a', src: 'assets/none.png', onerror: attack } },
    { tagName: 'script', type: 'script', content: attack },
    { type: 'slide-text', attributes: { id: 'b' }, script: attack, content: `<img src="x" onerror='${attack}'>` },
    { tagName: 'iframe', attributes: { srcdoc: `<script>${attack}</script>` } },
  );
  const blocked: string[] = [];
  page.on('console', (message) => /content security policy/i.test(message.text()) && blocked.push(message.text()));
  await page.route('**/api/project', (route) => route.fulfill({ json: project }));
  await page.goto('/');
  await expect(page.frameLocator('main iframe.gjs-frame').locator('#b')).toBeAttached();
  // Proves the attacks were attempted, not just lost along the way.
  await expect.poll(() => blocked.length).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await expect(page).toHaveTitle('Billboard Studio');
});

test('editing while publishing keeps the draft and the published slides the same', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/project', async (route) => {
    if (route.request().method() === 'PUT') await held;
    await route.fulfill({ body: readFileSync('fixtures/sample/project.json'), contentType: 'application/json' });
  });
  let sent: any;
  await page.route('**/api/publish', (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ json: {} });
  });
  await page.goto('/');
  const layers = page.getByRole('region', { name: 'Layers' }).getByRole('button');
  await expect(layers).toHaveCount(4);
  await button(page, 'Publish').click();
  await button(page, 'Add shape').click();
  await button(page, 'Add rectangle').click();
  await expect(layers).toHaveCount(5);
  release();
  await expect(page.getByRole('status')).toHaveText('Published. Newer changes are not saved.');
  expect(sent.project.editorDocument.data.pages[0].frames[0].component.components).toHaveLength(4);
  expect(sent.slides[0].html.match(/ id="/g)).toHaveLength(4);
});

test('a draft that cannot be opened explains itself and can be replaced', async ({ page }) => {
  const project = JSON.parse(readFileSync('fixtures/sample/project.json', 'utf8'));
  project.editorDocument.engine = 'other';
  await page.route('**/api/project', (route) => route.fulfill({ json: project }));
  await page.goto('/');
  await expect(page.getByRole('status')).toHaveText(/^Could not open the project/);
  await button(page, 'File').click();
  await expect(button(page, 'Import…')).toBeEnabled();
  await expect(button(page, 'Save')).toBeDisabled();
});

test('pasting from a web page keeps only the words', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  const subhead = page.frameLocator('main iframe.gjs-frame').locator('#subhead');
  await subhead.dblclick();
  await page.keyboard.press('Control+A');
  await page.evaluate(() => {
    const html = '<b>Rich</b> <img src="https://example.com/a.png"><table><tr><td>text</td></tr></table>';
    const blob = (value: string, type: string) => new Blob([value], { type });
    return navigator.clipboard.write([new ClipboardItem({ 'text/html': blob(html, 'text/html'), 'text/plain': blob('Rich text', 'text/plain') })]);
  });
  await subhead.press('Control+V');
  await expect(subhead).toHaveText('Rich text');
  expect(await subhead.locator('img, table, b').count()).toBe(0);
});

test("the Player's own address cannot manage anything", async ({ request }) => {
  const player = 'http://localhost:3111';
  expect((await request.get(`${player}/api/active`)).headers()['content-type']).toContain('json');
  const { manifest } = await (await request.get(`${player}/api/active`)).json();
  expect((await request.get(`${player}/revisions/${manifest.revisionId}/slides/001.html`)).ok()).toBe(true);

  const isApi = async (response: { headers(): Record<string, string>; text(): Promise<string> }) =>
    response.headers()['content-type']?.includes('json') || (await response.text()).includes('editorDocument');
  expect(await isApi(await request.get(`${player}/api/project`))).toBe(false);
  expect(await isApi(await request.get(`${player}/api/export`))).toBe(false);
  expect(await isApi(await request.get(`${player}/revisions/${manifest.revisionId}/project.json`))).toBe(false);
  expect(await isApi(await request.put(`${player}/api/project`, { data: {} }))).toBe(false);
  for (const path of ['/api/publish', '/api/import', '/api/assets', '/api/active/../publish', '/api/active%2f..%2fpublish']) {
    expect(await isApi(await request.post(player + path, { data: {} })), path).toBe(false);
  }
});

test('chosen fonts look the same in Studio and on the Player', async ({ page, browser }) => {
  // This window size shows the slide at exactly 100% in Studio.
  await page.setViewportSize({ width: 1920 + 80 + 200 + 280, height: 1080 + 80 + 56 });
  await page.route('**/api/project', (route) => (route.request().method() !== 'GET' ? route.continue() : route.fulfill({ body: readFileSync('fixtures/sample/project.json'), contentType: 'application/json' })));
  await page.goto('/');
  const frame = page.frameLocator('main iframe.gjs-frame');
  await button(page, 'Welcome to the store').click();
  const widths = new Set<number>();
  for (const font of ['Arimo', 'Montserrat', 'Oswald', 'Merriweather', 'Lobster']) {
    await page.getByRole('combobox', { name: /^Font/ }).selectOption(font);
    // A real, loaded font: not the fallback, and different from the others.
    await expect.poll(() => frame.locator('body').evaluate((body, name) => [...body.ownerDocument.fonts].some((face) => face.family.includes(name) && face.status === 'loaded'), font)).toBe(true);
    widths.add(await frame.locator('#headline').evaluate((el) => {
      const range = el.ownerDocument.createRange();
      range.selectNodeContents(el);
      return Math.round(range.getBoundingClientRect().width);
    }));
  }
  expect(widths.size).toBe(5);
  await button(page, 'Publish').click();
  await expect(page.getByRole('status')).toHaveText('Published');

  const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await tv.goto('/player/');
  await expect(tv.locator('.showing iframe')).toBeVisible();
  const playing = PNG.sync.read(await tv.screenshot());

  await page.addStyleTag({ content: '.gjs-tools, .gjs-resizer-c, .gjs-cv-canvas__spots { visibility: hidden !important; }' });
  await frame.locator('body').evaluate((body) => body.querySelectorAll('.gjs-selected, .gjs-hovered').forEach((el) => el.classList.remove('gjs-selected', 'gjs-hovered')));
  await page.mouse.move(2, 2);
  const area = (await page.locator('main iframe.gjs-frame').boundingBox())!;
  const editing = PNG.sync.read(await page.screenshot({ clip: { x: Math.round(area.x), y: Math.round(area.y), width: 1920, height: 1080 } }));
  expect(pixelmatch(editing.data, playing.data, undefined, 1920, 1080, { threshold: 0, includeAA: true })).toBe(0);
  await tv.close();
});

test('a background video plays behind the slide, on screen only, and offline', async ({ page, context }) => {
  test.setTimeout(45_000);
  await page.goto('/');
  // Records a short green video with a moving stripe.
  const bytes = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
    const draw = canvas.getContext('2d')!;
    let x = 0;
    const timer = setInterval(() => {
      draw.fillStyle = '#00ff00';
      draw.fillRect(0, 0, 320, 180);
      draw.fillStyle = '#0000ff';
      draw.fillRect((x += 5) % 320, 0, 10, 20);
    }, 30);
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' });
    const parts: Blob[] = [];
    recorder.ondataavailable = (event) => parts.push(event.data);
    recorder.start();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await new Promise((resolve) => ((recorder.onstop = resolve), recorder.stop()));
    clearInterval(timer);
    return [...new Uint8Array(await new Blob(parts).arrayBuffer())];
  });
  const isGreen = async (on: Page) => {
    const [red, green, blue] = await centreColour(on);
    return green! > 200 && red! < 60 && blue! < 60;
  };

  await addBlank(page);
  await setSeconds(page, 2);
  await page.getByLabel('Background video file', { exact: true }).setInputFiles({ name: 'bad.mp4', mimeType: 'video/mp4', buffer: Buffer.from('nope') });
  await expect(page.getByRole('status')).toHaveText(/^Video not added: This browser can't play/);
  await page.getByLabel('Background video file', { exact: true }).setInputFiles({ name: 'loop.webm', mimeType: 'video/webm', buffer: Buffer.from(bytes) });
  await expect(button(page, 'Remove video')).toBeVisible();
  const inEditor = page.frameLocator('main iframe.gjs-frame').locator('video');
  await expect.poll(() => inEditor.evaluate((video: HTMLVideoElement) => !video.paused && video.readyState >= 2)).toBe(true);

  // Visible in the editor, not just playing.
  await expect.poll(async () => {
    const area = (await page.locator('main iframe.gjs-frame').boundingBox())!;
    const clip = { x: area.x + area.width / 2, y: area.y + area.height / 2, width: 1, height: 1 };
    const [red, green] = PNG.sync.read(await page.screenshot({ clip })).data;
    return green! > 200 && red! < 60;
  }).toBe(true);

  await button(page, 'Preview').click();
  await expect.poll(() => isGreen(page)).toBe(true);
  await button(page, 'Close').click();

  await button(page, 'Publish').click();
  await expect(page.getByRole('status')).toHaveText('Published');
  const player = await context.newPage();
  await player.goto('/player/');
  await expect(player.locator('.showing video')).toBeAttached({ timeout: 15_000 });

  // A video that neither loads nor fails doesn't hold up the slides for good.
  const stuck = await context.newPage();
  await stuck.addInitScript(() => addEventListener('loadeddata', (event) => event.stopImmediatePropagation(), true));
  await stuck.clock.install();
  await stuck.goto('/player/');
  await expect(stuck.locator('.slide video')).toBeAttached();
  await expect(stuck.locator('.showing')).toHaveCount(0);
  await stuck.clock.fastForward(31_000);
  await expect(stuck.locator('.showing')).toHaveCount(1);
  await stuck.close();

  await context.setOffline(true);
  await expect.poll(() => isGreen(player)).toBe(true);
  const time = () => player.locator('.showing video').evaluate((video: HTMLVideoElement) => video.currentTime);
  const first = await time();
  await expect.poll(time).not.toBe(first);
  // Paused while another slide is on screen, then plays again next time round.
  await expect(player.locator('.showing video')).toHaveCount(0);
  expect(await player.locator('.slide video').evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
  await expect(player.locator('.showing video')).toBeAttached({ timeout: 15_000 });
  await expect.poll(() => isGreen(player)).toBe(true);
  await context.setOffline(false);

  await page.reload();
  await page.getByRole('navigation', { name: 'Slides' }).getByRole('listitem').last().getByRole('button').click();
  await expect(inEditor).toBeAttached();
  await button(page, 'Remove video').click();
  await expect(inEditor).not.toBeAttached();
});

test('a slide can have a background colour or picture, on the Player too', async ({ page, context }) => {
  await page.goto('/');
  await addBlank(page);
  await setSeconds(page, 60);
  await page.getByLabel(/^Colour/).fill('#00ff00');
  const root = page.frameLocator('main iframe.gjs-frame').locator('.slide-root');
  await expect(root).toHaveCSS('background-color', 'rgb(0, 255, 0)');
  await button(page, 'Preview').click();
  await expect.poll(() => centreColour(page)).toEqual([0, 255, 0]);
  await button(page, 'Close').click();

  await page.getByLabel('Background picture file').setInputFiles({ name: 'red.png', mimeType: 'image/png', buffer: solidPng(255, 0, 0) });
  await expect(root).toHaveCSS('background-image', /assets\/[0-9a-f]{64}\.png/);
  await button(page, 'Publish').click();
  await expect(page.getByRole('status')).toHaveText('Published');
  const player = await context.newPage();
  await player.goto('/player/');
  await expect.poll(() => centreColour(player), { timeout: 15_000 }).toEqual([255, 0, 0]);
  await button(page, 'Remove picture').click();
  await expect(root).toHaveCSS('background-image', 'none');
});

test('a duplicated slide looks the same, is separate, and slides can be dragged into order', async ({ page }) => {
  await page.goto('/');
  const slides = page.getByRole('navigation', { name: 'Slides' }).getByRole('listitem');
  const names = () => slides.getByRole('button').evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')!.replace(/^\d+\. /, '')));
  const frame = page.frameLocator('main iframe.gjs-frame');
  const picture = async () => (await page.screenshot({ clip: (await page.locator('main').boundingBox())! })).toString('base64');
  await addBlank(page);
  await setSeconds(page, 33);
  await page.getByLabel(/^Colour/).fill('#336699');
  await button(page, 'Add text').click();
  await page.getByRole('combobox', { name: /^Font/ }).selectOption('Oswald');
  await button(page, 'Add shape').click();
  await button(page, 'Add star').click();
  await button(page, 'Slide settings').click();
  await page.mouse.move(2, 2);
  await expect.poll(async () => (await names()).length).toBeGreaterThan(1);
  const before = await names();
  const original = await picture();

  await button(page, 'Duplicate slide').click();
  await expect(slides).toHaveCount(before.length + 1);
  await expect(page.getByLabel('Seconds on screen')).toHaveValue('33');
  await page.mouse.move(2, 2);
  await expect.poll(picture).toBe(original);

  // Changing the copy leaves the original alone.
  await button(page, 'Star').click();
  await button(page, 'Delete').click();
  await expect(frame.locator('.slide-root > *')).toHaveCount(1);
  await slides.nth(before.length - 1).getByRole('button').click();
  await expect(frame.locator('.slide-root > *')).toHaveCount(2);

  const last = (await names()).at(-1)!;
  await slides.last().dragTo(slides.first(), { targetPosition: { x: 60, y: 5 } });
  await expect.poll(names).toEqual([last, ...before]);
  await button(page, 'Publish').click();
  await expect(page.getByRole('status')).toHaveText('Published');
  await page.reload();
  await expect.poll(names).toEqual([last, ...before]);
  const { manifest } = await (await page.request.get('/api/active')).json();
  const published = await Promise.all(manifest.slides.map(async ({ path }: { path: string }) => (await page.request.get(`/revisions/${manifest.revisionId}/${path}`)).text()));
  expect(published.filter((html) => /clip-path:\s*polygon\(/.test(html))).toHaveLength(1);
});

test('templates: start from a built-in one, change its picture, and keep it as your own', async ({ page, context }) => {
  await page.goto('/');
  const frame = page.frameLocator('main iframe.gjs-frame');
  const gallery = page.getByRole('dialog', { name: 'Add a slide' });
  await button(page, 'Add slide').click();
  await gallery.getByRole('button', { name: 'Product and price' }).click();
  await expect(gallery).toHaveCount(0);
  await expect(frame.locator('.slide-root > *')).toHaveCount(4);
  await expect(page.getByLabel(/^Colour/)).toHaveValue('#fff6e9');
  await setSeconds(page, 61);

  await button(page, 'Image').click();
  await page.getByLabel('Replacement picture file').setInputFiles({ name: 'red.png', mimeType: 'image/png', buffer: solidPng(255, 0, 0) });
  const picture = frame.locator('img');
  await expect(picture).toHaveAttribute('src', /assets\/[0-9a-f]{64}\.png/);
  expect(await picture.evaluate((el: HTMLElement) => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight])).toEqual([0, 0, 960, 1080]);
  await button(page, 'Slide settings').click();

  page.once('dialog', (dialog) => dialog.accept('Weekly <offer>'));
  await button(page, 'Save as template').click();
  await expect(gallery.getByRole('button', { name: 'Weekly <offer>', exact: true })).toBeVisible();
  await button(page, 'Close').click();

  // Still there after a reload, and a copy of it can be published.
  await button(page, 'Save').click();
  await expect(page.getByRole('status')).toHaveText('Saved, not published');
  await page.reload();
  await button(page, 'Add slide').click();
  await gallery.getByRole('button', { name: 'Weekly <offer>', exact: true }).click();
  await expect(picture).toHaveAttribute('src', /assets\/[0-9a-f]{64}\.png/);
  await expect(page.getByLabel('Seconds on screen')).toHaveValue('61');
  await button(page, 'Publish').click();
  await expect(page.getByRole('status')).toHaveText('Published');
  const { manifest } = await (await context.request.get('/api/active')).json();
  const html = await (await context.request.get(`/revisions/${manifest.revisionId}/${manifest.slides.at(-1).path}`)).text();
  expect(html).toContain('Product name');
  expect(html).not.toContain('placeholder');

  // Lists keep their lines when edited.
  await button(page, 'Add slide').click();
  await gallery.getByRole('button', { name: 'Opening hours' }).click();
  await page.getByRole('region', { name: 'Layers' }).getByRole('button').nth(1).click();
  const days = frame.locator('.slide-root > *').nth(2);
  await days.dblclick();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' too');
  await button(page, 'Slide settings').click();
  await expect.poll(() => days.innerText()).toBe('Monday to Friday\nSaturday\nSunday too');

  await button(page, 'Add slide').click();
  page.once('dialog', (dialog) => dialog.accept());
  await button(page, 'Delete template Weekly <offer>').click();
  await expect(gallery.getByRole('button', { name: 'Weekly <offer>', exact: true })).toHaveCount(0);
});

test('brand colours change the built-in templates, for new slides only', async ({ page, context }) => {
  await page.goto('/');
  const gallery = page.getByRole('dialog', { name: 'Add a slide' });
  const root = page.frameLocator('main iframe.gjs-frame').locator('.slide-root');
  const background = () => root.evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect(root).toBeVisible();
  const before = await background();
  await button(page, 'Add slide').click();
  await button(page, 'Brand colours…').click();
  await button(page, 'Forest').click();
  await gallery.getByLabel(/^Main colour/).fill('#5b2a86');
  await gallery.getByLabel('Heading font').selectOption('Oswald');
  // The old picture stays until the new one is ready.
  await expect(gallery.getByRole('button', { name: 'Big headline' }).locator('iframe')).toHaveCount(1);
  await expect(gallery.getByRole('button', { name: 'Big headline' }).locator('iframe').last().contentFrame().locator('.slide-root')).toHaveCSS('background-color', 'rgb(91, 42, 134)');
  await gallery.screenshot({ path: 'test-results/brand.png' });
  await gallery.getByRole('button', { name: 'Big headline' }).click();
  await expect.poll(background).toBe('rgb(91, 42, 134)');
  await page.getByRole('navigation', { name: 'Slides' }).getByRole('listitem').first().getByRole('button').click();
  await expect.poll(background).toBe(before);

  // Kept with the presentation, and published like any other slide.
  await button(page, 'Publish').click();
  await expect(page.getByRole('status')).toHaveText('Published');
  const { manifest } = await (await context.request.get('/api/active')).json();
  expect(await (await context.request.get(`/revisions/${manifest.revisionId}/${manifest.slides.at(-1).path}`)).text()).toContain('#5b2a86');
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('Published');
  await button(page, 'Add slide').click();
  await button(page, 'Brand colours…').click();
  await expect(gallery.getByLabel(/^Main colour/)).toHaveValue('#5b2a86');
  await expect(gallery.getByLabel('Heading font')).toHaveValue('Oswald');
  await button(page, 'Original').click();
  await gallery.getByRole('button', { name: 'Big headline' }).click();
  await expect.poll(background).toBe('rgb(201, 40, 62)');
});

test('an earlier version can be put back on the TV, and old ones deleted', async ({ page, context }) => {
  await page.goto('/');
  const send = async (colour: string) => {
    await addBlank(page);
    await page.getByLabel(/^Colour/).fill(colour);
    // First in the order, so it is what the Player shows on starting.
    const up = button(page, 'Move up');
    while (await up.isEnabled()) await up.click();
    await setSeconds(page, 300);
    await button(page, 'Publish').click();
    await expect(page.getByRole('status')).toHaveText('Published');
  };
  await send('#00ff00');
  const player = await context.newPage();
  await send('#ff0000');
  await player.goto('/player/');
  await expect.poll(() => centreColour(player), { timeout: 15_000 }).toEqual([255, 0, 0]);

  await button(page, 'File').click();
  await button(page, 'Published versions…').click();
  const dialog = page.getByRole('dialog', { name: 'Published versions' });
  const versions = dialog.getByRole('listitem');
  await expect(versions.first()).toContainText('Current version');
  const total = await versions.count();
  await versions.nth(1).getByRole('button', { name: 'Show on TV' }).click();
  await expect(versions.nth(1)).toContainText('Current version');
  await expect(versions.first()).not.toContainText('Current version');

  page.once('dialog', (question) => question.accept());
  await versions.first().getByRole('button', { name: /^Delete/ }).click();
  await expect(versions).toHaveCount(total - 1);
  await button(page, 'Close').click();
  // The draft still has the newest slide.
  await expect(page.getByLabel(/^Colour/)).toHaveValue('#ff0000');
  await player.reload();
  await expect.poll(() => centreColour(player), { timeout: 15_000 }).toEqual([0, 255, 0]);
});

test('a slow download never looks like a frozen browser', async ({ page, context }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  // Every slide changes at most every second, so a new revision can take over between slides
  // quickly, whatever the earlier tests left in the draft.
  const slides = page.getByRole('button', { name: /^\d+\. / });
  await expect(slides.first()).toBeVisible();
  for (const slide of await slides.all()) {
    await slide.click();
    await setSeconds(page, 1);
  }
  await button(page, 'Publish').click();
  await expect(page.getByRole('status')).toHaveText('Published');
  const player = await context.newPage();
  // Only the kiosk's own window reports what it is showing.
  await player.goto('/player/?screen');
  const showing = player.locator('.showing iframe');
  await expect(showing).toHaveAttribute('src', /\/slides\/\d+\.html$/);
  // The report reaches the local service's health check, which the watchdog reads.
  const lastSeen = () => player.evaluate(() => fetch('/api/health').then((r) => r.json() as Promise<{ playerLastSeenMs: number | null }>).then((health) => health.playerLastSeenMs));
  await expect.poll(lastSeen, { timeout: 10_000 }).toBeGreaterThan(0);
  const old = (await showing.getAttribute('src'))!.match(/revisions\/([^/]+)/)![1]!;

  // Hold up one file of the next revision, as a slow disk or a big video would: loading waits
  // for every file, so one is enough, and the other connections stay free for reporting.
  let held = false;
  await context.route('**/revisions/**', async (route) => {
    if (route.request().url().includes(`/revisions/${old}/`) || held) return route.continue();
    held = true;
    await new Promise((resolve) => setTimeout(resolve, 18_000));
    return route.continue();
  });
  await addBlank(page);
  await button(page, 'Publish').click();
  await expect(page.getByRole('status')).toHaveText('Published');

  // The old slides keep playing, and keep being reported: without this, the watchdog would
  // restart a healthy browser in the middle of a download.
  await player.waitForTimeout(12_000);
  const seen = await lastSeen();
  expect(seen, 'the Player kept reporting during the download').not.toBeNull();
  expect(Date.now() - seen!).toBeLessThan(8_000);

  // Once the held-up files arrive, the new revision takes over.
  await expect(showing).not.toHaveAttribute('src', new RegExp(`/revisions/${old}/`), { timeout: 25_000 });
  await context.unroute('**/revisions/**');
});

test('a load that gets stuck is tried again', async ({ page, context }) => {
  await page.goto('/');
  await button(page, 'Publish').click();
  await expect(page.getByRole('status')).toHaveText('Published');
  const player = await context.newPage();
  await player.clock.install();
  // One file never arrives the first time.
  let asked = 0;
  await player.route('**/revisions/*/slides/001.html', (route) => (asked++ ? route.continue() : undefined));
  await player.goto('/player/');
  await expect.poll(() => asked).toBe(1);
  await player.clock.fastForward(50_000);
  await expect(player.locator('.slide')).toHaveCount(0);
  await player.clock.fastForward(11_000);
  // The Player only starts waiting for the next try once the first has failed, so one jump could come too early.
  await expect.poll(async () => {
    await player.clock.fastForward(4_000);
    return player.locator('.showing').count();
  }).toBe(1);
  expect(asked).toBeGreaterThan(1);
});

test('unsaved work is never lost quietly, and the status says what is published', async ({ page }) => {
  const status = page.getByRole('status');
  await page.goto('/');
  await button(page, 'Publish').click();
  await expect(status).toHaveText('Published');
  await page.reload();
  await expect(status).toHaveText('Published');

  const asked: string[] = [];
  page.on('dialog', (dialog) => {
    asked.push(dialog.type());
    void dialog.dismiss();
  });
  /** Tries to close the tab, which only works when nothing is unsaved. */
  const tryToLeave = () => page.evaluate(() => dispatchEvent(new Event('beforeunload', { cancelable: true })));
  expect(await tryToLeave()).toBe(true);
  await button(page, 'Add text').click();
  await expect(status).toHaveText('Unsaved changes');
  expect(await tryToLeave()).toBe(false);
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => asked).toEqual(['beforeunload']);

  // Another message doesn't make it forget.
  await button(page, 'File').click();
  await button(page, 'Export published').click();
  await expect(status).toHaveText('Exported the published version');
  expect(await tryToLeave()).toBe(false);
  await expect(status).toHaveText('Unsaved changes', { timeout: 8_000 });

  // While typing on the slide, which is a page of its own.
  const text = page.frameLocator('main iframe.gjs-frame').getByText('Double-click to edit').last();
  await text.dblclick();
  await page.keyboard.type('Fresh bread');
  await page.keyboard.press('Control+s');
  await expect(status).toHaveText('Saved, not published');
  expect(await tryToLeave()).toBe(true);
  await page.reload();
  await expect(status).toHaveText('Saved, not published');
  await expect(page.getByRole('region', { name: 'Layers' }).getByRole('button', { name: /Fresh bread/ })).toBeVisible();

  // The name is part of the draft.
  page.removeAllListeners('dialog');
  page.once('dialog', (dialog) => dialog.accept('  Winter offers '));
  await button(page, 'Sample presentation, rename').click();
  await expect(status).toHaveText('Unsaved changes');
  await button(page, 'Save').click();
  await expect(status).toHaveText('Saved, not published');
  await page.reload();
  await expect(button(page, 'Winter offers, rename')).toBeVisible();

  // Saving again without a change, after publishing, still matches what is published.
  await button(page, 'Publish').click();
  await expect(status).toHaveText('Published');
  await page.reload();
  await expect(status).toHaveText('Published');
  await page.getByLabel('Seconds on screen').press('Control+s');
  await expect(status).toHaveText('Published');

  // Showing an earlier version leaves the draft unpublished.
  await button(page, 'File').click();
  await button(page, 'Published versions…').click();
  const versions = page.getByRole('dialog', { name: 'Published versions' });
  await versions.getByRole('button', { name: 'Show on TV' }).first().click();
  await expect(versions.getByRole('listitem').nth(1)).toContainText('Current version');
  await button(page, 'Close').click();
  await expect(status).toHaveText('Saved, not published');
});
