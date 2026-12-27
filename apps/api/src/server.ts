import path from 'node:path';
import { buildApp } from './app.ts';
import { listen } from './listen.ts';

/** Production entry point: Studio, Player and API on one port. Runs from the built `dist/` folder. */
const here = import.meta.dirname;
const dataDir = process.env.BILLBOARD_DATA_DIR;
if (!dataDir) throw new Error('Set BILLBOARD_DATA_DIR to the folder that holds the presentations.');
const port = Number(process.env.BILLBOARD_PORT ?? 3000);

const app = await buildApp({
  dataDir,
  sampleDir: path.join(here, 'sample'),
  fontsDir: path.join(here, 'fonts'),
  server: process.env.BILLBOARD_SERVER || undefined,
  setupKey: process.env.BILLBOARD_SETUP_KEY || undefined,
  web: {
    studioDir: path.join(here, 'studio'),
    playerDir: path.join(here, 'player'),
    allowedHosts: (process.env.BILLBOARD_ALLOWED_HOSTS ?? '').split(',').map((host) => host.trim()).filter(Boolean),
  },
});
await listen(app, port);
app.sync?.start();
console.log(`Billboard is running at http://localhost:${port} (data in ${dataDir})`);
