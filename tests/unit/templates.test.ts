import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { checkEditorDocument, listFonts, listImages } from '@billboard/editor-document';
import { FONT_FAMILIES } from '@billboard/fonts';
import { projectSchema } from '@billboard/schema';
import { buildApp } from '../../apps/api/src/app.ts';
import { contrast, lookOf, READY_MADE_BRANDS } from '../../apps/studio/src/editor/brand.ts';
import { builtInTemplates } from '../../apps/studio/src/editor/templates.ts';

const BUILT_IN_TEMPLATES = builtInTemplates();

let app: Awaited<ReturnType<typeof buildApp>>;
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'billboard-'));
  app = await buildApp({ dataDir: dir, sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' });
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});
const { id: _, ...example } = BUILT_IN_TEMPLATES[0]!;
const save = (payload: object) => app.inject({ method: 'POST', url: '/api/templates', payload });

test.each(BUILT_IN_TEMPLATES)('the built-in template "$name" is valid and works offline', ({ project, content }) => {
  expect(projectSchema.parse(project)).toEqual(project);
  checkEditorDocument(project);
  expect(listFonts(project.editorDocument).filter((name) => !(FONT_FAMILIES as readonly string[]).includes(name))).toEqual([]);
  for (const name of [...listImages(project.editorDocument), project.slides[0]!.backgroundImage ?? []].flat()) expect(existsSync(path.join(dir, name))).toBe(true);
  expect(content.html + content.css).not.toMatch(/https?:/);
});

test('built-in templates follow a brand, and stay readable whatever its colours', () => {
  const colours = ['#000000', '#ffffff', '#808080', '#ff0000', '#ffff00', '#00ff00', '#0000ff', '#ff66cc', '#c9283e', '#12343b'];
  const brands = [...READY_MADE_BRANDS, ...colours.flatMap((main) => colours.map((accent) => ({ main, accent, font: 'Oswald' })))];
  for (const brand of brands) {
    const look = lookOf(brand);
    for (const [text, background] of [['onMain', 'main'], ['onMainToo', 'main'], ['ink', 'paper'], ['soft', 'paper'], ['onPaperToo', 'paper'], ['onNight', 'night'], ['onNightToo', 'night']] as const) {
      expect(contrast(look[text], look[background]), `${text} for ${JSON.stringify(brand)}`).toBeGreaterThanOrEqual(4.5);
    }
  }
  for (const { project, content } of READY_MADE_BRANDS.flatMap(builtInTemplates)) {
    projectSchema.parse(project);
    checkEditorDocument(project);
    // Only the brand's colours are left.
    expect(JSON.stringify(project) + content.css).not.toMatch(/#c9283e|#2f6f5e|#201c18/);
  }
  expect(projectSchema.safeParse({ ...BUILT_IN_TEMPLATES[0]!.project, brand: { main: 'red;}', accent: '#ffffff', font: 'Arimo' } }).success).toBe(false);
  expect(lookOf({ main: '#12343b', accent: '#f2c14e', font: 'Unknown' }).font).toBe('Montserrat');
});

test('templates are saved, listed by name and deleted', async () => {
  for (const name of ['Zebra', 'Apple']) expect((await save({ ...example, name })).statusCode).toBe(200);
  await writeFile(path.join(dir, 'templates', 'broken.json'), '{');
  const templates = (await app.inject('/api/templates')).json();
  expect(templates.map((template: { name: string }) => template.name)).toEqual(['Apple', 'Zebra']);
  expect((await app.inject({ method: 'DELETE', url: `/api/templates/${templates[0].id}` })).statusCode).toBe(200);
  expect((await app.inject('/api/templates')).json()).toHaveLength(1);
});

test('unsafe templates are refused, and deleting cannot reach other files', async () => {
  const unsafe = structuredClone(example);
  (unsafe.project.editorDocument.data.styles as { style: object }[])[0]!.style = { background: 'url(https://example.com/a.png)' };
  expect((await save(unsafe)).statusCode).toBe(400);
  const two = structuredClone(example);
  two.project.slides.push({ ...two.project.slides[0]!, id: 'other' });
  expect((await save(two)).statusCode).toBe(400);
  expect((await save({ ...example, name: ' ' })).statusCode).toBe(400);
  expect(existsSync(path.join(dir, 'templates')) ? await readdir(path.join(dir, 'templates')) : []).toEqual([]);
  expect((await app.inject({ method: 'DELETE', url: '/api/templates/..%2Fproject' })).statusCode).toBe(400);
  expect(existsSync(path.join(dir, 'project.json'))).toBe(true);
});
