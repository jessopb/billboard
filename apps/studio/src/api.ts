import { projectSchema, type Project, type SlideContent } from '@billboard/schema';

async function request(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error ?? `The local API answered ${response.status}.`);
  return body;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export const loadProject = async () => projectSchema.parse(await request('/api/project'));
export const saveProject = (project: Project) => request('/api/project', json('PUT', project));
export const publish = (project: Project, slides: SlideContent[]) => request('/api/publish', json('POST', { project, slides }));

export async function uploadImage(file: File): Promise<{ src: string; width: number; height: number }> {
  const type = file.type.startsWith('image/') ? file.type : 'image/unknown';
  const { src } = (await request('/api/assets', { method: 'POST', headers: { 'content-type': type }, body: file })) as { src: string };
  const image = new Image();
  image.src = src;
  await image.decode();
  return { src, width: image.naturalWidth, height: image.naturalHeight };
}
