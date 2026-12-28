import path from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { Accounts } from './accounts.ts';
import { prepareDataDir } from './app.ts';
import { buildCentralApp } from './centralApp.ts';
import { listen } from './listen.ts';

/** The central service, and the commands that manage its accounts. Runs from the built `dist/` folder. */
const here = import.meta.dirname;
const dataDir = process.env.BILLBOARD_DATA_DIR;
if (!dataDir) throw new Error('Set BILLBOARD_DATA_DIR to the folder that holds the accounts.');
const sampleDir = path.join(here, 'sample');

/** Typed or piped in, and never shown or passed as an argument, where other programs could see it. */
async function askPassword(): Promise<string> {
  const terminal = Boolean(process.stdin.isTTY);
  if (terminal) process.stderr.write('Password: ');
  const lines = createInterface({ input: process.stdin, output: new Writable({ write: (_chunk, _encoding, done) => done() }), terminal });
  const password = await new Promise<string>((resolve) => {
    lines.once('line', resolve);
    lines.once('close', () => resolve(''));
  });
  lines.close();
  if (terminal) process.stderr.write('\n');
  return password;
}

async function serve(): Promise<void> {
  const port = Number(process.env.BILLBOARD_PORT ?? 3000);
  const app = await buildCentralApp({
    dataDir: dataDir!,
    sampleDir,
    fontsDir: path.join(here, 'fonts'),
    pairingCodes: process.env.BILLBOARD_PAIRING_CODES !== 'off',
    web: {
      studioDir: path.join(here, 'studio'),
      playerDir: path.join(here, 'player'),
      allowedHosts: (process.env.BILLBOARD_ALLOWED_HOSTS ?? '').split(',').map((host) => host.trim()).filter(Boolean),
    },
  });
  await listen(app, port, process.env.BILLBOARD_HOST);
  console.log(`Billboard central service: port ${port}, ${app.accounts.list().length} accounts (data in ${dataDir})`);
}

/** The service may have been started only a moment ago. */
async function waitForService(): Promise<void> {
  for (let tries = 0; tries < 60; tries++) {
    if (await fetch(`http://localhost:${process.env.BILLBOARD_PORT ?? 3000}/api/health`).then(({ ok }) => ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('The service did not start within 30 seconds.');
}

async function manage(command: string, username: string | undefined): Promise<void> {
  if (command === 'bootstrap') await waitForService();
  const accounts = new Accounts(dataDir!);
  try {
    if (command === 'accounts') for (const account of accounts.list()) console.log(account.username);
    else if (command === 'add' && username) {
      const account = await accounts.create(username, await askPassword());
      await prepareDataDir(accounts.dataDirOf(account.id), sampleDir);
      console.log(`Added ${account.username}.`);
    } else if (command === 'bootstrap' && username) {
      const account = await accounts.createFirst(username, await askPassword(), (folder) => prepareDataDir(folder, sampleDir));
      console.log(account ? `Created the first account, ${account.username}.` : 'There are accounts already, so the first-account settings were not used. Nothing was changed.');
    } else if (command === 'password' && username) {
      await accounts.setPassword(username, await askPassword());
      console.log(`Changed. ${username} is signed out everywhere.`);
    } else throw new Error('Use: central.js [accounts | add NAME | bootstrap NAME | password NAME]. Without a command, it starts the service.');
  } finally {
    accounts.close();
  }
}

const [command, username] = process.argv.slice(2);
if (command === undefined) await serve();
else {
  await manage(command, username).catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
