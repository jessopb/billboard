import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

const sample = readFileSync('fixtures/sample/project.json', 'utf8');
const FRAME = 'main iframe.gjs-frame';
const slide = (page: Page) => page.frameLocator(FRAME);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** Adds an empty slide through the gallery. */
const addBlank = async (page: Page) => {
  await button(page, 'Add slide').click();
  await button(page, 'Blank').click();
};

/** Position and size in slide pixels. */
const box = (page: Page, selector: string) =>
  slide(page).locator(selector).evaluate((el: HTMLElement) => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight]);
const layers = (page: Page) => page.getByRole('region', { name: 'Layers' }).getByRole('button').allTextContents();

async function open(page: Page) {
  // A fixed project, so these tests can run in parallel. Tests that save live in publish.spec.ts.
  await page.route('**/api/project', (route) => route.fulfill({ contentType: 'application/json', body: sample }));
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Layers' }).getByRole('button')).toHaveCount(4);
}

async function scaleOf(page: Page) {
  return (await page.locator(FRAME).boundingBox())!.width / 1920;
}

async function drag(page: Page, x: number, y: number, dx: number, dy: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}

async function grab(page: Page, selector: string, dx: number, dy: number) {
  const scale = await scaleOf(page);
  const from = (await slide(page).locator(selector).boundingBox())!;
  await drag(page, from.x + from.width / 2, from.y + from.height / 2, dx * scale, dy * scale);
}

async function resize(page: Page, handle: string, dx: number, dy: number) {
  const scale = await scaleOf(page);
  const from = (await page.locator(`.gjs-resizer-h-${handle}`).boundingBox())!;
  await drag(page, from.x + from.width / 2, from.y + from.height / 2, dx * scale, dy * scale);
}

async function exportedHtml(page: Page) {
  await button(page, 'Preview').click();
  const html = await page.getByRole('dialog', { name: 'Preview' }).getByTitle('Slide').getAttribute('srcdoc');
  await button(page, 'Close').click();
  return html!;
}

for (const viewport of [{ width: 1100, height: 700 }, { width: 1800, height: 700 }]) {
  test(`the whole 1920×1080 slide fits a ${viewport.width}×${viewport.height} window`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await open(page);
    const [area, frame] = [(await page.locator('main').boundingBox())!, (await page.locator(FRAME).boundingBox())!];
    expect(frame.width / frame.height).toBeCloseTo(16 / 9, 1);
    expect(frame.x).toBeGreaterThanOrEqual(area.x);
    expect(frame.y).toBeGreaterThanOrEqual(area.y);
    expect(frame.x + frame.width).toBeLessThanOrEqual(area.x + area.width);
    expect(frame.y + frame.height).toBeLessThanOrEqual(area.y + area.height);
    expect(await slide(page).locator('.slide-root').evaluate((el: HTMLElement) => [el.offsetWidth, el.offsetHeight])).toEqual([1920, 1080]);
  });
}

for (const [width, share] of [[390, 0.85], [600, 0.85], [950, 0.6]] as const) {
  test(`the slide stays usable in a window ${width} pixels wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await open(page);
    const [frame, main] = [(await page.locator(FRAME).boundingBox())!, (await page.locator('main').boundingBox())!];
    expect(main.width).toBe(width);
    expect(frame.width).toBeGreaterThan(width * share);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await grab(page, '#subhead', 100, 100);
    await expect.poll(async () => (await box(page, '#subhead'))[0]).toBeGreaterThan(200);
  });
}

test('elements drag and resize freely without moving anything else', async ({ page }) => {
  await open(page);
  await grab(page, '#headline', 100, -150);
  await expect.poll(() => box(page, '#headline')).toEqual([240, 150, 820, 312]);
  // One click right after a drag must select the next element.
  await slide(page).locator('#photo').click();
  await expect(page.getByRole('region', { name: 'Selected element' }).getByRole('heading', { level: 2 })).toHaveText('Image');
  await resize(page, 'br', -100, -100);
  await expect.poll(() => box(page, '#photo')).toEqual([1060, 190, 600, 600]);
  await resize(page, 'cl', -100, 0);
  await expect.poll(() => box(page, '#photo')).toEqual([960, 190, 700, 600]);
  // Dragging the image over the text must not push the text.
  await grab(page, '#photo', -500, 80);
  // Here one screen pixel covers about two slide pixels, so a free drag is only accurate to 1px.
  await expect.poll(async () => Math.abs((await box(page, '#photo'))[1]! - 270)).toBeLessThanOrEqual(1);
  expect((await box(page, '#photo')).slice(2)).toEqual([700, 600]);
  expect(await box(page, '#headline')).toEqual([240, 150, 820, 312]);
  expect(await box(page, '#subhead')).toEqual([140, 660, 780, 67]);
});

test('dragging snaps exactly to the slide centre while zoomed out', async ({ page }) => {
  await open(page);
  expect(await scaleOf(page)).toBeLessThan(0.6);
  await grab(page, '#photo', -445, 5);
  await expect.poll(() => box(page, '#photo')).toEqual([610, 190, 700, 700]);
});

test('layers reorder, and undo restores them', async ({ page }) => {
  await open(page);
  const original = ['Open daily, 9 to 6', 'Welcome to the store', 'Image', 'Shape'];
  expect(await layers(page)).toEqual(original);
  await button(page, 'Image').click();
  await button(page, 'Forward').click();
  await expect.poll(() => layers(page)).toEqual(['Open daily, 9 to 6', 'Image', 'Welcome to the store', 'Shape']);
  await button(page, 'To front').click();
  await expect.poll(() => layers(page)).toEqual(['Image', 'Open daily, 9 to 6', 'Welcome to the store', 'Shape']);
  await button(page, 'Backward').click();
  await expect.poll(() => layers(page)).toEqual(['Open daily, 9 to 6', 'Image', 'Welcome to the store', 'Shape']);
  await button(page, 'To back').click();
  await expect.poll(() => layers(page)).toEqual(['Open daily, 9 to 6', 'Welcome to the store', 'Shape', 'Image']);
  for (let i = 0; i < 4; i++) await button(page, 'Undo').click();
  await expect.poll(() => layers(page)).toEqual(original);
});

test('layers can be dragged into a new order, undone in one step', async ({ page }) => {
  await open(page);
  const original = await layers(page);
  const layer = (name: string) => button(page, name);
  await layer('Shape').dragTo(layer('Open daily, 9 to 6'), { targetPosition: { x: 40, y: 3 } });
  await expect.poll(() => layers(page)).toEqual(['Shape', 'Open daily, 9 to 6', 'Welcome to the store', 'Image']);
  // It now covers everything on the slide too.
  expect(await slide(page).locator('.slide-root').evaluate((root) => root.lastElementChild!.id)).toBe('backdrop');
  await layer('Open daily, 9 to 6').dragTo(layer('Image'), { targetPosition: { x: 40, y: 28 } });
  await expect.poll(() => layers(page)).toEqual(['Shape', 'Welcome to the store', 'Image', 'Open daily, 9 to 6']);
  await button(page, 'Undo').click();
  await button(page, 'Undo').click();
  await expect.poll(() => layers(page)).toEqual(original);
});

test('changes show while typing, and undo as one step', async ({ page }) => {
  await open(page);
  await button(page, 'Welcome to the store').click();
  const headline = slide(page).locator('#headline');
  const fontSize = () => headline.evaluate((el) => getComputedStyle(el).fontSize);
  const size = page.getByLabel('Font size');
  await expect(size).toHaveValue('130');
  await size.selectText();
  await size.pressSequentially('96', { delay: 60 });
  // No Enter, and the field keeps focus and its text.
  await expect.poll(fontSize).toBe('96px');
  await expect(size).toBeFocused();
  await expect(size).toHaveValue('96');
  await page.getByRole('combobox', { name: /^Font/ }).selectOption('Lobster');
  await expect.poll(() => headline.evaluate((el) => getComputedStyle(el).fontFamily)).toContain('Lobster');
  await button(page, 'Undo').click();
  await expect.poll(() => headline.evaluate((el) => getComputedStyle(el).fontFamily)).toContain('Arimo');
  expect(await fontSize()).toBe('96px');
  await button(page, 'Undo').click();
  await expect.poll(fontSize).toBe('130px');
  await expect(size).toHaveValue('130');
  await button(page, 'Redo').click();
  await expect.poll(fontSize).toBe('96px');

  // An unusable value is ignored, and goes back on leaving the field.
  await size.fill('');
  await size.blur();
  await expect(size).toHaveValue('96');
  // Typing on the slide shows in the layer list before clicking away.
  await headline.dblclick();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Sale');
  await expect.poll(() => layers(page)).toContain('Sale');
});

test('added elements can be placed by number, nudged and deleted', async ({ page }) => {
  await open(page);
  await button(page, 'Add shape').click();
  const x = page.getByLabel('X', { exact: true });
  await expect(x).toHaveValue('660');
  // Backspace in a field must edit the number, not delete the element.
  await x.press('End');
  await x.press('Backspace');
  await x.fill('300');
  await x.press('Enter');
  await expect(page.getByRole('region', { name: 'Layers' }).getByRole('button')).toHaveCount(5);
  await x.blur();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(x).toHaveValue('311');
  await page.keyboard.press('Delete');
  await expect(page.getByRole('region', { name: 'Layers' }).getByRole('button')).toHaveCount(4);
});

test('exported HTML matches the editor pixel for pixel, outside GrapesJS', async ({ page, browser }, info) => {
  // This window size makes the editor show the slide at exactly 100%.
  await page.setViewportSize({ width: 1920 + 80 + 200 + 280, height: 1080 + 80 + 56 });
  await open(page);
  expect(await scaleOf(page)).toBeCloseTo(1, 5);

  await grab(page, '#photo', -300, 40);
  await button(page, 'Backward').click();
  await button(page, 'Forward').click();
  await button(page, 'Add text').click();
  const added = page.getByLabel('Y', { exact: true });
  await added.fill('900');
  await added.press('Enter');
  await button(page, 'Add shape').click();
  await resize(page, 'br', 77, -133);
  const html = await exportedHtml(page);
  expect(html).not.toMatch(/gjs|<script/i);

  // Hide the editor's selection tools and leave only the slide.
  await page.addStyleTag({ content: '.gjs-tools, .gjs-resizer-c, .gjs-cv-canvas__spots { visibility: hidden !important; }' });
  await slide(page).locator('body').evaluate((body) => {
    body.querySelectorAll('.gjs-selected, .gjs-hovered').forEach((el) => el.classList.remove('gjs-selected', 'gjs-hovered'));
  });
  await page.mouse.move(2, 2);
  const frame = (await page.locator(FRAME).boundingBox())!;
  const inEditor = await page.screenshot({ clip: { x: Math.round(frame.x), y: Math.round(frame.y), width: 1920, height: 1080 } });

  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1920, height: 1080 } });
  const plain = await context.newPage();
  await plain.route('**/exported.html', (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await plain.goto('http://localhost:3110/exported.html');
  const outside = await plain.screenshot();
  await context.close();

  const [a, b] = [PNG.sync.read(inEditor), PNG.sync.read(outside)];
  const diff = new PNG({ width: 1920, height: 1080 });
  const changed = pixelmatch(a.data, b.data, diff.data, 1920, 1080, { threshold: 0, includeAA: true });
  // Kept in test-results/ so the comparison can be checked by eye.
  writeFileSync(info.outputPath('editor.png'), inEditor);
  writeFileSync(info.outputPath('exported.png'), outside);
  writeFileSync(info.outputPath('diff.png'), PNG.sync.write(diff));
  expect(changed).toBe(0);
});

test('the right panel follows the selection, and thumbnails follow the slide', async ({ page }) => {
  await open(page);
  const settings = page.getByRole('region', { name: 'Slide settings' });
  const element = page.getByRole('region', { name: 'Selected element' });
  const heading = page.getByRole('region', { name: 'Layers' }).getByRole('button', { name: 'Welcome to the store' });
  const handle = page.locator('.gjs-resizer-h-br');
  await expect(settings).toBeVisible();

  await heading.click();
  await expect(element).toBeVisible();
  await expect(settings).toHaveCount(0);
  // Using our own controls must not hide the resize handles.
  await button(page, 'File').click();
  await page.keyboard.press('Escape');
  await button(page, 'Bold').click();
  await expect(button(page, 'Bold')).toHaveAttribute('aria-pressed', 'false');
  await expect(handle).toBeVisible();
  const thumbnail = page.getByRole('navigation', { name: 'Slides' }).locator('iframe');
  await expect(thumbnail).toHaveCount(1);
  await expect(thumbnail).toHaveAttribute('srcdoc', /font-weight:\s*400/);

  await button(page, 'Slide settings').click();
  await expect(settings).toBeVisible();
  await expect(handle).toBeHidden();

  await heading.click();
  await expect(element).toBeVisible();
  const area = (await page.locator('main').boundingBox())!;
  await page.mouse.click(area.x + 5, area.y + 5);
  await expect(settings).toBeVisible();

  await slide(page).locator('#photo').click();
  await expect(element).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toBeVisible();
});

test('elements can be duplicated, and copied to another slide', async ({ page }) => {
  await open(page);
  const count = () => page.getByRole('region', { name: 'Layers' }).getByRole('button').count();
  const position = async () => [await page.getByLabel('X', { exact: true }).inputValue(), await page.getByLabel('Y', { exact: true }).inputValue()];
  await button(page, 'Welcome to the store').click();
  await button(page, 'Duplicate').click();
  await expect.poll(count).toBe(5);
  await expect.poll(position).toEqual(['180', '340']);
  await expect(page.getByLabel('Font size')).toHaveValue('130');
  // The copy is separate from the original.
  await page.getByLabel('Font size').fill('50');
  await expect.poll(() => slide(page).locator('#headline').evaluate((el) => getComputedStyle(el).fontSize)).toBe('130px');
  await button(page, 'Undo').click();
  await button(page, 'Undo').click();
  await expect.poll(count).toBe(4);

  await slide(page).locator('#headline').click();
  await page.keyboard.press('Control+C');
  await page.keyboard.press('Control+V');
  await expect.poll(count).toBe(5);
  await expect.poll(position).toEqual(['180', '340']);
  await page.keyboard.press('Control+D');
  await expect.poll(count).toBe(6);
  await addBlank(page);
  await expect.poll(count).toBe(0);
  await page.keyboard.press('Control+V');
  await expect.poll(count).toBe(1);
  // On another slide it keeps its place.
  await expect.poll(position).toEqual(['140', '300']);
  await expect.poll(() => layers(page)).toEqual(['Welcome to the store']);
});
