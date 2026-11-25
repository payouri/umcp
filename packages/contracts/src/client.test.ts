import { expect, test } from 'bun:test';
import {
  ApiError,
  createClient,
  createTokenRoute,
  deleteSecretRoute,
  deleteServerRoute,
  healthRoute,
  restartServerRoute,
} from './index.ts';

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
        Response.json({
          status: 'ok',
          version: '1',
          uptime_s: 3,
          isolation: 'process-group',
          memory: {},
          config: { state: 'ok', loaded_at: '2026-01-01T00:00:00.000Z' },
          servers: {},
        }),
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

test('call fills the path, sends the body and the headers, and callWithHeaders gives the ETag', async () => {
  let seen: { url: string; init: RequestInit } | undefined;
  const client = createClient({
    token: 't',
    baseUrl: 'http://x',
    fetch: ((url: string, init: RequestInit) => {
      seen = { url, init };
      return Promise.resolve(
        Response.json({ state: 'sleeping' }, { headers: { etag: '"abc"' } }),
      );
    }) as unknown as typeof fetch,
  });
  const { body, headers } = await client.callWithHeaders(restartServerRoute, {
    params: { name: 'a/b c' },
    body: { x: 1 },
    headers: { 'if-match': '"v"' },
  });
  expect(body.state).toBe('sleeping');
  expect(headers.get('etag')).toBe('"abc"');
  expect(seen?.url).toBe('http://x/api/servers/a%2Fb%20c/restart');
  expect(seen?.init.method).toBe('POST');
  expect(seen?.init.body).toBe('{"x":1}');
  const sent = new Headers(seen?.init.headers);
  expect(sent.get('if-match')).toBe('"v"');
  expect(sent.get('content-type')).toBe('application/json');
});

test('call puts the query in the URL, and a 204 gives no body', async () => {
  const seen: string[] = [];
  const client = createClient({
    token: 't',
    baseUrl: 'http://x',
    fetch: ((url: string) => {
      seen.push(url);
      return Promise.resolve(new Response(null, { status: 204 }));
    }) as unknown as typeof fetch,
  });
  const body = await client.call(deleteServerRoute, {
    params: { name: 'a' },
    query: { since: '3' },
  });
  expect(body).toBeUndefined();
  expect(seen).toEqual(['http://x/api/servers/a?since=3']);
});

test('call returns the validated body of a 201', async () => {
  const created = {
    name: 'ci',
    value: 'secret-value',
    created_at: '2026-01-01T00:00:00.000Z',
  };
  const client = createClient({ token: 't', fetch: reply(201, created) });
  const token = await client.call(createTokenRoute, { body: { name: 'ci' } });
  expect(token.value).toBe('secret-value');
});

test('call gives undefined for a 204', async () => {
  const client = createClient({
    token: 't',
    fetch: (() =>
      Promise.resolve(
        new Response(null, { status: 204 }),
      )) as unknown as typeof fetch,
  });
  const done = await client.call(deleteSecretRoute, {
    params: { name: 'a/b' },
  });
  expect(done).toBeUndefined();
});
