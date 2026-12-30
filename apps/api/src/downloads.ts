import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { RateLimit, visitorOf } from './accounts.ts';
import { sendStored } from './app.ts';

const SUMS = 'billboard-linux-x64.sha256';

/**
 * Offers the kiosk software, as `scripts/downloads.mjs` packed and signed it. Anyone may download
 * it, as a new kiosk has no login and there is nothing private in it. Returns whether there is any.
 */
export async function addDownloadRoutes(app: FastifyInstance, folder: string): Promise<boolean> {
  const sums = await readFile(path.join(folder, SUMS), 'utf8').catch(() => '');
  const archive = /^[0-9a-f]{64} {2}(billboard-[\w.-]+\.tar\.gz)\n$/.exec(sums)?.[1];
  if (!archive) return false;

  for (const name of ['install.sh', SUMS, `${SUMS}.sig`]) app.get(`/downloads/${name}`, (_request, reply) => sendStored(reply, folder, name));
  // Large, so nobody gets to keep the server busy with it.
  const downloads = new RateLimit(20);
  // One address that always works, and one that never changes to another version halfway.
  for (const name of ['billboard-linux-x64.tar.gz', archive]) {
    app.get(`/downloads/${name}`, (request, reply) => {
      downloads.count(visitorOf(request.ip));
      return sendStored(reply.header('content-disposition', `attachment; filename="${archive}"`), folder, archive);
    });
  }
  return true;
}
