import path from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * Tests the production build in dist/, with Studio, Player and API on one port, as on a store
 * device. Separate ports and data keep them away from a running `npm run dev`.
 */
const dataDir = path.resolve('test-results/data', String(Date.now()));

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  workers: 3,
  timeout: 20_000,
  use: { baseURL: 'http://localhost:3110', screenshot: 'only-on-failure' },
  webServer: [
    { command: 'node dist/server.js', url: 'http://localhost:3110/api/health', env: { BILLBOARD_DATA_DIR: dataDir, BILLBOARD_PORT: '3110' } },
    // A central service with a customer and an administrator, and a kiosk that follows it.
    {
      command: 'echo "demo password" | node dist/central.js add demo && echo "boss password" | node dist/central.js add-admin boss && exec node dist/central.js',
      url: 'http://localhost:3112/api/health',
      env: { BILLBOARD_DATA_DIR: `${dataDir}-central`, BILLBOARD_PORT: '3112', BILLBOARD_CONTACT_EMAIL: 'sales@example.com' },
    },
    {
      command: 'node dist/server.js',
      url: 'http://localhost:3113/api/health',
      env: { BILLBOARD_DATA_DIR: `${dataDir}-kiosk`, BILLBOARD_PORT: '3113', BILLBOARD_SERVER: 'http://localhost:3112' },
    },
    // The development setup's separate Player port, to check what it can reach.
    {
      command: 'npm run preview -w @billboard/player -- --outDir ../../dist/player',
      url: 'http://localhost:3111/player/',
      env: { BILLBOARD_API_PORT: '3110', BILLBOARD_PLAYER_PORT: '3111' },
    },
  ],
});
