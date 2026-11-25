import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  ConfigSchema,
  DEFAULT_CALL_TIMEOUT,
  DEFAULT_STARTUP_TIMEOUT,
  durationToMs,
  EMPTY_CONFIG_TEXT,
  type LogLevel,
  SERVER_NAME_PATTERN,
  ServerEntrySchema,
  SettingsSchema,
} from '@umcp/contracts';
import { type ParseError, parse, printParseErrorCode } from 'jsonc-parser';
import { type ZodError, z } from 'zod';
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

function formatIssues(error: ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('; ');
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

/** Each setting on its own: a bad one is dropped with a warning, not the rest. */
function readSettings(raw: unknown, log: Logger): LogLevel | undefined {
  if (raw === undefined) return undefined;
  const settings = z.record(z.string(), z.unknown()).safeParse(raw);
  if (!settings.success) {
    log.warn('config.setting_invalid', {
      message: 'settings must be an object',
    });
    return undefined;
  }
  const logLevel = SettingsSchema.shape.logLevel.safeParse(
    settings.data.logLevel,
  );
  if (!logLevel.success) {
    log.warn('config.setting_invalid', {
      setting: 'logLevel',
      message: formatIssues(logLevel.error),
    });
    return undefined;
  }
  return logLevel.data;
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
      message: formatIssues(root.error),
    });
    return { servers: [] };
  }

  const logLevel = readSettings(root.data.settings, log);

  const servers: ServerSpec[] = [];
  for (const [name, value] of Object.entries(root.data.mcpServers ?? {})) {
    if (!SERVER_NAME_PATTERN.test(name)) {
      log.warn('config.entry_invalid', {
        server: name,
        message: `the name must match ${SERVER_NAME_PATTERN.source}`,
      });
      continue;
    }
    const entry = ServerEntrySchema.safeParse(value);
    if (!entry.success) {
      log.warn('config.entry_invalid', {
        server: name,
        message: formatIssues(entry.error),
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
      startupTimeoutMs: durationToMs(
        entry.data.startupTimeout ?? DEFAULT_STARTUP_TIMEOUT,
      ),
      callTimeoutMs: durationToMs(
        entry.data.callTimeout ?? DEFAULT_CALL_TIMEOUT,
      ),
    });
  }
  return { logLevel, servers };
}
