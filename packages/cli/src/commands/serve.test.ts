import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakePlatform } from '@umcp/platform';
import { UsageError } from '../usage.ts';
import { parseServeArgs, serve } from './serve.ts';

function captureStderr() {
  const chunks: string[] = [];
  const spy = spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    chunks.push(String(chunk));
    return true;
  });
  return { text: () => chunks.join(''), restore: () => spy.mockRestore() };
}

let dir: string;
let env: Record<string, string>;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'umcp-serve-'));
  // All three: a Gateway that starts sweeps `$XDG_DATA_HOME/universal-mcp`,
  // and without it that is the packages of the Gateway installed on the host.
  env = { XDG_CONFIG_HOME: dir, XDG_STATE_HOME: dir, XDG_DATA_HOME: dir };
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('serve', () => {
  test('exits in error when the port is taken, before launching anything', async () => {
    const platform = createFakePlatform();
    platform.busyPorts.add(7337);
    const err = captureStderr();
    const code = await serve([], { platform, env });
    err.restore();
    expect(code).toBe(1);
    expect(err.text()).toContain('port 7337 is already in use');
  });

  test('listens on the loopback port it was given, and stops on request', async () => {
    const platform = createFakePlatform();
    let stop: (reason: string) => void = () => {};
    const stopRequested = new Promise<string>((resolve) => {
      stop = resolve;
    });
    const stdout = spyOn(process.stdout, 'write').mockImplementation(
      () => true,
    );
    const done = serve(['--port', '9100'], { platform, env, stopRequested });
    for (let i = 0; i < 100 && platform.served === undefined; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(platform.served?.port).toBe(9100);
    expect(platform.served?.hostname).toBe('127.0.0.1');
    stop('SIGTERM');
    expect(await done).toBe(0);
    stdout.mockRestore();
    expect(platform.served).toBeUndefined();
  });
});

describe('serve memory ceiling', () => {
  const limitsAfterStart = async (extra: Record<string, string>) => {
    const platform = createFakePlatform({}, { isolation: 'cgroup' });
    let stop: (reason: string) => void = () => {};
    const stopRequested = new Promise<string>((resolve) => {
      stop = resolve;
    });
    const stdout = spyOn(process.stdout, 'write').mockImplementation(
      () => true,
    );
    const done = serve([], {
      platform,
      env: { ...env, ...extra },
      stopRequested,
    });
    for (let i = 0; i < 100 && platform.gatewayMemoryLimits.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    stop('SIGTERM');
    await done;
    stdout.mockRestore();
    return platform.gatewayMemoryLimits;
  };

  test('is 1 GiB unless the test variable lowers it', async () => {
    expect(await limitsAfterStart({})).toEqual([1024 ** 3]);
    expect(await limitsAfterStart({ UMCP_GATEWAY_MEMORY_MAX: '64M' })).toEqual([
      64 * 1024 * 1024,
    ]);
  });

  test('a variable that is not a memoryMax keeps the default', async () => {
    expect(await limitsAfterStart({ UMCP_GATEWAY_MEMORY_MAX: 'lots' })).toEqual(
      [1024 ** 3],
    );
    expect(await limitsAfterStart({ UMCP_GATEWAY_MEMORY_MAX: '0' })).toEqual([
      1024 ** 3,
    ]);
  });
});

describe('serve --host', () => {
  test('listens on the address it was given', async () => {
    const platform = createFakePlatform();
    let stop: (reason: string) => void = () => {};
    const stopRequested = new Promise<string>((resolve) => {
      stop = resolve;
    });
    const stdout = spyOn(process.stdout, 'write').mockImplementation(
      () => true,
    );
    const done = serve(['--host', '0.0.0.0'], { platform, env, stopRequested });
    for (let i = 0; i < 100 && platform.served === undefined; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(platform.served?.hostname).toBe('0.0.0.0');
    stop('SIGTERM');
    expect(await done).toBe(0);
    stdout.mockRestore();
  });
});

describe('parseServeArgs', () => {
  test('defaults', () => {
    expect(parseServeArgs([])).toEqual({
      port: 7337,
      host: '127.0.0.1',
      logFormat: 'json',
      logPayloads: false,
    });
  });

  test('reads every option', () => {
    expect(
      parseServeArgs([
        '--port',
        '9000',
        '--log-format',
        'pretty',
        '--log-payloads',
      ]),
    ).toEqual({
      port: 9000,
      host: '127.0.0.1',
      logFormat: 'pretty',
      logPayloads: true,
    });
  });

  test('reads --host, and refuses what is no IP address', () => {
    expect(parseServeArgs(['--host', '0.0.0.0']).host).toBe('0.0.0.0');
    expect(() => parseServeArgs(['--host', 'example.com'])).toThrow(UsageError);
  });

  test('--log-payloads takes no value', () => {
    expect(() => parseServeArgs(['--log-payloads=yes'])).toThrow(UsageError);
  });

  test.each([['0'], ['70000'], ['abc'], ['1.5']])('rejects port %s', (port) => {
    expect(() => parseServeArgs(['--port', port])).toThrow(UsageError);
  });

  test('rejects an unknown log format', () => {
    expect(() => parseServeArgs(['--log-format', 'xml'])).toThrow(UsageError);
  });
});
