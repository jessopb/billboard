import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

// Plain scripts without types.
const load = (name: string) => import(path.resolve('scripts', name));
const { pack, INSTALLER } = await load('package.mjs');
const { makeDownloads } = await load('downloads.mjs');
const SUMS = 'billboard-linux-x64.sha256';

let dir: string;
let root: string;
let node: string;
const newKey = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64') };
};
const put = async (name: string, text: string) => {
  await mkdir(path.dirname(path.join(root, name)), { recursive: true });
  await writeFile(path.join(root, name), text);
};
const now = new Date('2027-01-02T03:04:05Z');
const packed = (out = path.join(dir, 'out')): string => pack({ root, out, node, now });
const contents = (archive: string) => execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).trim().split('\n').map((name) => name.split('/').slice(1).join('/'));
const extract = (archive: string, name: string) => execFileSync('tar', ['-xzOf', archive, `${path.basename(archive, '.tar.gz')}/${name}`], { encoding: 'utf8' });

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'billboard-'));
  // A small stand-in for the built app and for Node, with the real install scripts.
  root = path.join(dir, 'root');
  node = path.join(dir, 'node');
  await writeFile(node, 'node 1');
  await cp('deploy/kiosk', path.join(root, 'deploy/kiosk'), { recursive: true });
  await put('package.json', '{"version":"0.1.0"}');
  for (const name of ['server.js', 'central.js', 'package.json', 'shared/a.js', 'studio/index.html', 'player/index.html', 'fonts/a.woff2', 'font-licenses/a.txt', 'sample/project.json', 'node_modules/sharp/lib/sharp.node']) await put(`dist/${name}`, name);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('packing', () => {
  test('ships the app, the installer and Node, and nothing else', async () => {
    // Left behind by someone, or by an earlier build.
    for (const name of ['dist/.env', 'dist/notes.txt', 'dist/downloads/old.tar.gz', 'deploy/kiosk/.env', 'deploy/kiosk/release.pem', 'deploy/kiosk/local-setup.sh', 'deploy/kiosk/local.service', 'out/.packing-old/stage/app/secret']) await put(name, 'secret');
    const archive = packed();
    const names = contents(archive);
    expect(names.filter((name) => name && !name.startsWith('app/')).sort()).toEqual([...INSTALLER, 'VERSION', 'node'].sort());
    for (const name of ['app/server.js', 'app/fonts/a.woff2', 'app/node_modules/sharp/lib/sharp.node']) expect(names).toContain(name);
    expect(names.filter((name) => /\/\.|^\.|notes|downloads|pem|secret/.test(name))).toEqual([]);
    const target = path.join(dir, 'unpacked');
    await mkdir(target);
    execFileSync('tar', ['-xzf', archive, '-C', target, '--strip-components=1']);
    for (const name of ['node', ...INSTALLER.filter((file: string) => file.endsWith('.sh'))]) expect((await stat(path.join(target, name))).mode & 0o100, name).toBeTruthy();
    expect(await readdir(path.join(dir, 'out'))).toEqual([path.basename(archive)]);
  });

  test('every installer file in Git is shipped', () => {
    const tracked = execFileSync('git', ['ls-files', 'deploy/kiosk'], { encoding: 'utf8' }).trim().split('\n').map((name) => path.basename(name));
    expect([...INSTALLER].sort()).toEqual(tracked.sort());
  });

  test('refuses an installer file that is missing or a link', async () => {
    for (const name of INSTALLER) {
      const file = path.join(root, 'deploy/kiosk', name);
      await rm(file);
      expect(() => packed(), name).toThrow(`deploy/kiosk/${name} is missing`);
      await symlink(path.resolve('deploy/kiosk', name), file);
      expect(() => packed(), name).toThrow(`deploy/kiosk/${name} is missing or not a regular file`);
      await rm(file);
      await cp(path.resolve('deploy/kiosk', name), file);
    }
    expect(await readdir(path.join(dir, 'out'))).toEqual([]);
  });

  test('refuses settings, keys, data and links anywhere in the app', async () => {
    for (const name of ['studio/.env', 'sample/deep/shop.env', 'shared/release.key', 'player/central.db', 'fonts/passwords.json', 'node_modules/sharp/.env.local']) {
      await put(`dist/${name}`, 'secret');
      expect(() => packed(), name).toThrow(`dist/${name} doesn't belong`);
      await rm(path.join(root, 'dist', name));
    }
    await symlink('/etc/hostname', path.join(root, 'dist/studio/link'));
    expect(() => packed()).toThrow("dist/studio/link doesn't belong");
    await rm(path.join(root, 'dist/studio/link'));
    await put('deploy/kiosk/billboard.env', '#BILLBOARD_PORT=3000\nBILLBOARD_SETUP_KEY=secret\n');
    expect(() => packed()).toThrow('commented out');
    expect(await readdir(path.join(dir, 'out'))).toEqual([]);
  });

  test('different contents never share a version, with or without Git', async () => {
    const version = () => path.basename(packed(), '.tar.gz');
    const versions = [version()];
    expect(version()).toBe(versions[0]);
    await writeFile(node, 'node 2');
    versions.push(version());
    await chmod(path.join(root, 'dist/server.js'), 0o755);
    versions.push(version());

    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'ignore' });
    git('init');
    git('add', '.');
    git('commit', '-m', 'x');
    versions.push(version());
    for (const text of ['one', 'two']) {
      await put('dist/server.js', text);
      versions.push(version());
    }
    expect(new Set(versions).size).toBe(6);
    expect(versions[3]).toMatch(/^billboard-0\.1\.0-20270102T0304-[0-9a-f]+-[0-9a-f]{12}$/);
    expect(versions[4]!.slice(0, -12)).toBe(versions[5]!.slice(0, -12));
    // What update.sh accepts.
    for (const name of versions) expect(name).toMatch(/^billboard-[0-9][0-9A-Za-z.-]*$/);
  });
});

describe('signing', () => {
  test('signs the archive it just made, whatever else is around', async () => {
    const decoy = path.join(root, 'release/billboard-0.0.1-old.tar.gz');
    await put('release/billboard-0.0.1-old.tar.gz', '');
    await utimes(decoy, new Date('2035-01-01'), new Date('2035-01-01'));
    const key = newKey();
    const folder = path.join(dir, 'downloads');
    const archive: string = makeDownloads({ root, folder, node, now, ...key });
    expect((await readdir(folder)).sort()).toEqual([archive, SUMS, `${SUMS}.sig`, 'install.sh'].sort());
    const sums = await readFile(path.join(folder, SUMS));
    expect(sums.toString()).toBe(`${createHash('sha256').update(await readFile(path.join(folder, archive))).digest('hex')}  ${archive}\n`);
    expect(verify(null, sums, { key: Buffer.from(key.publicKey, 'base64'), format: 'der', type: 'spki' }, await readFile(path.join(folder, `${SUMS}.sig`)))).toBe(true);
    expect(`billboard-${extract(path.join(folder, archive), 'VERSION').trim()}.tar.gz`).toBe(archive);
    expect(await readFile(path.join(folder, 'install.sh'), 'utf8')).toContain(`release_key='${key.publicKey}'`);

    // Never mixes two builds, and never empties a folder that someone names by mistake.
    expect(() => makeDownloads({ root, folder, node, now, ...key })).toThrow('not empty');
    expect(() => makeDownloads({ root, folder: path.join(dir, 'other'), node, now, ...key, publicKey: newKey().publicKey })).toThrow('do not belong together');
  });

  test('an installed kiosk refuses a release signed with another key, and keeps what is running', async () => {
    const [ours, theirs] = [newKey(), newKey()];
    const release = (name: string, key: object) => makeDownloads({ root, folder: path.join(dir, name), node, now, ...key });
    release('ours', ours);
    release('theirs', theirs);
    let serving = 'theirs';
    const asked: string[] = [];
    const server = createServer((request, response) => {
      asked.push(request.url!);
      readFile(path.join(dir, serving, path.basename(request.url!))).then((body) => response.end(body), () => response.writeHead(404).end());
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    // The real script, on a pretend computer: its folders are in ours, and it believes it is root.
    const machine = path.join(dir, 'machine');
    const running = path.join(machine, 'opt/releases/0.0.9');
    await mkdir(running, { recursive: true });
    await mkdir(path.join(machine, 'etc'));
    await mkdir(path.join(machine, 'bin'));
    await symlink(running, path.join(machine, 'opt/current'));
    await writeFile(path.join(machine, 'os-release'), 'ID=ubuntu\n');
    await writeFile(path.join(machine, 'etc/billboard.env'), `BILLBOARD_SERVER=${url}\n`);
    await writeFile(path.join(machine, 'etc/release-key.pem'), `-----BEGIN PUBLIC KEY-----\n${ours.publicKey}\n-----END PUBLIC KEY-----\n`);
    await writeFile(path.join(machine, 'bin/id'), '#!/bin/sh\necho 0\n', { mode: 0o755 });
    // Reaching this means the release was trusted. Nothing is ever unpacked or installed here.
    await writeFile(path.join(machine, 'bin/tar'), '#!/bin/sh\necho TRUSTED\nexit 9\n', { mode: 0o755 });
    const script = (await readFile('deploy/kiosk/update.sh', 'utf8'))
      .replaceAll('/opt/billboard', path.join(machine, 'opt'))
      .replaceAll('/etc/billboard', path.join(machine, 'etc'))
      .replaceAll('/etc/os-release', path.join(machine, 'os-release'))
      .replaceAll('/run/systemd/system', machine)
      .replaceAll('/var/tmp', dir);
    const update = () => new Promise<string>((resolve) => {
      const child = spawn('bash', ['-c', script], { env: { PATH: `${machine}/bin:${process.env.PATH}` } });
      let output = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (output += data));
      child.on('close', (code) => resolve(`${code}: ${output}`));
    });
    try {
      expect(await update()).toMatch(/^1: The release's signature is not valid\. Nothing was changed\./);
      expect(asked).toEqual([`/downloads/${SUMS}`, `/downloads/${SUMS}.sig`]);
      expect(execFileSync('readlink', [path.join(machine, 'opt/current')], { encoding: 'utf8' }).trim()).toBe(running);
      serving = 'ours';
      expect(await update()).toMatch(/^9: Downloading Billboard 0\.1\.0-[\w.-]+\.\.\.\nTRUSTED/);
    } finally {
      server.close();
    }
  });
});

describe('the release key in a settings file', () => {
  const run = async (text: string) => {
    const file = path.join(dir, '.env');
    await writeFile(file, text);
    const { status, stderr } = spawnSync(process.execPath, ['deploy/server/release-key.mjs', file], { encoding: 'utf8' });
    return { status, stderr, unchanged: (await readFile(file, 'utf8')) === text };
  };
  const lines = (secret: string, open: string) => `A=1\nBILLBOARD_RELEASE_KEY=${secret}\nBILLBOARD_RELEASE_PUBLIC_KEY=${open}\n`;

  test('an existing key is kept, however it is written', async () => {
    const { privateKey: secret, publicKey: open } = newKey();
    for (const text of [lines(secret, open), lines(`'${secret}'`, `'${open}'`), lines(`"${secret}"`, `"${open}"`), lines(`"${secret}"`, open), lines(secret, `'${open}'`), lines(`${secret}\r`, `${open}\r`), lines(secret, open).replace('BILLBOARD_RELEASE_KEY', 'export BILLBOARD_RELEASE_KEY')]) {
      expect(await run(text)).toEqual({ status: 0, stderr: '', unchanged: true });
    }
  });

  test('anything unclear is refused without touching the file', async () => {
    const { privateKey: secret, publicKey: open } = newKey();
    const cases = {
      'other half': [lines(`"${secret}"`, ''), lines('', `'${open}'`), `BILLBOARD_RELEASE_KEY=${secret}\n`],
      'more than once': [`${lines(secret, open)}BILLBOARD_RELEASE_KEY=\n`, `${lines('', '')}BILLBOARD_RELEASE_PUBLIC_KEY=\n`],
      'do not belong together': [lines(secret, newKey().publicKey), lines('nonsense', 'nonsense'), lines(`"${secret}`, open)],
      'without a value': ['BILLBOARD_RELEASE_KEY\n'],
    };
    for (const [message, texts] of Object.entries(cases)) {
      for (const text of texts) {
        const result = await run(text);
        expect(result).toEqual({ status: 1, stderr: expect.stringContaining(message), unchanged: true });
        expect(result.stderr).not.toContain(secret);
      }
    }
  });

  test('blank or missing settings get a new key', async () => {
    for (const text of ['A=1\n', lines('', ''), lines("''", '""'), '# BILLBOARD_RELEASE_KEY=old\n']) expect(await run(text)).toEqual({ status: 0, stderr: '', unchanged: false });
  });
});
