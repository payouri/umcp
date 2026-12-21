import { afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { STATE_POLL_MS } from '../src/state-query.ts';
import { fakePolls, realQueryTimers } from './polls.ts';

afterEach(realQueryTimers);

function polled(interval: number) {
  let fetches = 0;
  const client = new QueryClient();
  const observer = new QueryObserver(client, {
    queryKey: ['polled'],
    queryFn: () => ++fetches,
    refetchInterval: interval,
  });
  const stop = observer.subscribe(() => {});
  return {
    fetches: () => fetches,
    stop: () => {
      stop();
      client.clear();
    },
  };
}

const elapse = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

test('a faked poll fetches only when the test moves it on', async () => {
  const polls = fakePolls();
  const query = polled(STATE_POLL_MS);
  await elapse(20);
  expect(query.fetches()).toBe(1);
  polls.next();
  await elapse(20);
  expect(query.fetches()).toBe(2);
  await elapse(20);
  expect(query.fetches()).toBe(2);
  polls.next();
  await elapse(20);
  expect(query.fetches()).toBe(3);
  query.stop();
});

test('back on real timers, a poll runs on its own again', async () => {
  fakePolls();
  realQueryTimers();
  const query = polled(5);
  await elapse(60);
  expect(query.fetches()).toBeGreaterThan(2);
  query.stop();
});

test('a stopped poll does not fetch again', async () => {
  const polls = fakePolls();
  const query = polled(STATE_POLL_MS);
  await elapse(20);
  query.stop();
  polls.next();
  await elapse(20);
  expect(query.fetches()).toBe(1);
});
