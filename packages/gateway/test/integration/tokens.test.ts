import { afterEach, describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fingerprint } from '../../src/index.ts';
import {
  type Harness,
  PORT,
  startHarness,
  TOKEN,
  TOKEN_NAME,
} from './helpers.ts';

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const echo = { command: 'echo-server', args: [] };

const call = (
  path: string,
  token: string | undefined,
  init: { method?: string; body?: unknown } = {},
) =>
  harness?.gateway.fetch(
    new Request(`http://127.0.0.1:${PORT}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(token !== undefined && { authorization: `Bearer ${token}` }),
        ...(init.body !== undefined && { 'content-type': 'application/json' }),
      },
      ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
    }),
  ) as Promise<Response>;

const create = async (name: string, as = TOKEN) => {
  const response = await call('/api/tokens', as, {
    method: 'POST',
    body: { name },
  });
  expect(response.status).toBe(201);
  return (await response.json()) as {
    name: string;
    value: string;
    created_at: string;
  };
};

describe('the Jeton routes', () => {
  test('POST creates a Jeton and rends its value once, GET lists it without', async () => {
    harness = await startHarness({});
    const created = await create('codex');
    expect(created.name).toBe('codex');
    expect(created.value).toStartWith('umcp_');
    expect(Buffer.from(created.value.slice(5), 'base64url')).toHaveLength(32);

    const listed = await call('/api/tokens', TOKEN);
    const body = (await listed.json()) as {
      tokens: Array<Record<string, unknown>>;
    };
    expect(body.tokens.map((token) => String(token.name)).sort()).toEqual([
      'codex',
      TOKEN_NAME,
    ]);
    expect(JSON.stringify(body)).not.toContain(created.value);
    for (const token of body.tokens) {
      expect(Object.keys(token).sort()).toEqual([
        'created_at',
        'last_used_at',
        'name',
      ]);
    }
  });

  test('the Vault keeps the fingerprint and never the value', async () => {
    harness = await startHarness({});
    const created = await create('codex');
    const file = await readFile(
      join(harness.dir, 'universal-mcp', 'secrets.json'),
      'utf8',
    );
    expect(file).not.toContain(created.value);
    const parsed = JSON.parse(file) as {
      tokens: Record<string, { hash: string; created_at: string }>;
    };
    expect(parsed.tokens.codex?.hash).toBe(fingerprint(created.value));
  });

  test('last use is in memory: null until used, set after, null after a restart', async () => {
    harness = await startHarness({});
    const created = await create('codex');
    const lastUsed = async () => {
      const response = await call('/api/tokens', TOKEN);
      const body = (await response.json()) as {
        tokens: Array<{ name: string; last_used_at: string | null }>;
      };
      return body.tokens.find((token) => token.name === 'codex')?.last_used_at;
    };
    expect(await lastUsed()).toBeNull();
    await call('/api/whoami', created.value);
    expect(typeof (await lastUsed())).toBe('string');

    const { dir } = harness;
    await harness.gateway.stop();
    const first = harness;
    harness = await startHarness({}, undefined, { dir });
    expect(await lastUsed()).toBeNull();
    expect((await call('/api/whoami', created.value)).status).toBe(200);
    await first.close();
  });

  test('GET /api/whoami names the Jeton', async () => {
    harness = await startHarness({});
    const created = await create('codex');
    expect(await (await call('/api/whoami', TOKEN)).json()).toEqual({
      name: TOKEN_NAME,
    });
    expect(await (await call('/api/whoami', created.value)).json()).toEqual({
      name: 'codex',
    });
  });

  test('names follow the rule of the entries', async () => {
    harness = await startHarness({});
    for (const name of ['', 'Codex', '-ci', 'a b', 'x'.repeat(33), 'a/b']) {
      const response = await call('/api/tokens', TOKEN, {
        method: 'POST',
        body: { name },
      });
      expect(response.status).toBe(422);
    }
    expect(
      (await call('/api/tokens/Bad_Name', TOKEN, { method: 'DELETE' })).status,
    ).toBe(422);
    await create('navigateur');
    await create('ci');
  });

  test('a name that is taken is a 409, and the first Jeton keeps working', async () => {
    harness = await startHarness({});
    const first = await create('codex');
    const again = await call('/api/tokens', TOKEN, {
      method: 'POST',
      body: { name: 'codex' },
    });
    expect(again.status).toBe(409);
    expect((await call('/api/whoami', first.value)).status).toBe(200);
  });

  test('DELETE revokes: the next request is a 401, an unknown name a 404', async () => {
    harness = await startHarness({});
    const created = await create('codex');
    expect(
      (await call('/api/tokens/codex', TOKEN, { method: 'DELETE' })).status,
    ).toBe(204);
    expect((await call('/api/whoami', created.value)).status).toBe(401);
    expect(
      (await call('/api/tokens/codex', TOKEN, { method: 'DELETE' })).status,
    ).toBe(404);
  });
});

describe('the Jeton on a request', () => {
  test('an unknown Jeton is a 401 with one warn line, and no value in the log', async () => {
    harness = await startHarness({});
    const before = harness.rawLines.length;
    const response = await call('/api/whoami', 'umcp_not-a-token');
    expect(response.status).toBe(401);
    const added = harness.logs.slice(before);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      level: 'warn',
      event: 'request.rejected',
      reason: 'bearer',
    });
    for (const line of harness.rawLines) {
      expect(line).not.toContain('umcp_not-a-token');
    }
  });

  test('tool.call carries the name of the Jeton that made the call, never its value', async () => {
    harness = await startHarness({ echo });
    const created = await create('codex');
    const mine = await harness.connect();
    const theirs = await harness.connect(undefined, '/mcp', created.value);
    await mine.callTool({ name: 'echo_echo', arguments: { text: 'a' } });
    await theirs.callTool({ name: 'echo_echo', arguments: { text: 'b' } });

    const calls = harness.logs.filter((line) => line.event === 'tool.call');
    expect(calls.map((line) => line.token)).toEqual([TOKEN_NAME, 'codex']);
    for (const line of harness.rawLines) {
      expect(line).not.toContain(created.value);
      expect(line).not.toContain(TOKEN);
    }
  });

  test('the lines a request causes carry the name of its Jeton', async () => {
    harness = await startHarness({});
    const created = await create('codex');
    await call('/mcp/nothing', created.value, { method: 'POST', body: {} });
    await call('/api/tokens/codex', TOKEN, { method: 'DELETE' });

    const lines = harness.logs.filter((line) =>
      ['token.created', 'mcp.unknown_profile', 'token.revoked'].includes(
        String(line.event),
      ),
    );
    expect(lines.map((line) => [line.event, line.token, line.name])).toEqual([
      ['token.created', TOKEN_NAME, 'codex'],
      ['mcp.unknown_profile', 'codex', undefined],
      ['token.revoked', TOKEN_NAME, 'codex'],
    ]);
    expect(lines.every((line) => line.level !== undefined)).toBe(true);
  });
});

describe('rotation', () => {
  test('create the new Jeton, use it, revoke the old one: no request fails', async () => {
    harness = await startHarness({ echo });
    const old = await harness.connect();
    expect(
      (await old.callTool({ name: 'echo_echo', arguments: { text: '1' } }))
        .isError,
    ).toBeFalsy();

    const next = await create('claude-code-2');
    const fresh = await harness.connect(undefined, '/mcp', next.value);
    expect(
      (await fresh.callTool({ name: 'echo_echo', arguments: { text: '2' } }))
        .isError,
    ).toBeFalsy();
    expect((await call('/api/whoami', TOKEN)).status).toBe(200);

    expect(
      (
        await call(`/api/tokens/${TOKEN_NAME}`, next.value, {
          method: 'DELETE',
        })
      ).status,
    ).toBe(204);
    expect((await call('/api/whoami', TOKEN)).status).toBe(401);
    const refused = await harness.connect(undefined, '/mcp', TOKEN).then(
      () => 'connected',
      (e: unknown) => e,
    );
    expect(refused).not.toBe('connected');

    expect(
      (await fresh.callTool({ name: 'echo_echo', arguments: { text: '3' } }))
        .isError,
    ).toBeFalsy();
    expect(
      (await call('/api/whoami', next.value).then((r) => r.json())) as unknown,
    ).toEqual({ name: 'claude-code-2' });
  });
});
