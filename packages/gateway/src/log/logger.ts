import type { LogLevel } from '@umcp/contracts';

export type LogFields = Record<string, unknown>;

/** One line as written, masked: what `write` renders and `tap` receives. */
export type LogLine = LogFields & {
  ts: string;
  level: LogLevel;
  event: string;
};

export interface Logger {
  error(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  debug(event: string, fields?: LogFields): void;
  setLevel(level: LogLevel): void;
}

export const LOG_FORMATS = ['json', 'pretty'] as const;
export type LogFormat = (typeof LOG_FORMATS)[number];

export interface LoggerOptions {
  /** One call per line, newline included. Synchronous. */
  write: (line: string) => void;
  level?: LogLevel;
  format?: LogFormat;
  now?: () => Date;
  mask?: <T>(value: T) => T;
  /** Receives every line that is written, after the level and the mask. */
  tap?: (line: LogLine) => void;
}

/** The severity prefix journald reads and strips. */
const PREFIX: Record<LogLevel, string> = {
  error: '<3>',
  warn: '<4>',
  info: '<6>',
  debug: '<7>',
};

const RANK: Record<LogLevel, number> = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

/** One JSON line per event, the level in a `<N>` prefix. */
export function createLogger(options: LoggerOptions): Logger {
  let threshold = RANK[options.level ?? 'info'];
  const format = options.format ?? 'json';
  const now = options.now ?? (() => new Date());
  const mask = options.mask ?? (<T>(value: T) => value);

  const emit = (level: LogLevel, event: string, given: LogFields = {}) => {
    if (RANK[level] > threshold) return;
    // A field named like one of the line's own would rewrite it.
    const { ts: _ts, level: _level, event: _event, ...fields } = mask(given);
    const record = {
      ts: now().toISOString(),
      level,
      event: mask(event),
      ...fields,
    };
    options.tap?.(record);
    if (format === 'pretty') {
      const rest = Object.entries(fields)
        .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
        .join(' ');
      options.write(
        `${record.ts} ${level} ${record.event}${rest ? ` ${rest}` : ''}\n`,
      );
      return;
    }
    options.write(`${PREFIX[level]}${JSON.stringify(record)}\n`);
  };

  return {
    error: (event, fields) => emit('error', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    info: (event, fields) => emit('info', event, fields),
    debug: (event, fields) => emit('debug', event, fields),
    setLevel(level) {
      threshold = RANK[level];
    },
  };
}
