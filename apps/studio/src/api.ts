import { customerDetailsSchema, customerSchema, draftSchema, newLoginSchema, projectSchema, screensSchema, sessionSchema, setupKeySchema, templateSchema, usageSchema, versionSchema, type CustomerPlan, type CustomerStatus, type Project, type Session, type SlideContent, type Template } from '@billboard/schema';

async function send(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, init);
  if (response.ok) return response;
  if (response.status === 401) dispatchEvent(new Event('billboard:signed-out'));
  const body = await response.json().catch(() => null);
  throw new Error(body?.error ?? `The local API answered ${response.status}.`);
}

const request = async (url: string, init?: RequestInit): Promise<unknown> => (await send(url, init)).json();

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

/** Where previews load pictures and fonts from. Differs on the central service. */
export let filesBase = '/';

export async function loadSession(): Promise<Session> {
  const session = sessionSchema.parse(await request('/api/session'));
  filesBase = (session.mode === 'central' && session.filesBase) || '/';
  return session;
}
export const signIn = (username: string, password: string) => request('/api/login', json('POST', { username, password }));
export const signOut = () => request('/api/logout', { method: 'POST' });

export const changePassword = (current: string, next: string) => request('/api/password', json('POST', { current, next }));

export const loadCustomers = async () => customerSchema.array().parse(await request('/api/admin/customers'));
export const loadCustomer = async (id: string) => customerDetailsSchema.parse(await request(`/api/admin/customers/${id}`));
/** Both return a password that is shown once, and has to be changed at the next sign-in. */
export const addCustomer = async (name: string, username: string) => newLoginSchema.parse(await request('/api/admin/customers', json('POST', { name, username })));
export const resetPassword = async (id: string, username: string) => newLoginSchema.parse(await request(`/api/admin/customers/${id}/password`, json('POST', { username })));
export const changeCustomer = (id: string, changes: Partial<CustomerPlan & { name: string; status: CustomerStatus; notes: string }>) => request(`/api/admin/customers/${id}`, json('PUT', changes));

export const loadUsage = async () => usageSchema.parse(await request('/api/usage'));
/** Deletes uploads that nothing uses anymore, and returns what is left. */
export const removeUnused = async () => usageSchema.parse(await request('/api/cleanup', { method: 'POST' }));

export const loadScreens = async () => screensSchema.parse(await request('/api/devices'));
/** Returns the one-time key that links the kiosk to this account. */
export const prepareDevice = async (name: string) => setupKeySchema.parse(await request('/api/devices/prepare', json('POST', { name }))).setupKey;
export const addDevice = (code: string, name: string) => request('/api/devices', json('POST', { code, name }));
export const removeDevice = (id: string) => request(`/api/devices/${id}`, { method: 'DELETE' });

export const loadProject = async () => projectSchema.parse(await request('/api/project'));
export const loadDraft = async () => draftSchema.parse(await request('/api/draft'));
export const saveProject = (project: Project) => request('/api/project', json('PUT', project));
export const publish = (project: Project, slides: SlideContent[]) => request('/api/publish', json('POST', { project, slides }));

export const loadVersions = async () => versionSchema.array().parse(await request('/api/revisions'));
export const showVersion = (revisionId: string) => request('/api/active', json('PUT', { revisionId }));
export const deleteVersion = (revisionId: string) => request(`/api/revisions/${revisionId}`, { method: 'DELETE' });

export const loadTemplates = async () => templateSchema.array().parse(await request('/api/templates'));
export const saveTemplate = (template: Omit<Template, 'id'>) => request('/api/templates', json('POST', template));
export const deleteTemplate = (id: string) => request(`/api/templates/${id}`, { method: 'DELETE' });

export async function uploadImage(file: File): Promise<{ src: string; width: number; height: number }> {
  const type = file.type.startsWith('image/') ? file.type : 'image/unknown';
  const { src } = (await request('/api/assets', { method: 'POST', headers: { 'content-type': type }, body: file })) as { src: string };
  const image = new Image();
  image.src = src;
  await image.decode();
  return { src, width: image.naturalWidth, height: image.naturalHeight };
}

/** Reads a video's size in this browser, which also shows whether it can play at all. */
async function canPlay(file: File): Promise<boolean> {
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve) => {
      video.onloadeddata = () => resolve(video.videoWidth > 0);
      video.onerror = () => resolve(false);
      video.muted = true;
      video.preload = 'auto';
      video.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function uploadVideo(file: File): Promise<string> {
  if (!(await canPlay(file))) throw new Error('This browser can\'t play that video. Use an MP4 with H.264 video, or a WebM.');
  const { src } = (await request('/api/videos', { method: 'POST', headers: { 'content-type': 'video/mp4' }, body: file })) as { src: string };
  return src;
}

export const importBundle = async (file: File) =>
  projectSchema.parse(await request('/api/import', { method: 'POST', headers: { 'content-type': 'application/zip' }, body: file }));

/** Downloads the published presentation. */
export async function exportBundle(): Promise<void> {
  const response = await send('/api/export');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await response.blob());
  link.download = /filename="(.+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'presentation.zip';
  link.click();
  // Give the browser time to start the download.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
