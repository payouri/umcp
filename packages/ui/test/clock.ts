import { type Clock, DEFAULT_CLOCK } from '../src/action.tsx';

/** No delay and no minimum: the screens tests do not wait on the indicator. */
export const INSTANT_CLOCK: Clock = {
  delay: 0,
  minDuration: 0,
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (handle) => window.clearTimeout(handle),
};

export interface FakeClock extends Clock {
  /** Moves time forward, firing each timer that falls due on the way, in order. */
  advance(ms: number): void;
  /** Whether a timer is set to fire in exactly `ms`: `advance` misses one that is armed after it. */
  isArmed(ms: number): boolean;
  readonly now: number;
}

/** The delays of the app (DEFAULT_CLOCK), counted by a scheduler the test moves by hand. */
export function createFakeClock(
  delays: Pick<Clock, 'delay' | 'minDuration'> = {
    delay: DEFAULT_CLOCK.delay,
    minDuration: DEFAULT_CLOCK.minDuration,
  },
): FakeClock {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();
  return {
    ...delays,
    get now() {
      return now;
    },
    setTimeout(callback, ms) {
      const id = nextId++;
      timers.set(id, { at: now + ms, callback });
      return id;
    },
    clearTimeout(handle) {
      timers.delete(handle);
    },
    isArmed: (ms) => [...timers.values()].some(({ at }) => at === now + ms),
    advance(ms) {
      const target = now + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= target)
          .sort(([, a], [, b]) => a.at - b.at)[0];
        if (due === undefined) break;
        const [id, timer] = due;
        timers.delete(id);
        now = timer.at;
        timer.callback();
      }
      now = target;
    },
  };
}
