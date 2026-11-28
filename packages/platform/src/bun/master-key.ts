import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

type Env = Readonly<Record<string, string | undefined>>;

/** The credential name `LoadCredentialEncrypted=` gives the master key. */
export const CREDENTIAL_NAME = 'universal-mcp-key';

/** Names the file of a mounted secret (Docker): the key is read there, never created. */
export const KEY_FILE_VARIABLE = 'UMCP_MASTER_KEY_FILE';

export const KEY_BYTES = 32;

/** The key file of dev and tests, beside the Vault. */
export function devKeyPath(env: Env, home: string): string {
  const base = env.XDG_DATA_HOME
    ? env.XDG_DATA_HOME
    : join(home, '.local', 'share');
  return join(base, 'universal-mcp', 'master.key');
}

/** A key is 32 bytes, written as base64 text. */
export function decode(text: string, source: string): Uint8Array {
  const key = Buffer.from(text.trim(), 'base64');
  if (key.length !== KEY_BYTES) {
    throw new Error(
      `${source} must hold ${KEY_BYTES} bytes as base64, it holds ${key.length}`,
    );
  }
  return new Uint8Array(key);
}

/** Set by the launchd plist: the master key is in the Keychain, not a credential. */
export const KEY_SOURCE_VARIABLE = 'UMCP_KEY_SOURCE';

/**
 * The master key, from the first source the environment names: the Keychain
 * when `$UMCP_KEY_SOURCE` is `keychain` (read through `keychain`, which
 * `keychain.ts` supplies: it imports this file, so this one cannot import it),
 * then `$UMCP_MASTER_KEY_FILE` names the file of a secret mounted in
 * a container. `$CREDENTIALS_DIRECTORY` is set by systemd for a service
 * that declares the credential: the key is read there, never created. With no
 * such directory, a key file under `$XDG_DATA_HOME` is read, and created with
 * mode 0600 on first use.
 */
export async function readMasterKey(
  env: Env,
  home: string = homedir(),
  keychain?: () => Promise<Uint8Array>,
): Promise<Uint8Array> {
  if (env[KEY_SOURCE_VARIABLE] === 'keychain') {
    if (keychain === undefined) {
      throw new Error(
        `${KEY_SOURCE_VARIABLE}=keychain needs a Keychain reader`,
      );
    }
    return keychain();
  }
  if (env[KEY_FILE_VARIABLE]) {
    const path = env[KEY_FILE_VARIABLE];
    return decode(await readFile(path, 'utf8'), path);
  }
  if (env.CREDENTIALS_DIRECTORY) {
    const path = join(env.CREDENTIALS_DIRECTORY, CREDENTIAL_NAME);
    return decode(await readFile(path, 'utf8'), path);
  }
  const path = devKeyPath(env, home);
  try {
    return decode(await readFile(path, 'utf8'), path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const key = randomBytes(KEY_BYTES);
  try {
    await writeFile(path, `${key.toString('base64')}\n`, {
      mode: 0o600,
      flag: 'wx',
    });
    return new Uint8Array(key);
  } catch (error) {
    // Another start wrote it first: that key is the one.
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return decode(await readFile(path, 'utf8'), path);
  }
}

/** The text a key is stored as: what `decode` reads back. */
export const encodeKey = (key: Uint8Array): string =>
  `${Buffer.from(key).toString('base64')}\n`;
