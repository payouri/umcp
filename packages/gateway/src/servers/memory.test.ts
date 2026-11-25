import { expect, test } from 'bun:test';
import { memoryMaxBytes } from './memory.ts';

test('memoryMax is read in base 1024', () => {
  expect(memoryMaxBytes('512M')).toBe(512 * 1024 * 1024);
  expect(memoryMaxBytes('1G')).toBe(1024 ** 3);
  expect(memoryMaxBytes('2K')).toBe(2048);
  expect(memoryMaxBytes('1T')).toBe(1024 ** 4);
  expect(memoryMaxBytes('4096')).toBe(4096);
});

test('no memoryMax is no ceiling', () => {
  expect(memoryMaxBytes(undefined)).toBeUndefined();
});
