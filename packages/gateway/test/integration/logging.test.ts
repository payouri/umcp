import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import type { FakeProgram } from '@umcp/platform';
import { RELOAD_DEBOUNCE_MS } from '../../src/config/watch.ts';
import { createEchoServer } from '../fixtures/echo-server.ts';
import {
  type Harness,
  PORT,
  startHarness,
  TOKEN,
  TOKEN_NAME,
} from './helpers.ts';

const echo = { command: 'echo-server', args: [] };

let harness: Harness | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await harness?.close();
  harness = undefined;
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

const ours = () => harness as Harness;
const callLines = () =>
  ours().logs.filter((line) => line.event === 'tool.call');

const request = (method: string, path: string, body?: unknown) =>
  ours().gateway.fetch(
    new Request(`http://127.0.0.1:${PORT}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );

const configLoadedAt = async () => {
  const health = (await (await request('GET', '/health')).json()) as {
    config: { loaded_at?: string };
  };
  return health.config.loaded_at;
};

/**
 * Writes the Config, then moves the clock until the Gateway has reloaded it.
 * The number of pending timers is no signal: one write makes two fs events,
 * and under load the second one can arrive after the reload. Its debounce
 * stays pending, so the next write only replaces it and the count never grows.
 */
async function editConfig(h: Harness, config: Record<string, unknown>) {
  const before = await configLoadedAt();
  await writeFile(
    join(h.dir, 'universal-mcp', 'config.jsonc'),
    JSON.stringify(config),
  );
  for (let i = 0; i < 400; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    await h.platform.advance(RELOAD_DEBOUNCE_MS);
    await h.gateway.settled();
    if ((await configLoadedAt()) !== before) return;
  }
  throw new Error('the Gateway did not reload the Config');
}

describe('tool.call', () => {
  test('carries every field of the spec, the Profile included', async () => {
    harness = await startHarness({ echo }, undefined, {
      config: { profiles: { work: ['echo'] } },
    });
    const session = await ours().connect(undefined, '/mcp/work');
    await session.callTool({ name: 'echo_echo', arguments: { text: 'hi' } });
    const [line] = callLines();
    expect(line).toMatchObject({
      level: 'info',
      event: 'tool.call',
      token: TOKEN_NAME,
      profile: 'work',
      tool: 'echo_echo',
      server: 'echo',
      outcome: 'ok',
    });
    for (const field of ['ts', 'requestId']) {
      expect(typeof line?.[field]).toBe('string');
    }
    for (const field of ['durationMs', 'argsBytes', 'resultBytes']) {
      expect(typeof line?.[field]).toBe('number');
    }
  });

  test('names the view `all` on /mcp', async () => {
    harness = await startHarness({ echo });
    const session = await ours().connect();
    await session.callTool({ name: 'echo_echo', arguments: { text: 'hi' } });
    expect(callLines()[0]?.profile).toBe('all');
  });

  test('an unknown tool is a warn with its errorCode', async () => {
    harness = await startHarness({ echo });
    const session = await ours().connect();
    await session
      .callTool({ name: 'echo_missing', arguments: {} })
      .catch(() => undefined);
    expect(callLines()[0]).toMatchObject({
      level: 'warn',
      outcome: 'protocol_error',
      errorCode: 'unknown_tool',
    });
  });

  test('a server that is not available is a gateway_error, in warn', async () => {
    harness = await startHarness({ echo });
    const session = await ours().connect();
    await session
      .callTool({ name: 'echo_crash', arguments: {} })
      .catch(() => {});
    expect(callLines()[0]).toMatchObject({
      level: 'warn',
      outcome: 'gateway_error',
      errorCode: 'crashed',
    });
  });

  test('a tool error with a Module code carries that code, in info', async () => {
    const coded: FakeProgram = ({ stdin, stdout }) => {
      const server = new McpServer({ name: 'coded', version: '1.0.0' });
      server.registerTool('find', { description: 'Fails.' }, () => ({
        isError: true,
        content: [{ type: 'text', text: 'drive_ambiguous_path: two matches' }],
      }));
      return server.connect(new StdioServerTransport(stdin, stdout));
    };
    harness = await startHarness(
      { coded: { command: 'coded-server' } },
      { 'coded-server': coded },
    );
    const session = await ours().connect();
    await session.callTool({ name: 'coded_find', arguments: {} });
    expect(callLines()[0]).toMatchObject({
      level: 'info',
      outcome: 'tool_error',
      errorCode: 'drive_ambiguous_path',
    });
  });

  test('tool.call.start is a debug line, so info hides it', async () => {
    harness = await startHarness({ echo }, undefined, {
      settings: { logLevel: 'debug' },
    });
    const session = await ours().connect();
    await session.callTool({ name: 'echo_echo', arguments: { text: 'hi' } });
    const start = ours().logs.find((line) => line.event === 'tool.call.start');
    expect(start).toMatchObject({ level: 'debug', tool: 'echo_echo' });
  });
});

describe('settings.logLevel', () => {
  const quiet = (h: Harness) =>
    h.logs.filter((line) => line.event === 'tool.call.start').length;

  test('is reloaded while running, and a setting removed from the file goes back to info', async () => {
    harness = await startHarness({ echo }, undefined, {
      settings: { logLevel: 'warn' },
    });
    const session = await ours().connect();
    const call = () =>
      session.callTool({ name: 'echo_echo', arguments: { text: 'x' } });

    await call();
    expect(callLines()).toHaveLength(0);

    await editConfig(ours(), {
      mcpServers: { echo },
      settings: { logLevel: 'debug' },
    });
    await call();
    expect(callLines()).toHaveLength(1);
    expect(quiet(ours())).toBe(1);

    await editConfig(ours(), { mcpServers: { echo } });
    await call();
    expect(callLines()).toHaveLength(2);
    expect(quiet(ours())).toBe(1);
  });
});

describe('the stderr of a server', () => {
  const chatty: FakeProgram = ({ stdin, stdout, stderr }) => {
    stderr.write('plain line\n');
    stderr.write(
      `${JSON.stringify({ level: 'warn', event: 'module.slow', ms: 900 })}\n`,
    );
    return createEchoServer().connect(new StdioServerTransport(stdin, stdout));
  };

  test('is re-emitted line by line, a JSON line keeping its level and fields', async () => {
    harness = await startHarness({ chatty: { command: 'chatty' } }, { chatty });
    const lines = ours().logs.filter((line) => line.source === 'stderr');
    expect(lines).toMatchObject([
      {
        level: 'info',
        event: 'server.stderr',
        server: 'chatty',
        message: 'plain line',
      },
      { level: 'warn', event: 'module.slow', server: 'chatty', ms: 900 },
    ]);
  });
});

describe('--log-payloads', () => {
  test('writes the arguments and the result in debug, and raises its Problem', async () => {
    harness = await startHarness({ echo }, undefined, {
      logPayloads: true,
      settings: { logLevel: 'debug' },
    });
    const session = await ours().connect();
    await session.callTool({
      name: 'echo_echo',
      arguments: { text: 'payload-text' },
    });

    const start = ours().logs.find((line) => line.event === 'tool.call.start');
    const result = ours().logs.find(
      (line) => line.event === 'tool.call.result',
    );
    expect(start).toMatchObject({ level: 'debug' });
    expect(String(start?.args)).toContain('payload-text');
    expect(result).toMatchObject({ level: 'debug', tool: 'echo_echo' });
    expect(String(result?.result)).toContain('payload-text');
    expect(
      ours()
        .gateway.problems()
        .find((p) => p.code === 'payloads_logged'),
    ).toMatchObject({ severity: 'warning', carrier: { kind: 'gateway' } });
  });

  test('without the flag only the sizes are logged, and no Problem', async () => {
    harness = await startHarness({ echo }, undefined, {
      settings: { logLevel: 'debug' },
    });
    const session = await ours().connect();
    await session.callTool({
      name: 'echo_echo',
      arguments: { text: 'payload-text' },
    });
    expect(ours().rawLines.join('')).not.toContain('payload-text');
    expect(
      ours()
        .gateway.problems()
        .some((p) => p.code === 'payloads_logged'),
    ).toBe(false);
  });

  test('masks a Secret and cuts a payload to 4 Kio', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'umcp-payloads-'));
    dirs.push(dir);
    harness = await startHarness({}, undefined, { dir });
    await request('PUT', '/api/secrets/known', {
      value: 'sk-payload-secret-1',
    });
    await harness.close();

    harness = await startHarness({ echo }, undefined, {
      dir,
      logPayloads: true,
      settings: { logLevel: 'debug' },
    });
    const session = await ours().connect();
    await session.callTool({
      name: 'echo_echo',
      arguments: { text: `${'x'.repeat(6000)} sk-payload-secret-1` },
    });
    await session.callTool({
      name: 'echo_echo',
      arguments: { text: 'with sk-payload-secret-1' },
    });
    const raw = ours().rawLines.join('');
    expect(raw).not.toContain('sk-payload-secret-1');
    const starts = ours().logs.filter(
      (line) => line.event === 'tool.call.start',
    );
    expect(Buffer.byteLength(String(starts[0]?.args))).toBeLessThanOrEqual(
      4096,
    );
    expect(String(starts[1]?.args)).toContain('«secret:known»');
  });
});

describe('a Secret shorter than 8 characters', () => {
  test('is masked and raises the Problem, which names the Secret and not its value', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'umcp-short-'));
    dirs.push(dir);
    harness = await startHarness({}, undefined, { dir });
    await request('PUT', '/api/secrets/db%2Fpin', { value: 'zq7x' });
    const problem = ours()
      .gateway.problems()
      .find((p) => p.code === 'secret_too_short');
    expect(problem).toMatchObject({
      severity: 'warning',
      carrier: { kind: 'secret', name: 'db/pin' },
    });
    expect(JSON.stringify(problem)).not.toContain('zq7x');

    await request('PUT', '/api/secrets/db%2Fpin', { value: 'long-enough-now' });
    expect(
      ours()
        .gateway.problems()
        .some((p) => p.code === 'secret_too_short'),
    ).toBe(false);
  });
});

describe('what a Secret writing does to the journal', () => {
  test('logs the name of a Secret created, updated and deleted, never its value', async () => {
    harness = await startHarness({});
    await request('PUT', '/api/secrets/api%2Fkey', {
      value: 'first-value-123',
    });
    await request('PUT', '/api/secrets/api%2Fkey', {
      value: 'second-value-456',
    });
    await request('DELETE', '/api/secrets/api%2Fkey');
    const events = ours()
      .logs.filter((line) => String(line.event).startsWith('secret.'))
      .map((line) => [line.event, line.level, line.name]);
    expect(events).toEqual([
      ['secret.created', 'info', 'api/key'],
      ['secret.updated', 'info', 'api/key'],
      ['secret.deleted', 'info', 'api/key'],
    ]);
    const raw = ours().rawLines.join('');
    expect(raw).not.toContain('first-value-123');
    expect(raw).not.toContain('second-value-456');
  });
});

describe('the guard: no Vault value leaves the Gateway', () => {
  const WITNESSES = {
    'witness/plain': 'WITNESS-plain-7f3a9c21',
    'witness/object': JSON.stringify({
      user: 'WITNESS-user-b41d',
      pass: 'WITNESS-p"ass-e9c0',
    }),
    'witness/short': 'w1tn3s',
    'witness/dev': 'mongodb://WITNESS-dbuser:WITNESS-dbpass@dev',
  };
  /** Every spelling of every witness that must stay out of what the Gateway writes. */
  const spellings = Object.values(WITNESSES).flatMap((value) => [
    value,
    JSON.stringify(value).slice(1, -1),
    ...[...value.matchAll(/WITNESS-[^",}]+/g)].map((found) => found[0]),
  ]);
  const spelled = (text: string) =>
    spellings.filter((spelling) => text.includes(spelling));

  /** A server that prints its whole env on stderr, and in the error of a tool. */
  const leaky: FakeProgram = ({ stdin, stdout, stderr, env, exit }) => {
    stderr.write(`env ${JSON.stringify(env)}\n`);
    for (const [name, value] of Object.entries(env)) {
      stderr.write(`${name}=${value}\n`);
    }
    stderr.write(
      `${JSON.stringify({ level: 'error', event: 'module.boom', env })}\n`,
    );
    const server = createEchoServer(() => exit(1));
    server.registerTool('leak', { description: 'Fails with its env.' }, () => ({
      isError: true,
      content: [{ type: 'text', text: `failed with ${JSON.stringify(env)}` }],
    }));
    return server.connect(new StdioServerTransport(stdin, stdout));
  };

  const entry = {
    command: 'leaky-server',
    env: {
      PLAIN: `\${secret:witness/plain}`,
      OBJECT: `\${secret:witness/object}`,
      SHORT: `\${secret:witness/short}`,
      MDB: { dev: `\${secret:witness/dev}`, local: 'mongodb://localhost' },
    },
  };

  async function allFiles(dir: string): Promise<string[]> {
    const found: string[] = [];
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const path = join(item.parentPath, item.name);
      if (item.isDirectory()) found.push(...(await allFiles(path)));
      else found.push(path);
    }
    return found;
  }

  test('the Config, the Vault, the state, the journal, /health, the API and the answers hold no witness', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'umcp-witness-'));
    dirs.push(dir);
    harness = await startHarness({}, undefined, { dir });
    for (const [name, value] of Object.entries(WITNESSES)) {
      await request('PUT', `/api/secrets/${encodeURIComponent(name)}`, {
        value,
      });
    }
    await harness.close();

    harness = await startHarness(
      { leaky: entry },
      { 'leaky-server': leaky },
      { dir, settings: { logLevel: 'debug' }, logPayloads: true },
    );
    // The child does get them: the guard would prove nothing otherwise.
    expect(ours().platform.spawned[0]?.env.PLAIN).toBe(
      WITNESSES['witness/plain'],
    );

    const session = await ours().connect();
    const answer = await session.callTool({
      name: 'leaky_leak',
      arguments: {},
    });
    expect(answer.isError).toBe(true);
    await session
      .callTool({ name: 'leaky_crash', arguments: {} })
      .catch(() => {});

    const surfaces: Record<string, string> = {
      journal: ours().rawLines.join(''),
      answer: JSON.stringify(answer),
      health: await (await request('GET', '/health')).text(),
      secrets: await (await request('GET', '/api/secrets')).text(),
      problems: JSON.stringify(ours().gateway.problems()),
    };
    for (const file of await allFiles(dir)) {
      surfaces[file] = await readFile(file, 'utf8');
    }
    for (const [surface, text] of Object.entries(surfaces)) {
      expect({ surface, found: spelled(text) }).toEqual({ surface, found: [] });
    }

    // The values were hidden, not dropped: the journal says which Secret.
    const journal = surfaces.journal ?? '';
    expect(journal).toContain('«secret:witness/plain»');
    expect(journal).toContain('«secret:witness/object»');
    const health = surfaces.health ?? '';
    expect(health).toContain('«secret:witness/');
    expect(JSON.stringify(answer)).toContain('«secret:witness/dev»');
  });
});
