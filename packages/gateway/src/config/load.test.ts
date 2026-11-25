import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '../log/logger.ts';
import { durationMs, loadConfig } from './load.ts';

let dir: string;
let lines: string[];
const log = () => createLogger({ write: (line) => lines.push(line) });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'umcp-config-'));
  lines = [];
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('loadConfig', () => {
  test('creates an empty Config, readable by its owner only, when missing', async () => {
    const path = join(dir, 'sub', 'config.jsonc');
    const loaded = await loadConfig(path, log());
    expect(loaded.servers).toEqual([]);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({
      $schema: './config.schema.json',
      mcpServers: {},
    });
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  test('reads JSONC with comments and trailing commas', async () => {
    const path = join(dir, 'config.jsonc');
    await writeFile(
      path,
      `{
        // the dev cluster
        "settings": { "logLevel": "debug" },
        "mcpServers": {
          "mongo": {
            "command": "npx",
            "args": ["-y", "mongodb-mcp-server@3.2.2",],
            "env": { "MDB": { "dev": "mongodb://x" } },
            "callTimeout": "90s",
          },
        },
      }`,
    );
    const loaded = await loadConfig(path, log());
    expect(loaded.logLevel).toBe('debug');
    expect(loaded.servers).toEqual([
      {
        name: 'mongo',
        command: 'npx',
        args: ['-y', 'mongodb-mcp-server@3.2.2'],
        env: { MDB: '{"dev":"mongodb://x"}' },
        startupTimeoutMs: 60_000,
        callTimeoutMs: 90_000,
      },
    ]);
  });

  test('skips a disabled entry and drops an invalid one alone', async () => {
    const path = join(dir, 'config.jsonc');
    await writeFile(
      path,
      JSON.stringify({
        mcpServers: {
          off: { command: 'a', disabled: true },
          Bad_Name: { command: 'a' },
          remote: { type: 'http', command: 'a' },
          good: { command: 'a' },
        },
      }),
    );
    const loaded = await loadConfig(path, log());
    expect(loaded.servers.map((server) => server.name)).toEqual(['good']);
    const warned = lines.filter((line) => line.startsWith('<4>'));
    expect(warned).toHaveLength(2);
  });

  test('an unreadable file leaves the Gateway running with no server', async () => {
    const path = join(dir, 'config.jsonc');
    await writeFile(path, '{ "mcpServers": ');
    const loaded = await loadConfig(path, log());
    expect(loaded.servers).toEqual([]);
    expect(lines[0]).toStartWith('<3>');
    expect(lines[0]).toContain('config.invalid');
  });

  test('a root that is not an object is an error too', async () => {
    const path = join(dir, 'config.jsonc');
    await writeFile(path, '[]');
    expect((await loadConfig(path, log())).servers).toEqual([]);
    expect(lines[0]).toContain('config.invalid');
  });
});

describe('durationMs', () => {
  test.each([
    ['500ms', 500],
    ['60s', 60_000],
    ['5m', 300_000],
    ['2h', 7_200_000],
  ])('%s', (text, ms) => {
    expect(durationMs(text)).toBe(ms);
  });
});
