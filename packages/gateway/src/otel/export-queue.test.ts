import { describe, expect, test } from 'bun:test';
import { createFakePlatform } from '@umcp/platform';
import type { LogLine } from '../log/logger.ts';
import {
  BATCH_MAX_LINES,
  createExportQueue,
  QUEUE_MAX_LINES,
  RETRY_DELAY_MS,
  SEND_DELAY_MS,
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
) {
  const platform = createFakePlatform();
  const sent: string[][] = [];
  const opened: string[] = [];
  const closed: string[] = [];
  const headers: Array<Readonly<Record<string, string>>> = [];
  const exporter = createExportQueue<LogLine>({
    platform,
    onLoadFailure: () => {},
    secrets,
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
  return { platform, exporter, sent, opened, closed, headers };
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
      if (refuse) throw Object.assign(new Error('Bad Request'), { code: 400 });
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
});
