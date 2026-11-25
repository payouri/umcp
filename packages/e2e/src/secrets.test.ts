import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { type Health, SECRET_NAME_PATTERN } from '@umcp/contracts';
import { echoMcpServers, type RunningBinary, startBinary } from './harness.ts';
import { umcpBin } from './umcp-bin.ts';

// The Vault on the compiled binary: the real key file of dev, WebCrypto in the
// bundle, and the `0600` file the Gateway writes.
let binary: RunningBinary;

beforeAll(async () => {
  if (!existsSync(umcpBin())) {
    throw new Error(`no binary at ${umcpBin()}: run "bun run build" first`);
  }
  binary = await startBinary({
    configText: JSON.stringify({
      mcpServers: {
        echo: {
          ...echoMcpServers.echo,
          env: { API_KEY: `\${secret:echo/API_KEY}` },
        },
      },
    }),
    allowDegraded: true,
  });
});
afterAll(async () => {
  await binary?.stop();
});

const call = (method: string, path: string, body?: unknown) =>
  fetch(`${binary.origin}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${binary.token}`,
      ...(body !== undefined && { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const health = async () =>
  (await (await call('GET', '/health')).json()) as Health;

test('the entry waits for its Secret, then a PUT writes a 0600 Vault that holds no clear value', async () => {
  expect(SECRET_NAME_PATTERN.test('echo/API_KEY')).toBe(true);
  expect((await health()).servers.echo).toMatchObject({
    state: 'config_missing',
    missing: ['echo/API_KEY'],
  });

  const put = await call('PUT', '/api/secrets/echo%2FAPI_KEY', {
    value: 'e2e-very-secret-value',
  });
  expect(put.status).toBe(200);
  expect((await health()).servers.echo?.state).toBe('sleeping');

  const vault = join(binary.dir, 'universal-mcp', 'secrets.json');
  expect((await stat(vault)).mode & 0o777).toBe(0o600);
  const text = await readFile(vault, 'utf8');
  expect(text).toContain('echo/API_KEY');
  expect(text).not.toContain('e2e-very-secret-value');
  // The dev provider created its key file next to the Vault.
  const key = join(binary.dir, 'universal-mcp', 'master.key');
  expect((await stat(key)).mode & 0o777).toBe(0o600);

  const list = await (await call('GET', '/api/secrets')).text();
  expect(list).toContain('echo/API_KEY');
  expect(list).not.toContain('e2e-very-secret-value');
});

test('the compiled binary exports an age file and restores it, with age-encryption bundled', async () => {
  await call('PUT', '/api/secrets/backup%2FKEY', { value: 'backup-value-xyz' });
  const exported = await call('POST', '/api/backup/export', {
    passphrase: 'e2e passphrase',
  });
  expect(exported.status).toBe(200);
  expect(exported.headers.get('content-disposition')).toContain(
    'umcp-secrets-',
  );
  const file = Buffer.from(await exported.arrayBuffer());
  expect(file.subarray(0, 21).toString()).toBe('age-encryption.org/v1');
  expect(file.toString('latin1')).not.toContain('backup-value-xyz');

  await call('DELETE', '/api/secrets/backup%2FKEY');
  const restored = await call('POST', '/api/backup/restore', {
    file: file.toString('base64'),
    passphrase: 'e2e passphrase',
  });
  expect(restored.status).toBe(200);
  expect(await restored.text()).toContain('backup/KEY');
}, 60_000);
