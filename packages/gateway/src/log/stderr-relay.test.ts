import { describe, expect, test } from 'bun:test';
import { createFakePlatform } from '@umcp/platform';
import { createLogger } from './logger.ts';
import { createMasker } from './masker.ts';
import {
  createStderrRelay,
  STDERR_LINES_PER_WINDOW,
  STDERR_WINDOW_MS,
} from './stderr-relay.ts';

function setup(level: 'info' | 'debug' = 'info') {
  const platform = createFakePlatform();
  const masker = createMasker();
  masker.learn([{ name: 'db/pass', value: 'hunter2-hunter2' }]);
  const lines: string[] = [];
  const log = createLogger({
    write: (line) => lines.push(line),
    level,
    mask: masker.maskDeep,
  });
  const relay = createStderrRelay({
    server: 'chatty',
    log,
    platform,
    mask: masker.mask,
  });
  const logged = (): Array<Record<string, unknown>> =>
    lines.map((line) => ({
      prefix: line.slice(0, 3),
      ...(JSON.parse(line.slice(3)) as Record<string, unknown>),
    }));
  return { platform, relay, logged };
}

describe('stderr relay', () => {
  test('re-emits each line in info, with its server and source', () => {
    const { relay, logged } = setup();
    relay.line('first');
    relay.line('second');
    expect(logged()).toMatchObject([
      {
        prefix: '<6>',
        level: 'info',
        event: 'server.stderr',
        server: 'chatty',
        source: 'stderr',
        message: 'first',
      },
      { message: 'second' },
    ]);
  });

  test('masks a Vault value', () => {
    const { relay, logged } = setup();
    relay.line('login with hunter2-hunter2');
    expect(logged()[0]?.message).toBe('login with «secret:db/pass»');
  });

  test('cuts a line to 4 Kio', () => {
    const { relay, logged } = setup();
    relay.line('x'.repeat(10_000));
    const message = String(logged()[0]?.message);
    expect(Buffer.byteLength(message)).toBeLessThanOrEqual(4096);
    expect(message.endsWith('…[truncated]')).toBe(true);
  });

  test('a secret that straddles the cut is masked before it, not left half-written', () => {
    const { relay, logged } = setup();
    relay.line(`${'x'.repeat(4080)}hunter2-hunter2`);
    expect(String(logged()[0]?.message)).not.toContain('hunter2');
  });

  test('keeps the fields and the level of a JSON line that carries one', () => {
    const { relay, logged } = setup();
    relay.line(
      JSON.stringify({
        level: 'warn',
        event: 'module.slow',
        ms: 900,
        ts: 'earlier',
      }),
    );
    expect(logged()[0]).toMatchObject({
      prefix: '<4>',
      level: 'warn',
      event: 'module.slow',
      ms: 900,
      moduleTs: 'earlier',
      server: 'chatty',
    });
  });

  test('a JSON line gives debug its level, and the log drops it below the threshold', () => {
    const { relay, logged } = setup();
    relay.line(JSON.stringify({ level: 'debug', msg: 'noise' }));
    expect(logged()).toEqual([]);
  });

  test('a JSON line with an unknown level, or no level, is plain text', () => {
    const { relay, logged } = setup();
    relay.line(JSON.stringify({ level: 'loud', msg: 'a' }));
    relay.line(JSON.stringify({ msg: 'b' }));
    expect(logged()).toMatchObject([
      { event: 'server.stderr' },
      { event: 'server.stderr' },
    ]);
  });

  test('a JSON line cannot rewrite the level of the log line it becomes', () => {
    const { relay, logged } = setup();
    relay.line(JSON.stringify({ level: 'info', event: 'x', server: 'other' }));
    expect(logged()[0]).toMatchObject({ level: 'info', server: 'chatty' });
  });

  test('relays 200 lines per 10 s, then counts the rest in one warn', async () => {
    const { platform, relay, logged } = setup();
    for (let i = 0; i < STDERR_LINES_PER_WINDOW + 30; i++) relay.line(`l${i}`);
    expect(logged()).toHaveLength(STDERR_LINES_PER_WINDOW);
    await platform.advance(STDERR_WINDOW_MS);
    const last = logged().at(-1);
    expect(logged()).toHaveLength(STDERR_LINES_PER_WINDOW + 1);
    expect(last).toMatchObject({
      prefix: '<4>',
      level: 'warn',
      event: 'server.stderr_dropped',
      server: 'chatty',
      dropped: 30,
    });
  });

  test('a new window relays again', async () => {
    const { platform, relay, logged } = setup();
    for (let i = 0; i < STDERR_LINES_PER_WINDOW + 5; i++) relay.line(`l${i}`);
    await platform.advance(STDERR_WINDOW_MS);
    relay.line('after');
    expect(logged().at(-1)).toMatchObject({ message: 'after' });
  });

  test('close reports the lines dropped so far', () => {
    const { relay, logged } = setup();
    for (let i = 0; i < STDERR_LINES_PER_WINDOW + 2; i++) relay.line(`l${i}`);
    relay.close();
    expect(logged().at(-1)).toMatchObject({
      event: 'server.stderr_dropped',
      dropped: 2,
    });
  });
});
