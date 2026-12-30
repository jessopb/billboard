// Adds a key for signing kiosk releases to a settings file, unless it has one. Needs nothing but Node.
// Usage: node release-key.mjs ENV_FILE
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { closeSync, fsyncSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const NAMES = ['BILLBOARD_RELEASE_KEY', 'BILLBOARD_RELEASE_PUBLIC_KEY'];

const nameOn = (line) => line.split('=', 1)[0].trim().replace(/^export\s+/, '');

/** Whether two values are the halves of one signing key. */
function belongTogether(privateKey, publicKey) {
  try {
    const bytes = Buffer.from(privateKey, 'base64');
    // Decoding skips stray characters, such as a quote without its other half.
    if (bytes.toString('base64') !== privateKey) return false;
    const key = createPrivateKey({ key: bytes, format: 'der', type: 'pkcs8' });
    return key.asymmetricKeyType === 'ed25519' && createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64') === publicKey;
  } catch {
    return false;
  }
}

/**
 * Makes a key only when there clearly is none. Kiosks refuse updates signed with another key, so
 * anything unclear is left for the operator, without touching the file.
 */
function addKey(file) {
  const lines = readFileSync(file, 'utf8').trimEnd().split('\n');
  const values = NAMES.map((name) => {
    const found = lines.filter((line) => nameOn(line) === name);
    if (found.length > 1) throw new Error(`${file} has ${name} more than once. Keep the right one, then run this again.`);
    if (found.length === 0) return '';
    if (!found[0].includes('=')) throw new Error(`${file} has ${name} without a value. Add = after it if there is no key yet, then run this again.`);
    const value = found[0].slice(found[0].indexOf('=') + 1).trim();
    return /^(['"])(.*)\1$/.exec(value)?.[2] ?? value;
  });
  if (values.every(Boolean)) {
    if (!belongTogether(...values)) throw new Error(`The two halves of the release key in ${file} do not belong together. Restore both from a backup. Only if there is none, clear both to make a new key.`);
    return console.log('# Using the existing key for signing kiosk releases.');
  }
  if (values.some(Boolean)) {
    const [present, missing] = values[0] ? NAMES : NAMES.toReversed();
    throw new Error(`${file} has ${present} but not the other half of the key. Restore ${missing} from a backup. Only if there is none, clear both to make a new key.`);
  }

  const { privateKey, publicKey } = generateKeyPairSync('ed25519', { privateKeyEncoding: { format: 'der', type: 'pkcs8' }, publicKeyEncoding: { format: 'der', type: 'spki' } });
  const wanted = new Map([privateKey, publicKey].map((key, i) => [NAMES[i], `${NAMES[i]}=${key.toString('base64')}`]));
  const kept = lines.flatMap((line) => {
    const name = nameOn(line);
    if (!NAMES.includes(name)) return [line];
    const setting = wanted.get(name);
    wanted.delete(name);
    return setting ? [setting] : [];
  });

  // In one step, readable by its owner only.
  const target = realpathSync(file);
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    const handle = openSync(temporary, 'wx', 0o600);
    try {
      writeFileSync(handle, `${[...kept, ...wanted.values()].join('\n')}\n`);
      fsyncSync(handle);
    } finally {
      closeSync(handle);
    }
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  console.log(`# Made a key for signing kiosk releases, in ${file}. Keep a private backup: without it, kiosks refuse updates.`);
}

try {
  if (!process.argv[2]) throw new Error('Use: release-key.mjs ENV_FILE');
  addKey(process.argv[2]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
