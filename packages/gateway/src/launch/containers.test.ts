import { expect, test } from 'bun:test';
import { createFakePlatform, type RunResult } from '@umcp/platform';
import { createLogger } from '../log/logger.ts';
import {
  containerMemoryBytes,
  createContainerNames,
  DOCKER_CALL_MS,
  gatewayContainerId,
  killContainer,
  removeOrphanContainers,
} from './containers.ts';

function setup(run: (args: readonly string[]) => RunResult) {
  const platform = createFakePlatform({}, { run: (o) => run(o.args) });
  const lines: string[] = [];
  const log = createLogger({ write: (l) => lines.push(l), level: 'debug' });
  const logged = () =>
    lines.map((line) => JSON.parse(line.slice(3)) as Record<string, unknown>);
  return { platform, log, logged };
}

const ok = (output = ''): RunResult => ({ code: 0, output });

test('kills a container by name through docker', async () => {
  const t = setup(() => ok());
  await killContainer(t.platform, { PATH: '/bin' }, t.log, 'umcp-box');
  expect(t.platform.runs).toEqual([
    { command: 'docker', args: ['kill', 'umcp-box'], env: { PATH: '/bin' } },
  ]);
  expect(t.logged()).toEqual([]);
});

test('logs a kill that fails and still resolves', async () => {
  const t = setup(() => ({ code: 1, output: 'Error: No such container\n' }));
  await killContainer(t.platform, {}, t.log, 'umcp-box');
  expect(t.logged()[0]).toMatchObject({
    event: 'container.kill_failed',
    container: 'umcp-box',
    code: 1,
    message: 'Error: No such container',
  });
});

test('gives each instance its own name, and the label of its Gateway', () => {
  const names = createContainerNames('ab12cd34');
  expect(names.next('box')).toEqual({
    name: 'umcp-ab12cd34-box-1',
    label: 'umcp.gateway=ab12cd34',
  });
  // A replacement launched while the first one drains takes another name.
  expect(names.next('box').name).toBe('umcp-ab12cd34-box-2');
});

test('ties the id of a Gateway to its data directory', () => {
  const installed = gatewayContainerId('/home/u/.local/share/universal-mcp');
  expect(installed).toMatch(/^[0-9a-f]{8}$/);
  expect(gatewayContainerId('/home/u/.local/share/universal-mcp')).toBe(
    installed,
  );
  expect(gatewayContainerId('/repo/.dev/data/universal-mcp')).not.toBe(
    installed,
  );
});

test('lists only the containers labelled with this Gateway, and removes them by id', async () => {
  const t = setup((args) =>
    args[0] === 'ps'
      ? ok(
          [
            'aaaaaaaaaaaa umcp-g1-box-1',
            'cccccccccccc umcp-g1-other-3',
            '',
          ].join('\n'),
        )
      : ok(),
  );
  await removeOrphanContainers(t.platform, {}, t.log, 'g1');
  expect(t.platform.runs.map((r) => r.args)).toEqual([
    [
      'ps',
      '-a',
      '--filter',
      'label=umcp.gateway=g1',
      '--format',
      '{{.ID}} {{.Names}}',
    ],
    ['rm', '-f', 'aaaaaaaaaaaa', 'cccccccccccc'],
  ]);
  expect(t.logged()[0]).toMatchObject({
    event: 'container.swept',
    containers: ['umcp-g1-box-1', 'umcp-g1-other-3'],
  });
});

test('removes nothing when no container is left', async () => {
  const t = setup(() => ok(''));
  await removeOrphanContainers(t.platform, {}, t.log, 'g1');
  expect(t.platform.runs).toHaveLength(1);
});

test('skips quietly when docker cannot list, and warns when it cannot remove', async () => {
  const down = setup(() => ({ code: null, output: 'spawn docker ENOENT' }));
  await removeOrphanContainers(down.platform, {}, down.log, 'g1');
  expect(down.platform.runs).toHaveLength(1);
  expect(down.logged()[0]).toMatchObject({ event: 'container.sweep_skipped' });

  const stuck = setup((args) =>
    args[0] === 'ps'
      ? ok('aaaaaaaaaaaa umcp-g1-box-1\n')
      : { code: 1, output: 'busy' },
  );
  await removeOrphanContainers(stuck.platform, {}, stuck.log, 'g1');
  expect(stuck.logged()[0]).toMatchObject({
    event: 'container.sweep_failed',
    containers: ['umcp-g1-box-1'],
  });
});

test('gives up on a docker that does not answer', async () => {
  const platform = createFakePlatform(
    {},
    { run: () => new Promise<RunResult>(() => {}) },
  );
  const lines: string[] = [];
  const log = createLogger({ write: (l) => lines.push(l) });
  const done = killContainer(platform, {}, log, 'umcp-box');
  await platform.advance(2000);
  await done;
  expect(lines.join('')).toContain('container.kill_failed');
});

test('reads the memory of the cgroup of the pid docker inspect gives, with the entry env', async () => {
  const platform = createFakePlatform(
    {},
    { run: () => ok('4242\n'), containerMemory: { 4242: 1024 } },
  );
  const env = { DOCKER_HOST: 'unix:///run/user/1000/docker.sock' };
  expect(await containerMemoryBytes(platform, env, 'umcp-box')).toBe(1024);
  expect(platform.runs).toEqual([
    {
      command: 'docker',
      args: ['inspect', '--format', '{{.State.Pid}}', 'umcp-box'],
      env,
    },
  ]);
});

test('has no memory when docker inspect fails', async () => {
  const platform = createFakePlatform(
    {},
    {
      run: () => ({ code: 1, output: 'No such object' }),
      containerMemory: { 1: 5 },
    },
  );
  expect(await containerMemoryBytes(platform, {}, 'umcp-box')).toBeUndefined();
});

test('gives up on a docker daemon that does not answer, instead of hanging', async () => {
  const platform = createFakePlatform(
    {},
    { run: () => new Promise<RunResult>(() => {}) },
  );
  const pending = containerMemoryBytes(platform, {}, 'umcp-box');
  await platform.advance(DOCKER_CALL_MS);
  expect(await pending).toBeUndefined();
});
