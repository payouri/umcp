import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { hasUserManager, run, shippedUnitProperties } from '../src/systemd.ts';
import { umcpBin } from '../src/umcp-bin.ts';

// The sandbox of the shipped unit (spec section 14.2) as a server sees it: a
// shell runs under the unit's own directives and tries to write. The home is
// the real one, the one `%h` names, not the temporary HOME of the tests:
// `ProtectSystem=strict` leaves it to `ProtectHome=`.
const UNIT = `umcp-e2e-sandbox-${process.pid}`;
const probe = join(userInfo().homedir, `.umcp-e2e-sandbox-${process.pid}`);

let writable = '';
let unlisted = '';
const available = await hasUserManager();

beforeAll(async () => {
  if (available && !existsSync(umcpBin())) {
    throw new Error(`no binary at ${umcpBin()}: run "bun run build" first`);
  }
  // The user runtime directory falls under `ProtectHome=` like the home.
  const root = process.env.XDG_RUNTIME_DIR ?? tmpdir();
  writable = await mkdtemp(join(root, 'umcp-e2e-sandbox-'));
  unlisted = await mkdtemp(join(root, 'umcp-e2e-sandbox-'));
});
afterAll(async () => {
  // Only there if the sandbox let the write through.
  await rm(probe, { force: true });
  await rm(writable, { recursive: true, force: true });
  await rm(unlisted, { recursive: true, force: true });
});

const tryWrite = (path: string) =>
  `if touch '${path}' 2>/dev/null; then echo 'wrote ${path}'; else echo 'refused ${path}'; fi`;

test.skipIf(!available)(
  'a server writes only where the unit lists ReadWritePaths=',
  async () => {
    const properties = [
      ...(await shippedUnitProperties(writable)),
      // A one-shot shell: no restart, and no watchdog to feed.
      'Restart=no',
      'WatchdogSec=0',
    ];
    const { out, code } = await run('systemd-run', [
      '--user',
      '--quiet',
      '--wait',
      '--pipe',
      '--collect',
      `--unit=${UNIT}`,
      ...properties.flatMap((property) => ['-p', property]),
      'sh',
      '-c',
      [
        tryWrite(probe),
        tryWrite(join(unlisted, 'probe')),
        tryWrite(join(writable, 'probe')),
      ].join('; '),
    ]);
    expect(code).toBe(0);
    expect(out.split('\n')).toEqual([
      `refused ${probe}`,
      `refused ${join(unlisted, 'probe')}`,
      `wrote ${join(writable, 'probe')}`,
    ]);
  },
  30_000,
);
