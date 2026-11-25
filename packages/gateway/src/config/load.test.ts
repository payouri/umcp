import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  chmod,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '../log/logger.ts';
import { createConfigStore, writeConfigSchema } from './load.ts';

let dir: string;
let lines: string[];
const log = () => createLogger({ write: (line) => lines.push(line) });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'umcp-config-'));
  lines = [];
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('createConfigStore', () => {
  test('creates an empty Config, readable by its owner only, when missing', async () => {
    const path = join(dir, 'sub', 'config.jsonc');
    const store = createConfigStore(path, log());
    expect((await store.load()).state).toBe('ok');
    expect(store.config.servers).toEqual([]);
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
            "memoryMax": "512M",
          },
        },
      }`,
    );
    const store = createConfigStore(path, log());
    await store.load();
    expect(store.config.logLevel).toBe('debug');
    expect(store.config.servers).toEqual([
      {
        name: 'mongo',
        command: 'npx',
        args: ['-y', 'mongodb-mcp-server@3.2.2'],
        env: { MDB: { dev: 'mongodb://x' } },
        startupTimeoutMs: 60_000,
        callTimeoutMs: 90_000,
        idleTimeoutMs: 600_000,
        memoryMax: '512M',
      },
    ]);
  });

  test('an unreadable file at startup leaves no server and does not throw', async () => {
    const path = join(dir, 'config.jsonc');
    await writeFile(path, '{\n  "mcpServers": ');
    const store = createConfigStore(path, log());
    const status = await store.load();
    expect(store.config.servers).toEqual([]);
    expect(status.state).toBe('error');
    if (status.state === 'error') {
      expect(status.error.line).toBe(2);
      expect(status.error.column).toBeGreaterThan(1);
    }
    expect(lines[0]).toStartWith('<3>');
    expect(lines[0]).toContain('config.invalid');
  });

  test('an unreadable file keeps the last valid Config in service', async () => {
    const path = join(dir, 'config.jsonc');
    await writeFile(
      path,
      JSON.stringify({ mcpServers: { a: { command: 'x' } } }),
    );
    const store = createConfigStore(path, log());
    const first = await store.load();
    await writeFile(path, '{ nope');
    const second = await store.load();
    expect(store.config.servers.map((server) => server.name)).toEqual(['a']);
    expect(second.state).toBe('error');
    expect(second.loadedAt).toEqual(first.loadedAt);
    await writeFile(path, '{}');
    expect((await store.load()).state).toBe('ok');
    expect(store.config.servers).toEqual([]);
  });

  test('a file that cannot be read is an error, not a crash', async () => {
    const path = join(dir, 'config.jsonc');
    await writeFile(path, '{}');
    await chmod(path, 0o000);
    const store = createConfigStore(path, log());
    const status = await store.load();
    // root can read anything: only assert when the OS refused
    if (status.state === 'error') expect(store.config.servers).toEqual([]);
  });

  test('logs each Problem at its severity', async () => {
    const path = join(dir, 'config.jsonc');
    await writeFile(
      path,
      JSON.stringify({
        future: 1,
        mcpServers: { Bad: { command: 'x' }, good: { command: 'x' } },
      }),
    );
    await createConfigStore(path, log()).load();
    expect(lines.filter((line) => line.startsWith('<3>'))).toHaveLength(0);
    expect(lines.filter((line) => line.startsWith('<4>'))).toHaveLength(2);
    expect(lines.some((line) => line.includes('config.entry_invalid'))).toBe(
      true,
    );
  });

  test('an invalid entry is skipped and logged as a warning, not an error', async () => {
    const path = join(dir, 'config.jsonc');
    await writeFile(
      path,
      JSON.stringify({
        mcpServers: {
          broken: { command: 'x', memoryMax: 'huge' },
          good: { command: 'x' },
        },
      }),
    );
    const store = createConfigStore(path, log());
    expect((await store.load()).state).toBe('ok');
    expect(store.config.servers.map((server) => server.name)).toEqual(['good']);
    const entryLines = lines.filter((line) =>
      line.includes('config.entry_invalid'),
    );
    expect(entryLines).toHaveLength(1);
    expect(entryLines[0]).toStartWith('<4>');
  });
});

describe('writeConfigSchema', () => {
  test('writes config.schema.json next to the Config', async () => {
    await writeConfigSchema(join(dir, 'universal-mcp'), log());
    const schema = JSON.parse(
      await readFile(join(dir, 'universal-mcp', 'config.schema.json'), 'utf8'),
    ) as { properties: Record<string, unknown> };
    expect(Object.keys(schema.properties)).toContain('mcpServers');
  });

  test('a directory it cannot write to is a warning', async () => {
    await writeFile(join(dir, 'file'), '');
    await writeConfigSchema(join(dir, 'file', 'sub'), log());
    expect(lines[0]).toContain('config.schema_unwritable');
  });
});
