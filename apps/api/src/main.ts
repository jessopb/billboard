import path from 'node:path';
import { buildApp } from './app.ts';

const dataDir = process.env.BILLBOARD_DATA_DIR ?? path.resolve(import.meta.dirname, '../../../data/dev');
const port = Number(process.env.BILLBOARD_API_PORT ?? 3002);

const app = await buildApp(dataDir);
await app.listen({ host: '127.0.0.1', port });
console.log(`Local API: http://localhost:${port} (data in ${dataDir})`);
