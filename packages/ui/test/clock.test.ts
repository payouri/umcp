import { expect, test } from 'bun:test';
import { DEFAULT_CLOCK } from '../src/action.tsx';
import { createFakeClock } from './clock.ts';

test('the fake clock has the delays of the app by default', () => {
  const clock = createFakeClock();
  expect(clock.delay).toBe(DEFAULT_CLOCK.delay);
  expect(clock.minDuration).toBe(DEFAULT_CLOCK.minDuration);
});
