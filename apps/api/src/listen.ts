import type { buildApp } from './app.ts';

/** Listens on this machine only, and finishes open requests when asked to stop. */
export async function listen(app: Awaited<ReturnType<typeof buildApp>>, port: number): Promise<void> {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void app.close().then(() => process.exit(0)));
  }
  await app.listen({ host: '127.0.0.1', port });
}
