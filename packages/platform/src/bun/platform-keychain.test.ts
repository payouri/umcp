import { expect, test } from 'bun:test';
import { createBunPlatform } from './index.ts';
import type { SecretStore } from './keychain.ts';

const store = (): SecretStore => {
  const items = new Map<string, string>();
  return {
    get: ({ name }) => Promise.resolve(items.get(name) ?? null),
    set: ({ name, value }) => {
      items.set(name, value);
      return Promise.resolve();
    },
    delete: ({ name }) => Promise.resolve(items.delete(name)),
  };
};

test('under launchd the service reads the key the install put in the Keychain', async () => {
  const secrets = store();
  const installer = createBunPlatform({ secrets, env: {}, os: 'darwin' });
  const made = await installer.keychainMasterKey();
  const service = createBunPlatform({
    secrets,
    env: { UMCP_KEY_SOURCE: 'keychain' },
    os: 'darwin',
  });
  expect(Buffer.from(await service.masterKey()).equals(made)).toBe(true);
});

test('os and isolation follow the host: no cgroup means a process group', () => {
  const platform = createBunPlatform({
    env: {},
    os: 'darwin',
    cgroup: { selfFile: '/nonexistent/cgroup' },
  });
  expect(platform.os).toBe('darwin');
  expect(platform.isolation).toBe('process-group');
});
