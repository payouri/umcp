import { afterEach, describe, expect, test } from 'bun:test';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'jsonc-parser';
import {
  echoProgram,
  type Harness,
  PORT,
  startHarness,
  TOKEN,
} from './helpers.ts';

const CONFIG = `{
  // who sees what
  "profiles": {
    "work": ["echo", "other"], // the daily one
    "solo": ["other"]
  },
  "mcpServers": {
    // the echo server
    "echo": {
      "command": "echo-server", // runs the fixture
      "args": [],
      "env": { "A": "1" }
    },
    // the other one
    "other": { "command": "other-server" }
  }
}
`;

interface FileShape {
  profiles: Record<string, string[]>;
  mcpServers: Partial<Record<string, Record<string, unknown>>>;
}

const parsed = (text: string): FileShape => parse(text) as FileShape;

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const start = () =>
  startHarness({}, { 'echo-server': echoProgram }, { configText: CONFIG });

const file = (h: Harness) => join(h.dir, 'universal-mcp', 'config.jsonc');

const call = (
  h: Harness,
  method: string,
  path: string,
  options: { body?: unknown; ifMatch?: string } = {},
) =>
  h.gateway.fetch(
    new Request(`http://127.0.0.1:${PORT}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(options.body !== undefined && {
          'content-type': 'application/json',
        }),
        ...(options.ifMatch !== undefined && { 'if-match': options.ifMatch }),
      },
      ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
    }),
  );

async function etagOf(h: Harness, name: string): Promise<string> {
  const response = await call(h, 'GET', `/api/servers/${name}`);
  expect(response.status).toBe(200);
  return response.headers.get('etag') ?? '';
}

describe('GET /api/servers/:name', () => {
  test('returns the entry as written, with its ETag', async () => {
    harness = await start();
    const response = await call(harness, 'GET', '/api/servers/echo');
    expect(response.status).toBe(200);
    expect(response.headers.get('etag')).toMatch(/^"[0-9a-f]{16}"$/);
    expect(await response.json()).toEqual({
      command: 'echo-server',
      args: [],
      env: { A: '1' },
    });
  });

  test('404 for an unknown entry', async () => {
    harness = await start();
    expect((await call(harness, 'GET', '/api/servers/nope')).status).toBe(404);
  });

  test('a reformatting by hand does not change the ETag', async () => {
    harness = await start();
    const before = await etagOf(harness, 'echo');
    await writeFile(
      file(harness),
      CONFIG.replace('"env": { "A": "1" }', '"env": {\n "A": "1" /* x */\n}'),
    );
    expect(await etagOf(harness, 'echo')).toBe(before);
  });
});

describe('PUT /api/servers/:name', () => {
  test('writes the changed leaf only: the other comments survive, mode 0600', async () => {
    harness = await start();
    const etag = await etagOf(harness, 'echo');
    const response = await call(harness, 'PUT', '/api/servers/echo', {
      body: { command: 'echo-server', args: [], env: { A: '2' } },
      ifMatch: etag,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('etag')).not.toBe(etag);

    const text = await readFile(file(harness), 'utf8');
    for (const comment of [
      '// who sees what',
      '// the daily one',
      '// the echo server',
      '// runs the fixture',
      '// the other one',
    ]) {
      expect(text).toContain(comment);
    }
    expect(parsed(text).mcpServers.echo?.env).toEqual({ A: '2' });
    expect((await stat(file(harness))).mode & 0o777).toBe(0o600);
  });

  test('428 without If-Match, 412 when the entry changed', async () => {
    harness = await start();
    const etag = await etagOf(harness, 'echo');
    const body = { command: 'echo-server', args: ['x'] };
    expect(
      (await call(harness, 'PUT', '/api/servers/echo', { body })).status,
    ).toBe(428);

    await writeFile(file(harness), CONFIG.replace('"A": "1"', '"A": "9"'));
    const stale = await call(harness, 'PUT', '/api/servers/echo', {
      body,
      ifMatch: etag,
    });
    expect(stale.status).toBe(412);
    expect(await readFile(file(harness), 'utf8')).toContain('"A": "9"');
  });

  test('an entry that would be invalid answers 422 with each path and message', async () => {
    harness = await start();
    const etag = await etagOf(harness, 'echo');
    const response = await call(harness, 'PUT', '/api/servers/echo', {
      body: { command: 'echo-server', callTimeout: 'soon', memoryMax: 'lots' },
      ifMatch: etag,
    });
    expect(response.status).toBe(422);
    const { errors } = (await response.json()) as {
      errors: Array<{ path: string; message: string }>;
    };
    expect(errors.map((e) => e.path).sort()).toEqual([
      'callTimeout',
      'memoryMax',
    ]);
    expect(errors.every((e) => e.message.length > 0)).toBe(true);
    expect(await readFile(file(harness), 'utf8')).toBe(CONFIG);
  });

  test('a secret reference in args answers 422', async () => {
    harness = await start();
    const response = await call(harness, 'PUT', '/api/servers/echo', {
      body: { command: 'echo-server', args: [`\${secret:x}`] },
      ifMatch: await etagOf(harness, 'echo'),
    });
    expect(response.status).toBe(422);
    const { errors } = (await response.json()) as {
      errors: Array<{ path: string }>;
    };
    expect(errors[0]?.path).toBe('args.0');
  });
});

describe('a package that is not at an exact version', () => {
  test('POST and PUT answer 422 and leave the file alone', async () => {
    harness = await start();
    const entry = { command: 'npx', args: ['-y', 'some-mcp@^3'] };
    const added = await call(harness, 'POST', '/api/servers', {
      body: { name: 'pinned', entry },
    });
    expect(added.status).toBe(422);
    const { errors } = (await added.json()) as {
      errors: Array<{ path: string; message: string }>;
    };
    expect(errors[0]?.path).toBe('args');
    expect(errors[0]?.message).toContain('only an exact version');

    const replaced = await call(harness, 'PUT', '/api/servers/echo', {
      body: entry,
      ifMatch: await etagOf(harness, 'echo'),
    });
    expect(replaced.status).toBe(422);
    expect(await readFile(file(harness), 'utf8')).toBe(CONFIG);
  });
});

describe('POST /api/servers', () => {
  test('adds the entry, keeps the comments, 409 when the name is taken', async () => {
    harness = await start();
    const response = await call(harness, 'POST', '/api/servers', {
      body: { name: 'fresh', entry: { command: 'echo-server' } },
    });
    expect(response.status).toBe(201);
    expect(response.headers.get('etag')).toMatch(/^"[0-9a-f]{16}"$/);
    const text = await readFile(file(harness), 'utf8');
    expect(text).toContain('// the echo server');
    expect(parsed(text).mcpServers.fresh).toEqual({ command: 'echo-server' });

    const again = await call(harness, 'POST', '/api/servers', {
      body: { name: 'fresh', entry: { command: 'x' } },
    });
    expect(again.status).toBe(409);
  });

  test('a name out of the rule answers 422 with its path', async () => {
    harness = await start();
    const response = await call(harness, 'POST', '/api/servers', {
      body: { name: 'Bad_Name', entry: { command: 'x' } },
    });
    expect(response.status).toBe(422);
    const { errors } = (await response.json()) as {
      errors: Array<{ path: string }>;
    };
    expect(errors.map((e) => e.path)).toContain('name');
    expect(await readFile(file(harness), 'utf8')).toBe(CONFIG);
  });
});

describe('PATCH /api/servers/:name', () => {
  test('disabling writes the key, enabling removes it', async () => {
    harness = await start();
    const off = await call(harness, 'PATCH', '/api/servers/echo', {
      body: { disabled: true },
      ifMatch: await etagOf(harness, 'echo'),
    });
    expect(off.status).toBe(200);
    expect(
      parsed(await readFile(file(harness), 'utf8')).mcpServers.echo?.disabled,
    ).toBe(true);

    const on = await call(harness, 'PATCH', '/api/servers/echo', {
      body: { disabled: false },
      ifMatch: off.headers.get('etag') ?? '',
    });
    expect(on.status).toBe(200);
    const text = await readFile(file(harness), 'utf8');
    expect('disabled' in (parsed(text).mcpServers.echo ?? {})).toBe(false);
    expect(text).not.toContain('false');
    expect(text).toContain('// runs the fixture');
  });
});

describe('DELETE /api/servers/:name', () => {
  test('removes the entry and its name from the Profiles in one write', async () => {
    harness = await start();
    const response = await call(harness, 'DELETE', '/api/servers/other', {
      ifMatch: await etagOf(harness, 'other'),
    });
    expect(response.status).toBe(204);
    const text = await readFile(file(harness), 'utf8');
    const config = parsed(text);
    expect(Object.keys(config.mcpServers)).toEqual(['echo']);
    expect(config.profiles).toEqual({ work: ['echo'], solo: [] });
    expect(text).toContain('// the daily one');
  });

  test('412 on a stale ETag leaves the file alone', async () => {
    harness = await start();
    const response = await call(harness, 'DELETE', '/api/servers/other', {
      ifMatch: '"0000000000000000"',
    });
    expect(response.status).toBe(412);
    expect(await readFile(file(harness), 'utf8')).toBe(CONFIG);
  });
});

describe('writes', () => {
  test('each one is an info line that names the entry', async () => {
    harness = await start();
    await call(harness, 'PATCH', '/api/servers/echo', {
      body: { disabled: true },
      ifMatch: await etagOf(harness, 'echo'),
    });
    const lines = harness.logs.filter(
      (line) => line.event === 'config.entry_written',
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'info',
      server: 'echo',
      op: 'disable',
    });
  });

  test('an unreadable Config file answers 409 and is not touched', async () => {
    harness = await start();
    const broken = '{ "mcpServers": ';
    await writeFile(file(harness), broken);
    const response = await call(harness, 'POST', '/api/servers', {
      body: { name: 'fresh', entry: { command: 'x' } },
    });
    expect(response.status).toBe(409);
    expect(await readFile(file(harness), 'utf8')).toBe(broken);
  });

  test('the hot reload picks the write up like a hand edit', async () => {
    harness = await start();
    const timers = harness.platform.pendingTimers;
    await call(harness, 'PATCH', '/api/servers/echo', {
      body: { disabled: true },
      ifMatch: await etagOf(harness, 'echo'),
    });
    for (let i = 0; i < 500 && harness.platform.pendingTimers <= timers; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await harness.platform.advance(200);
    await harness.gateway.settled();
    const health = await call(harness, 'GET', '/health');
    const body = (await health.json()) as {
      servers: Record<string, { state: string }>;
    };
    expect(body.servers.echo?.state).toBe('disabled');
  });
});
