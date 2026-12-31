import { loadEnv, type ServerOptions } from 'vite';

// Reads the repository's .env; real environment variables win.
const env = loadEnv('', import.meta.dirname, 'BILLBOARD_');
const local = (port: number) => `http://127.0.0.1:${port}`;

export const ports = {
  studio: Number(env.BILLBOARD_STUDIO_PORT ?? 3000),
  player: Number(env.BILLBOARD_PLAYER_PORT ?? 3001),
  api: Number(env.BILLBOARD_API_PORT ?? 3002),
};

export function serverOptions(port: number, proxy: ServerOptions['proxy']) {
  return {
    host: '127.0.0.1',
    port,
    strictPort: true,
    // Extra hostnames, for reaching the apps through a reverse proxy.
    allowedHosts: (env.BILLBOARD_ALLOWED_HOSTS ?? '').split(',').map((host) => host.trim()).filter(Boolean),
    proxy,
  };
}

/** Not as plain text: Vite would then change the host, and the API would take Studio for another website. */
const api = { target: local(ports.api) };

/**
 * Only for `npm run dev`, which can be opened to other devices on the network. Studio has no login,
 * so this is off by default, and nothing else reads it.
 */
export const devServer = {
  host: env.BILLBOARD_DEV_HOST || '127.0.0.1',
  // Vite can serve any file in the repository. The first four are its own defaults.
  fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/data/**'] },
};

/** Studio manages everything, and also serves the Player at /player/. */
export const studioProxy = {
  '/api': api,
  '/assets': api,
  '/fonts': api,
  '/revisions': api,
  '/player': { target: local(ports.player), ws: true },
};

/** The Player's own port only reaches what playback needs: no drafts, uploads or publishing. */
export const playerProxy = {
  '^/api/active$': api,
  // What the Player says it is showing.
  '^/api/playback$': api,
  '^/revisions/[\\w-]+/(?:slides|assets|fonts)/[\\w-]+\\.\\w+$': api,
};
