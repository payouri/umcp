import { describe, expect, test } from 'bun:test';
import { createFakePlatform } from '@umcp/platform';
import type { LogLine } from '../log/logger.ts';
import { createOutageTracker, type Outage } from './collector-outage.ts';
import {
  BATCH_MAX_LINES,
  createExportQueue,
  QUEUE_MAX_LINES,
  RETRY_DELAY_MS,
  SEND_DELAY_MS,
  SendError,
  STOP_FLUSH_MS,
} from './export-queue.ts';

const target = { endpoint: 'http://127.0.0.1:4318' };

const line = (n: number): LogLine => ({
  ts: '2026-01-02T03:04:05.000Z',
  level: 'info',
  event: `e${n}`,
});

function setup(
  send: (lines: readonly LogLine[]) => Promise<void> = async () => {},
  secrets: (name: string) => string | undefined = () => undefined,
  log: (event: string) => void = () => {},
) {
  const platform = createFakePlatform();
  const sent: string[][] = [];
  const opened: string[] = [];
  const closed: string[] = [];
  const unreachable: Outage[] = [];
  const reachable: { endpoint: string; lostLines: number }[] = [];
  const outages = createOutageTracker({
    onUnreachable: (outage) => {
      unreachable.push(outage);
      log('otel.unreachable');
    },
    onReachable: ({ endpoint, lost }) =>
      reachable.push({ endpoint, lostLines: lost.lines }),
  });
  const headers: Array<Readonly<Record<string, string>>> = [];
  const exporter = createExportQueue<LogLine>({
    platform,
    onLoadFailure: () => {},
    secrets,
    report: outages.of('lines'),
    open: async ({ endpoint }) => {
      opened.push(endpoint);
      return {
        async send(lines, sentHeaders) {
          headers.push(sentHeaders);
          sent.push(lines.map(({ event }) => event));
          await send(lines);
        },
        close: async () => void closed.push(endpoint),
      };
    },
  });
  return {
    platform,
    exporter,
    sent,
    opened,
    closed,
    headers,
    unreachable,
    reachable,
    outage: outages.current,
  };
}

describe('export queue', () => {
  test('without settings.otel nothing is kept, and the sender is never opened', async () => {
    const { platform, exporter, sent, opened } = setup();
    exporter.push(line(1));
    exporter.configure(undefined);
    exporter.push(line(2));
    await platform.advance(60_000);
    exporter.configure(target);
    await platform.advance(60_000);
    await exporter.close();
    expect(sent).toEqual([]);
    expect(opened).toEqual([]);
  });

  test('sends the lines of the start once the Config is read', async () => {
    const { platform, exporter, sent } = setup();
    exporter.push(line(1));
    exporter.configure(target);
    exporter.push(line(2));
    await platform.advance(SEND_DELAY_MS);
    expect(sent).toEqual([['e1', 'e2']]);
  });

  test('a full queue loses the oldest lines, while the collector is slow', async () => {
    const gate = Promise.withResolvers<void>();
    let first = true;
    const { platform, exporter, sent } = setup(async () => {
      if (first) {
        first = false;
        await gate.promise;
      }
    });
    exporter.configure(target);
    exporter.push(line(0));
    await platform.advance(SEND_DELAY_MS);
    const total = QUEUE_MAX_LINES + 10;
    for (let n = 1; n <= total; n++) exporter.push(line(n));
    expect(sent).toHaveLength(1);
    gate.resolve();
    await exporter.close();
    const later = sent.slice(1).flat();
    expect(later).toHaveLength(QUEUE_MAX_LINES);
    expect(later[0]).toBe('e11');
    expect(later.at(-1)).toBe(`e${total}`);
  });

  test('does not wait to send a full batch', async () => {
    const { exporter, sent } = setup();
    exporter.configure(target);
    for (let n = 0; n < BATCH_MAX_LINES; n++) exporter.push(line(n));
    await Promise.resolve();
    await Promise.resolve();
    expect(sent.map((batch) => batch.length)).toEqual([BATCH_MAX_LINES]);
  });

  test('keeps the lines of a send that failed, and sends them again', async () => {
    let down = true;
    const { platform, exporter, sent } = setup(async () => {
      if (down) throw new Error('ECONNREFUSED');
    });
    exporter.configure(target);
    exporter.push(line(1));
    await platform.advance(SEND_DELAY_MS);
    exporter.push(line(2));
    down = false;
    await platform.advance(RETRY_DELAY_MS);
    expect(sent).toEqual([['e1'], ['e1', 'e2']]);
  });

  test('drops the lines a collector refused', async () => {
    let refuse = true;
    const { platform, exporter, sent } = setup(async () => {
      if (refuse) throw new SendError('HTTP 400', { refused: true });
    });
    exporter.configure(target);
    exporter.push(line(1));
    await platform.advance(SEND_DELAY_MS);
    refuse = false;
    exporter.push(line(2));
    await platform.advance(RETRY_DELAY_MS);
    expect(sent).toEqual([['e1'], ['e2']]);
  });

  test('a changed endpoint closes the old sender and takes over what waits', async () => {
    const { platform, exporter, sent, opened, closed } = setup();
    exporter.configure(target);
    exporter.push(line(1));
    await platform.advance(SEND_DELAY_MS);
    exporter.push(line(2));
    exporter.configure({ endpoint: 'http://other:4318' });
    await platform.advance(SEND_DELAY_MS);
    expect(opened).toEqual([target.endpoint, 'http://other:4318']);
    expect(closed).toEqual([target.endpoint]);
    expect(sent).toEqual([['e1'], ['e2']]);
  });

  test('the same endpoint read again opens nothing new', async () => {
    const { platform, exporter, opened } = setup();
    exporter.configure(target);
    exporter.push(line(1));
    await platform.advance(SEND_DELAY_MS);
    exporter.configure({ ...target });
    exporter.push(line(2));
    await platform.advance(SEND_DELAY_MS);
    expect(opened).toEqual([target.endpoint]);
  });

  test('waits for the Secret of a header, and reads it again for each batch', async () => {
    let value: string | undefined;
    const { platform, exporter, sent, headers } = setup(undefined, () => value);
    exporter.configure({
      ...target,
      headers: { Authorization: '${secret:otel/authorization}' },
    });
    exporter.push(line(1));
    await platform.advance(SEND_DELAY_MS);
    expect(sent).toEqual([]);

    value = 'Bearer dummy-1';
    await platform.advance(RETRY_DELAY_MS);
    value = 'Bearer dummy-2';
    exporter.push(line(2));
    await platform.advance(SEND_DELAY_MS);
    expect(sent).toEqual([['e1'], ['e2']]);
    expect(headers).toEqual([
      { Authorization: 'Bearer dummy-1' },
      { Authorization: 'Bearer dummy-2' },
    ]);
  });

  test('close does not wait for a suspended export', async () => {
    const { exporter, sent } = setup();
    exporter.configure({ ...target, headers: { a: '${secret:absent}' } });
    exporter.push(line(1));
    await exporter.close();
    expect(sent).toEqual([]);
  });

  test('close sends what waits', async () => {
    const { exporter, sent, closed } = setup();
    exporter.configure(target);
    exporter.push(line(1));
    await exporter.close();
    expect(sent).toEqual([['e1']]);
    await Promise.resolve();
    expect(closed).toEqual([target.endpoint]);
  });

  test('close gives up on a collector that never answers', async () => {
    const { platform, exporter } = setup(() => new Promise(() => {}));
    exporter.configure(target);
    exporter.push(line(1));
    let done = false;
    const closing = exporter.close().then(() => {
      done = true;
    });
    await platform.advance(STOP_FLUSH_MS - 1);
    expect(done).toBe(false);
    await platform.advance(1);
    await closing;
    expect(done).toBe(true);
  });

  test('a failed send raises one outage, ended by the first send that passes', async () => {
    let cause: string | undefined = 'connection refused';
    const { platform, exporter, outage, unreachable, reachable } = setup(
      async () => {
        if (cause !== undefined) throw new SendError(cause);
      },
    );
    exporter.configure(target);
    exporter.push(line(1));
    await platform.advance(SEND_DELAY_MS);
    const { endpoint } = target;
    expect(unreachable).toEqual([{ endpoint, cause: 'connection refused' }]);
    expect(outage()).toEqual({
      endpoint,
      cause: 'connection refused',
    });

    cause = 'timeout';
    await platform.advance(RETRY_DELAY_MS);
    expect(outage()).toEqual({ endpoint, cause: 'timeout' });
    expect(unreachable).toHaveLength(1);
    expect(reachable).toEqual([]);

    cause = undefined;
    await platform.advance(RETRY_DELAY_MS);
    expect(outage()).toBeUndefined();
    expect(reachable).toEqual([{ endpoint, lostLines: 0 }]);
  });

  test('counts the lines an outage lost, those the queue dropped and those refused', async () => {
    let failure: SendError | undefined = new SendError('HTTP 400', {
      refused: true,
    });
    const { platform, exporter, reachable } = setup(async () => {
      if (failure !== undefined) throw failure;
    });
    exporter.configure(target);
    exporter.push(line(0));
    await platform.advance(SEND_DELAY_MS);
    failure = new SendError('connection refused');
    exporter.push(line(1));
    await platform.advance(RETRY_DELAY_MS);
    for (let n = 0; n < QUEUE_MAX_LINES + 3; n++) exporter.push(line(n));
    failure = undefined;
    await platform.advance(RETRY_DELAY_MS);
    // The refused line, then the 4 the full queue pushed out.
    expect(reachable.map((back) => back.lostLines)).toEqual([5]);
  });

  test('without settings.otel the outage is over, without a word', async () => {
    const { platform, exporter, outage, reachable } = setup(async () => {
      throw new SendError('connection refused');
    });
    exporter.configure(target);
    exporter.push(line(1));
    await platform.advance(SEND_DELAY_MS);
    exporter.configure(undefined);
    expect(outage()).toBeUndefined();
    expect(reachable).toEqual([]);
  });

  test('a changed endpoint keeps the outage until the new collector answers', async () => {
    const next = { endpoint: 'http://other:4318' };
    let down = true;
    const { platform, exporter, outage, unreachable, reachable } = setup(
      async () => {
        if (down) throw new SendError('connection refused');
      },
    );
    exporter.configure(target);
    exporter.push(line(1));
    await platform.advance(SEND_DELAY_MS);
    exporter.configure(next);
    expect(outage()?.endpoint).toBe(target.endpoint);
    await platform.advance(SEND_DELAY_MS);
    expect(outage()?.endpoint).toBe(next.endpoint);
    expect(unreachable).toHaveLength(1);
    down = false;
    await platform.advance(RETRY_DELAY_MS);
    expect(reachable).toEqual([{ endpoint: next.endpoint, lostLines: 0 }]);
  });

  test('the credentials of an endpoint stay out of what is told of the outage', async () => {
    let down = true;
    const { platform, exporter, outage, unreachable, reachable } = setup(
      async () => {
        if (down) throw new SendError('connection refused');
      },
    );
    exporter.configure({ endpoint: 'http://user:pass@collector:4318/otlp' });
    exporter.push(line(1));
    await platform.advance(SEND_DELAY_MS);
    const endpoint = 'http://collector:4318/otlp';
    expect(unreachable).toEqual([{ endpoint, cause: 'connection refused' }]);
    expect(outage()?.endpoint).toBe(endpoint);
    down = false;
    await platform.advance(RETRY_DELAY_MS);
    expect(reachable).toEqual([{ endpoint, lostLines: 0 }]);
  });

  test('the line that tells an outage waits for the retry', async () => {
    const { platform, exporter, sent, unreachable } = setup(
      async () => {
        throw new SendError('connection refused');
      },
      undefined,
      (event) => exporter.push({ ...line(0), event }),
    );
    exporter.configure(target);
    for (let n = 0; n < BATCH_MAX_LINES; n++) exporter.push(line(n));
    await platform.advance(0);
    expect(unreachable).toHaveLength(1);
    await platform.advance(RETRY_DELAY_MS - 1);
    expect(sent).toHaveLength(1);
    await platform.advance(1);
    expect(sent).toHaveLength(2);
  });
});
