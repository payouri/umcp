import { randomBytes } from 'node:crypto';
import { CREDENTIAL_NAME, decode, encodeKey, KEY_BYTES } from './master-key.ts';

/** The Keychain item's service: the name is the credential's, `universal-mcp-key`. */
export const KEYCHAIN_SERVICE = 'universal-mcp';

/** The part of `Bun.secrets` the master key needs: tests pass their own. */
export interface SecretStore {
  get(item: { service: string; name: string }): Promise<string | null>;
  set(item: { service: string; name: string; value: string }): Promise<void>;
  delete(item: { service: string; name: string }): Promise<boolean>;
}

const item = { service: KEYCHAIN_SERVICE, name: CREDENTIAL_NAME };
const source = `the Keychain item ${KEYCHAIN_SERVICE}/${CREDENTIAL_NAME}`;

/** The key in the Keychain. Rejects when there is none: a service never makes one. */
export async function readKeychainKey(store: SecretStore): Promise<Uint8Array> {
  const text = await store.get(item);
  if (text === null) {
    throw new Error(`${source} does not exist: run umcp install`);
  }
  return decode(text, source);
}

/** The key in the Keychain, made there on first use. */
export async function ensureKeychainKey(
  store: SecretStore,
): Promise<Uint8Array> {
  const text = await store.get(item);
  if (text !== null) return decode(text, source);
  const key = new Uint8Array(randomBytes(KEY_BYTES));
  await store.set({ ...item, value: encodeKey(key).trim() });
  return key;
}

export async function deleteKeychainKey(store: SecretStore): Promise<void> {
  await store.delete(item);
}
