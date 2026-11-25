import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { umcpBin } from './umcp-bin.ts';

// Runs on the compiled binary, so it needs `bun run build` first (test:e2e does it).
test.skipIf(!existsSync(umcpBin()))(
  'the binary embeds the production build of React',
  () => {
    const binary = readFileSync(umcpBin()).toString('latin1');
    expect(binary).not.toContain('react.development');
    expect(binary).not.toContain('Download the React DevTools');
  },
);
