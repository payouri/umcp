import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { umcpBin } from './umcp-bin.ts';

// Runs on the compiled binary, so it needs `bun run build` first (test:e2e does it).
test.skipIf(!existsSync(umcpBin()))(
  'the binary prints its help without argument',
  () => {
    const result = spawnSync(umcpBin(), [], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('umcp serve');
  },
);
