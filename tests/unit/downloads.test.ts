import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildCentralApp } from '../../apps/api/src/centralApp.ts';

const ARCHIVE = 'billboard-0.1.0-20270101T0900-abc1234.tar.gz';
let dir: string;
let central: Awaited<ReturnType<typeof buildCentralApp>> | undefined;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'billboard-')); });
afterEach(async () => {
  await central?.close();
  central = undefined;
  await rm(dir, { recursive: true, force: true });
});

const open = async (downloadsDir: string) => (central = await buildCentralApp({ dataDir: path.join(dir, 'central'), sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files', downloadsDir }));
const makeKey = (file: string) => spawnSync(process.execPath, ['deploy/server/release-key.mjs', file], { encoding: 'utf8' });
const setting = (text: string, name: string) => new RegExp(`^${name}=(.+)$`, 'm').exec(text)?.[1];

test('a new kiosk can download the signed release without a login', async () => {
  const folder = path.join(dir, 'downloads');
  await mkdir(folder);
  const files = { [ARCHIVE]: 'the release', 'install.sh': '#!/bin/bash\n', 'billboard-linux-x64.sha256': `${'a'.repeat(64)}  ${ARCHIVE}\n`, 'billboard-linux-x64.sha256.sig': 'signature' };
  for (const [name, text] of Object.entries({ ...files, 'secret.txt': 'no' })) await writeFile(path.join(folder, name), text);
  const app = await open(folder);
  for (const [name, text] of Object.entries(files)) {
    const response = await app.inject(`/downloads/${name}`);
    expect([name, response.statusCode, response.body]).toEqual([name, 200, text]);
  }
  const latest = await app.inject('/downloads/billboard-linux-x64.tar.gz');
  expect([latest.body, latest.headers['content-disposition']]).toEqual(['the release', `attachment; filename="${ARCHIVE}"`]);
  for (const name of ['secret.txt', '', '..%2fcentral%2fcentral.db']) expect((await app.inject(`/downloads/${name}`)).statusCode).toBe(404);

  const codes = [];
  for (let i = 0; i < 25; i++) codes.push((await app.inject('/downloads/billboard-linux-x64.tar.gz')).statusCode);
  expect(codes).toContain(429);
  expect((await app.inject('/downloads/install.sh')).statusCode).toBe(200);
});

test('Studio hears whether there is anything to download', async () => {
  const folder = path.join(dir, 'downloads');
  await mkdir(folder);
  for (const [sums, offered] of [[null, false], ['nonsense\n', false], [`${'a'.repeat(64)}  ${ARCHIVE}\n`, true]] as const) {
    if (sums) await writeFile(path.join(folder, 'billboard-linux-x64.sha256'), sums);
    const app = await open(folder);
    if (!offered) expect((await app.inject('/downloads/billboard-linux-x64.tar.gz')).statusCode).toBe(404);
    if (sums === null) await app.createCustomer('ann', 'correct horse battery');
    const login = await app.inject({ method: 'POST', url: '/api/login', payload: { username: 'ann', password: 'correct horse battery' } });
    const cookie = String(login.headers['set-cookie']).split(';')[0]!;
    expect((await app.inject({ url: '/api/devices', headers: { cookie } })).json().installer).toBe(offered);
    await app.close();
    central = undefined;
  }
});

test('a release key is made once, kept private, and never printed', async () => {
  const file = path.join(dir, '.env');
  await writeFile(file, 'BILLBOARD_HOSTNAME=a.example\nBILLBOARD_RELEASE_KEY=\nBILLBOARD_RELEASE_PUBLIC_KEY=\nOTHER=1\n', { mode: 0o644 });
  const first = makeKey(file);
  expect(first.status).toBe(0);
  const text = await readFile(file, 'utf8');
  const [secret, open] = [setting(text, 'BILLBOARD_RELEASE_KEY')!, setting(text, 'BILLBOARD_RELEASE_PUBLIC_KEY')!];
  expect(text.split('\n').map((line) => line.split('=')[0])).toEqual(['BILLBOARD_HOSTNAME', 'BILLBOARD_RELEASE_KEY', 'BILLBOARD_RELEASE_PUBLIC_KEY', 'OTHER', '']);
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect(first.stdout + first.stderr).not.toContain(secret);
  expect(makeKey(file).status).toBe(0);
  expect(await readFile(file, 'utf8')).toBe(text);

  // Half a key means something was lost. A new one would lock out existing kiosks.
  await writeFile(file, `BILLBOARD_RELEASE_PUBLIC_KEY=${open}\n`);
  expect(makeKey(file)).toMatchObject({ status: 1, stderr: expect.stringContaining('Restore BILLBOARD_RELEASE_KEY') });
  expect(await readFile(file, 'utf8')).toBe(`BILLBOARD_RELEASE_PUBLIC_KEY=${open}\n`);

  // What the kiosk does with it, using the tools Ubuntu has.
  const sums = path.join(dir, 'sums');
  await writeFile(sums, `${createHash('sha256').update('x').digest('hex')}  ${ARCHIVE}\n`);
  await writeFile(`${sums}.sig`, sign(null, await readFile(sums), createPrivateKey({ key: Buffer.from(secret, 'base64'), format: 'der', type: 'pkcs8' })));
  await writeFile(path.join(dir, 'key.pem'), `-----BEGIN PUBLIC KEY-----\n${open}\n-----END PUBLIC KEY-----\n`);
  const verify = () => spawnSync('openssl', ['pkeyutl', '-verify', '-pubin', '-inkey', path.join(dir, 'key.pem'), '-rawin', '-in', sums, '-sigfile', `${sums}.sig`]).status;
  expect(verify()).toBe(0);
  await writeFile(sums, 'something else');
  expect(verify()).not.toBe(0);
});

test('the installer has a place for the key, and does nothing when it arrives incomplete', async () => {
  const script = await readFile('deploy/kiosk/update.sh', 'utf8');
  expect(script.match(/'@RELEASE_KEY@'/g)).toHaveLength(1);
  const body = script.slice(0, script.lastIndexOf('main "$@"'));
  expect(execFileSync('bash', { input: body, encoding: 'utf8' })).toBe('');
  expect(spawnSync('bash', { input: body.slice(0, -40) }).stdout.toString()).toBe('');
});
