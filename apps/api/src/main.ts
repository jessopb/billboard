import path from 'node:path';
import { buildApp } from './app.ts';
import { devSettings } from './devSettings.ts';
import { listen } from './listen.ts';

/** Development entry point. Vite serves Studio and the Player. */
const repository = path.resolve(import.meta.dirname, '../../..');
const { dataDir, port, server, setupKey } = devSettings(process.env, repository);

const app = await buildApp({
  dataDir,
  sampleDir: path.join(repository, 'fixtures/sample'),
  fontsDir: path.join(repository, 'packages/fonts/files'),
  server,
  setupKey,
});
await listen(app, port);
app.sync?.start();
console.log(`Local API: http://localhost:${port} (data in ${dataDir})`);
if (app.sync) console.log(`Following ${app.sync.host} as a kiosk. Open the Player at /player/?screen`);
