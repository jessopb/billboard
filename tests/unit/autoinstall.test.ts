import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

let dir: string;
let out: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'billboard-'));
  out = path.join(dir, 'autoinstall.yaml');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const SERVER = 'https://billboard.example.com';
function make(args: string[], env: Record<string, string> = {}) {
  const { status, stdout, stderr } = spawnSync('deploy/installer/make-installer.sh', ['--out', out, ...args], {
    encoding: 'utf8',
    input: '',
    env: { PATH: process.env.PATH, BILLBOARD_KIOSK_PASSWORD: 'correct horse & \\1', ...env },
  });
  return { status, output: stdout + stderr };
}

test('the installer file gets every setting, and never the password itself', () => {
  const key = path.join(dir, 'id.pub');
  writeFileSync(key, "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5 someone's laptop\n");
  const made = make(['--server', `${SERVER}/`, '--ssh-key', key, '--hostname', 'window', '--timezone', 'Europe/Berlin', '--keyboard', 'de'], { BILLBOARD_SETUP_KEY: 'a_b-1' });
  expect(made).toMatchObject({ status: 0 });
  const file = readFileSync(out, 'utf8');
  for (const line of [`server=${SERVER}`, `BILLBOARD_SERVER=${SERVER}`, 'BILLBOARD_SETUP_KEY=a_b-1', 'hostname: window', 'username: billboard-admin', 'timezone: Europe/Berlin', 'layout: de', 'allow-pw: false', "authorized-keys: ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5']"]) {
    expect(file.split('\n').map((text) => text.trim())).toContain(line);
  }
  expect(file.replace('@VALUES@', '')).not.toMatch(/@[A-Z_]+@/);
  expect(file + made.output).not.toContain('correct horse');
  expect(made.output).not.toContain('a_b-1');
  const [, salt, hash] = /password: '(?:\$6\$([^$]+)\$)([^']+)'/.exec(file)!;
  const again = spawnSync('openssl', ['passwd', '-6', '-salt', salt!, '-stdin'], { encoding: 'utf8', input: 'correct horse & \\1\n' });
  expect(again.stdout.trim()).toBe(`$6$${salt}$${hash}`);
  // It has a password hash, and possibly a setup key.
  expect(statSync(out).mode & 0o077).toBe(0);
});

test('a Wi-Fi network is added with its name and password kept intact', () => {
  const plain = make(['--server', SERVER]);
  expect(plain).toMatchObject({ status: 0 });
  expect(readFileSync(out, 'utf8')).not.toMatch(/wifis:|BILLBOARD-WIFI/);
  rmSync(out);
  const made = make(['--server', SERVER, '--wifi', "Ann's shop: @USER@ & #1"], { BILLBOARD_WIFI_PASSWORD: "it's \\ 100% @SERVER@" });
  expect(made).toMatchObject({ status: 0 });
  expect(made.output).toContain('Wi-Fi password in plain text');
  expect(made.output).not.toContain('100%');
  const file = readFileSync(out, 'utf8');
  expect(file).toContain("          'Ann''s shop: @USER@ & #1': {password: 'it''s \\ 100% @SERVER@'}\n");
  expect(file.match(/BILLBOARD-WIFI/g)).toHaveLength(2);
  rmSync(out);
  for (const env of [{ BILLBOARD_WIFI_PASSWORD: 'short' }, { BILLBOARD_WIFI_PASSWORD: 'two\nlines' }]) {
    expect(make(['--server', SERVER, '--wifi', 'Shop'], env)).toMatchObject({ status: 1 });
  }
  expect(make(['--server', SERVER, '--wifi', 'x'.repeat(33)])).toMatchObject({ status: 1 });
});

test('without an SSH key the password works for SSH', () => {
  expect(make(['--server', SERVER])).toMatchObject({ status: 0 });
  expect(readFileSync(out, 'utf8')).toMatch(/allow-pw: true\n\s+authorized-keys: \[\]/);
});

test('anything that could end up as code or break the file is refused', () => {
  const secret = path.join(dir, 'id');
  writeFileSync(secret, '-----BEGIN OPENSSH PRIVATE KEY-----\nabc def\n');
  const bad: [string[], Record<string, string>?][] = [
    [[]],
    [['--server', 'http://billboard.example.com']],
    [['--server', `${SERVER}/$(reboot)`]],
    [['--server', SERVER, '--user', 'root']],
    [['--server', SERVER, '--user', "a'b"]],
    [['--server', SERVER, '--hostname', 'a\nb']],
    [['--server', SERVER, '--timezone', '../x y']],
    [['--server', SERVER, '--ssh-key', secret]],
    [['--server', SERVER, '--iso', path.join(dir, 'missing.iso')]],
    [['--server', SERVER], { BILLBOARD_SETUP_KEY: 'a b' }],
    [['--server', SERVER], { BILLBOARD_KIOSK_PASSWORD: 'short' }],
  ];
  for (const [args, env] of bad) {
    expect(make(args, env).status, args.join(' ')).toBe(1);
    expect(existsSync(out)).toBe(false);
  }
  writeFileSync(out, 'mine');
  expect(make(['--server', SERVER])).toMatchObject({ status: 1 });
  expect(readFileSync(out, 'utf8')).toBe('mine');
});

test('only a single internal disk is ever chosen', () => {
  const template = readFileSync('deploy/installer/autoinstall.yaml', 'utf8');
  const script = /early-commands:\n {4}- \|\n((?: {6}.*\n)+)/.exec(template)![1]!.replace(/^ {6}/gm, '');
  const config = path.join(dir, 'config.yaml');
  const choose = (disks: string) => {
    writeFileSync(config, 'path: /dev/BILLBOARD-DISK\n');
    writeFileSync(path.join(dir, 'lsblk'), `#!/bin/sh\ncat <<'DISKS'\n${disks}\nDISKS\n`);
    chmodSync(path.join(dir, 'lsblk'), 0o755);
    const { status } = spawnSync('sh', ['-c', script.replaceAll('/autoinstall.yaml', config).replace('/dev/console', '/dev/null')], { env: { PATH: `${dir}:${process.env.PATH}` } });
    return status === 0 ? readFileSync(config, 'utf8').trim() : status;
  };
  const rest = '/dev/loop0 loop         0  1\n/dev/sda   disk usb     1  0\n/dev/sdb   disk usb     0  0\n/dev/sr0   rom  sata    1  0\n/dev/zram0 disk         0  0';
  expect(choose(`${rest}\n/dev/nvme0n1 disk nvme 0 0`)).toBe('path: /dev/nvme0n1');
  // Without a known connection, as with some built-in storage.
  expect(choose(`${rest}\n/dev/mmcblk0 disk      0  0\n/dev/mmcblk0boot0 disk      0  1`)).toBe('path: /dev/mmcblk0');
  expect(choose(rest)).toBe(1);
  expect(choose(`${rest}\n/dev/nvme0n1 disk nvme 0 0\n/dev/sdc disk sata 0 0`)).toBe(1);
  expect(readFileSync(config, 'utf8')).toBe('path: /dev/BILLBOARD-DISK\n');
});
