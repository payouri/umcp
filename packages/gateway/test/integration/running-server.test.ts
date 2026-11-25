import { describe, expect, test } from 'bun:test';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { createFakePlatform } from '@umcp/platform';
import { createLogger } from '../../src/log/logger.ts';
import { createMasker } from '../../src/log/masker.ts';
import {
  CallCancelledError,
  startRunningServer,
} from '../../src/servers/running-server.ts';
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
  idleTimeoutMs: 600_000,
};

async function start() {
  const lines: string[] = [];
  const log = createLogger({ write: (l) => lines.push(l), level: 'debug' });
  const masker = createMasker();
  masker.learn([{ name: 'chatty/MONGO_URI', value: SECRET }]);
  const server = await startRunningServer(
    spec,
    platform,
    log,
    {},
    { mask: masker.mask },
  );
  return { server, lines };
}

describe('aggregated server', () => {
  test('a call that the Session cancels is a cancellation, not a timeout', async () => {
    const { server } = await start();
    const controller = new AbortController();
    const call = server.call('hang', {}, { signal: controller.signal }).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    controller.abort('user pressed Esc');
    const error = await call;
    expect(error).toBeInstanceOf(CallCancelledError);
    await server.stop();
  });

  test('stderr reaches the log, with the Secret masked', async () => {
    const { server, lines } = await start();
    await server.call('echo', { text: 'x' });
    await server.stop();
    const log = lines.join('');
    expect(log).toContain('connecting with «secret:chatty/MONGO_URI»');
    expect(log).not.toContain('hunter2');
  });
});
