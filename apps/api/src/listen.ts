import type { FastifyInstance } from 'fastify';

/** Listens on this machine only unless told otherwise, which only the central service may do, and finishes open requests when asked to stop. */
export async function listen(app: FastifyInstance, port: number, host = '127.0.0.1'): Promise<void> {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void app.close().then(() => process.exit(0)));
  }
  await app.listen({ host, port });
}
