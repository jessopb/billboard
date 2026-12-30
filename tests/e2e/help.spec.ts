import { expect, test } from '@playwright/test';

test('Help opens the deployment guide without navigating away from Studio', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Help', exact: true }).click();
  const opened = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'Deploy with d.ry' }).click();
  const guide = await opened;
  await expect(guide.getByRole('heading', { name: 'Deploy with d.ry' })).toBeInViewport();
  await guide.getByRole('navigation').getByText('Connect a kiosk').click();
  await expect(guide.getByRole('heading', { name: 'Connect a kiosk' })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeVisible();
});
