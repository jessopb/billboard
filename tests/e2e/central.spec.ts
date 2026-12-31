import { expect, test, type Page } from '@playwright/test';

const CENTRAL = 'http://localhost:3112';
const KIOSK = 'http://localhost:3113';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('sign in, add a kiosk, publish to it, and survive being signed out', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto(CENTRAL);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(`${CENTRAL}/login`);
  await page.getByLabel('Username').fill('demo');
  await page.getByLabel('Password').fill('not the password');
  await button(page, 'Sign in').click();
  await expect(page.getByRole('alert')).toHaveText('That username and password do not match.');
  await page.getByLabel('Password').fill('demo password');
  await button(page, 'Sign in').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(`${CENTRAL}/manage`);

  const kiosk = await (await context.browser()!.newContext()).newPage();
  await kiosk.goto(`${KIOSK}/player/?screen`);
  const note = kiosk.locator('#pairing');
  await expect(note).toContainText('Add this screen at localhost:3112', { timeout: 15_000 });
  const code = await note.locator('b').textContent();
  // Nothing to play yet, so the code fills the screen, with what to do.
  await expect(note.getByText('Choose Screens and enter this code')).toBeVisible();
  const large = (await note.locator('b').boundingBox())!;
  const tv = kiosk.viewportSize()!;
  expect(large.width).toBeGreaterThan(tv.width / 2);
  expect(Math.abs(large.x + large.width / 2 - tv.width / 2)).toBeLessThan(2);

  // The tested build is not signed, so the server offers no kiosk software until told otherwise.
  await button(page, 'Screens').click();
  const screens = page.getByRole('dialog', { name: 'Screens' });
  await expect(screens).toContainText('You have no screens yet.');
  await button(page, 'Add a screen').click();
  await expect(screens.getByLabel('Code shown on the screen')).toBeVisible();
  await expect(screens.getByText('Set up a new kiosk computer')).toHaveCount(0);
  await page.route('**/api/devices', async (route) => {
    const response = await route.fetch();
    return route.fulfill({ response, json: { ...(await response.json()), installer: true } });
  });
  await button(page, 'Close').click();
  await button(page, 'Screens').click();
  await button(page, 'Add a screen').click();
  await screens.getByText('Set up a new kiosk computer').click();
  await expect(screens.getByLabel('Install command', { exact: true })).toHaveText(`curl -fsSL ${CENTRAL}/downloads/install.sh | sudo bash -s -- ${CENTRAL}`);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: CENTRAL });
  await button(page, 'Copy install command').click();
  await expect(button(page, 'Copy install command')).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`curl -fsSL ${CENTRAL}/downloads/install.sh | sudo bash -s -- ${CENTRAL}`);
  await screens.screenshot({ path: 'test-results/add-screen.png' });
  await page.unroute('**/api/devices');
  await screens.getByLabel('Code shown on the screen').fill(code!);
  await screens.getByRole('form', { name: 'Add with a code' }).getByLabel('Name').fill('Front window');
  await button(page, 'Add screen').click();
  await expect(screens.getByRole('listitem')).toContainText('Front window');
  await button(page, 'Close').click();

  await page.getByRole('region', { name: 'Layers' }).getByRole('button', { name: 'Welcome to the store' }).click();
  await page.getByLabel('Font size').fill('77');
  // Signing in adds to the top bar, which must still have room for the title and the status.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 1101, height: size.height });
  await expect(page.getByRole('status')).toHaveText('Unsaved changes');
  for (const part of ['.title', '.status']) expect((await page.locator(`header ${part}`).boundingBox())!.width, part).toBeGreaterThan(80);
  expect(await page.locator('header').evaluate((header) => header.scrollWidth - header.clientWidth)).toBe(0);
  await expect(button(page, 'Screens')).toBeVisible();
  await page.setViewportSize(size);
  await button(page, 'Publish').click();
  await expect(page.getByRole('status')).toHaveText(/^Published/);
  const headline = kiosk.frameLocator('.showing iframe').getByText('Welcome to the store');
  await expect(headline).toHaveCSS('font-size', '77px', { timeout: 20_000 });
  // Studio says so once the screen itself has reported it, also after a reload.
  await expect(page.getByRole('status')).toHaveText('Published. On your screen', { timeout: 25_000 });
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('Published. On your screen');
  await page.getByRole('region', { name: 'Layers' }).getByRole('button', { name: 'Welcome to the store' }).click();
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
  await button(page, 'Add a screen').click();
  await screens.getByText('Prepare a kiosk without a code').click();
  await screens.getByRole('form', { name: 'Prepare a kiosk' }).getByLabel('Name').fill('Counter');
  await button(page, 'Get setup key').click();
  await expect(screens.getByRole('group', { name: 'Setup key for Counter' })).toContainText(/BILLBOARD_SERVER=http:\/\/localhost:3112\s+BILLBOARD_SETUP_KEY=[\w-]{32}/);
  await button(page, 'Back to your screens').click();
  await screens.screenshot({ path: 'test-results/screens.png' });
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
  await expect(page.getByRole('status')).toHaveText('Saved, not published');
  await expect(page.getByLabel('Font size')).toHaveValue('88');

  await button(page, 'File').click();
  await button(page, 'Sign out demo').click();
  await expect(page.getByRole('heading', { name: 'Put your TV to work.' })).toBeVisible();
  await expect(page).toHaveURL(`${CENTRAL}/`);
  await page.goto(`${CENTRAL}/manage`);
  await expect(again).toContainText('Sign in to continue');
  await expect(page).toHaveURL(`${CENTRAL}/login`);
});

test('everyone lands on the front page, and signing in leads to the manage page', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  page.on('request', (request) => new URL(request.url()).origin === CENTRAL || problems.push(request.url()));
  await page.goto(CENTRAL);
  await expect(page.getByRole('link', { name: 'Email us' })).toHaveAttribute('href', 'mailto:sales@example.com?subject=Billboard');
  expect(await page.evaluate(async () => (await document.fonts.load('700 20px Montserrat')).length)).toBe(1);
  for (const image of await page.getByRole('img').all()) {
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  }
  for (const width of [320, 390, 861, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width} pixels wide`).toBeLessThanOrEqual(0);
  }
  expect(problems).toEqual([]);

  await signIn(page, 'demo', 'demo password');
  await expect(page).toHaveURL(`${CENTRAL}/manage`);
  // The front page is for everyone, and its button takes someone who is signed in straight on.
  await page.goto(CENTRAL);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(`${CENTRAL}/manage`);
  await expect(button(page, 'Publish')).toBeEnabled();
});

async function signIn(page: Page, username: string, password: string) {
  await page.goto(`${CENTRAL}/login`);
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await button(page, 'Sign in').click();
}

test('an administrator adds a customer, suspends and reinstates them, and resets their password', async ({ page, browser }) => {
  test.setTimeout(60_000);
  page.on('dialog', (dialog) => dialog.accept(dialog.type() === 'prompt' ? "Carl's Café" : undefined));
  await signIn(page, 'boss', 'boss password');
  await expect(page.getByRole('heading', { name: 'Customers' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button(page, 'Publish')).toHaveCount(0);

  await button(page, 'Add customer').click();
  const adding = page.getByRole('dialog', { name: 'Add customer' });
  await adding.getByLabel('Name of the business').fill('Carl');
  await adding.getByLabel('Username').fill('demo');
  await button(page, 'Add customer').last().click();
  await expect(adding.getByRole('alert')).toHaveText('"demo" already exists.');
  await adding.getByLabel('Username').fill('carl');
  await button(page, 'Add customer').last().click();
  const passwordIn = async (within: ReturnType<Page['getByRole']>) => /Password: (\S+)/.exec((await within.getByRole('group', { name: 'Login for carl' }).textContent())!)![1]!;
  const password = await passwordIn(adding);
  await button(page, 'Done').click();

  // The customer chooses a password, and then gets Studio.
  const carl = await (await browser.newContext()).newPage();
  await signIn(carl, 'carl', password);
  const choose = carl.getByRole('dialog', { name: 'Change password' });
  await carl.keyboard.press('Escape');
  await expect(choose).toBeVisible();
  await choose.getByLabel('Current password').fill(password);
  await choose.getByLabel('New password, at least').fill('my own password');
  await choose.getByLabel('New password again').fill('something else');
  await button(carl, 'Change password').click();
  await expect(choose.getByRole('alert')).toHaveText('The two new passwords are different.');
  await choose.getByLabel('New password again').fill('my own password');
  await button(carl, 'Change password').click();
  await expect(choose).toHaveCount(0);
  await expect(button(carl, 'Publish')).toBeEnabled();
  await expect(carl.getByText('Signed in as carl')).toBeVisible();
  await carl.screenshot({ path: 'test-results/who.png' });

  await page.getByRole('searchbox', { name: 'Search customers' }).fill('car');
  await expect(page.getByRole('row')).toHaveCount(2);
  await button(page, 'Carl').click();
  const panel = page.getByRole('dialog', { name: 'Customer' });
  await button(page, 'Rename…').click();
  await expect(panel.getByRole('heading', { name: "Carl's Café" })).toBeVisible();
  // A limit of nothing at all, which the customer runs into and can read about.
  const plan = panel.getByRole('form', { name: 'Plan' });
  await plan.getByLabel('Name of the plan').fill('Small');
  await plan.getByLabel('Renews on').fill('2020-01-31');
  await plan.getByLabel('Screens').fill('1');
  await plan.getByLabel('Storage in MB').fill('0');
  await button(page, 'Save plan').click();
  await expect(plan.getByRole('status')).toHaveText('Saved.');
  await page.screenshot({ path: 'test-results/customer.png' });
  await button(carl, 'Publish').click();
  const reason = carl.getByRole('status');
  await expect(reason).toContainText('not enough storage left');
  // All of it can be read.
  expect(await reason.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);
  await carl.screenshot({ path: 'test-results/refused.png' });
  await button(carl, 'File').click();
  await button(carl, 'Storage…').click();
  const storage = carl.getByRole('dialog', { name: 'Storage' });
  await expect(storage).toContainText('Your plan: Small');
  await expect(storage).toContainText('of 0 MB used');
  carl.on('dialog', (dialog) => dialog.accept());
  await button(carl, 'Delete unused files').click();
  await expect(storage.getByRole('status')).toContainText('nothing to delete');
  await carl.screenshot({ path: 'test-results/storage.png' });
  await button(carl, 'Published versions…').last().click();
  await expect(carl.getByRole('dialog', { name: 'Published versions' })).toBeVisible();
  await button(carl, 'Close').click();
  await plan.getByLabel('Storage in MB').fill('');
  await button(page, 'Save plan').click();
  await expect(plan.getByRole('status')).toHaveText('Saved.');
  await button(carl, 'Publish').click();
  await expect(carl.getByRole('status')).toHaveText('Published. No screens yet');
  await button(page, 'Suspend').click();
  await expect(panel).toContainText('Suspended');
  await button(carl, 'Save').click();
  const again = carl.getByRole('dialog', { name: 'Sign in' });
  await again.getByLabel('Username').fill('carl');
  await again.getByLabel('Password').fill('my own password');
  await button(carl, 'Sign in').click();
  await expect(again.getByRole('alert')).toContainText('not active');

  await button(page, 'Reinstate').click();
  await expect(panel).toContainText('Active');
  await button(carl, 'Sign in').click();
  await expect(again).toHaveCount(0);
  await button(page, 'Reset password').click();
  await expect(panel).toContainText('Still has to choose a password');
  expect(await passwordIn(panel)).not.toBe(password);
  await button(page, 'Close').click();
  await page.getByRole('searchbox', { name: 'Search customers' }).fill('');
  await expect(page.getByRole('row')).toHaveCount(3);
  await page.screenshot({ path: 'test-results/customers.png' });
  await page.getByLabel('Status').selectOption('due');
  await expect(page.getByRole('row')).toHaveCount(2);
  await expect(page.getByRole('row').last()).toContainText('overdue');
  await page.getByLabel('Status').selectOption('cancelled');
  await expect(page.getByText('No customer matches.')).toBeVisible();
  await button(page, 'Sign out boss').click();
  await expect(page).toHaveURL(`${CENTRAL}/`);
});
