import { afterEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { Client, SdkError, SdkErrorCode } from '@modelcontextprotocol/client';
import { createBunPlatform, type SpawnOptions } from '@umcp/platform';
import { PlatformStdioTransport } from '../../src/servers/stdio-transport.ts';

// The real platform, so the child is a real Bun process: what a fake cannot prove.
const platform = createBunPlatform();
const fixture = (name: string) => join(import.meta.dir, '../fixtures', name);

const spawnOptionsOf = (name: string) => ({
  command: process.execPath,
  args: [fixture(name)],
  env: { PATH: process.env.PATH ?? '' },
});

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

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

async function start(
  options: SpawnOptions = spawnOptionsOf('echo-server.ts'),
): Promise<Started> {
  const transport = new PlatformStdioTransport(platform, options);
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

  test('a line that is not a JSON-RPC message is reported and skipped', async () => {
    const { client, errors, events } = await start(
      spawnOptionsOf('noisy-server.ts'),
    );
    const result = await client.callTool({ name: 'noise', arguments: {} });
    expect(result.content).toEqual([{ type: 'text', text: 'after noise' }]);
    const echoed = await client.callTool({
      name: 'echo',
      arguments: { text: 'still there' },
    });
    expect(echoed.content).toEqual([{ type: 'text', text: 'still there' }]);
    // The line before the handshake, then the one written by `noise`.
    expect(errors).toHaveLength(2);
    expect(events).toEqual([]);
  });

  test('an output past the read buffer closes the transport', async () => {
    const { client, errors, events } = await start(
      spawnOptionsOf('noisy-server.ts'),
    );
    const failure = await failureOf(
      client.callTool({ name: 'flood', arguments: {} }),
    );
    expect(failure).toBeInstanceOf(SdkError);
    expect((failure as SdkError).code).toBe(SdkErrorCode.ConnectionClosed);
    expect(events).toEqual(['close']);
    expect(errors.some((error) => /maximum size/.test(error.message))).toBe(
      true,
    );
  });

  test('the exit of the direct child is a crash, even when another process holds stdout', async () => {
    // As with `npm exec`, another process of the group shares the server's
    // stdout: a background `sleep`, which outlives the server.
    const { client, transport, events } = await start({
      command: '/bin/sh',
      args: [
        '-c',
        'sleep 60 & exec "$0" "$1"',
        process.execPath,
        fixture('echo-server.ts'),
      ],
      env: { PATH: process.env.PATH ?? '' },
    });
    const call = failureOf(client.callTool({ name: 'hang', arguments: {} }));
    process.kill(transport.pid as number, 'SIGKILL');
    const failure = await call;
    expect(failure).toBeInstanceOf(SdkError);
    expect((failure as SdkError).code).toBe(SdkErrorCode.ConnectionClosed);
    expect(events).toEqual(['close']);
    // The process that held stdout does not outlive the crash.
    const group = -(transport.pid as number);
    for (let i = 0; i < 100 && groupAlive(group); i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(groupAlive(group)).toBe(false);
  });
});

function groupAlive(group: number): boolean {
  try {
    process.kill(group, 0);
    return true;
  } catch {
    return false;
  }
}
