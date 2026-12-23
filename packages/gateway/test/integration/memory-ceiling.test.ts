import { afterEach, expect, test } from 'bun:test';
import type { FakePlatformOptions } from '@umcp/platform';
import { editConfig, type Harness, startHarness } from './helpers.ts';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const start = async (
  settings: Record<string, unknown> | undefined,
  platform: FakePlatformOptions = {},
) => {
  harness = await startHarness(
    {},
    {},
    {
      settings,
      platform: { isolation: 'cgroup', ...platform },
    },
  );
  return harness;
};

const reload = (h: Harness, settings: Record<string, unknown>) =>
  editConfig(h, { mcpServers: {}, settings });

const memoryProblems = (h: Harness) =>
  h.gateway
    .problems()
    .filter(({ code }) => code.startsWith('gateway_memory'))
    .map(({ code }) => code);

test('the key is written at start', async () => {
  const h = await start({ gatewayMemoryMax: '1536M' });
  expect(h.platform.gatewayMemoryLimits).toEqual([1536 * MIB]);
});

test('a refused value in the file leaves 1 GiB and discards the setting', async () => {
  const h = await start({ gatewayMemoryMax: 'lots' });
  expect(h.platform.gatewayMemoryLimits).toEqual([GIB]);
  expect(h.gateway.problems().map(({ code }) => code)).toContain(
    'setting_discarded',
  );
});

test('a changed key is written without a restart, and its removal brings 1 GiB back', async () => {
  const h = await start(undefined);
  await reload(h, { gatewayMemoryMax: '2G' });
  await reload(h, {});
  expect(h.platform.gatewayMemoryLimits).toEqual([GIB, 2 * GIB, GIB]);
});

test('a reload that wants the ceiling in force does not write it again', async () => {
  const h = await start(undefined);
  await reload(h, { logLevel: 'debug' });
  await reload(h, { gatewayMemoryMax: '1024M' });
  expect(h.platform.gatewayMemoryLimits).toEqual([GIB]);
});

test('on reload, a value under the memory used keeps the ceiling, until a value applies', async () => {
  const h = await start(undefined);
  h.platform.gatewayUsed = 300 * MIB;
  await reload(h, { gatewayMemoryMax: '256M' });
  expect(h.platform.gatewayMemoryLimits).toEqual([GIB]);
  expect(memoryProblems(h)).toEqual(['gateway_memory_max_too_low']);

  await reload(h, { gatewayMemoryMax: '512M' });
  expect(h.platform.gatewayMemoryLimits).toEqual([GIB, 512 * MIB]);
  expect(memoryProblems(h)).toEqual([]);
});

test('going back to the ceiling in force ends the Problem without a write', async () => {
  const h = await start(undefined, { gatewayUsedMemoryBytes: 300 * MIB });
  await reload(h, { gatewayMemoryMax: '256M' });
  await reload(h, {});
  expect(h.platform.gatewayMemoryLimits).toEqual([GIB]);
  expect(memoryProblems(h)).toEqual([]);
});

test('at start, a value under the memory used leaves 1 GiB with the Problem', async () => {
  const h = await start(
    { gatewayMemoryMax: '256M' },
    { gatewayUsedMemoryBytes: 300 * MIB },
  );
  expect(h.platform.gatewayMemoryLimits).toEqual([GIB]);
  expect(memoryProblems(h)).toEqual(['gateway_memory_max_too_low']);
});

test('in process-group mode nothing is written, and only a set key is warned about', async () => {
  const h = await start(undefined, { isolation: 'process-group' });
  expect(memoryProblems(h)).toEqual([]);
  await reload(h, { gatewayMemoryMax: '2G' });
  expect(h.platform.gatewayMemoryLimits).toEqual([]);
  expect(memoryProblems(h)).toEqual(['gateway_memory_max_ignored']);
  await reload(h, {});
  expect(memoryProblems(h)).toEqual([]);
});
