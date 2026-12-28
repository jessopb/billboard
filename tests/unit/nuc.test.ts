import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';

const read = (name: string) => readFile(`deploy/kiosk/${name}`, 'utf8');

test("a kiosk's setup key is for root and the service only, never for the screen's user or Chrome", async () => {
  const install = await read('install.sh');
  expect(install).toMatch(/install -m 600 "\$here\/billboard\.env"/);
  expect(install).toMatch(/chmod 600 \$settings/);
  expect(await read('billboard-kiosk.service')).toMatch(/^UnsetEnvironment=BILLBOARD_SETUP_KEY$/m);
  expect(await read('billboard.service')).not.toMatch(/UnsetEnvironment/);
});

test('the kiosk opens the Player as the screen, so what it shows is reported', async () => {
  expect(await read('kiosk.sh')).toContain('"$url/player/?screen"');
});
