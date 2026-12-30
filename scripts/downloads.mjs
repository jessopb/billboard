// Packs dist/ as a signed release, for kiosks to download from the central server.
// Usage: node scripts/downloads.mjs FOLDER, with BILLBOARD_RELEASE_KEY_FILE and BILLBOARD_RELEASE_PUBLIC_KEY.
// Without a key the folder stays empty, and the server offers no downloads.
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { checkComputer, pack } from './package.mjs';

const SUMS = 'billboard-linux-x64.sha256';

function readKey(privateKey, publicKey) {
  if (!privateKey || !publicKey) throw new Error('Set both BILLBOARD_RELEASE_KEY and BILLBOARD_RELEASE_PUBLIC_KEY, or neither.');
  let key;
  try {
    key = createPrivateKey({ key: Buffer.from(privateKey, 'base64'), format: 'der', type: 'pkcs8' });
  } catch {
    // The original error is no help, and nothing about the key belongs in a build log.
    throw new Error('BILLBOARD_RELEASE_KEY is not a release key. Make one with deploy/server/release-key.mjs.');
  }
  if (key.asymmetricKeyType !== 'ed25519' || createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64') !== publicKey) {
    throw new Error('BILLBOARD_RELEASE_KEY and BILLBOARD_RELEASE_PUBLIC_KEY do not belong together.');
  }
  return key;
}

/** Fills an empty folder with a new release and what proves where it came from. Returns the archive's name. */
export function makeDownloads({ root, folder, privateKey, publicKey, ...options }) {
  const key = readKey(privateKey, publicKey);
  mkdirSync(folder, { recursive: true });
  if (readdirSync(folder).length > 0) throw new Error(`${folder} is not empty. Use a new folder.`);
  const installer = readFileSync(path.join(root, 'deploy/kiosk/update.sh'), 'utf8');
  if (!installer.includes("'@RELEASE_KEY@'")) throw new Error('update.sh has no place for the release key.');

  const archive = pack({ root, out: folder, ...options });
  const sums = `${createHash('sha256').update(readFileSync(archive)).digest('hex')}  ${path.basename(archive)}\n`;
  writeFileSync(path.join(folder, SUMS), sums);
  writeFileSync(path.join(folder, `${SUMS}.sig`), sign(null, Buffer.from(sums), key));
  writeFileSync(path.join(folder, 'install.sh'), installer.replace('@RELEASE_KEY@', () => publicKey));
  return path.basename(archive);
}

if (import.meta.main) {
  const folder = process.argv[2];
  if (!folder) throw new Error('Use: downloads.mjs FOLDER');
  const { BILLBOARD_RELEASE_KEY_FILE: keyFile, BILLBOARD_RELEASE_PUBLIC_KEY: publicKey = '' } = process.env;
  const privateKey = keyFile && existsSync(keyFile) ? readFileSync(keyFile, 'utf8').trim() : '';
  if (!privateKey && !publicKey) console.log('No release key, so this server will not offer the kiosk software. See docs/CENTRAL.md.');
  else if (process.arch !== 'x64') console.log('Kiosk software can only be packed on 64-bit Intel or AMD, so this server will not offer it.');
  else {
    checkComputer();
    console.log(`Signed ${makeDownloads({ root: path.resolve(import.meta.dirname, '..'), folder, privateKey, publicKey })}`);
  }
}
