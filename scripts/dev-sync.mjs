// Runs a central service and a kiosk that follows it, both on this computer, from the built dist/.
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const central = { ...process.env, BILLBOARD_DATA_DIR: path.join(root, 'data/sync-central'), BILLBOARD_PORT: '3200', BILLBOARD_ALLOWED_HOSTS: '', BILLBOARD_CONTACT_EMAIL: 'sales@example.com' };
const kiosk = { ...process.env, BILLBOARD_DATA_DIR: path.join(root, 'data/sync-kiosk'), BILLBOARD_PORT: '3300', BILLBOARD_ALLOWED_HOSTS: '', BILLBOARD_SERVER: 'http://localhost:3200', BILLBOARD_SETUP_KEY: '' };
const node = ['--disable-warning=ExperimentalWarning'];

// Fails harmlessly when the account is already there. This password is only for trying things out.
spawnSync(process.execPath, [...node, 'dist/central.js', 'add', 'demo'], { cwd: root, env: central, input: 'demo password\n' });
const children = [['dist/central.js', central], ['dist/server.js', kiosk]].map(([file, env]) => spawn(process.execPath, [...node, file], { cwd: root, env, stdio: ['ignore', 'inherit', 'inherit'] }));
const stop = () => children.forEach((child) => child.kill());
for (const child of children) child.on('exit', stop);
process.on('SIGINT', stop).on('SIGTERM', stop);
console.log(`
The front page:        http://localhost:3200
Studio on the server:  http://localhost:3200/login   (demo / demo password)
The kiosk's screen:    http://localhost:3300/player/?screen
Press Ctrl+C to stop both.
`);
