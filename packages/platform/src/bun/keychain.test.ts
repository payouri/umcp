import { expect, test } from 'bun:test';
import {
  deleteKeychainKey,
  ensureKeychainKey,
  KEYCHAIN_SERVICE,
  readKeychainKey,
  type SecretStore,
} from './keychain.ts';
import { KEY_BYTES } from './master-key.ts';

function memoryStore(): SecretStore & { items: Map<string, string> } {
  const items = new Map<string, string>();
  const keyOf = ({ service, name }: { service: string; name: string }) =>
    `${service}/${name}`;
  return {
    items,
    get: (item) => Promise.resolve(items.get(keyOf(item)) ?? null),
    set(item) {
      items.set(keyOf(item), item.value);
      return Promise.resolve();
    },
    delete: (item) => Promise.resolve(items.delete(keyOf(item))),
  };
}

test('makes a 32-byte key on first use, under universal-mcp/universal-mcp-key', async () => {
  const store = memoryStore();
  const key = await ensureKeychainKey(store);
  expect(key.length).toBe(KEY_BYTES);
  expect([...store.items.keys()]).toEqual([
    `${KEYCHAIN_SERVICE}/universal-mcp-key`,
  ]);
});

test('reads the same key after, from either entry point', async () => {
  const store = memoryStore();
  const made = await ensureKeychainKey(store);
  expect(Buffer.from(await ensureKeychainKey(store)).equals(made)).toBe(true);
  expect(Buffer.from(await readKeychainKey(store)).equals(made)).toBe(true);
});

test('a service never makes the key: an empty Keychain rejects', async () => {
  const error = await readKeychainKey(memoryStore()).catch((e: unknown) => e);
  expect(String(error)).toContain('run umcp install');
});

test('an item that is not a 32-byte key is refused', async () => {
  const store = memoryStore();
  store.items.set(`${KEYCHAIN_SERVICE}/universal-mcp-key`, 'c2hvcnQ=');
  const error = await readKeychainKey(store).catch((e: unknown) => e);
  expect(String(error)).toContain('must hold 32 bytes');
});

test('delete removes the item and tolerates its absence', async () => {
  const store = memoryStore();
  await ensureKeychainKey(store);
  await deleteKeychainKey(store);
  expect(store.items.size).toBe(0);
  await deleteKeychainKey(store);
});
