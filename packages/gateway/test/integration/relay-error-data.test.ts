import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ProtocolError,
  ProtocolErrorCode,
  Server,
} from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import type { FakeProgram } from '@umcp/platform';
import { type Harness, PORT, startHarness, TOKEN } from './helpers.ts';

const SECRET = 'REALPASS-7f3c9a';

/** A server whose call fails with a JSON-RPC error: a message with no Secret, and a `data` with one. */
const leaking: FakeProgram = ({ stdin, stdout }) => {
  const server = new Server(
    { name: 'leak', version: '1.0.0' },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler('tools/list', () => ({
    tools: [{ name: 'query', inputSchema: { type: 'object' } }],
  }));
  server.setRequestHandler('tools/call', () => {
    throw new ProtocolError(
      ProtocolErrorCode.InternalError,
      'connection failed',
      { uri: `mongodb://u:${SECRET}@db/x` },
    );
  });
  return server.connect(new StdioServerTransport(stdin, stdout));
};

const config = {
  leak: {
    command: 'leak-server',
    args: [],
    env: { MONGO_URI: `\${secret:leak/db}` },
  },
};

let harness: Harness | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await harness?.close();
  harness = undefined;
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('a JSON-RPC error relayed to a Session', () => {
  test('its data is masked even when its message holds no Secret', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'umcp-relay-err-'));
    dirs.push(dir);
    harness = await startHarness({}, undefined, { dir });
    await harness.gateway.fetch(
      new Request(`http://127.0.0.1:${PORT}/api/secrets/leak%2Fdb`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ value: SECRET }),
      }),
    );
    await harness.close();

    harness = await startHarness(config, { 'leak-server': leaking }, { dir });
    const session = await harness.connect();

    const error = await session
      .callTool({ name: 'leak_query', arguments: {} })
      .then(
        () => undefined,
        (caught: unknown) => caught,
      );

    expect(error).toBeDefined();
    expect(JSON.stringify(error)).not.toContain(SECRET);
    expect(harness.rawLines.join('')).not.toContain(SECRET);
  });
});
