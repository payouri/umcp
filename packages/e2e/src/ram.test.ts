import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type RunningBinary, startBinary } from './harness.ts';
import { umcpBin } from './umcp-bin.ts';

// Regression guard for the resting RAM ceiling (spec section 16.3), on the
// compiled binary. The full version (five clients, back to rest) comes later.
const RESTING_CEILING_MIB = 100;
// A short settle time after start, so the Gateway has finished launching.
const SETTLE_MS = 30_000;

const echoServer = join(
  import.meta.dir,
  '../../gateway/test/fixtures/echo-server.ts',
);

/** PSS in Mio, from the text of `/proc/<pid>/smaps_rollup` (its values are in kB). */
function pssMiB(smapsRollup: string): number {
  const match = /^Pss:\s+(\d+) kB$/m.exec(smapsRollup);
  if (match === null) {
    throw new Error(`no Pss line in smaps_rollup:\n${smapsRollup}`);
  }
  return Number(match[1]) / 1024;
}

test('the smaps_rollup parser reads Pss in kB as Mio', () => {
  const rollup = [
    'Rss:              40960 kB',
    'Pss:              10240 kB',
    'Pss_Anon:          8192 kB',
  ].join('\n');
  expect(pssMiB(rollup)).toBe(10);
});

let binary: RunningBinary;

beforeAll(async () => {
  if (!existsSync(umcpBin())) {
    throw new Error(`no binary at ${umcpBin()}: run "bun run build" first`);
  }
  binary = await startBinary({
    mcpServers: { echo: { command: process.execPath, args: [echoServer] } },
  });
}, 30_000);
afterAll(async () => {
  await binary?.stop();
});

test(
  `the MainPID stays under ${RESTING_CEILING_MIB} Mio of PSS at rest`,
  async () => {
    await new Promise((done) => setTimeout(done, SETTLE_MS));
    const rollup = await readFile(`/proc/${binary.pid}/smaps_rollup`, 'utf8');
    const mib = pssMiB(rollup);
    if (mib > RESTING_CEILING_MIB) {
      throw new Error(
        `the MainPID weighs ${mib.toFixed(1)} Mio of PSS at rest, above the ${RESTING_CEILING_MIB} Mio ceiling`,
      );
    }
  },
  SETTLE_MS + 30_000,
);
