import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { Accounts } from '../../apps/api/src/accounts.ts';
import { prepareDataDir } from '../../apps/api/src/app.ts';
import { buildCentralApp } from '../../apps/api/src/centralApp.ts';

const PASSWORD = 'correct horse battery';
let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'billboard-')); });
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('creating the first account', () => {
  const sample = (folder: string) => prepareDataDir(folder, 'fixtures/sample');
  const open = () => new Accounts(path.join(dir, 'central'));
  const folders = () => readdir(path.join(dir, 'central/accounts')).catch(() => []);

  test('works once, with the sample project, and never touches existing accounts', async () => {
    const accounts = open();
    expect(await accounts.createFirst('Admin', PASSWORD, sample)).toMatchObject({ username: 'admin' });
    for (const [name, password] of [['admin', 'another password'], ['other', 'another password'], ['?', 'x']] as const) {
      expect(await accounts.createFirst(name, password, sample)).toBeNull();
    }
    expect(accounts.list()).toHaveLength(1);
    expect(await folders()).toHaveLength(1);
    accounts.close();

    const app = await buildCentralApp({ dataDir: path.join(dir, 'central'), sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' });
    const login = (password: string) => app.inject({ method: 'POST', url: '/api/login', payload: { username: 'admin', password } });
    expect((await login('another password')).statusCode).toBe(401);
    const cookie = String((await login(PASSWORD)).headers['set-cookie']).split(';')[0]!;
    expect((await app.inject({ url: '/api/project', headers: { cookie } })).json().title).toBe('Sample presentation');
    expect((await app.inject({ url: '/assets/sample.png', headers: { cookie } })).statusCode).toBe(200);
    await app.close();
  });

  test('refuses bad names and passwords, and leaves nothing behind when it fails', async () => {
    const accounts = open();
    await expect(accounts.createFirst('a b', PASSWORD, sample)).rejects.toThrow(/username/);
    await expect(accounts.createFirst('admin', 'short', sample)).rejects.toThrow(/10 to 200/);
    const broken = async (folder: string) => {
      await sample(folder);
      throw new Error('disk full');
    };
    await expect(accounts.createFirst('admin', PASSWORD, broken)).rejects.toThrow('disk full');
    expect([accounts.list(), await folders()]).toEqual([[], []]);
    // So trying again really works, rather than finding half an account.
    expect(await accounts.createFirst('admin', PASSWORD, sample)).not.toBeNull();
    accounts.close();
  });

  test('two tries at once make one account', async () => {
    const connections = [open(), open()];
    const results = await Promise.all(connections.map((accounts, i) => accounts.createFirst(`name${i}`, PASSWORD, sample)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(connections[0]!.list()).toHaveLength(1);
    expect(await folders()).toEqual([results.find(Boolean)!.id]);
    connections.forEach((accounts) => accounts.close());
  });
});

describe('make config and make install', () => {
  const script = path.resolve('deploy/server/d.ry/billboard/initial-account.mjs');
  let project: string;
  let env: string;
  /** Each answer is typed after a line that starts with ": ". */
  const run = (command: string[], settings: Record<string, string> = {}, answers: string[] = []) =>
    new Promise<{ code: number | null; output: string }>((resolve) => {
      const child = spawn(command[0]!, command.slice(1), { cwd: project, env: { PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`, HOME: dir, LANG: 'C.UTF-8', TERM: 'xterm', ...settings } });
      let output = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (output += data));
      let answered = 0;
      const typing = setInterval(() => {
        const asked = output.replace(/\u001b\[[\d;?]*[A-Za-z]/g, '').split('\n: ').length - 1;
        if (asked > answered && answers.length > answered) child.stdin.write(`${answers[answered++]}\r`);
      }, 100);
      child.on('close', (code) => {
        clearInterval(typing);
        resolve({ code, output });
      });
    });
  /** `confirm` is d.ry's own question, which answers with its exit code. */
  const configure = (answers: string[], { exported = false, file = env, ...settings }: { exported?: boolean; file?: string; [name: string]: unknown } = {}) =>
    // `script` gives it a real terminal.
    run(['script', '-qec', `node ${script} configure ${file} ${path.join(dir, 'bin')}`, '/dev/null'], { CONFIRM: exported ? '0' : '1', ...(settings as Record<string, string>) }, answers);
  const install = () => run(['node', script, 'install', env]);
  const mode = async (file: string) => (await stat(file)).mode & 0o777;
  const passwords = async (folder = project) => JSON.parse(await readFile(path.join(folder, 'passwords.json'), 'utf8'));
  const clear = '\u0015';

  beforeEach(async () => {
    project = path.join(dir, 'billboard');
    env = '.env_shop_default';
    await mkdir(project);
    await mkdir(path.join(dir, 'bin'));
    await writeFile(path.join(project, env), await readFile('deploy/server/d.ry/billboard/.env-dist'));
    await writeFile(path.join(dir, 'bin/confirm'), '#!/bin/sh\necho "asked with default $1"\nexit $CONFIRM\n');
    // Stands in for Make and Compose: notes what it was told, and what it was given in private.
    await writeFile(path.join(dir, 'bin/make'), `#!/bin/sh\necho "$@" > ${dir}/arguments\nenv > ${dir}/environment\ncat > ${dir}/stdin\nexit $(cat ${dir}/fail 2>/dev/null || echo 0)\n`);
    for (const name of ['confirm', 'make']) await chmod(path.join(dir, 'bin', name), 0o755);
  });

  test('a generated password is stored privately, never shown, and kept the next time', async () => {
    const first = await configure(['', '']);
    expect(first.code).toBe(0);
    const text = await readFile(path.join(project, env), 'utf8');
    const password = /^BILLBOARD_INITIAL_PASSWORD=([A-Za-z0-9]{24})$/m.exec(text)![1]!;
    expect(text).toMatch(/^BILLBOARD_INITIAL_USERNAME=admin$/m);
    expect(text).toContain('BILLBOARD_PAIRING_CODES=on');
    expect(first.output).toContain(`open ${path.join(project, env)}`);
    expect(first.output).toContain('asked with default no');
    expect(await mode(path.join(project, env))).toBe(0o600);
    const second = await configure(['']);
    expect(second.output).toContain('Using existing password');
    expect(await readFile(path.join(project, env), 'utf8')).toBe(text);
    expect(first.output + second.output).not.toContain(password);
    expect((await readdir(project)).sort()).toEqual([env]);
  });

  test('a typed password survives unchanged, and mistakes are asked again', async () => {
    const password = ' p$HOME "#=`x` ${A} é✓ ';
    const { code, output } = await configure([`${clear}a b`, `${clear}Ann@shop`, 'short', "it's not allowed", password, 'something else', password, password]);
    expect(code).toBe(0);
    for (const message of ['Use 2 to 80 letters', '10 to 200 characters', "can't contain '", 'Those two were different']) expect(output).toContain(message);
    expect(output).not.toContain('$HOME');
    expect((await install()).code).toBe(0);
    expect(await readFile(path.join(dir, 'stdin'), 'utf8')).toBe(`${password}\n`);
    expect(await readFile(path.join(dir, 'arguments'), 'utf8')).toMatch(/exec -T billboard node \/app\/central\.js bootstrap ann@shop\n$/);
    expect((await readFile(path.join(dir, 'arguments'), 'utf8')) + (await readFile(path.join(dir, 'environment'), 'utf8'))).not.toContain('p$HOME');
  });

  test('exporting adds to passwords.json without losing anything in it', async () => {
    const other = { username: 'other', password: 'x', hashed_password: 'y' };
    await writeFile(path.join(project, 'passwords.json'), JSON.stringify({ zeppi_default: [other], shop_default: [other, { username: 'admin', password: 'old' }] }), { mode: 0o644 });
    const { output } = await configure(['', 'say "hi" $x', 'say "hi" $x'], { exported: true, DEFAULT_SAVE_CLEARTEXT_PASSWORDS_JSON: 'true' });
    expect(output).toContain('asked with default yes');
    expect(await passwords()).toEqual({ zeppi_default: [other], shop_default: [other, { username: 'admin', password: 'say "hi" $x' }] });
    expect(await mode(path.join(project, 'passwords.json'))).toBe(0o600);

    // Another instance, with d.ry's settings kept outside the project.
    const outside = path.join(dir, 'outside/billboard');
    await mkdir(outside, { recursive: true });
    const file = path.join(outside, '.env_shop_staging');
    await writeFile(file, 'BILLBOARD_INITIAL_USERNAME=\nBILLBOARD_INITIAL_PASSWORD=\n');
    await configure(['', ''], { exported: true, file, DRT_ENV_DIR: path.join(dir, 'outside') });
    expect(Object.keys(await passwords(outside))).toEqual(['shop_staging']);
    expect(Object.keys(await passwords())).toEqual(['zeppi_default', 'shop_default']);

    await writeFile(path.join(project, 'passwords.json'), '{ damaged');
    const refused = await configure([''], { exported: true });
    expect([refused.code, refused.output]).toEqual([1, expect.stringContaining('not valid JSON')]);
    expect(await readFile(path.join(project, 'passwords.json'), 'utf8')).toBe('{ damaged');
  });

  test('installing still works without a first account, and explains half a one', async () => {
    const attempt = async (settings: string) => {
      await rm(path.join(dir, 'arguments'), { force: true });
      await writeFile(path.join(project, env), settings);
      const { code, output } = await install();
      return { code, output, called: (await readdir(dir)).includes('arguments') };
    };
    // From before these settings existed, or left blank on purpose.
    for (const settings of ['BILLBOARD_INSTANCE=default\n', 'BILLBOARD_INITIAL_USERNAME=\nBILLBOARD_INITIAL_PASSWORD=\n']) {
      expect(await attempt(settings)).toEqual({ code: 0, output: expect.stringContaining('make add-account name=NAME'), called: false });
    }
    expect(await attempt('BILLBOARD_INITIAL_USERNAME=admin\n')).toEqual({ code: 0, output: expect.stringContaining('BILLBOARD_INITIAL_PASSWORD is blank'), called: false });
    const half = await attempt('BILLBOARD_INITIAL_PASSWORD=secret-secret\n');
    expect(half).toEqual({ code: 0, output: expect.stringContaining('BILLBOARD_INITIAL_USERNAME is blank'), called: false });
    expect(half.output).not.toContain('secret-secret');
    expect(await attempt('BILLBOARD_INITIAL_USERNAME=a;reboot\nBILLBOARD_INITIAL_PASSWORD=secret-secret\n')).toMatchObject({ code: 1, called: false });
    // A real failure is passed on, with what to do next.
    await writeFile(path.join(dir, 'fail'), '2');
    expect(await attempt('BILLBOARD_INITIAL_USERNAME=admin\nBILLBOARD_INITIAL_PASSWORD=secret-secret\n')).toEqual({ code: 1, output: expect.stringContaining('run make install again'), called: true });

    await writeFile(path.join(project, env), 'BILLBOARD_INSTANCE=default\n');
    expect((await configure([clear])).output).toContain('No first account');
    expect(await readFile(path.join(project, env), 'utf8')).toBe('BILLBOARD_INSTANCE=default\nBILLBOARD_INITIAL_USERNAME=\nBILLBOARD_INITIAL_PASSWORD=\n');
  });
});
