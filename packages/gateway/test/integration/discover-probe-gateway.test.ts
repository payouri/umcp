import { afterEach, describe, expect, test } from 'bun:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RunOptions, RunResult } from '@umcp/platform';
import { probeShyProgram } from '../fixtures/relay-server.ts';
import {
  editConfig,
  type Harness,
  type HarnessOptions,
  markConfig,
  startHarness,
  TOKEN,
  untilReloaded,
} from './helpers.ts';

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

let firstMethods: string[] = [];

/** A server that ends on the probe: no test has to move the clock. */
async function start(
  entry: Record<string, unknown>,
  command = 'shy-server',
  options?: HarnessOptions,
) {
  firstMethods = [];
  harness = await startHarness(
    { shy: entry },
    {
      [command]: probeShyProgram(firstMethods, () => ({ onProbe: 'exit' })),
    },
    options,
  );
  return harness;
}

const PLAIN = { command: 'shy-server', args: [] };

async function api(h: Harness, method: string, path: string, body?: unknown) {
  return await h.gateway.fetch(
    new Request(`http://127.0.0.1:7337${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
  );
}

/** The methods the processes launched by `action` were sent first. */
async function firstMethodsOf(h: Harness, action: () => Promise<unknown>) {
  const before = firstMethods.length;
  await action();
  await h.gateway.settled();
  return firstMethods.slice(before);
}

const call = async (h: Harness) => {
  const session = await h.connect();
  await session.callTool({ name: 'shy_ping_me', arguments: {} });
};

const PROBED = ['server/discover', 'initialize'];

describe('what makes the next start probe again', () => {
  test('nothing: a start after a Discovery sends initialize alone', async () => {
    const h = await start(PLAIN);
    expect(firstMethods).toEqual(PROBED);
    expect(await firstMethodsOf(h, () => call(h))).toEqual(['initialize']);
  });

  test('a changed entry', async () => {
    const h = await start(PLAIN);
    const after = await firstMethodsOf(h, () =>
      editConfig(h, { mcpServers: { shy: { ...PLAIN, args: ['--new'] } } }),
    );
    expect(after).toEqual(PROBED);
  });

  test('a changed option', async () => {
    const h = await start(PLAIN);
    const after = await firstMethodsOf(h, async () => {
      await editConfig(h, {
        mcpServers: { shy: { ...PLAIN, memoryMax: '512M' } },
      });
      await call(h);
    });
    expect(after).toEqual(PROBED);
  });

  test('a replaced Secret', async () => {
    const h = await start({ ...PLAIN, env: { KEY: '${secret:shy/KEY}' } });
    const put = (value: string) =>
      api(h, 'PUT', `/api/secrets/${encodeURIComponent('shy/KEY')}`, { value });
    // The first value is what lets the entry launch at all.
    await put('one');
    // No Discovery follows a Secret: this first start writes the Snapshot.
    await api(h, 'POST', '/api/prewarm');
    const after = await firstMethodsOf(h, async () => {
      await put('two');
      await call(h);
    });
    expect(after).toEqual(PROBED);
  });

  test('"Relancer"', async () => {
    const h = await start(PLAIN);
    const after = await firstMethodsOf(h, async () => {
      await api(h, 'POST', '/api/servers/shy/restart');
      await call(h);
    });
    expect(after).toEqual(PROBED);
  });

  test('an accepted version update', async () => {
    let latest = '1.0.0';
    const npm = async (run: RunOptions): Promise<RunResult> => {
      if (run.args[0] === 'view') return { code: 0, output: `${latest}\n` };
      if (run.args[0] !== 'install') return { code: 0, output: '' };
      const prefix = run.args[run.args.indexOf('--prefix') + 1] as string;
      const dir = join(prefix, 'node_modules', 'pkg');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'package.json'), '{"bin":"cli.js"}');
      return { code: 0, output: '' };
    };
    const h = await start({ command: 'npx', args: ['-y', 'pkg'] }, 'pkg', {
      platform: { run: npm },
    });
    // The write of the resolved default sets off a reload of its own.
    const { status } = await markConfig(h);
    await untilReloaded(h, { status, timers: 1 });
    latest = '1.1.0';
    await api(h, 'POST', '/api/versions/check');

    const after = await firstMethodsOf(h, async () => {
      const mark = await markConfig(h);
      await api(h, 'POST', '/api/versions/npm/pkg', { version: '1.1.0' });
      await untilReloaded(h, mark);
    });
    expect(after).toEqual(PROBED);
  });
});

test('/health says what the probe met when both attempts fail', async () => {
  firstMethods = [];
  harness = await startHarness(
    { shy: PLAIN },
    {
      'shy-server': probeShyProgram(firstMethods, () => ({
        onProbe: 'exit',
        onInitialize: 'exit',
      })),
    },
  );
  const health = (await (await api(harness, 'GET', '/health')).json()) as {
    servers: Record<string, { last_crash?: { after_probe?: unknown } }>;
  };
  expect(health.servers.shy?.last_crash?.after_probe).toEqual({
    outcome: 'exit',
    cause: expect.stringContaining('(exit code 2)') as unknown,
  });
});
