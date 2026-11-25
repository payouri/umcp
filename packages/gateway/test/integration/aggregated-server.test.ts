import { describe, expect, test } from 'bun:test';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { createFakePlatform } from '@umcp/platform';
import { createLogger } from '../../src/log/logger.ts';
import {
  CallCancelledError,
  startAggregatedServer,
} from '../../src/servers/aggregated-server.ts';
import { createEchoServer } from '../fixtures/echo-server.ts';

const SECRET = 'mongodb://user:hunter2@db.example';

const platform = createFakePlatform({
  chatty: ({ stdin, stdout, stderr, exit }) => {
    stderr.write(`connecting with ${SECRET}\n`);
    return createEchoServer(() => exit(3)).connect(
      new StdioServerTransport(stdin, stdout),
    );
  },
});

const spec = {
  name: 'chatty',
  command: 'chatty',
  args: [],
  env: { MONGO_URI: SECRET },
  startupTimeoutMs: 5000,
  callTimeoutMs: 60_000,
};

async function start() {
  const lines: string[] = [];
  const log = createLogger({ write: (l) => lines.push(l), level: 'debug' });
  const server = await startAggregatedServer(spec, platform, log, {});
  return { server, lines };
}

describe('aggregated server', () => {
  test('a call that the Session cancels is a cancellation, not a timeout', async () => {
    const { server } = await start();
    const controller = new AbortController();
    const call = server.call('hang', {}, controller.signal).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    controller.abort('user pressed Esc');
    const error = await call;
    expect(error).toBeInstanceOf(CallCancelledError);
    await server.stop();
  });

  test('stderr content never reaches the log', async () => {
    const { server, lines } = await start();
    await server.call('echo', { text: 'x' });
    await server.stop();
    expect(lines.join('')).not.toContain('hunter2');
  });
});
