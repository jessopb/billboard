import { loadEnv, type ServerOptions } from 'vite';

// Reads the repository's .env; real environment variables win.
const env = loadEnv('', import.meta.dirname, 'BILLBOARD_');
const local = (port: number) => `http://127.0.0.1:${port}`;

export const ports = {
  studio: Number(env.BILLBOARD_STUDIO_PORT ?? 3000),
  player: Number(env.BILLBOARD_PLAYER_PORT ?? 3001),
  api: Number(env.BILLBOARD_API_PORT ?? 3002),
};

export function serverOptions(port: number, proxy: ServerOptions['proxy'] = {}) {
  const api = local(ports.api);
  return {
    host: '127.0.0.1',
    port,
    strictPort: true,
    // Extra hostnames, for reaching the apps through a reverse proxy.
    allowedHosts: (env.BILLBOARD_ALLOWED_HOSTS ?? '').split(',').map((host) => host.trim()).filter(Boolean),
    proxy: { '/api': api, '/assets': api, '/revisions': api, ...proxy },
  };
}

export const playerProxy = { '/player': { target: local(ports.player), ws: true } };
