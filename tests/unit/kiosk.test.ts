import { spawn } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

/** Runs the shipped scripts on a pretend computer: their own folders, and fake commands first on PATH. */
let dir: string;

beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'billboard-kiosk-')); });
afterEach(() => rm(dir, { recursive: true, force: true }));

/** A fake command the script can call, with the pretend computer's folder in $BILLBOARD_MACHINE. */
const fake = async (name: string, body: string) => {
  await mkdir(path.join(dir, 'bin'), { recursive: true });
  await writeFile(path.join(dir, 'bin', name), `#!/bin/bash\nM=$BILLBOARD_MACHINE\n${body}\n`);
  await chmod(path.join(dir, 'bin', name), 0o755);
};

const run = (script: string, env: Record<string, string> = {}, args: string[] = []) =>
  new Promise<{ code: number | null; out: string }>((resolve) => {
    const child = spawn('bash', [script, ...args], { env: { PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`, BILLBOARD_MACHINE: dir, ...env } });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (out += data));
    child.on('close', (code) => resolve({ code, out }));
  });

describe('the watchdog', () => {
  const did = () => readFile(path.join(dir, 'did-restart'), 'utf8').then((text) => text.trim().split('\n').filter(Boolean), () => []);

  let script: string;
  let uptime: number;

  beforeEach(async () => {
    // The real script, with its folders moved onto the pretend computer.
    const text = (await readFile('deploy/kiosk/watchdog.sh', 'utf8'))
      .replaceAll('/etc/billboard', path.join(dir, 'etc/billboard'))
      .replaceAll('/run/billboard', path.join(dir, 'run/billboard'))
      .replaceAll('/sys/class/tty/tty0/active', path.join(dir, 'active-terminal'))
      .replaceAll('/var/lib/dpkg/info', dir);
    script = path.join(dir, 'watchdog.sh');
    await writeFile(script, text);
    // Whole seconds, as systemd's times never have a fraction and rounding would add one.
    uptime = Number.parseInt(await readFile('/proc/uptime', 'utf8'), 10);
    await mkdir(path.join(dir, 'etc/billboard'), { recursive: true });
    await writeFile(path.join(dir, 'etc/billboard/billboard.env'), 'BILLBOARD_PORT=3000\n');
    // The exact commands watchdog.sh runs; keep in step with it.
    await fake('systemctl', `
      echo "$*" >> "$M/systemctl-log"
      case "$*" in
        "is-active --quiet billboard-kiosk.service") [ -f "$M/kiosk-active" ] ;;
        "is-active --quiet billboard.service") [ -f "$M/service-active" ] ;;
        "show billboard-kiosk.service -p ActiveEnterTimestampMonotonic --value") cat "$M/monotonic" 2>/dev/null || echo 0 ;;
        "show billboard.service -p ActiveEnterTimestampMonotonic --value") cat "$M/service-monotonic" 2>/dev/null || echo 0 ;;
        "restart billboard-kiosk.service") echo restart >> "$M/did-restart" ;;
      esac`);
    await fake('curl', `
      [ -f "$M/api-down" ] && exit 1
      cat "$M/health.json"`);
    // A kiosk and a service that started ten minutes ago, and a Player that is fine.
    await writeFile(path.join(dir, 'monotonic'), `${Math.max(0, uptime - 600) * 1_000_000}\n`);
    await writeFile(path.join(dir, 'service-monotonic'), `${Math.max(0, uptime - 600) * 1_000_000}\n`);
    await writeFile(path.join(dir, 'health.json'), JSON.stringify({ ok: true, playerLastSeenMs: Date.now() - 1000 }));
    for (const name of ['kiosk-active', 'service-active']) await writeFile(path.join(dir, name), '');
  });

  test('leaves a healthy kiosk alone', async () => {
    expect(await run(script)).toEqual({ code: 0, out: '' });
    expect(await did()).toEqual([]);
  });

  test('leaves the kiosk alone while the local service is down or the kiosk is stopped', async () => {
    await writeFile(path.join(dir, 'health.json'), JSON.stringify({ ok: true, playerLastSeenMs: Date.now() - 10 * 60_000 }));
    await rm(path.join(dir, 'service-active'));
    expect(await run(script)).toEqual({ code: 0, out: '' });
    await writeFile(path.join(dir, 'service-active'), '');
    await rm(path.join(dir, 'kiosk-active'));
    expect(await run(script)).toEqual({ code: 0, out: '' });
    expect(await did()).toEqual([]);
  });

  test('leaves the kiosk alone when it cannot reach the local service', async () => {
    await writeFile(path.join(dir, 'api-down'), '');
    await writeFile(path.join(dir, 'health.json'), JSON.stringify({ ok: true, playerLastSeenMs: Date.now() - 10 * 60_000 }));
    expect(await run(script)).toEqual({ code: 0, out: '' });
    expect(await did()).toEqual([]);
  });

  test('restarts the kiosk when the Player stopped answering', async () => {
    await writeFile(path.join(dir, 'health.json'), JSON.stringify({ ok: true, playerLastSeenMs: Date.now() - 2 * 60_000 }));
    const result = await run(script);
    expect(result.code).toBe(0);
    expect(result.out).toMatch(/stopped answering \d+ seconds ago/);
    expect(await did()).toEqual(['restart']);
  });

  test('leaves the kiosk alone while someone uses a text login', async () => {
    await writeFile(path.join(dir, 'health.json'), JSON.stringify({ ok: true, playerLastSeenMs: Date.now() - 2 * 60_000 }));
    await writeFile(path.join(dir, 'active-terminal'), 'tty2\n');
    expect(await run(script)).toEqual({ code: 0, out: '' });
    expect(await did()).toEqual([]);
    await writeFile(path.join(dir, 'active-terminal'), 'tty1\n');
    await run(script);
    expect(await did()).toEqual(['restart']);
  });

  test('starts using an updated Chrome, once and only at night', async () => {
    const at = (hour: string) => fake('date', `[ "$1" = +%H ] && echo ${hour} || exec /usr/bin/date "$@"`);
    await at('03');
    expect(await run(script)).toEqual({ code: 0, out: '' });
    await writeFile(path.join(dir, 'google-chrome-stable.list'), '');
    await at('14');
    expect(await run(script)).toEqual({ code: 0, out: '' });
    await at('03');
    expect((await run(script)).out).toMatch(/updated Chrome/);
    expect(await did()).toEqual(['restart']);
    // The kiosk has now started after the update.
    await writeFile(path.join(dir, 'monotonic'), `${(uptime + 5) * 1_000_000}\n`);
    expect(await run(script)).toEqual({ code: 0, out: '' });
  });

  test('waits for a kiosk that has just started, before and after one of its own restarts', async () => {
    await writeFile(path.join(dir, 'monotonic'), `${Math.max(0, uptime - 30) * 1_000_000}\n`);
    // Never answered yet.
    await writeFile(path.join(dir, 'health.json'), JSON.stringify({ ok: true, playerLastSeenMs: null }));
    expect(await run(script)).toEqual({ code: 0, out: '' });
    // Stale from before the restart, as the previous instance left it.
    await writeFile(path.join(dir, 'health.json'), JSON.stringify({ ok: true, playerLastSeenMs: Date.now() - 2 * 60_000 }));
    expect(await run(script)).toEqual({ code: 0, out: '' });
    expect(await did()).toEqual([]);
  });

  test('waits for a freshly restarted service to hear from a browser that is fine', async () => {
    // A long-running kiosk, but the service just came back and has no report yet. The
    // browser is still showing its cached slides and will answer within seconds.
    await writeFile(path.join(dir, 'service-monotonic'), `${Math.max(0, uptime - 30) * 1_000_000}\n`);
    await writeFile(path.join(dir, 'health.json'), JSON.stringify({ ok: true, playerLastSeenMs: null }));
    expect(await run(script)).toEqual({ code: 0, out: '' });
    expect(await did()).toEqual([]);
    // Once the service has been up past the grace, silence is judged again (bounded).
    await writeFile(path.join(dir, 'service-monotonic'), `${Math.max(0, uptime - 600) * 1_000_000}\n`);
    const result = await run(script);
    expect(result.out).toMatch(/has never answered/);
    expect(await did()).toEqual(['restart']);
  });

  test('restarts a long-running kiosk whose Player never answered', async () => {
    await writeFile(path.join(dir, 'health.json'), JSON.stringify({ ok: true, playerLastSeenMs: null }));
    const result = await run(script);
    expect(result.code).toBe(0);
    expect(result.out).toMatch(/has never answered/);
    expect(await did()).toEqual(['restart']);
  });

  test('keeps trying a stuck Player, at most three times in ten minutes, and reports each pause', async () => {
    // A clock of its own, so that half an hour passes in a moment.
    await writeFile(script, (await readFile(script, 'utf8')).replaceAll('/proc/uptime', path.join(dir, 'uptime')));
    await fake('date', 'cat "$M/now"');
    await fake('systemctl', `
      case "$*" in
        "show billboard-kiosk.service"*) cat "$M/monotonic" ;;
        "show "*) echo 0 ;;
        "restart billboard-kiosk.service") echo "$(cat "$M/uptime")000000" > "$M/monotonic" ;;
      esac`);
    await writeFile(path.join(dir, 'health.json'), JSON.stringify({ ok: true, playerLastSeenMs: null }));
    await writeFile(path.join(dir, 'monotonic'), '0');
    const restarted: number[] = [];
    const paused: number[] = [];
    for (let minute = 0; minute < 30; minute++) {
      await writeFile(path.join(dir, 'now'), `${1_800_000_000 + minute * 60}`);
      await writeFile(path.join(dir, 'uptime'), `${1000 + minute * 60}`);
      const { out } = await run(script);
      if (out.includes('Restarting the kiosk')) restarted.push(minute);
      if (out.includes('did not help')) paused.push(minute);
    }
    expect(restarted).toEqual([0, 2, 4, 11, 13, 15, 22, 24, 26]);
    expect(paused).toEqual([6, 17, 28]);
  }, 20_000);
});

describe('the report', () => {
  const report = async (session: string | null, settings = 'BILLBOARD_SERVER=https://signs.example\nBILLBOARD_SETUP_KEY=very-secret\n') => {
    await mkdir(path.join(dir, 'etc'), { recursive: true });
    await writeFile(path.join(dir, 'etc/billboard.env'), settings);
    const script = path.join(dir, 'diagnose.sh');
    await writeFile(script, (await readFile('deploy/kiosk/diagnose.sh', 'utf8')).replaceAll('/etc/billboard', path.join(dir, 'etc')).replaceAll('/run/billboard', path.join(dir, 'run')));
    await fake('systemctl', 'echo active');
    await fake('systemd-inhibit', '[ ! -f "$M/no-inhibitors" ] && printf "WHO WHAT\\nBillboard idle:sleep\\n"');
    await fake('curl', `
      case "$*" in
        *signs.example*) exit 0 ;;
        *api/session) ${session === null ? 'exit 7' : `echo '${session}'`} ;;
        *) ${session === null ? 'exit 7' : `echo '{"ok":true,"playerLastSeenMs":null}'`} ;;
      esac`);
    const { code, out } = await run(script);
    expect(code).toBe(0);
    expect(out).not.toContain('very-secret');
    return out;
  };

  test('tells a linked screen, an unlinked one and a silent service apart', async () => {
    expect(await report('{"mode":"local","managedBy":"signs.example"}')).toContain('reachable. This screen is linked to it.');
    expect(await report('{"mode":"local","managedBy":null}')).toContain('This screen is not linked yet');
    const silent = await report(null);
    expect(silent).toContain('Whether this screen is linked is unknown');
    expect(silent).not.toContain('not linked yet');
    expect(await report('{"mode":"local","managedBy":null}', '')).toContain('None configured');
  });

  test('shows inhibitors and watchdog restarts, or says there are none', async () => {
    const before = await report(null);
    expect(before).toContain('Billboard idle:sleep');
    expect(before).toContain('has not restarted the browser');
    await writeFile(path.join(dir, 'no-inhibitors'), '');
    await mkdir(path.join(dir, 'run/watchdog'), { recursive: true });
    await writeFile(path.join(dir, 'run/watchdog/restarts'), '1800000000000\n');
    const after = await report(null);
    expect(after).toContain('Could not list inhibitors.');
    expect(after).toMatch(/last restarted the browser at .*2027/);
  });
});

describe('the kiosk session', () => {
  let script: string;

  beforeEach(async () => {
    // kiosk.sh finds Node beside itself, so the whole script goes to the pretend computer.
    const release = path.join(dir, 'release');
    await mkdir(release, { recursive: true });
    await cp('deploy/kiosk/kiosk.sh', path.join(release, 'kiosk.sh'));
    script = path.join(release, 'kiosk.sh');
    // A fake Node that always says the service is healthy, so the wait loop ends at once.
    await writeFile(path.join(release, 'node'), '#!/bin/bash\nexit 0\n');
    await chmod(path.join(release, 'node'), 0o755);
    await fake('google-chrome-stable', 'echo "$*" >> "$M/chrome-args"');
    await fake('systemd-inhibit', `
      echo "$*" >> "$M/inhibit-args"
      [ -f "$M/inhibit-denied" ] && { echo "Failed to inhibit: Access denied" >&2; exit 1; }
      for ((i = 1; i <= $#; i++)); do case "\${!i}" in -*) ;; *) exec "\${@:i}" ;; esac; done`);
  });

  test('holds an idle and sleep inhibitor around Chrome, and dies with it', async () => {
    const result = await run(script, { HOME: dir });
    expect(result.code).toBe(0);
    const inhibit = (await readFile(path.join(dir, 'inhibit-args'), 'utf8')).trim().split('\n');
    expect(inhibit).toHaveLength(2); // the probe, then the real run
    for (const line of inhibit) {
      expect(line).toMatch(/^--what=idle:sleep --mode=block --who=Billboard --why=Billboard-kiosk-playback (true|google-chrome-stable)/);
    }
    const chrome = (await readFile(path.join(dir, 'chrome-args'), 'utf8')).trim();
    expect(chrome).toContain('--kiosk');
    expect(chrome).toContain('/player/?screen');
  });

  test('keeps playing without an inhibitor when the session is not allowed one', async () => {
    await writeFile(path.join(dir, 'inhibit-denied'), '');
    const result = await run(script, { HOME: dir });
    expect(result.code).toBe(0);
    expect(result.out).toMatch(/could not block system sleep/);
    const chrome = (await readFile(path.join(dir, 'chrome-args'), 'utf8')).trim();
    expect(chrome).toContain('--kiosk');
    expect(chrome).toContain('/player/?screen');
  });

  test('extra Chrome flags from settings still reach Chrome, before the address', async () => {
    const result = await run(script, { HOME: dir, BILLBOARD_CHROME_FLAGS: '--lang=sv --force-device-scale-factor=1.5' });
    expect(result.code).toBe(0);
    const chrome = (await readFile(path.join(dir, 'chrome-args'), 'utf8')).trim();
    expect(chrome).toMatch(/--lang=sv --force-device-scale-factor=1\.5 .*\/player\/\?screen$/);
  });
});

describe('connecting to Wi-Fi', () => {
  let script: string;
  const settings = () => readFile(path.join(dir, 'wifi.yaml'), 'utf8').catch(() => '');
  beforeEach(async () => {
    script = path.join(dir, 'wifi.sh');
    await writeFile(script, (await readFile('deploy/kiosk/wifi.sh', 'utf8'))
      .replaceAll('/etc/netplan/90-billboard-wifi.yaml', path.join(dir, 'wifi.yaml'))
      .replaceAll('/sys/class/net', path.join(dir, 'net')));
    await mkdir(path.join(dir, 'net/wlp1s0/wireless'), { recursive: true });
    await writeFile(path.join(dir, 'net/wlp1s0/operstate'), 'up\n');
    await fake('id', 'echo 0');
    await fake('wpa_supplicant', '');
    await fake('ip', 'echo "2: wlp1s0 inet 192.0.2.5/24"');
    await fake('netplan', 'echo "$1" >> "$M/netplan-log"; [ "$1" != generate ] || [ ! -e "$M/refuse" ]');
  });
  const connect = (network: string, password: string) => run(script, { BILLBOARD_WIFI_PASSWORD: password }, [network]);

  test('stores the network safely, and waits for a connection', async () => {
    const result = await connect("Ann's shop", "it's: #secret");
    expect(result).toMatchObject({ code: 0 });
    expect(result.out).toContain('Connected');
    expect(result.out).not.toContain('secret');
    expect(await settings()).toContain("    wlp1s0:\n      dhcp4: true\n      optional: true\n      access-points:\n        'Ann''s shop':\n          password: 'it''s: #secret'\n");
    expect((await stat(path.join(dir, 'wifi.yaml'))).mode & 0o777).toBe(0o600);
  });

  test('keeps the previous network when the new one is refused or not valid', async () => {
    await connect('Shop', 'long enough');
    const before = await settings();
    await writeFile(path.join(dir, 'refuse'), '');
    expect(await connect('Other', 'long enough')).toMatchObject({ code: 1 });
    await rm(path.join(dir, 'refuse'));
    for (const [network, password] of [['Other', 'short'], ['two\nlines', 'long enough'], ['', 'long enough']] as const) {
      expect(await connect(network, password)).toMatchObject({ code: 1 });
    }
    expect(await settings()).toBe(before);
  });

  test('says so when the computer has no Wi-Fi', async () => {
    await rm(path.join(dir, 'net'), { recursive: true });
    expect((await connect('Shop', 'long enough')).out).toContain('no Wi-Fi');
    expect(await settings()).toBe('');
  });
});

describe('the shipped units and what the installers accept', () => {
  test('the watchdog runs from the release, driven by the timer', async () => {
    const service = await readFile('deploy/kiosk/billboard-kiosk-watchdog.service', 'utf8');
    expect(service).toMatch(/^ExecStart=\/opt\/billboard\/current\/watchdog\.sh$/m);
    expect(service).toMatch(/^Type=oneshot$/m);
    const timer = await readFile('deploy/kiosk/billboard-kiosk-watchdog.timer', 'utf8');
    expect(timer).toMatch(/^Unit=billboard-kiosk-watchdog\.service$/m);
    expect(timer).toMatch(/^OnUnitActiveSec=/m);
  });

  test('the kiosk allows a text login, and the installers still accept the older formats of its unit', async () => {
    const unit = await readFile('deploy/kiosk/billboard-kiosk.service', 'utf8');
    expect(unit).toMatch(/^ExecStart=\/usr\/bin\/cage -s -- \/opt\/billboard\/current\/kiosk\.sh$/m);
    for (const name of ['install.sh', 'install-kiosk.sh', 'uninstall.sh', 'activate.sh', 'update.sh']) {
      const text = await readFile(path.join('deploy/kiosk', name), 'utf8');
      if (!['activate.sh', 'update.sh'].includes(name)) expect(text, name).toContain("'^ExecStart=(/usr/bin/cage (-s )?-- )?/opt/billboard/current/'");
      expect(text, name).toContain("'^ExecStart=/opt/billboard/current/watchdog\\.sh$'");
      expect(text, name).toContain("'^Unit=billboard-kiosk-watchdog\\.service$'");
    }
  });
});
