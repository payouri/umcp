import type { Platform, Timer } from '@umcp/platform';
import type { LogFields, Logger } from './logger.ts';
import { truncateBytes } from './truncate.ts';

export const STDERR_LINES_PER_WINDOW = 200;
export const STDERR_WINDOW_MS = 10_000;

type Level = 'error' | 'warn' | 'info' | 'debug';
const LEVELS: readonly Level[] = ['error', 'warn', 'info', 'debug'];

export interface StderrRelayOptions {
  server: string;
  log: Logger;
  platform: Pick<Platform, 'now' | 'setTimer'>;
  mask(text: string): string;
}

export interface StderrRelay {
  line(text: string): void;
  close(): void;
}

function structured(
  text: string,
): { level: Level; fields: LogFields } | undefined {
  if (!text.startsWith('{')) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return undefined;
  }
  const level = LEVELS.find((known) => known === Reflect.get(parsed, 'level'));
  if (level === undefined) return undefined;
  return { level, fields: Object.fromEntries(Object.entries(parsed)) };
}

export function createStderrRelay(options: StderrRelayOptions): StderrRelay {
  const { server, log, platform } = options;
  let windowStart: number | undefined;
  let relayed = 0;
  let dropped = 0;
  let timer: Timer | undefined;

  const reportDropped = () => {
    timer?.cancel();
    timer = undefined;
    if (dropped === 0) return;
    log.warn('server.stderr_dropped', {
      server,
      dropped,
      windowMs: STDERR_WINDOW_MS,
    });
    dropped = 0;
  };

  const emit = (text: string) => {
    // Masked before it is cut: a cut inside a Secret would leave its start.
    const safe = truncateBytes(options.mask(text));
    // A cut line is no longer JSON, and is relayed as plain text.
    const own = structured(safe);
    if (own === undefined) {
      log.info('server.stderr', { server, source: 'stderr', message: safe });
      return;
    }
    const { event, ts, level: _level, ...rest } = own.fields;
    log[own.level](typeof event === 'string' ? event : 'server.log', {
      ...(ts !== undefined && { moduleTs: ts }),
      ...rest,
      server,
      source: 'stderr',
    });
  };

  return {
    line(text) {
      const now = platform.now();
      if (windowStart === undefined || now - windowStart >= STDERR_WINDOW_MS) {
        reportDropped();
        windowStart = now;
        relayed = 0;
      }
      if (relayed >= STDERR_LINES_PER_WINDOW) {
        dropped += 1;
        timer ??= platform.setTimer(
          reportDropped,
          windowStart + STDERR_WINDOW_MS - now,
        );
        return;
      }
      relayed += 1;
      emit(text);
    },
    close: reportDropped,
  };
}
