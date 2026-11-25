import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  ConfigSchema,
  EMPTY_CONFIG_TEXT,
  type LogLevel,
  LogLevelSchema,
  SERVER_NAME_PATTERN,
  ServerEntrySchema,
} from '@umcp/contracts';
import { type ParseError, parse, printParseErrorCode } from 'jsonc-parser';
import type { Logger } from '../log/logger.ts';

/** An enabled, valid entry, ready to launch exactly as written. */
export interface ServerSpec {
  name: string;
  command: string;
  args: string[];
  /** The entry's own `env`, object values already serialized to JSON. */
  env: Record<string, string>;
  startupTimeoutMs: number;
  callTimeoutMs: number;
}

export interface LoadedConfig {
  logLevel?: LogLevel;
  servers: ServerSpec[];
}

const STARTUP_TIMEOUT_MS = 60_000;
const CALL_TIMEOUT_MS = 5 * 60_000;

const UNIT_MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const;

/** "60s" to 60000. The schema already guarantees the shape. */
export function durationMs(text: string): number {
  const match = /^(\d+)(ms|s|m|h)$/.exec(text);
  if (match === null) throw new Error(`not a duration: ${text}`);
  return Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS];
}

function lineAndColumn(text: string, offset: number) {
  const before = text.slice(0, offset).split('\n');
  return { line: before.length, column: (before.at(-1)?.length ?? 0) + 1 };
}

async function readOrCreate(
  path: string,
  log: Logger,
): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      log.error('config.unreadable', { path, message: String(error) });
      return undefined;
    }
  }
  try {
    await mkdir(dirname(path), { recursive: true });
    // The Config may hold connection strings in clear until the Vault exists.
    await writeFile(path, EMPTY_CONFIG_TEXT, { mode: 0o600, flag: 'wx' });
    log.info('config.created', { path });
    return EMPTY_CONFIG_TEXT;
  } catch (error) {
    log.error('config.unreadable', { path, message: String(error) });
    return undefined;
  }
}

/**
 * Reads the Config, creating an empty one when the file is missing. A file the
 * Gateway cannot use leaves it running with no server, never crashed: a crash
 * would only put the unit in a restart loop.
 */
export async function loadConfig(
  path: string,
  log: Logger,
): Promise<LoadedConfig> {
  const text = await readOrCreate(path, log);
  if (text === undefined) return { servers: [] };

  const errors: ParseError[] = [];
  const raw: unknown = parse(text, errors, { allowTrailingComma: true });
  if (errors.length > 0) {
    const [first] = errors;
    log.error('config.invalid', {
      path,
      message: printParseErrorCode(first?.error ?? 1),
      ...lineAndColumn(text, first?.offset ?? 0),
    });
    return { servers: [] };
  }

  const root = ConfigSchema.safeParse(raw);
  if (!root.success) {
    log.error('config.invalid', {
      path,
      message: root.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; '),
    });
    return { servers: [] };
  }

  const level = LogLevelSchema.safeParse(
    (root.data.settings as { logLevel?: unknown } | undefined)?.logLevel,
  );

  const servers: ServerSpec[] = [];
  for (const [name, value] of Object.entries(root.data.mcpServers ?? {})) {
    if (!SERVER_NAME_PATTERN.test(name)) {
      log.warn('config.entry_invalid', {
        server: name,
        message: 'the name must match ^[a-z0-9][a-z0-9-]{0,31}$',
      });
      continue;
    }
    const entry = ServerEntrySchema.safeParse(value);
    if (!entry.success) {
      log.warn('config.entry_invalid', {
        server: name,
        message: entry.error.issues
          .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
          .join('; '),
      });
      continue;
    }
    if (entry.data.disabled === true) continue;
    servers.push({
      name,
      command: entry.data.command,
      args: entry.data.args ?? [],
      env: Object.fromEntries(
        Object.entries(entry.data.env ?? {}).map(([key, item]) => [
          key,
          typeof item === 'string' ? item : JSON.stringify(item),
        ]),
      ),
      startupTimeoutMs: entry.data.startupTimeout
        ? durationMs(entry.data.startupTimeout)
        : STARTUP_TIMEOUT_MS,
      callTimeoutMs: entry.data.callTimeout
        ? durationMs(entry.data.callTimeout)
        : CALL_TIMEOUT_MS,
    });
  }
  return { logLevel: level.success ? level.data : undefined, servers };
}
