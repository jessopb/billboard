import { cp, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { projectSchema } from '@billboard/schema';

const SAMPLE_DIR = path.resolve(import.meta.dirname, '../../../fixtures/sample');

/** Deliberately minimal: one project in one JSON file. Real storage arrives in step 3.1. */
export async function buildApp(dataDir: string) {
  const projectFile = path.join(dataDir, 'project.json');
  await mkdir(dataDir, { recursive: true });
  if (!existsSync(projectFile)) {
    await cp(path.join(SAMPLE_DIR, 'assets'), path.join(dataDir, 'assets'), { recursive: true });
    await cp(path.join(SAMPLE_DIR, 'project.json'), projectFile);
  }

  const app = Fastify({ bodyLimit: 10 * 1024 * 1024 });
  await app.register(fastifyStatic, { root: path.resolve(dataDir, 'assets'), prefix: '/assets/' });

  app.get('/api/project', async () => projectSchema.parse(JSON.parse(await readFile(projectFile, 'utf8'))));

  app.put('/api/project', async (request, reply) => {
    const result = projectSchema.safeParse(request.body);
    if (!result.success) return reply.code(400).send({ error: 'Invalid project', issues: result.error.issues });
    // Write then rename, so a crash cannot leave a half-written project.
    const temporary = `${projectFile}.tmp`;
    await writeFile(temporary, JSON.stringify(result.data, null, 2));
    await rename(temporary, projectFile);
    return result.data;
  });

  return app;
}
