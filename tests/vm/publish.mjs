// Use the real Studio with a disposable account. Only Chrome inside the VM reports playback.
import { chromium, expect } from '@playwright/test';

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:18321/login');
  await page.getByLabel('Username').fill('vmtest');
  await page.getByLabel('Password').fill(process.env.VM_PASSWORD);
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  await click('Sign in');
  await click('Screens');
  const screens = page.getByRole('dialog', { name: 'Screens' });
  await click('Add a screen');
  await expect(screens.getByText('Set up a new kiosk computer')).toBeVisible();
  await screens.getByLabel('Code shown on the screen').fill(process.env.VM_CODE);
  await screens.getByRole('form', { name: 'Add with a code' }).getByLabel('Name').fill('VM kiosk');
  await click('Add screen');
  await expect(screens.getByRole('listitem')).toContainText('VM kiosk');
  await click('Close');
  await click('Publish');
  await expect(page.getByRole('status')).toHaveText(/^Published/, { timeout: 30000 });
  await click('Screens');
  await expect(screens.getByRole('listitem')).toContainText('Online, up to date', { timeout: 60000 });
  console.log('Studio confirmed playback of the published presentation.');
} finally {
  await browser.close();
}
