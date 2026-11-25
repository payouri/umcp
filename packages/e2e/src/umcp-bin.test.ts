import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { umcpBin } from './umcp-bin.ts';

test('defaults to dist/umcp at the repo root', () => {
  expect(umcpBin({})).toBe(resolve(import.meta.dir, '../../../dist/umcp'));
});

test('UMCP_BIN overrides it', () => {
  expect(umcpBin({ UMCP_BIN: '/opt/umcp' })).toBe('/opt/umcp');
});
