import { type TimeoutProvider, timeoutManager } from '@tanstack/react-query';
import { STATE_POLL_MS } from '../src/state-query.ts';
import { createFakeClock, type FakeClock } from './clock.ts';

type Timers = TimeoutProvider<number>;

const realTimers: Timers = {
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (id) => window.clearTimeout(id),
  setInterval: (callback, ms) => window.setInterval(callback, ms),
  clearInterval: (id) => window.clearInterval(id),
};

function fakeTimers(clock: FakeClock): Timers {
  const intervals = new Map<number, number>();
  let nextInterval = 1;
  const clearTimeout = (id: number | undefined) => {
    if (id !== undefined) clock.clearTimeout(id);
  };
  return {
    setTimeout: (callback, ms) => clock.setTimeout(callback, ms),
    clearTimeout,
    setInterval: (callback, ms) => {
      const id = nextInterval++;
      const arm = () => {
        intervals.set(
          id,
          clock.setTimeout(() => {
            arm();
            callback();
          }, ms),
        );
      };
      arm();
      return id;
    },
    clearInterval: (id) => {
      if (id === undefined) return;
      clearTimeout(intervals.get(id));
      intervals.delete(id);
    },
  };
}

let current = realTimers;
const owners = new Map<number, { from: Timers; id: number }>();
let nextHandle = 1;

function track(from: Timers, id: number, handle = nextHandle++) {
  owners.set(handle, { from, id });
  return handle;
}

function release(
  handle: number | undefined,
  clear: 'clearTimeout' | 'clearInterval',
) {
  const owner = handle === undefined ? undefined : owners.get(handle);
  if (handle === undefined || owner === undefined) return;
  owners.delete(handle);
  owner.from[clear](owner.id);
}

/**
 * Hands TanStack Query's timers, the `/api/state` poll among them, to
 * whichever timers the test chose. TanStack complains when its provider
 * changes once a timer has run, so the preload installs this one before any
 * query, and only the timers behind it change. A timer is cleared by the
 * timers that started it, even after the test switched.
 */
export function installQueryTimers(): void {
  timeoutManager.setTimeoutProvider<number>({
    setTimeout: (callback, ms) => {
      const handle = nextHandle++;
      const from = current;
      const id = from.setTimeout(() => {
        owners.delete(handle);
        callback();
      }, ms);
      return track(from, id, handle);
    },
    clearTimeout: (handle) => release(handle, 'clearTimeout'),
    setInterval: (callback, ms) =>
      track(current, current.setInterval(callback, ms)),
    clearInterval: (handle) => release(handle, 'clearInterval'),
  });
}

/** Puts TanStack Query back on real timers: each file that fakes polls calls it after each test. */
export function realQueryTimers(): void {
  current = realTimers;
}

export interface Polls {
  /** Moves the poll's time on by one interval: `/api/state` is fetched once more. */
  next(): void;
}

/**
 * Stops the `/api/state` poll from running on its own: it fires when the
 * test calls `next`, and never in between. Call it before the App renders,
 * as the poll's interval is armed when its query starts.
 */
export function fakePolls(): Polls {
  const clock = createFakeClock();
  current = fakeTimers(clock);
  return { next: () => clock.advance(STATE_POLL_MS) };
}
