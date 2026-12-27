import path from 'node:path';
import { buildApp } from './app.ts';
import { listen } from './listen.ts';

/** Development entry point. Vite serves Studio and the Player. */
const repository = path.resolve(import.meta.dirname, '../../..');
const dataDir = process.env.BILLBOARD_DATA_DIR ?? path.join(repository, 'data/dev');
const port = Number(process.env.BILLBOARD_API_PORT ?? 3002);

const app = await buildApp({
  dataDir,
  sampleDir: path.join(repository, 'fixtures/sample'),
  fontsDir: path.join(repository, 'packages/fonts/files'),
});
await listen(app, port);
console.log(`Local API: http://localhost:${port} (data in ${dataDir})`);
