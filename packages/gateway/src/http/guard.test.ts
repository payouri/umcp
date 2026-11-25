import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { createLogger } from '../log/logger.ts';
import { guard } from './guard.ts';

const TOKEN = 'test-token';

function appOn(port: number) {
  const app = new Hono();
  app.use(
    '*',
    guard({
      port,
      tokens: {
        ready: () => true,
        authenticate: (value) => (value === TOKEN ? 'test' : undefined),
      },
      log: createLogger({ write: () => {}, level: 'error' }),
    }),
  );
  app.get('/health', (c) => c.text('ok'));
  return app;
}

const authorized = { authorization: `Bearer ${TOKEN}` };

describe('guard on the default HTTP port', () => {
  // Clients leave the default port out of Host and Origin: curl and fetch send
  // `Host: 127.0.0.1`, a browser sends `Origin: http://127.0.0.1`.
  test('accepts a bare Host and Origin when the Gateway listens on port 80', async () => {
    const app = appOn(80);
    const response = await app.request('http://127.0.0.1/health', {
      headers: { ...authorized, origin: 'http://127.0.0.1' },
    });
    expect(response.status).toBe(200);
  });

  test('accepts a bare localhost and IPv6 loopback Host on port 80', async () => {
    const app = appOn(80);
    for (const host of ['localhost', '[::1]']) {
      const response = await app.request(`http://${host}/health`, {
        headers: authorized,
      });
      expect(response.status).toBe(200);
    }
  });

  test('still refuses a foreign Host on port 80', async () => {
    const app = appOn(80);
    const response = await app.request('http://evil.example/health', {
      headers: authorized,
    });
    expect(response.status).toBe(403);
  });

  test('still refuses a foreign Origin on port 80', async () => {
    const app = appOn(80);
    const response = await app.request('http://127.0.0.1/health', {
      headers: { ...authorized, origin: 'http://evil.example' },
    });
    expect(response.status).toBe(403);
  });
});

describe('guard on another port', () => {
  test('accepts Host with the port and refuses a bare Host', async () => {
    const app = appOn(7337);
    expect(
      (
        await app.request('http://127.0.0.1:7337/health', {
          headers: authorized,
        })
      ).status,
    ).toBe(200);
    expect(
      (await app.request('http://127.0.0.1/health', { headers: authorized }))
        .status,
    ).toBe(403);
  });
});
