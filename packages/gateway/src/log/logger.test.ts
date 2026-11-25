import { describe, expect, test } from 'bun:test';
import { createLogger } from './logger.ts';

function capture(level?: 'error' | 'warn' | 'info' | 'debug') {
  const lines: string[] = [];
  const log = createLogger({
    write: (line) => lines.push(line),
    level,
    now: () => new Date('2026-01-02T03:04:05.000Z'),
  });
  return { log, lines };
}

describe('logger', () => {
  test('writes one JSON line with the severity prefix', () => {
    const { log, lines } = capture();
    log.info('gateway.start', { port: 7337 });
    expect(lines).toEqual([
      '<6>{"ts":"2026-01-02T03:04:05.000Z","level":"info","event":"gateway.start","port":7337}\n',
    ]);
  });

  test.each([
    ['error', '<3>'],
    ['warn', '<4>'],
    ['info', '<6>'],
    ['debug', '<7>'],
  ] as const)('prefixes %s with %s', (level, prefix) => {
    const { log, lines } = capture('debug');
    log[level]('x');
    expect(lines[0]?.startsWith(prefix)).toBe(true);
  });

  test('drops what is below the level, and follows setLevel', () => {
    const { log, lines } = capture('warn');
    log.info('hidden');
    log.warn('shown');
    log.setLevel('debug');
    log.debug('now shown');
    expect(lines).toHaveLength(2);
  });

  test('keeps every line parseable after its prefix', () => {
    const { log, lines } = capture();
    log.info('e', { text: 'a\nb"c' });
    const record = JSON.parse((lines[0] ?? '').slice(3)) as { text: string };
    expect(record.text).toBe('a\nb"c');
  });

  test('the pretty format has no prefix and no JSON', () => {
    const lines: string[] = [];
    const log = createLogger({
      write: (line) => lines.push(line),
      format: 'pretty',
      now: () => new Date('2026-01-02T03:04:05.000Z'),
    });
    log.warn('request.rejected', { reason: 'host' });
    expect(lines).toEqual([
      '2026-01-02T03:04:05.000Z warn request.rejected reason="host"\n',
    ]);
  });

  test('masks the event and every field, nested ones included', () => {
    const lines: string[] = [];
    const log = createLogger({
      write: (line) => lines.push(line),
      mask: <T>(value: T): T =>
        JSON.parse(JSON.stringify(value).replaceAll('hunter2', 'X')) as T,
    });
    log.info('hunter2.event', { a: 'hunter2', nested: { b: ['hunter2'] } });
    expect(lines.join('')).not.toContain('hunter2');
  });

  test('a field named like the line own cannot rewrite them', () => {
    const { log, lines } = capture();
    log.info('real', { level: 'error', event: 'fake', ts: 'x', other: 1 });
    expect(JSON.parse((lines[0] ?? '').slice(3))).toEqual({
      ts: '2026-01-02T03:04:05.000Z',
      level: 'info',
      event: 'real',
      other: 1,
    });
  });
});
