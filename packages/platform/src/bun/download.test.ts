import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HttpServer } from '../platform.ts';
import { createBunPlatform } from './index.ts';

const platform = createBunPlatform();
const BODY = 'archive bytes';
const SHA = createHash('sha256').update(BODY).digest('hex');
let server: HttpServer;
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'umcp-download-'));
  server = await platform.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) =>
      new URL(request.url).pathname === '/ok'
        ? new Response(BODY)
        : new Response('gone', { status: 404 }),
  });
});
afterEach(async () => {
  await server.stop();
  await rm(dir, { recursive: true, force: true });
});

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

test('writes the file when the SHA-256 matches', async () => {
  const destination = join(dir, 'a.tgz');
  await platform.download({
    url: `http://127.0.0.1:${server.port}/ok`,
    sha256: SHA,
    destination,
  });
  expect(await readFile(destination, 'utf8')).toBe(BODY);
});

test('rejects and leaves no file when the SHA-256 differs', async () => {
  const destination = join(dir, 'a.tgz');
  const error = await platform
    .download({
      url: `http://127.0.0.1:${server.port}/ok`,
      sha256: '0'.repeat(64),
      destination,
    })
    .then(
      () => undefined,
      (caught: unknown) => caught,
    );
  expect(String(error)).toContain('SHA-256');
  expect(await exists(destination)).toBe(false);
});

test('rejects on an HTTP error', async () => {
  const error = await platform
    .download({
      url: `http://127.0.0.1:${server.port}/missing`,
      sha256: SHA,
      destination: join(dir, 'b.tgz'),
    })
    .then(
      () => undefined,
      (caught: unknown) => caught,
    );
  expect(String(error)).toContain('404');
});
