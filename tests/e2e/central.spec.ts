import { expect, test, type Page } from '@playwright/test';

const CENTRAL = 'http://localhost:3112';
const KIOSK = 'http://localhost:3113';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('sign in, add a kiosk, publish to it, and survive being signed out', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto(CENTRAL);
  await page.getByLabel('Username').fill('demo');
  await page.getByLabel('Password').fill('not the password');
  await button(page, 'Sign in').click();
  await expect(page.getByRole('alert')).toHaveText('That username and password do not match.');
  await page.getByLabel('Password').fill('demo password');
  await button(page, 'Sign in').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const kiosk = await (await context.browser()!.newContext()).newPage();
  await kiosk.goto(`${KIOSK}/player/?screen`);
  const note = kiosk.locator('#pairing');
  await expect(note).toContainText('Add this screen at localhost:3112', { timeout: 15_000 });
  const code = await note.locator('b').textContent();

  await button(page, 'Screens').click();
  const screens = page.getByRole('dialog', { name: 'Screens' });
  await screens.getByLabel('Code shown on the screen').fill(code!);
  await screens.getByRole('form', { name: 'Add with a code' }).getByLabel('Name').fill('Front window');
  await button(page, 'Add screen').click();
  await expect(screens.getByRole('listitem')).toContainText('Front window');
  await button(page, 'Close').click();

  await page.getByRole('region', { name: 'Layers' }).getByRole('button', { name: 'Welcome to the store' }).click();
  await page.getByLabel('Font size').fill('77');
  await button(page, 'Publish').click();
  await expect(page.getByRole('status')).toHaveText('Published');
  const headline = kiosk.frameLocator('.showing iframe').getByText('Welcome to the store');
  await expect(headline).toHaveCSS('font-size', '77px', { timeout: 20_000 });
  await expect(note).toBeEmpty();
  // Pictures and fonts load inside locked-down slides, where the browser sends no login.
  const loaded = (image: HTMLImageElement) => image.naturalWidth > 0;
  await expect.poll(() => page.frameLocator('nav iframe').locator('img').evaluate(loaded)).toBe(true);
  await button(page, 'Preview').click();
  await expect.poll(() => page.frameLocator('dialog iframe').locator('img').evaluate(loaded)).toBe(true);
  await button(page, 'Close').click();
  const own = await context.newPage();
  await own.goto(`${CENTRAL}/player/`);
  await expect.poll(() => own.frameLocator('.showing iframe').locator('img').evaluate(loaded)).toBe(true);
  expect(await own.frameLocator('.showing iframe').locator('body').evaluate(async (body) => (await body.ownerDocument.fonts.load('40px Arimo')).length)).toBeGreaterThan(0);
  await own.close();

  await button(page, 'Screens').click();
  await expect(screens.getByRole('listitem')).toContainText('Online, up to date', { timeout: 25_000 });
  // The Player starts again and can't load a slide, so the account hears about it until it works.
  await kiosk.route('**/slides/*.html', (route) => route.abort());
  await kiosk.reload();
  await expect(screens.getByRole('listitem')).toContainText('Could not show it', { timeout: 25_000 });
  await kiosk.unroute('**/slides/*.html');
  await expect(screens.getByRole('listitem')).toContainText('Online, up to date', { timeout: 25_000 });
  await screens.getByRole('form', { name: 'Prepare a kiosk' }).getByLabel('Name').fill('Counter');
  await button(page, 'Get setup key').click();
  await expect(screens.getByRole('group', { name: 'Setup key for Counter' })).toContainText(/BILLBOARD_SERVER=http:\/\/localhost:3112\s+BILLBOARD_SETUP_KEY=[\w-]{32}/);
  await expect(screens.getByRole('listitem').filter({ hasText: 'Counter' })).toContainText('Waiting for its first start');
  await button(page, 'Close').click();

  // The session ends while there is unsaved work.
  await page.getByLabel('Font size').fill('88');
  await context.clearCookies();
  await button(page, 'Save').click();
  const again = page.getByRole('dialog', { name: 'Sign in' });
  await expect(again).toContainText('your unsaved changes are still here');
  await page.keyboard.press('Escape');
  await expect(again).toBeVisible();
  await page.getByLabel('Username').fill('demo');
  await page.getByLabel('Password').fill('demo password');
  await button(page, 'Sign in').click();
  await expect(again).toHaveCount(0);
  await button(page, 'Save').click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await expect(page.getByLabel('Font size')).toHaveValue('88');

  await button(page, 'File').click();
  await button(page, 'Sign out demo').click();
  await expect(again).toContainText('Sign in to edit');
});

test('an administrator gets the administration page instead of Studio, and can sign out', async ({ page }) => {
  await page.goto(CENTRAL);
  await page.getByLabel('Username').fill('boss');
  await page.getByLabel('Password').fill('boss password');
  await button(page, 'Sign in').click();
  await expect(page.getByRole('heading', { name: 'Service administration' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button(page, 'Publish')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/admin.png' });
  await button(page, 'Sign out').click();
  await expect(page.getByRole('dialog', { name: 'Sign in' })).toBeVisible();
});
