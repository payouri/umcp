import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type RunningBinary, startBinary, startedServers } from './harness.ts';
import { umcpBin } from './umcp-bin.ts';

// Regression guard for the RAM ceiling of spec section 16.3: the compiled
// binary, the example Config, the Gateway at rest. The full version (five
// clients, back to rest) comes with Préchauffer and Arrêter tout.
//
// "At rest" means no aggregated server running. V1 gets there by lazy-loading;
// V0 launches every entry at start. So the binary runs with a PATH that holds
// none of the commands the example names (npx, node, docker, umcp): every
// enabled entry is attempted, fails fast, and nothing third-party is
// downloaded or run in CI. The Config itself is fully loaded.
const CEILING_MIB = 100;
// A short settle time after start, so the Gateway has finished launching.
const SETTLE_MS = 30_000;

const examplePath = join(import.meta.dir, '../../../examples/config.jsonc');
// Every entry of the example but `mongo-write`, which is disabled.
const ENABLED_ENTRIES = ['mongo', 'heroku', 'coolify', 'grafana', 'fs'];

/** PSS in Mio, from the text of `/proc/<pid>/smaps_rollup` (its values are in kB). */
function pssMiB(smapsRollup: string): number {
  const match = /^Pss:\s+(\d+) kB$/m.exec(smapsRollup);
  if (match === null) {
    throw new Error(`no Pss line in smaps_rollup:\n${smapsRollup}`);
  }
  return Number(match[1]) / 1024;
}

/** The `server` field of every log line with this event. */
function serversWithEvent(output: string, event: string): string[] {
  const servers: string[] = [];
  for (const line of output.split('\n')) {
    if (!line.includes(`"event":"${event}"`)) continue;
    try {
      const { server } = JSON.parse(line.slice(line.indexOf('{'))) as {
        server?: unknown;
      };
      if (typeof server === 'string') servers.push(server);
    } catch {
      // not a whole JSON line
    }
  }
  return servers;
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
let emptyPath: string;

beforeAll(async () => {
  if (!existsSync(umcpBin())) {
    throw new Error(`no binary at ${umcpBin()}: run "bun run build" first`);
  }
  emptyPath = await mkdtemp(join(tmpdir(), 'umcp-e2e-path-'));
  binary = await startBinary({
    configText: await readFile(examplePath, 'utf8'),
    path: emptyPath,
  });
}, 30_000);
afterAll(async () => {
  await binary?.stop();
  if (emptyPath) await rm(emptyPath, { recursive: true, force: true });
});

test('the example Config is loaded whole and leaves the Gateway at rest', () => {
  const output = binary.output();
  expect(serversWithEvent(output, 'config.entry_invalid')).toEqual([]);
  expect(output).not.toContain('"event":"config.invalid"');
  // Each enabled entry was read and attempted, so none was silently skipped.
  expect(serversWithEvent(output, 'server.failed').sort()).toEqual(
    [...ENABLED_ENTRIES].sort(),
  );
  expect(startedServers(output)).toEqual([]);
});

test(
  `the MainPID stays under ${CEILING_MIB} Mio of PSS at rest with the example Config`,
  async () => {
    await new Promise((done) => setTimeout(done, SETTLE_MS));
    const rollup = await readFile(`/proc/${binary.pid}/smaps_rollup`, 'utf8');
    const mib = pssMiB(rollup);
    if (mib > CEILING_MIB) {
      throw new Error(
        `the MainPID weighs ${mib.toFixed(1)} Mio of PSS at rest with the example Config, above the ${CEILING_MIB} Mio ceiling`,
      );
    }
  },
  SETTLE_MS + 30_000,
);
