import path from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { Accounts } from './accounts.ts';
import { prepareDataDir } from './app.ts';
import { buildCentralApp } from './centralApp.ts';
import { listen } from './listen.ts';
import { contactProblem } from './sitePages.ts';

/** The central service, and the commands that manage who can sign in. Runs from the built `dist/` folder. */
const here = import.meta.dirname;
const dataDir = process.env.BILLBOARD_DATA_DIR;
if (!dataDir) throw new Error('Set BILLBOARD_DATA_DIR to the folder that holds the customers.');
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
  const contactEmail = process.env.BILLBOARD_CONTACT_EMAIL?.trim();
  const app = await buildCentralApp({
    dataDir: dataDir!,
    sampleDir,
    fontsDir: path.join(here, 'fonts'),
    siteDir: path.join(here, 'site'),
    contactEmail,
    downloadsDir: path.join(here, 'downloads'),
    pairingCodes: process.env.BILLBOARD_PAIRING_CODES !== 'off',
    web: {
      studioDir: path.join(here, 'studio'),
      playerDir: path.join(here, 'player'),
      allowedHosts: (process.env.BILLBOARD_ALLOWED_HOSTS ?? '').split(',').map((host) => host.trim()).filter(Boolean),
    },
  });
  await listen(app, port, process.env.BILLBOARD_HOST);
  console.log(`Billboard central service: port ${port}, ${app.accounts.customers().length} customers (data in ${dataDir})`);
  const problem = contactProblem(contactEmail);
  if (problem) console.log(problem);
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
    if (command === 'accounts') {
      const paused = new Map(accounts.customers().filter(({ status }) => status !== 'active').map(({ id, status }) => [id, status]));
      for (const { username: name, admin, customerId } of accounts.list()) {
        const note = admin ? 'administrator' : paused.get(customerId!);
        console.log(note ? `${name} (${note})` : name);
      }
    }
    else if (command === 'add' && username) {
      const user = await accounts.createCustomer(username, await askPassword(), (folder) => prepareDataDir(folder, sampleDir));
      console.log(`Added ${user.username}.`);
    } else if (command === 'add-admin' && username) {
      const user = await accounts.createAdmin(username, await askPassword());
      console.log(`Added ${user.username} as an administrator.`);
    } else if (command === 'remove-admin' && username) {
      accounts.removeAdmin(username);
      console.log(`Removed ${username}.`);
    } else if (command === 'log') {
      for (const { at, actor, action, username: name } of accounts.log()) console.log(`${new Date(at).toISOString()}  ${actor}  ${action}  ${name}`);
    } else if (command === 'bootstrap' && username) {
      const user = await accounts.createFirstAdmin(username, await askPassword());
      if (user) console.log(`Created the administrator, ${user.username}.`);
      else if (accounts.list().some(({ admin }) => admin)) console.log('There is an administrator already, so the saved login was not used. Nothing was changed.');
      else console.log('There are customers but no administrator. Nobody was changed. Add an administrator, with a name that is not in use yet: make add-admin name=NAME (or without Make: node /app/central.js add-admin NAME)');
    } else if (command === 'password' && username) {
      await accounts.setPassword(username, await askPassword());
      console.log(`Changed. ${username} is signed out everywhere.`);
    } else throw new Error('Use: central.js [accounts | add NAME | password NAME | add-admin NAME | remove-admin NAME | bootstrap NAME | log]. Without a command, it starts the service.');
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
