import { expect, test } from 'bun:test';
import { urlOf } from './fetch-input.ts';
import { holdingFetch } from './hold.ts';

const always = () => true;

function counting() {
  const seen: string[] = [];
  const inner = (async (input: Parameters<typeof fetch>[0]) => {
    seen.push(urlOf(input));
    return new Response('ok');
  }) as typeof fetch;
  return { seen, inner };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

test('when request: the Gateway does not see the request before the release', async () => {
  const { seen, inner } = counting();
  const gate = holdingFetch(inner, always, { when: 'request' });
  const pending = gate.fetch('/a');
  await tick();
  expect(seen).toEqual([]);
  gate.release();
  await pending;
  expect(seen).toEqual(['/a']);
});

test('when response: the Gateway sees the request, the answer waits for the release', async () => {
  const { seen, inner } = counting();
  const gate = holdingFetch(inner, always);
  let answered = false;
  const pending = gate.fetch('/a').then(() => {
    answered = true;
  });
  await tick();
  expect(seen).toEqual(['/a']);
  expect(answered).toBe(false);
  gate.release();
  await pending;
  expect(answered).toBe(true);
});

test('release(suffix) frees only the matching requests, and latch lets later ones through', async () => {
  const { inner } = counting();
  const gate = holdingFetch(inner, always, { latch: true });
  let one = false;
  let two = false;
  const first = gate.fetch('/one').then(() => {
    one = true;
  });
  const second = gate.fetch('/two').then(() => {
    two = true;
  });
  await tick();
  gate.release('/two');
  await second;
  await tick();
  expect([one, two]).toEqual([false, true]);
  await gate.fetch('/three');
  gate.release();
  await first;
});
