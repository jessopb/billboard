import path from 'node:path';
import { defineConfig } from '@playwright/test';

// Separate ports and data, so tests never touch a running dev server or its project.
const env = {
  BILLBOARD_DATA_DIR: path.resolve('test-results/data', String(Date.now())),
  BILLBOARD_API_PORT: '3112',
  BILLBOARD_STUDIO_PORT: '3110',
  BILLBOARD_PLAYER_PORT: '3111',
};

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  workers: 3,
  timeout: 20_000,
  use: { baseURL: 'http://localhost:3110', screenshot: 'only-on-failure' },
  webServer: [
    { command: 'npm run dev:api', url: 'http://127.0.0.1:3112/api/project', env },
    // The built apps: closer to a real install, and they can run beside `npm run dev`.
    { command: 'npm run build -w @billboard/studio && npm run preview -w @billboard/studio', url: 'http://localhost:3110', env },
    { command: 'npm run build -w @billboard/player && npm run preview -w @billboard/player', url: 'http://localhost:3111/player/', env },
  ],
});
