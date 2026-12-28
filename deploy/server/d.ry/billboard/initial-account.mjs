// The service administrator's login: asked for by `make config`, created by `make install`.
//
// The password only ever travels through files and stdin. It is never an argument, an environment
// variable, a Make variable or part of a message. Needs nothing but Node.
import { spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

const USERNAME = 'BILLBOARD_INITIAL_USERNAME';
const PASSWORD = 'BILLBOARD_INITIAL_PASSWORD';
// The same rules as the service, which checks again.
const VALID_USERNAME = /^[A-Za-z0-9][A-Za-z0-9._@+-]{1,79}$/;
const USERNAME_HELP = 'Use 2 to 80 letters, digits or . _ @ + - for the username.';
const MANUAL = 'make add-admin name=NAME';

/** Something the operator can act on. Shown without a stack trace. */
class Problem extends Error {}

const nameOn = (line) => line.trim().split('=', 1)[0];

/** Values as written, with quotes around them removed. The last one wins, as in Compose. */
function readSettings(envFile) {
  const values = {};
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const name = nameOn(line);
    if (![USERNAME, PASSWORD].includes(name) || !line.includes('=')) continue;
    const value = line.trim().slice(name.length + 1);
    values[name] = /^(['"])(.*)\1$/.exec(value)?.[2] ?? value;
  }
  return { username: values[USERNAME] ?? '', password: values[PASSWORD] ?? '' };
}

/** Replaces a file in one step, readable by its owner only. */
function writePrivate(file, text) {
  const target = existsSync(file) ? realpathSync(file) : file;
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    const handle = openSync(temporary, 'wx', 0o600);
    try {
      writeFileSync(handle, text);
      fsyncSync(handle);
    } finally {
      closeSync(handle);
    }
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

function saveSettings(envFile, username, password) {
  // Compose reads this file too. Outside quotes it would act on characters such as $.
  const wanted = new Map([[USERNAME, username], [PASSWORD, /^[\w.@+-]*$/.test(password) ? password : `'${password}'`]]);
  const lines = [];
  for (const line of readFileSync(envFile, 'utf8').trimEnd().split('\n')) {
    const name = nameOn(line);
    if (![USERNAME, PASSWORD].includes(name)) lines.push(line);
    else if (wanted.has(name)) {
      lines.push(`${name}=${wanted.get(name)}`);
      wanted.delete(name);
    }
  }
  for (const [name, value] of wanted) lines.push(`${name}=${value}`);
  writePrivate(envFile, `${lines.join('\n')}\n`);
}

/** Asks one question in d.rymcg.tech's style. A hidden answer is not shown while typing. */
function ask(question, { suggestion = '', hidden = false } = {}) {
  return new Promise((resolve, reject) => {
    const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
    const lines = createInterface({ input: process.stdin, output: hidden ? silent : process.stdout, terminal: true, historySize: 0 });
    lines.once('line', (answer) => {
      resolve(answer);
      lines.close();
      if (hidden) process.stdout.write('\n');
    });
    // Ctrl+C or Ctrl+D. Does nothing after an answer.
    lines.once('close', () => reject(new Problem('\nCancelled.')));
    // Typing is already hidden by the time the question appears.
    console.log(question);
    if (hidden) process.stdout.write(': ');
    else {
      lines.setPrompt(': ');
      lines.prompt();
      lines.write(suggestion);
    }
  });
}

async function askUsername(existing) {
  for (;;) {
    const username = (await ask(`${USERNAME}: Enter the username of the service administrator, or leave it blank to add one yourself later (eg. admin)`, { suggestion: existing || 'admin' })).trim();
    if (!username || VALID_USERNAME.test(username)) return username.toLowerCase();
    console.log(USERNAME_HELP);
  }
}

function problemWith(password) {
  if (password.length < 10 || password.length > 200) return 'Use a password of 10 to 200 characters.';
  if (/['\\\p{C}\p{Zl}\p{Zp}]/u.test(password)) return "The password can't contain ' or \\ or invisible characters.";
}

function generatePassword() {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from({ length: 24 }, () => letters[randomInt(letters.length)]).join('');
}

async function askPassword(envFile) {
  for (;;) {
    const password = await ask(`${PASSWORD}: Enter a password of at least 10 characters (leave blank to generate a random one)`, { hidden: true });
    if (!password) {
      console.log(`# Generated a password. To see it, open ${path.resolve(envFile)} and look for ${PASSWORD}.`);
      return generatePassword();
    }
    const problem = problemWith(password);
    if (problem) console.log(problem);
    else if ((await ask('Enter it again', { hidden: true })) !== password) console.log('Those two were different.');
    else return password;
  }
}

function loadPasswords(file) {
  if (!existsSync(file)) return {};
  const refuse = (reason) => new Problem(`${file} ${reason}, so it was left as it is. Repair or move it, then run make config again.`);
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // The original message could quote a password.
    throw refuse('is not valid JSON');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data) || !Object.values(data).every(Array.isArray)) throw refuse('does not have the layout d.rymcg.tech uses');
  return data;
}

function exportPassword(envFile, scripts, username, password) {
  const { DRT_ENV_DIR, DEFAULT_SAVE_CLEARTEXT_PASSWORDS_JSON } = process.env;
  const folder = DRT_ENV_DIR ? path.join(DRT_ENV_DIR, path.basename(process.cwd())) : process.cwd();
  const file = path.join(folder, 'passwords.json');
  const question = `Would you like to export the administrator's username and cleartext password to the file ${file}`;
  const { status } = spawnSync(path.join(scripts, 'confirm'), [DEFAULT_SAVE_CLEARTEXT_PASSWORDS_JSON === 'true' ? 'yes' : 'no', question, '?'], { stdio: 'inherit' });
  if (status === 1) return;
  if (status !== 0) throw new Problem("Cancelled. The administrator's login is saved, but not exported.");
  const data = loadPasswords(file);
  const key = path.basename(envFile).replace(/^\.env_/, '');
  data[key] = [...(data[key] ?? []).filter((entry) => entry?.username !== username), { username, password }];
  mkdirSync(folder, { recursive: true });
  writePrivate(file, `${JSON.stringify(data, null, 2)}\n`);
  console.log(`# Saved to ${file}`);
}

async function configure(envFile, scripts) {
  if (!process.stdin.isTTY) throw new Problem('make config asks questions, so run it in a terminal.');
  const settings = readSettings(envFile);
  const username = await askUsername(settings.username);
  if (!username) {
    saveSettings(envFile, '', '');
    console.log(`# No administrator. After installing, add one with: ${MANUAL}`);
    return;
  }
  if (settings.password) console.log(`# Using existing password for ${PASSWORD}`);
  const password = settings.password || (await askPassword(envFile));
  saveSettings(envFile, username, password);
  console.log(`# ${path.resolve(envFile)} contains this password as plain text, even if you don't export it below. Only you can read the file.`);
  exportPassword(envFile, scripts, username, password);
}

function install(envFile) {
  const { username, password } = readSettings(envFile);
  if (!username && !password) {
    console.log(`There is no public sign-up. If there is no administrator yet, add one with: ${MANUAL}`);
    return;
  }
  if (!username || !password) {
    console.log(`The administrator was not set up, because ${username ? PASSWORD : USERNAME} is blank in ${envFile}.`);
    console.log(`Run make config and make install again, or add an administrator with: ${MANUAL}`);
    return;
  }
  if (!VALID_USERNAME.test(username)) throw new Problem(`${USERNAME} in ${envFile} can't be used. ${USERNAME_HELP}`);
  const command = `exec -T billboard node /app/central.js bootstrap ${username}`;
  const { status } = spawnSync('make', ['--no-print-directory', 'docker-compose-lifecycle-cmd', 'QUIET=true', `EXTRA_ARGS=${command}`], { input: `${password}\n`, stdio: ['pipe', 'inherit', 'inherit'] });
  if (status !== 0) {
    throw new Problem(`The administrator could not be checked or created. The reason is above; make logs may say more.\nThen run make install again, or add an administrator with: ${MANUAL}`);
  }
}

const [action, envFile, scripts] = process.argv.slice(2);
try {
  if (action === 'configure' && scripts) await configure(envFile, scripts);
  else if (action === 'install' && envFile) install(envFile);
  else throw new Problem('Use: initial-account.mjs configure ENV_FILE D_RY_SCRIPTS | install ENV_FILE');
} catch (error) {
  if (!(error instanceof Problem)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
