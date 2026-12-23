import { afterEach, describe, expect, test } from 'bun:test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import { parse } from 'jsonc-parser';
import {
  echoProgram,
  type Harness,
  markConfig,
  PORT,
  startHarness,
  TOKEN,
  untilReloaded,
} from './helpers.ts';

const CONFIG = `{
  // who sees what
  "settings": { "logLevel": "info" }, // keep me
  "profiles": {
    "work": ["echo", "other"], // the daily one
    "solo": ["other"]
  },
  "mcpServers": {
    "echo": { "command": "echo-server" },
    "other": { "command": "echo-server" }
  }
}
`;

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const start = (configText = CONFIG) =>
  startHarness({}, { 'echo-server': echoProgram }, { configText });

const file = (h: Harness) => join(h.dir, 'universal-mcp', 'config.jsonc');
const onDisk = async (h: Harness) =>
  parse(await readFile(file(h), 'utf8')) as Record<string, unknown>;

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
  const response = await call(h, 'GET', `/api/profiles/${name}`);
  expect(response.status).toBe(200);
  return response.headers.get('etag') ?? '';
}

/** A Session on `path` that records the tool names at each list_changed. */
async function watching(h: Harness, path?: string) {
  const seen: string[][] = [];
  const session: Client = await h.connect(
    {
      listChanged: {
        tools: {
          debounceMs: 0,
          onChanged: (error, tools) => {
            if (!error && tools) {
              seen.push(tools.map((tool) => tool.name).sort());
            }
          },
        },
      },
    },
    path,
  );
  return { session, seen };
}

const waitFor = async (condition: () => boolean) => {
  for (let i = 0; i < 500 && !condition(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  expect(condition()).toBe(true);
};

describe('GET /api/profiles', () => {
  test('lists the Profiles with their ETag, and reads one', async () => {
    harness = await start();
    const list = await call(harness, 'GET', '/api/profiles');
    expect(list.status).toBe(200);
    const body = (await list.json()) as {
      profiles: Array<{ name: string; servers: string[]; etag: string }>;
    };
    expect(body.profiles.map((p) => p.name)).toEqual(['work', 'solo']);
    const one = await call(harness, 'GET', '/api/profiles/work');
    expect(await one.json()).toEqual({
      servers: ['echo', 'other'],
      hide: [],
      only: {},
    });
    expect(one.headers.get('etag')).toBe(`"${body.profiles[0]?.etag}"`);
  });

  test('404 for an unknown Profile, and for all', async () => {
    harness = await start();
    expect((await call(harness, 'GET', '/api/profiles/nope')).status).toBe(404);
    expect((await call(harness, 'GET', '/api/profiles/all')).status).toBe(404);
  });
});

describe('POST /api/profiles', () => {
  test('creates a Profile and keeps the comments', async () => {
    harness = await start();
    const response = await call(harness, 'POST', '/api/profiles', {
      body: { name: 'fresh', servers: ['echo'] },
    });
    expect(response.status).toBe(201);
    expect(response.headers.get('etag')).toMatch(/^"[0-9a-f]{16}"$/);
    expect((await onDisk(harness)).profiles).toMatchObject({
      fresh: ['echo'],
      work: ['echo', 'other'],
    });
    const text = await readFile(file(harness), 'utf8');
    expect(text).toContain('// who sees what');
    expect(text).toContain('// the daily one');
    expect(text).toContain('// keep me');
  });

  test('409 when the name is taken', async () => {
    harness = await start();
    const response = await call(harness, 'POST', '/api/profiles', {
      body: { name: 'work', servers: [] },
    });
    expect(response.status).toBe(409);
  });

  test.each([
    ['a duplicate', { name: 'x', servers: ['echo', 'echo'] }],
    ['the name all', { name: 'all', servers: ['echo'] }],
    ['a bad name', { name: 'Bad Name', servers: [] }],
    ['an instructions field', { name: 'x', servers: [], instructions: 'hi' }],
  ])('422 for %s, and the file is untouched', async (_label, body) => {
    harness = await start();
    const response = await call(harness, 'POST', '/api/profiles', { body });
    expect(response.status).toBe(422);
    const answer = (await response.json()) as { errors: unknown[] };
    expect(answer.errors.length).toBeGreaterThan(0);
    expect(await readFile(file(harness), 'utf8')).toBe(CONFIG);
  });

  test('the 422 for instructions names the field', async () => {
    harness = await start();
    const response = await call(harness, 'POST', '/api/profiles', {
      body: { name: 'x', servers: [], instructions: 'hi' },
    });
    expect(((await response.json()) as { error: string }).error).toContain(
      'instructions',
    );
  });
});

describe('PUT /api/profiles/:name', () => {
  test('replaces the members, the other comments survive', async () => {
    harness = await start();
    const response = await call(harness, 'PUT', '/api/profiles/work', {
      body: { servers: ['echo'] },
      ifMatch: await etagOf(harness, 'work'),
    });
    expect(response.status).toBe(200);
    expect((await onDisk(harness)).profiles).toEqual({
      work: ['echo'],
      solo: ['other'],
    });
    expect(await readFile(file(harness), 'utf8')).toContain('// who sees what');
  });

  test('writes a mask in the object form, and back to the list form once it is empty', async () => {
    harness = await start();
    const put = async (body: unknown) =>
      call(harness as Harness, 'PUT', '/api/profiles/work', {
        body,
        ifMatch: await etagOf(harness as Harness, 'work'),
      });
    const masked = await put({
      servers: ['echo', 'other'],
      hide: ['echo_fail'],
    });
    expect(masked.status).toBe(200);
    expect(await masked.json()).toEqual({
      servers: ['echo', 'other'],
      hide: ['echo_fail'],
      only: {},
    });
    expect((await onDisk(harness)).profiles).toMatchObject({
      work: { servers: ['echo', 'other'], hide: ['echo_fail'] },
    });
    const read = await call(harness, 'GET', '/api/profiles/work');
    expect(await read.json()).toEqual({
      servers: ['echo', 'other'],
      hide: ['echo_fail'],
      only: {},
    });
    expect((await put({ servers: ['echo', 'other'] })).status).toBe(200);
    expect((await onDisk(harness)).profiles).toMatchObject({
      work: ['echo', 'other'],
    });
  });

  test('writes instructions, reads them back, and drops them when absent', async () => {
    harness = await start();
    const put = async (body: unknown) =>
      call(harness as Harness, 'PUT', '/api/profiles/work', {
        body,
        ifMatch: await etagOf(harness as Harness, 'work'),
      });
    const before = await etagOf(harness, 'work');
    const written = await put({
      servers: ['echo'],
      instructions: 'x'.repeat(4096),
    });
    expect(written.status).toBe(200);
    expect(await written.json()).toEqual({
      servers: ['echo'],
      hide: [],
      only: {},
      instructions: 'x'.repeat(4096),
    });
    expect((await onDisk(harness)).profiles).toMatchObject({
      work: { servers: ['echo'], instructions: 'x'.repeat(4096) },
    });
    expect(await etagOf(harness, 'work')).not.toBe(before);
    const read = await call(harness, 'GET', '/api/profiles/work');
    expect(((await read.json()) as { instructions: string }).instructions).toBe(
      'x'.repeat(4096),
    );
    expect((await put({ servers: ['echo'] })).status).toBe(200);
    expect((await onDisk(harness)).profiles).toMatchObject({ work: ['echo'] });
  });

  test('instructions over the limit are accepted when they equal the stored ones, refused otherwise', async () => {
    const long = 'x'.repeat(5000);
    harness = await start(
      CONFIG.replace(
        '"work": ["echo", "other"], // the daily one',
        `"work": { "servers": ["echo"], "instructions": "${long}" },`,
      ),
    );
    const put = async (body: unknown) =>
      call(harness as Harness, 'PUT', '/api/profiles/work', {
        body,
        ifMatch: await etagOf(harness as Harness, 'work'),
      });
    const same = await put({
      servers: ['echo', 'other'],
      hide: ['echo_fail'],
      instructions: long,
    });
    expect(same.status).toBe(200);
    expect((await onDisk(harness)).profiles).toMatchObject({
      work: { servers: ['echo', 'other'], instructions: long },
    });
    const other = await put({ servers: ['echo'], instructions: `${long}y` });
    expect(other.status).toBe(422);
    expect((await onDisk(harness)).profiles).toMatchObject({
      work: { instructions: long },
    });
  });

  test('the mask is part of the ETag', async () => {
    harness = await start();
    const before = await etagOf(harness, 'work');
    await call(harness, 'PUT', '/api/profiles/work', {
      body: { servers: ['echo', 'other'], hide: ['echo_fail'] },
      ifMatch: before,
    });
    expect(await etagOf(harness, 'work')).not.toBe(before);
  });

  test('writes a Selection, reads it back, and the ETag covers it', async () => {
    harness = await start();
    const before = await etagOf(harness, 'work');
    const written = await call(harness, 'PUT', '/api/profiles/work', {
      body: { servers: ['echo', 'other'], only: { echo: ['echo_echo'] } },
      ifMatch: before,
    });
    expect(written.status).toBe(200);
    expect(await written.json()).toEqual({
      servers: ['echo', 'other'],
      hide: [],
      only: { echo: ['echo_echo'] },
    });
    expect((await onDisk(harness)).profiles).toMatchObject({
      work: { servers: ['echo', 'other'], only: { echo: ['echo_echo'] } },
    });
    const after = await etagOf(harness, 'work');
    expect(after).not.toBe(before);
    const list = await call(harness, 'GET', '/api/profiles');
    const { profiles } = (await list.json()) as {
      profiles: Array<{ name: string; only: unknown }>;
    };
    expect(profiles.find(({ name }) => name === 'work')?.only).toEqual({
      echo: ['echo_echo'],
    });
    expect(
      (
        await call(harness, 'PUT', '/api/profiles/work', {
          body: { servers: ['echo', 'other'] },
          ifMatch: after,
        })
      ).status,
    ).toBe(200);
    expect((await onDisk(harness)).profiles).toMatchObject({
      work: ['echo', 'other'],
    });
  });

  test.each([
    [
      'a duplicate in a Selection',
      { servers: ['echo'], only: { echo: ['echo_echo', 'echo_echo'] } },
    ],
    [
      'a Selection on a server that is not a member',
      { servers: ['echo'], only: { other: ['other_echo'] } },
    ],
    [
      'a server in Selection that the Profile also hides',
      { servers: ['echo'], hide: ['echo_fail'], only: { echo: ['echo_echo'] } },
    ],
  ])('422 for %s', async (_label, body) => {
    harness = await start();
    const response = await call(harness, 'PUT', '/api/profiles/work', {
      body,
      ifMatch: await etagOf(harness, 'work'),
    });
    expect(response.status).toBe(422);
    expect(await readFile(file(harness), 'utf8')).toBe(CONFIG);
  });

  test('a Selection on a non-member puts no server in Selection: its hide lines are not refused', async () => {
    harness = await start();
    const response = await call(harness, 'PUT', '/api/profiles/work', {
      body: {
        servers: ['echo'],
        hide: ['other_echo'],
        only: { other: ['other_echo'] },
      },
      ifMatch: await etagOf(harness, 'work'),
    });
    expect(response.status).toBe(422);
    const { errors } = (await response.json()) as {
      errors: Array<{ path: string }>;
    };
    expect(errors.map(({ path }) => path)).toEqual(['only.other']);
  });

  test('a hand-written hide line on a server in Selection can be written back, a new one is refused', async () => {
    harness = await start(
      CONFIG.replace(
        '"work": ["echo", "other"], // the daily one',
        '"work": { "servers": ["echo", "other"], "hide": ["echo_fail"], "only": { "echo": ["echo_echo"] } },',
      ),
    );
    const put = async (body: unknown) =>
      call(harness as Harness, 'PUT', '/api/profiles/work', {
        body,
        ifMatch: await etagOf(harness as Harness, 'work'),
      });
    const read = await call(harness, 'GET', '/api/profiles/work');
    const held = (await read.json()) as object;
    const echoed = await put({ ...held, instructions: 'hi' });
    expect(echoed.status).toBe(200);
    expect((await onDisk(harness)).profiles).toMatchObject({
      work: {
        hide: ['echo_fail'],
        only: { echo: ['echo_echo'] },
        instructions: 'hi',
      },
    });
    const added = await put({
      servers: ['echo', 'other'],
      hide: ['echo_fail', 'echo_echo'],
      only: { echo: ['echo_echo'] },
    });
    expect(added.status).toBe(422);
    expect(
      ((await added.json()) as { errors: Array<{ path: string }> }).errors.map(
        ({ path }) => path,
      ),
    ).toEqual(['hide.1']);
  });

  test('a Selection left on a server the Profile no longer holds is not read, and the next write drops it', async () => {
    harness = await start(
      CONFIG.replace(
        '"work": ["echo", "other"], // the daily one',
        '"work": { "servers": ["other"], "only": { "echo": ["echo_echo"] } },',
      ),
    );
    const read = await call(harness, 'GET', '/api/profiles/work');
    const held = (await read.json()) as object;
    expect(held).toEqual({ servers: ['other'], hide: [], only: {} });
    const echoed = await call(harness, 'PUT', '/api/profiles/work', {
      body: { ...held, servers: ['other', 'echo'] },
      ifMatch: read.headers.get('etag') ?? '',
    });
    expect(echoed.status).toBe(200);
    expect((await onDisk(harness)).profiles).toMatchObject({
      work: ['other', 'echo'],
    });
  });

  test('a duplicate in a Selection names its place in that Selection', async () => {
    harness = await start();
    const response = await call(harness, 'PUT', '/api/profiles/work', {
      body: { servers: ['echo'], only: { echo: ['echo_echo', 'echo_echo'] } },
      ifMatch: await etagOf(harness, 'work'),
    });
    expect(
      (
        (await response.json()) as { errors: Array<{ path: string }> }
      ).errors.map(({ path }) => path),
    ).toEqual(['only.echo.1']);
  });

  test('428 without If-Match, 412 on a stale one', async () => {
    harness = await start();
    const body = { servers: ['echo'] };
    expect(
      (await call(harness, 'PUT', '/api/profiles/work', { body })).status,
    ).toBe(428);
    expect(
      (
        await call(harness, 'PUT', '/api/profiles/work', {
          body,
          ifMatch: '"0000000000000000"',
        })
      ).status,
    ).toBe(412);
    expect(await readFile(file(harness), 'utf8')).toBe(CONFIG);
  });

  test('a reorder by hand does not change the ETag', async () => {
    harness = await start();
    const before = await etagOf(harness, 'work');
    await writeFile(
      file(harness),
      CONFIG.replace('["echo", "other"]', '["other", "echo"]'),
    );
    expect(await etagOf(harness, 'work')).toBe(before);
  });

  test.each([
    ['a duplicate', { servers: ['echo', 'echo'] }],
    [
      'a duplicate in the mask',
      { servers: ['echo'], hide: ['echo_fail', 'echo_fail'] },
    ],
    ['an empty name in the mask', { servers: ['echo'], hide: [''] }],
    [
      'instructions over 4096 characters',
      { servers: ['echo'], instructions: 'x'.repeat(4097) },
    ],
    [
      'instructions that are not a string',
      { servers: ['echo'], instructions: 3 },
    ],
    ['an unknown field', { servers: ['echo'], whatever: 'x' }],
  ])('422 for %s', async (_label, body) => {
    harness = await start();
    const response = await call(harness, 'PUT', '/api/profiles/work', {
      body,
      ifMatch: await etagOf(harness, 'work'),
    });
    expect(response.status).toBe(422);
    expect(await readFile(file(harness), 'utf8')).toBe(CONFIG);
  });

  test('404 for an unknown Profile, 422 for all', async () => {
    harness = await start();
    const body = { servers: [] };
    expect(
      (await call(harness, 'PUT', '/api/profiles/nope', { body, ifMatch: '*' }))
        .status,
    ).toBe(404);
    expect(
      (await call(harness, 'PUT', '/api/profiles/all', { body, ifMatch: '*' }))
        .status,
    ).toBe(422);
  });
});

describe('DELETE /api/profiles/:name', () => {
  test('removes the Profile', async () => {
    harness = await start();
    const response = await call(harness, 'DELETE', '/api/profiles/solo', {
      ifMatch: await etagOf(harness, 'solo'),
    });
    expect(response.status).toBe(204);
    expect((await onDisk(harness)).profiles).toEqual({
      work: ['echo', 'other'],
    });
  });

  test('428, 412 and 404', async () => {
    harness = await start();
    expect((await call(harness, 'DELETE', '/api/profiles/solo')).status).toBe(
      428,
    );
    expect(
      (await call(harness, 'DELETE', '/api/profiles/solo', { ifMatch: '"0"' }))
        .status,
    ).toBe(412);
    expect(
      (await call(harness, 'DELETE', '/api/profiles/nope', { ifMatch: '*' }))
        .status,
    ).toBe(404);
  });
});

describe('PUT /api/default-profile', () => {
  test('sets the name and the switch', async () => {
    harness = await start();
    const response = await call(harness, 'PUT', '/api/default-profile', {
      body: { name: 'solo', enabled: true },
    });
    expect(response.status).toBe(200);
    expect((await onDisk(harness)).defaultProfile).toEqual({
      name: 'solo',
      enabled: true,
    });
    await call(harness, 'PUT', '/api/default-profile', {
      body: { name: 'solo', enabled: false },
    });
    expect((await onDisk(harness)).defaultProfile).toEqual({
      name: 'solo',
      enabled: false,
    });
  });

  test('accepts all, refuses an unknown Profile and a bad name with 422', async () => {
    harness = await start();
    expect(
      (
        await call(harness, 'PUT', '/api/default-profile', {
          body: { name: 'all', enabled: true },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call(harness, 'PUT', '/api/default-profile', {
          body: { name: 'ghost', enabled: true },
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call(harness, 'PUT', '/api/default-profile', {
          body: { name: 'Bad', enabled: true },
        })
      ).status,
    ).toBe(422);
  });
});

describe('GET /api/settings', () => {
  test('returns the settings the file holds, with no write', async () => {
    harness = await start();
    const response = await call(harness, 'GET', '/api/settings');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ logLevel: 'info' });
    expect(await readFile(file(harness), 'utf8')).toBe(CONFIG);
  });
});

describe('GET /api/settings with a hand-written invalid setting', () => {
  test('drops only the invalid setting', async () => {
    harness = await start(
      '{ "settings": { "openapi": true, "idleTimeout": "never", "logLevel": "verbose" } }',
    );
    const response = await call(harness, 'GET', '/api/settings');
    expect(await response.json()).toEqual({
      openapi: true,
      idleTimeout: 'never',
    });
  });
});

describe('PATCH /api/settings', () => {
  test('writes only the settings it names, and returns the file settings', async () => {
    harness = await start();
    const response = await call(harness, 'PATCH', '/api/settings', {
      body: { idleTimeout: 'never', openapi: true },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      logLevel: 'info',
      idleTimeout: 'never',
      openapi: true,
    });
    expect(await readFile(file(harness), 'utf8')).toContain('// keep me');
  });

  test('writes gatewayMemoryMax', async () => {
    harness = await start();
    const response = await call(harness, 'PATCH', '/api/settings', {
      body: { gatewayMemoryMax: '1536M' },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      logLevel: 'info',
      gatewayMemoryMax: '1536M',
    });
  });

  test('a body with no setting is told gatewayMemoryMax is one', async () => {
    harness = await start();
    const response = await call(harness, 'PATCH', '/api/settings', {
      body: {},
    });
    expect(await response.text()).toContain('gatewayMemoryMax');
  });

  test.each([
    ['a bad level', { logLevel: 'loud' }],
    ['a bad duration', { idleTimeout: '5 minutes' }],
    ['a ceiling under 256M', { gatewayMemoryMax: '255M' }],
    ['an unknown setting', { colour: 'red' }],
    ['nothing', {}],
  ])('422 for %s', async (_label, body) => {
    harness = await start();
    const response = await call(harness, 'PATCH', '/api/settings', { body });
    expect(response.status).toBe(422);
    expect(await readFile(file(harness), 'utf8')).toBe(CONFIG);
  });
});

describe('GET /api/openapi.json', () => {
  test('404 while settings.openapi is false', async () => {
    harness = await start();
    expect((await call(harness, 'GET', '/api/openapi.json')).status).toBe(404);
  });

  test('401 without the bearer, even when it is on', async () => {
    harness = await start('{ "settings": { "openapi": true } }');
    const response = await harness.gateway.fetch(
      new Request(`http://127.0.0.1:${PORT}/api/openapi.json`),
    );
    expect(response.status).toBe(401);
  });

  test('serves the generated document once the switch is on, /health in, /mcp out', async () => {
    harness = await start();
    const mark = await markConfig(harness);
    await call(harness, 'PATCH', '/api/settings', { body: { openapi: true } });
    await untilReloaded(harness, mark);
    const response = await call(harness, 'GET', '/api/openapi.json');
    expect(response.status).toBe(200);
    const doc = (await response.json()) as {
      openapi: string;
      paths: Record<string, unknown>;
      components: { securitySchemes: Record<string, unknown> };
    };
    expect(doc.openapi).toBe('3.1.0');
    for (const path of [
      '/health',
      '/api/profiles',
      '/api/profiles/{name}',
      '/api/default-profile',
      '/api/settings',
      '/api/servers/{name}',
      '/api/openapi.json',
    ]) {
      expect(doc.paths).toHaveProperty([path]);
    }
    expect(Object.keys(doc.paths).some((path) => path.startsWith('/mcp'))).toBe(
      false,
    );
    expect(doc.components.securitySchemes).toHaveProperty('bearer');
  });

  test('turning the switch off again answers 404', async () => {
    harness = await start('{ "settings": { "openapi": true } }');
    expect((await call(harness, 'GET', '/api/openapi.json')).status).toBe(200);
    const mark = await markConfig(harness);
    await call(harness, 'PATCH', '/api/settings', { body: { openapi: false } });
    await untilReloaded(harness, mark);
    expect((await call(harness, 'GET', '/api/openapi.json')).status).toBe(404);
  });
});

describe('list_changed', () => {
  test('a Profile that grows tells the Sessions of that Profile', async () => {
    harness = await start();
    const { seen } = await watching(harness, '/mcp/solo');
    const mark = await markConfig(harness);
    await call(harness, 'PUT', '/api/profiles/solo', {
      body: { servers: ['other', 'echo'] },
      ifMatch: await etagOf(harness, 'solo'),
    });
    await untilReloaded(harness, mark);
    await waitFor(() =>
      seen.some((names) => names.some((n) => n.startsWith('echo_'))),
    );
  });

  test('a changed mask tells the Sessions of that Profile, and only them', async () => {
    harness = await start();
    const work = await watching(harness, '/mcp/work');
    const solo = await watching(harness, '/mcp/solo');
    const mark = await markConfig(harness);
    await call(harness, 'PUT', '/api/profiles/work', {
      body: { servers: ['echo', 'other'], hide: ['echo_fail'] },
      ifMatch: await etagOf(harness, 'work'),
    });
    await untilReloaded(harness, mark);
    await waitFor(() => work.seen.length > 0);
    expect(work.seen.at(-1)).not.toContain('echo_fail');
    expect(work.seen.at(-1)).toContain('echo_echo');
    expect(solo.seen).toEqual([]);
  });

  test('a changed Selection tells the Sessions of that Profile, and only them', async () => {
    harness = await start();
    const work = await watching(harness, '/mcp/work');
    const solo = await watching(harness, '/mcp/solo');
    const mark = await markConfig(harness);
    await call(harness, 'PUT', '/api/profiles/work', {
      body: { servers: ['echo', 'other'], only: { echo: ['echo_echo'] } },
      ifMatch: await etagOf(harness, 'work'),
    });
    await untilReloaded(harness, mark);
    await waitFor(() => work.seen.length > 0);
    expect(work.seen.at(-1)).not.toContain('echo_fail');
    expect(work.seen.at(-1)).toContain('echo_echo');
    expect(work.seen.at(-1)).toContain('other_fail');
    expect(solo.seen).toEqual([]);
  });

  test('the default Profile switch tells the Sessions on /mcp', async () => {
    harness = await start();
    const { seen } = await watching(harness);
    const mark = await markConfig(harness);
    await call(harness, 'PUT', '/api/default-profile', {
      body: { name: 'solo', enabled: true },
    });
    await untilReloaded(harness, mark);
    await waitFor(() => seen.length > 0);
    expect(seen.at(-1)?.some((name) => name.startsWith('echo_'))).toBe(false);
  });
});
