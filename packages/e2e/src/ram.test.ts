import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { echoServer, type RunningBinary, startBinary } from './harness.ts';
import { umcpBin } from './umcp-bin.ts';

// Regression guard for the RAM ceiling of spec section 16.3, on the compiled
// binary, with one Serveur agrégé running (V0 launches every entry at start,
// so this is not yet Gateway au repos). The full version (five clients, back to rest) comes later.
const CEILING_MIB = 100;
// A short settle time after start, so the Gateway has finished launching.
const SETTLE_MS = 30_000;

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
    mcpServers: { echo: echoServer },
  });
}, 30_000);
afterAll(async () => {
  await binary?.stop();
});

test(
  `the MainPID stays under ${CEILING_MIB} Mio of PSS with one aggregated server running`,
  async () => {
    await new Promise((done) => setTimeout(done, SETTLE_MS));
    const rollup = await readFile(`/proc/${binary.pid}/smaps_rollup`, 'utf8');
    const mib = pssMiB(rollup);
    if (mib > CEILING_MIB) {
      throw new Error(
        `the MainPID weighs ${mib.toFixed(1)} Mio of PSS with one aggregated server running, above the ${CEILING_MIB} Mio ceiling`,
      );
    }
  },
  SETTLE_MS + 30_000,
);
