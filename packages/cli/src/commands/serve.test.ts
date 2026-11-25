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
  env = { UMCP_TOKEN: 'x', XDG_CONFIG_HOME: dir };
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

  test('exits in error without a bearer in the env', async () => {
    const err = captureStderr();
    const code = await serve([], { platform: createFakePlatform(), env: {} });
    err.restore();
    expect(code).toBe(1);
    expect(err.text()).toContain('UMCP_TOKEN');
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

describe('parseServeArgs', () => {
  test('defaults', () => {
    expect(parseServeArgs([])).toEqual({
      port: 7337,
      logFormat: 'json',
    });
  });

  test('reads every option', () => {
    expect(
      parseServeArgs(['--port', '9000', '--log-format', 'pretty']),
    ).toEqual({ port: 9000, logFormat: 'pretty' });
  });

  test('rejects --log-payloads, which nothing implements yet', () => {
    expect(() => parseServeArgs(['--log-payloads'])).toThrow(UsageError);
  });

  test.each([['0'], ['70000'], ['abc'], ['1.5']])('rejects port %s', (port) => {
    expect(() => parseServeArgs(['--port', port])).toThrow(UsageError);
  });

  test('rejects an unknown log format', () => {
    expect(() => parseServeArgs(['--log-format', 'xml'])).toThrow(UsageError);
  });
});
