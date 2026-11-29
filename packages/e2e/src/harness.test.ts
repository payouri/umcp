import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { freePort, startBinary, waitFor } from './harness.ts';
import { umcpBin } from './umcp-bin.ts';

test.skipIf(!existsSync(umcpBin()))(
  'startBinary fails when a configured server does not start',
  async () => {
    const attempt = startBinary({
      mcpServers: {
        broken: { command: process.execPath, args: ['/nonexistent.ts'] },
      },
    });
    const error = await attempt.then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(String(error)).toMatch(/did not start broken/);
  },
  30_000,
);

test('freePort gives a port that can be bound', async () => {
  const port = await freePort();
  const server = createServer();
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  await new Promise((done) => server.close(done));
  expect(port).toBeGreaterThan(0);
});

test('waitFor retries until the check returns a value, and a throw is not ready', async () => {
  let calls = 0;
  const found = await waitFor(
    () => {
      calls += 1;
      if (calls === 1) throw new Error('not yet');
      return calls < 3 ? undefined : calls;
    },
    'three calls',
    { stepMs: 1 },
  );
  expect(found).toBe(3);
});

test('waitFor names what it waited for when time runs out', async () => {
  const attempt = waitFor(() => undefined, 'a thing that never comes', {
    ms: 20,
    stepMs: 5,
  });
  const error = await attempt.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(String(error)).toMatch(/timed out: a thing that never comes/);
});
