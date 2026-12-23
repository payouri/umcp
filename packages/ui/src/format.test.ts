import { expect, test } from 'bun:test';
import { bindFrench } from '../test/french.ts';
import { ago as agoIn, duration, formatDate } from './format.ts';

const ago = bindFrench(agoIn);

const NOW = Date.parse('2026-01-01T12:00:00Z');
const before = (ms: number) => new Date(NOW - ms).toISOString();

test.each([
  [1000, "à l'instant"],
  [12_000, 'il y a 12 s'],
  [3 * 60_000 + 5000, 'il y a 3 min'],
  [2 * 3_600_000, 'il y a 2 h'],
  [4 * 86_400_000, 'il y a 4 j'],
  [-5000, "à l'instant"],
])('ago %d ms', (elapsed, text) => {
  expect(ago(before(elapsed), NOW)).toBe(text);
});

test.each([
  [850, '850 ms'],
  [12_400, '12 s'],
  [185_000, '3 min 05 s'],
])('duration %d ms', (ms, text) => {
  expect(duration(ms)).toBe(text);
});

// The day and the hour depend on the time zone of the machine: only the shape.
test('a date follows the language', () => {
  const iso = '2026-03-15T12:00:00Z';
  expect(formatDate(iso, 'fr')).toMatch(/^15 mars 2026/);
  expect(formatDate(iso, 'en')).toMatch(/^Mar 15, 2026/);
  expect(formatDate('not a date', 'en')).toBe('not a date');
});
