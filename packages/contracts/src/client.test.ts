import { expect, test } from 'bun:test';
import { ApiError, createClient, healthRoute } from './index.ts';

const reply = (status: number, body: unknown) =>
  (() =>
    Promise.resolve(
      Response.json(body, { status }),
    )) as unknown as typeof fetch;

test('call returns the validated body and sends the bearer', async () => {
  let seen: Headers | undefined;
  const client = createClient({
    token: 't0k',
    baseUrl: 'http://x',
    fetch: ((_url: string, init: RequestInit) => {
      seen = new Headers(init.headers);
      return Promise.resolve(
        Response.json({ status: 'ok', version: '1', uptime_s: 3 }),
      );
    }) as unknown as typeof fetch,
  });
  const health = await client.call(healthRoute);
  expect(health.uptime_s).toBe(3);
  expect(seen?.get('authorization')).toBe('Bearer t0k');
});

test('call rejects a body that drifts from the contract', async () => {
  const client = createClient({
    token: 't',
    fetch: reply(200, { status: 'fine' }),
  });
  const error = await client.call(healthRoute).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(ApiError);
});

test('call raises ApiError on a non-200 status', async () => {
  const client = createClient({
    token: 't',
    fetch: reply(401, { error: 'Unauthorized' }),
  });
  const error = await client.call(healthRoute).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).status).toBe(401);
});
