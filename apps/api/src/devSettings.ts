import path from 'node:path';

/** Settings of the development API. Empty values count as not set, as in a copied `.env`. */
export function devSettings(env: NodeJS.ProcessEnv, repository: string) {
  const server = env.BILLBOARD_SERVER || undefined;
  return {
    port: Number(env.BILLBOARD_API_PORT || 3002),
    server,
    setupKey: env.BILLBOARD_SETUP_KEY || undefined,
    // Following a server replaces what is playing, so it stays away from the usual project.
    dataDir: env.BILLBOARD_DATA_DIR || path.join(repository, server ? 'data/dev-kiosk' : 'data/dev'),
  };
}
