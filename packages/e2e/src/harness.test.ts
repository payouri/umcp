import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { startBinary } from './harness.ts';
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
