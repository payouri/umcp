import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { createFakePlatform } from '@umcp/platform';
import type { ServerSpec } from '../../src/config/parse.ts';
import {
  createContainerNames,
  gatewayContainerId,
} from '../../src/launch/containers.ts';
import { createLogger } from '../../src/log/logger.ts';
import { createMasker } from '../../src/log/masker.ts';
import { createAggregatedServer } from '../../src/servers/aggregated-server.ts';
import { echoProgram, startHarness } from './helpers.ts';

const spec = (
  command: string,
  idleTimeoutMs: number | 'never' = 'never',
): ServerSpec => ({
  name: 'box',
  command,
  args: ['run', '-i', 'some/image'],
  env: {},
  startupTimeoutMs: 5000,
  callTimeoutMs: 60_000,
  idleTimeoutMs,
});

async function setup(command: string, idleTimeoutMs?: number) {
  const platform = createFakePlatform(
    { docker: echoProgram, 'echo-server': echoProgram },
    // `docker kill` fails: a daemon that is down, or a container already gone.
    {
      run: (options) =>
        options.args[0] === 'kill'
          ? { code: 1, output: 'gone' }
          : { code: 0, output: '' },
    },
  );
  const lines: string[] = [];
  const server = await createAggregatedServer({
    spec: spec(command, idleTimeoutMs),
    platform,
    log: createLogger({ write: (l) => lines.push(l) }),
    masker: createMasker(),
    env: {},
    containers: createContainerNames('g1'),
    store: {
      read: () => Promise.resolve(undefined),
      write: () => Promise.resolve(),
      remove: () => Promise.resolve(),
    },
    onChange: () => {},
  });
  const kills = () =>
    platform.runs
      .filter((run) => run.args[0] === 'kill')
      .map((run) => run.args);
  const names = () =>
    platform.spawned.map((run) => run.args[run.args.indexOf('--name') + 1]);
  return { server, platform, kills, names, lines };
}

test('a docker entry is killed by name when the server stops, and a failed kill blocks nothing', async () => {
  const t = await setup('docker');
  await t.server.call('echo', { text: 'hi' });
  expect(t.kills()).toEqual([]);
  await t.server.stopAll();
  expect(t.kills()).toEqual([['kill', 'umcp-g1-box-1']]);
  expect(t.lines.join('')).toContain('container.kill_failed');
  expect(t.platform.running).toBe(0);
});

test('a docker entry is killed when it goes idle', async () => {
  const t = await setup('docker', 1000);
  await t.server.call('echo', { text: 'hi' });
  expect(t.kills()).toEqual([]);
  await t.platform.advance(2000);
  expect(t.kills()).toEqual([['kill', 'umcp-g1-box-1']]);
});

test('a docker entry is killed after a crash', async () => {
  const t = await setup('docker');
  await t.server.call('echo', { text: 'hi' });
  const crashed = t.server.call('crash', {}).catch(() => {});
  await t.platform.advance(1000);
  await crashed;
  expect(t.kills()).toEqual([['kill', 'umcp-g1-box-1']]);
});

test('a restart while a call drains launches the next container under another name, and each instance kills its own', async () => {
  const t = await setup('docker');
  const controller = new AbortController();
  const slow = t.server
    .call('hang', {}, { signal: controller.signal })
    .catch(() => {});
  await t.platform.advance(1);
  const restart = t.server.restart();
  // The old container still runs: the new one must not ask for its name.
  await t.server.call('echo', { text: 'new' });
  expect(t.names()).toEqual(['umcp-g1-box-1', 'umcp-g1-box-2']);
  expect(t.platform.spawned[1]?.args).toContain('umcp.gateway=g1');
  controller.abort();
  await slow;
  await restart;
  expect(t.kills()).toEqual([['kill', 'umcp-g1-box-1']]);
  await t.server.stopAll();
  expect(t.kills()).toEqual([
    ['kill', 'umcp-g1-box-1'],
    ['kill', 'umcp-g1-box-2'],
  ]);
});

test('an entry that is not docker is never killed through docker', async () => {
  const t = await setup('echo-server');
  await t.server.call('echo', { text: 'hi' });
  await t.server.stopAll();
  expect(t.kills()).toEqual([]);
});

test('the Gateway removes the containers labelled with its own id, before it launches anything', async () => {
  const h = await startHarness(
    {
      box: {
        command: 'docker',
        args: ['run', `some/image@sha256:${'0'.repeat(64)}`],
      },
    },
    { docker: echoProgram },
    {
      platform: {
        // docker applies the label filter: what it lists is this Gateway's.
        run: (options) =>
          options.args[0] === 'ps'
            ? { code: 0, output: 'aaaaaaaaaaaa umcp-x-box-1\n' }
            : { code: 0, output: '' },
      },
    },
  );
  try {
    const id = gatewayContainerId(join(h.dir, 'universal-mcp'));
    const sweeps = h.platform.runs.map((run) => run.args.join(' '));
    expect(sweeps.slice(0, 2)).toEqual([
      `ps -a --filter label=umcp.gateway=${id} --format {{.ID}} {{.Names}}`,
      'rm -f aaaaaaaaaaaa',
    ]);
    // The containers of this Gateway carry the label the sweep looks for:
    // the Discovery launched one.
    const args = h.platform.spawned.at(-1)?.args ?? [];
    expect(args).toContain(`umcp.gateway=${id}`);
    expect(args[args.indexOf('--name') + 1]).toMatch(
      new RegExp(`^umcp-${id}-box-\\d+$`),
    );
  } finally {
    await h.close();
  }
});

test('two Gateways on one daemon do not share an id', async () => {
  const a = await startHarness({});
  const b = await startHarness({});
  try {
    const sweepOf = (h: typeof a) =>
      h.platform.runs.find((run) => run.args[0] === 'ps')?.args;
    expect(sweepOf(a)).not.toEqual(sweepOf(b));
  } finally {
    await a.close();
    await b.close();
  }
});
