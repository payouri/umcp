import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { TOKEN, waitFor } from '../src/harness.ts';
import {
  hasUserManager,
  startTransientUnit,
  type TransientUnit,
  unitProperty,
} from '../src/systemd.ts';
import { umcpBin } from '../src/umcp-bin.ts';

// A frozen Gateway is restarted by systemd (spec section 14.2). The binary
// runs as a transient `systemd --user` unit with the watchdog settings of the
// real one, and `SIGSTOP` stops its event loop. Where there is no user
// manager (CI containers), the test is skipped.
const WAIT = { ms: 30_000, stepMs: 200 };
const UNIT = `umcp-e2e-watchdog-${process.pid}`;

const property = (name: string) => unitProperty(UNIT, name);

let unit: TransientUnit | undefined;
const available = await hasUserManager();

beforeAll(() => {
  if (available && !existsSync(umcpBin())) {
    throw new Error(`no binary at ${umcpBin()}: run "bun run build" first`);
  }
});
afterAll(async () => {
  if (unit !== undefined) await unit.stop();
});

test.skipIf(!available)(
  'systemd restarts a Gateway whose event loop is frozen by SIGSTOP',
  async () => {
    unit = await startTransientUnit({
      unit: UNIT,
      shippedSandbox: true,
      properties: [
        'Type=exec',
        'WatchdogSec=2s',
        'NotifyAccess=all',
        'Restart=on-failure',
        'RestartSec=1s',
        // A stopped process leaves `SIGABRT` pending: only `SIGKILL` ends it.
        'TimeoutStopSec=2s',
        'KillMode=mixed',
      ],
    });
    const origin = unit.origin;

    const up = async () => {
      try {
        const response = await fetch(`${origin}/health`, {
          headers: { authorization: `Bearer ${TOKEN}` },
          signal: AbortSignal.timeout(1000),
        });
        return response.ok ? true : undefined;
      } catch {
        return undefined;
      }
    };
    await waitFor(up, 'the Gateway answers', WAIT);

    // It keeps beating for several periods: no restart while it is healthy.
    await sleep(5000);
    expect(await property('NRestarts')).toBe('0');
    const firstPid = await property('MainPID');

    process.kill(Number(firstPid), 'SIGSTOP');
    await waitFor(
      async () => ((await property('NRestarts')) !== '0' ? true : undefined),
      'systemd restarts the frozen Gateway',
      WAIT,
    );
    await waitFor(up, 'the restarted Gateway answers', WAIT);
    expect(await property('MainPID')).not.toBe(firstPid);
  },
  90_000,
);
