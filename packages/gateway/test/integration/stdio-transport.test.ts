import { afterEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { Client, SdkError, SdkErrorCode } from '@modelcontextprotocol/client';
import { createBunPlatform } from '@umcp/platform';
import { PlatformStdioTransport } from '../../src/servers/stdio-transport.ts';

// The real platform, so the child is a real Bun process: what a fake cannot prove.
const platform = createBunPlatform();
const fixture = join(import.meta.dir, '../fixtures/echo-server.ts');

const spawnOptions = {
  command: process.execPath,
  args: [fixture],
  env: { PATH: process.env.PATH ?? '' },
};

interface Started {
  client: Client;
  transport: PlatformStdioTransport;
  /** What the transport reported, in order. */
  events: string[];
  errors: Error[];
}

const open: Started[] = [];
afterEach(async () => {
  await Promise.all(
    open.splice(0).map(({ transport }) => transport.close().catch(() => {})),
  );
});

async function start(): Promise<Started> {
  const transport = new PlatformStdioTransport(platform, spawnOptions);
  const client = new Client({ name: 'test', version: '1.0.0' });
  const events: string[] = [];
  const errors: Error[] = [];
  const previousClose = () => events.push('close');
  client.onclose = previousClose;
  client.onerror = (error) => errors.push(error);
  await client.connect(transport);
  const started = { client, transport, events, errors };
  open.push(started);
  return started;
}

describe('the stdio client under Bun', () => {
  test('lists and calls tools of a real server process', async () => {
    const { client } = await start();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain('echo');
    const result = await client.callTool({
      name: 'echo',
      arguments: { text: 'hi' },
    });
    expect(result.content).toEqual([{ type: 'text', text: 'hi' }]);
  });

  test('a server that exits is detected by the exit of its process, not by EPIPE', async () => {
    const { client, errors, events } = await start();
    const call = client.callTool({ name: 'crash', arguments: {} });
    const failure = await call.then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(SdkError);
    expect((failure as SdkError).code).toBe(SdkErrorCode.ConnectionClosed);
    expect(events).toEqual(['close']);
    expect(errors.filter((error) => /EPIPE/.test(String(error)))).toEqual([]);
  });

  test('a server killed while idle is detected without any write', async () => {
    const { transport, events } = await start();
    const pid = transport.pid;
    expect(pid).toBeDefined();
    process.kill(pid as number, 'SIGKILL');
    for (let i = 0; i < 100 && events.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(events).toEqual(['close']);
  });

  test('a send after the exit fails with a clear error, never EPIPE', async () => {
    const { client, transport, events } = await start();
    await client.callTool({ name: 'crash', arguments: {} }).catch(() => {});
    expect(events).toEqual(['close']);
    const error = await transport
      .send({ jsonrpc: '2.0', method: 'notifications/initialized' })
      .then(
        () => undefined,
        (caught: unknown) => caught as Error,
      );
    expect(error?.message).toMatch(/exited/);
    expect(error?.message).not.toMatch(/EPIPE/);
  });

  test('close stops the process', async () => {
    const { transport } = await start();
    const pid = transport.pid as number;
    await transport.close();
    expect(() => process.kill(pid, 0)).toThrow();
  });
});
