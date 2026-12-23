import { expect, test } from 'bun:test';
import { createFakePlatform } from '@umcp/platform';
import { createLogger } from './log/logger.ts';
import { createMemoryCeiling } from './memory-ceiling.ts';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

function ceilingWithRefusals() {
  const platform = createFakePlatform({}, { isolation: 'cgroup' });
  const write = platform.limitGatewayMemory.bind(platform);
  const disk = { refuses: false };
  platform.limitGatewayMemory = (bytes) =>
    disk.refuses ? Promise.reject(new Error('EACCES')) : write(bytes);
  const ceiling = createMemoryCeiling({
    platform,
    log: createLogger({ write: () => {} }),
  });
  return { platform, disk, ceiling };
}

test('after a failed write, going back to the ceiling in force writes it again', async () => {
  const { platform, disk, ceiling } = ceilingWithRefusals();
  await ceiling.apply(undefined);
  disk.refuses = true;
  await ceiling.apply('512M');
  expect(ceiling.status()).toMatchObject({ inForce: '1G', error: 'EACCES' });

  disk.refuses = false;
  await ceiling.apply(undefined);
  expect(platform.gatewayMemoryLimits).toEqual([GIB, GIB]);
  expect(ceiling.status().error).toBeUndefined();
});

test('a value under the memory used does not hide an earlier failed write', async () => {
  const { platform, disk, ceiling } = ceilingWithRefusals();
  await ceiling.apply(undefined);
  disk.refuses = true;
  await ceiling.apply('512M');
  platform.gatewayUsed = 300 * MIB;
  await ceiling.apply('256M');
  expect(ceiling.status()).toEqual({
    inForce: '1G',
    tooLow: { asked: '256M', used: '300M' },
    error: 'EACCES',
  });
});
