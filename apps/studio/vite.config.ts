import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Reads the repository's .env; real environment variables win.
const env = loadEnv('', path.resolve(import.meta.dirname, '../..'), 'BILLBOARD_');
const api = `http://127.0.0.1:${env.BILLBOARD_API_PORT ?? 3002}`;

const server = {
  port: Number(env.BILLBOARD_STUDIO_PORT ?? 3000),
  strictPort: true,
  // Extra hostnames, for reaching Studio through a reverse proxy.
  allowedHosts: (env.BILLBOARD_ALLOWED_HOSTS ?? '').split(',').map((host) => host.trim()).filter(Boolean),
  proxy: { '/api': api, '/assets': api },
};

export default defineConfig({
  plugins: [react()],
  server,
  preview: server,
  // Slide assets own /assets, so Studio's own files go elsewhere.
  build: { assetsDir: 'static' },
});
