import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { PNG } from 'pngjs';

// These share the server's one project, so they must not overlap.
test.describe.configure({ mode: 'serial' });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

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
  await expect(page.getByRole('status')).toHaveText('Saved');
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
  await button(page, 'Add slide').click();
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
  const showing = player.locator('iframe.showing');
  const slide = (number: string) => expect(showing).toHaveAttribute('src', new RegExp(`/slides/${number}\\.html$`));
  await slide('001');
  await expect(player.frameLocator('iframe.showing').getByText('Welcome to the store')).toBeVisible();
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

  // Deleting a slide opens its neighbour.
  page.on('dialog', (dialog) => dialog.accept());
  await button(page, 'Delete slide').click();
  await expect(layers).toHaveCount(4);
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
  await button(page, 'Export published').click();
  const file = await (await downloading).path();
  expect(Object.keys(unzipSync(readFileSync(file)))).toContain('project.json');

  await button(page, 'Add slide').click();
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
