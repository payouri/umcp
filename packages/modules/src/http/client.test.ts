import { afterAll, expect, test } from 'bun:test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import {
  type Alert,
  createHttpClient,
  DEFAULT_TIMEOUT_MS,
  ToolFailure,
} from './client.ts';

const hanging = createServer(() => {});
await new Promise<void>((resolve) => hanging.listen(0, '127.0.0.1', resolve));
afterAll(() => {
  hanging.closeAllConnections();
  hanging.close();
});

test('the default timeout is 15 s', () => {
  expect(DEFAULT_TIMEOUT_MS).toBe(15_000);
});

test('a call that outlives the timeout is unreachable, and not retried', async () => {
  let hits = 0;
  hanging.on('request', () => {
    hits += 1;
  });
  const alerts: Alert[] = [];
  const client = createHttpClient({
    module: 'm',
    baseUrl: `http://127.0.0.1:${(hanging.address() as AddressInfo).port}`,
    auth: { header: 'x-api-key', value: 'k' },
    extractCode: () => undefined,
    alert: (alert) => {
      alerts.push(alert);
      return Promise.resolve();
    },
    timeoutMs: 50,
  });
  const error = await client
    .request({
      tool: 't',
      method: 'GET',
      path: '/',
      schema: z.object({}),
    })
    .catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ToolFailure);
  expect((error as ToolFailure).reason).toBe('unreachable');
  expect(alerts).toEqual([{ module: 'm', reason: 'unreachable' }]);
  expect(hits).toBe(1);
});
