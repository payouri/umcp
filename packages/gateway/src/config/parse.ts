import {
  DEFAULT_CALL_TIMEOUT,
  DEFAULT_GATEWAY_MEMORY_MAX,
  DEFAULT_IDLE_TIMEOUT,
  DEFAULT_STARTUP_TIMEOUT,
  DefaultProfileSchema,
  type DefaultVersions,
  DefaultVersionsSchema,
  durationToMs,
  type EnvValue,
  IDLE_NEVER,
  IGNORED_ENTRY_KEYS,
  isExactVersion,
  type LogLevel,
  type OtelSettings,
  OtelSettingsSchema,
  type Problem,
  ProfileObjectSchema,
  REGISTRIES,
  RESERVED_PROFILE_NAME,
  SERVER_NAME_PATTERN,
  ServerEntrySchema,
  type Settings,
  SettingsSchema,
  secretRefName,
  secretRefs,
  secretUseFaults,
} from '@umcp/contracts';
import {
  findNodeAtLocation,
  type Node,
  type ParseError,
  parse,
  parseTree,
  printParseErrorCode,
} from 'jsonc-parser';
import type { ZodError } from 'zod';
import { planLaunch } from '../launch/plan.ts';
import { type ProfileValue, toProfileValue } from './profile-value.ts';

/** An enabled, valid entry, ready to launch exactly as written. */
export interface ServerSpec {
  name: string;
  command: string;
  args: string[];
  /**
   * The entry's own `env` as written: `${secret:<name>}` references are still
   * there, resolved at launch and nowhere else (spec section 10.2).
   */
  env: Record<string, EnvValue>;
  startupTimeoutMs: number;
  callTimeoutMs: number;
  /** How long it may go without a call before it is stopped, or `'never'`. */
  idleTimeoutMs: number | typeof IDLE_NEVER;
  /** Systemd syntax, base 1024. Absent: no limit. */
  memoryMax?: string;
  /**
   * The server's own names of the tools that need a confirmation: refused
   * when it cannot be asked (spec section 5.6). Deduplicated. Absent: none.
   */
  confirmTools?: string[];
}

/**
 * What the Gateway knows of one entry of `mcpServers`. An entry that is off or
 * broken keeps the Secrets of its `env`: it uses them again once it is fixed.
 */
export type EntryOutcome =
  | { name: string; state: 'enabled'; spec: ServerSpec }
  /** `command` and `args` so that the store keeps what re-enabling it needs. */
  | {
      name: string;
      state: 'disabled';
      secrets: string[];
      command: string;
      args: string[];
    }
  | { name: string; state: 'invalid'; reason: string; secrets: string[] };

export type ParsedSettings = Required<Omit<Settings, 'otel'>> & {
  otel?: OtelSettings;
};

export interface ParsedConfig {
  /** `logLevel` only when the file sets it: the log level of the flags stays otherwise. */
  logLevel?: LogLevel;
  /** Only when the file sets a valid one: process-group mode warns about a key that is set. */
  gatewayMemoryMax?: string;
  /**
   * Every setting, the default standing in for a missing or invalid one.
   * `otel` has none: absent, nothing is exported.
   */
  settings: ParsedSettings;
  defaultProfile?: { name: string; enabled: boolean };
  /** Each valid Profile, whichever form the file wrote it in. */
  profiles: Record<string, ProfileValue>;
  defaultVersions: Required<DefaultVersions>;
  entries: EntryOutcome[];
  servers: ServerSpec[];
  /** What the file itself holds, not what the runtime adds. */
  problems: Problem[];
  /**
   * The headers of `settings.otel.headers` that cite a Secret, read as written
   * whatever else is wrong: a discarded `otel` uses it again once it is fixed.
   */
  otelSecretHeaders: Array<{ header: string; secret: string }>;
}

/** A fault that makes the whole file unusable: the last valid Config stays. */
export interface FileError {
  message: string;
  line?: number;
  column?: number;
}

export type ParseResult =
  | { ok: true; config: ParsedConfig }
  | { ok: false; error: FileError };

export const EMPTY_PARSED: ParsedConfig = {
  settings: {
    idleTimeout: DEFAULT_IDLE_TIMEOUT,
    openapi: false,
    logLevel: 'info',
    gatewayMemoryMax: DEFAULT_GATEWAY_MEMORY_MAX,
  },
  profiles: {},
  defaultVersions: { npm: {}, pypi: {}, docker: {} },
  entries: [],
  servers: [],
  problems: [],
  otelSecretHeaders: [],
};

export function formatIssues(error: ZodError): string {
  return error.issues
    .map((issue) =>
      issue.path.length > 0
        ? `${issue.path.join('.')}: ${issue.message}`
        : issue.message,
    )
    .join('; ');
}

function idleTimeoutToMs(text: string): number | typeof IDLE_NEVER {
  return text === IDLE_NEVER ? IDLE_NEVER : durationToMs(text);
}

function lineAndColumn(text: string, offset: number) {
  const before = text.slice(0, offset).split('\n');
  return { line: before.length, column: (before.at(-1)?.length ?? 0) + 1 };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The Secrets an entry's `env` references, read as written whatever else is wrong. */
function writtenSecretRefs(entry: unknown): string[] {
  if (!isObject(entry) || !isObject(entry.env)) return [];
  const env: Record<string, EnvValue> = {};
  for (const [key, value] of Object.entries(entry.env)) {
    if (typeof value === 'string') env[key] = value;
    else if (isObject(value)) {
      env[key] = Object.fromEntries(
        Object.entries(value).filter(
          (pair): pair is [string, string] => typeof pair[1] === 'string',
        ),
      );
    }
  }
  return secretRefs(env);
}

function writtenOtelRefs(settings: unknown): ParsedConfig['otelSecretHeaders'] {
  if (!isObject(settings) || !isObject(settings.otel)) return [];
  const { headers } = settings.otel;
  if (!isObject(headers)) return [];
  return Object.entries(headers).flatMap(([header, value]) => {
    const secret = typeof value === 'string' ? secretRefName(value) : undefined;
    return secret === undefined ? [] : [{ header, secret }];
  });
}

/** The keys of `value` that `known` does not list. */
function unknownKeys(value: Record<string, unknown>, known: readonly string[]) {
  return Object.keys(value).filter((key) => !known.includes(key));
}

/**
 * Reads the text of the Config down to the smallest scope: a mistake drops the
 * value, entry or Profile that holds it and nothing else (spec section 6.6).
 * Pure: no file, no log, no clock.
 */
export function parseConfig(text: string): ParseResult {
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, { allowTrailingComma: true });
  if (errors.length > 0) {
    const [first] = errors;
    return {
      ok: false,
      error: {
        message: printParseErrorCode(first?.error ?? 1),
        ...lineAndColumn(text, first?.offset ?? 0),
      },
    };
  }
  const raw: unknown = parse(text, [], { allowTrailingComma: true });
  const at = (path: string[]) => {
    const node: Node | undefined =
      tree && path.length > 0 ? findNodeAtLocation(tree, path) : tree;
    return lineAndColumn(text, node?.offset ?? 0);
  };
  if (!isObject(raw)) {
    return {
      ok: false,
      error: { message: 'the root must be an object', ...at([]) },
    };
  }
  const { mcpServers, profiles: rawProfiles } = raw;
  if (mcpServers !== undefined && !isObject(mcpServers)) {
    return {
      ok: false,
      error: { message: 'mcpServers must be an object', ...at(['mcpServers']) },
    };
  }
  if (isObject(rawProfiles) && RESERVED_PROFILE_NAME in rawProfiles) {
    return {
      ok: false,
      error: {
        message: `a Profile cannot be named ${RESERVED_PROFILE_NAME}: the name is reserved`,
        ...at(['profiles', RESERVED_PROFILE_NAME]),
      },
    };
  }

  const problems: Problem[] = [];
  const warn = (
    code: Problem['code'],
    carrier: Problem['carrier'],
    message: string,
  ) => problems.push({ code, severity: 'warning', carrier, message });
  const unknown = (
    value: Record<string, unknown>,
    known: readonly string[],
    carrier: Problem['carrier'],
    where: string,
  ) => {
    for (const key of unknownKeys(value, known)) {
      warn('unknown_key', carrier, `unknown key ${where}${key}, ignored`);
    }
  };
  const config = { kind: 'config' } as const;

  unknown(
    raw,
    [
      '$schema',
      'settings',
      'defaultProfile',
      'profiles',
      'defaultVersions',
      'mcpServers',
    ],
    config,
    '',
  );

  const settings: ParsedSettings = { ...EMPTY_PARSED.settings };
  let logLevel: LogLevel | undefined;
  let gatewayMemoryMax: string | undefined;
  if (raw.settings !== undefined) {
    if (!isObject(raw.settings)) {
      warn(
        'setting_discarded',
        config,
        'settings must be an object: the defaults apply',
      );
    } else {
      unknown(
        raw.settings,
        Object.keys(SettingsSchema.shape),
        config,
        'settings.',
      );
      for (const key of Object.keys(SettingsSchema.shape) as Array<
        keyof Settings
      >) {
        const value = raw.settings[key];
        if (value === undefined) continue;
        const parsed = SettingsSchema.shape[key].safeParse(value);
        if (!parsed.success) {
          warn(
            'setting_discarded',
            config,
            `settings.${key}: ${formatIssues(parsed.error)}; the default applies`,
          );
          continue;
        }
        Object.assign(settings, { [key]: parsed.data });
        if (key === 'otel' && isObject(value)) {
          unknown(
            value,
            Object.keys(OtelSettingsSchema.shape),
            config,
            'settings.otel.',
          );
        }
        if (key === 'logLevel') logLevel = settings.logLevel;
        if (key === 'gatewayMemoryMax') {
          gatewayMemoryMax = settings.gatewayMemoryMax;
        }
      }
    }
  }

  const profiles: Record<string, ProfileValue> = {};
  if (rawProfiles !== undefined) {
    if (!isObject(rawProfiles)) {
      warn(
        'profile_discarded',
        config,
        'profiles must be an object: no Profile applies',
      );
    } else {
      for (const [name, value] of Object.entries(rawProfiles)) {
        const carrier = { kind: 'profile', name } as const;
        if (!SERVER_NAME_PATTERN.test(name)) {
          warn(
            'profile_discarded',
            carrier,
            `the Profile name must match ${SERVER_NAME_PATTERN.source}; the Profile is dropped`,
          );
          continue;
        }
        const profile = toProfileValue(value);
        if (profile === undefined) {
          warn(
            'profile_discarded',
            carrier,
            'a Profile must be a list of entry names, or an object with servers, hide and instructions; the Profile is dropped',
          );
          continue;
        }
        if (isObject(value)) {
          unknown(value, Object.keys(ProfileObjectSchema.shape), carrier, '');
        }
        profiles[name] = profile;
      }
    }
  }

  let defaultProfile: ParsedConfig['defaultProfile'];
  if (raw.defaultProfile !== undefined) {
    const parsed = DefaultProfileSchema.safeParse(raw.defaultProfile);
    if (!parsed.success) {
      warn(
        'default_profile_discarded',
        config,
        `defaultProfile: ${formatIssues(parsed.error)}; treated as absent`,
      );
    } else {
      defaultProfile = parsed.data;
      if (isObject(raw.defaultProfile)) {
        unknown(
          raw.defaultProfile,
          Object.keys(DefaultProfileSchema.shape),
          config,
          'defaultProfile.',
        );
      }
      if (
        defaultProfile.name !== RESERVED_PROFILE_NAME &&
        !(defaultProfile.name in profiles)
      ) {
        warn(
          'default_profile_unknown',
          config,
          `defaultProfile.name ${defaultProfile.name} is not a Profile: /mcp exposes every server`,
        );
      }
    }
  }

  const defaultVersions: Required<DefaultVersions> = {
    npm: {},
    pypi: {},
    docker: {},
  };
  if (raw.defaultVersions !== undefined) {
    if (!isObject(raw.defaultVersions)) {
      warn(
        'default_versions_discarded',
        config,
        'defaultVersions must be an object: no line applies',
      );
    } else {
      unknown(
        raw.defaultVersions,
        Object.keys(DefaultVersionsSchema.shape),
        config,
        'defaultVersions.',
      );
      for (const registry of REGISTRIES) {
        const lines = raw.defaultVersions[registry];
        if (lines === undefined) continue;
        if (!isObject(lines)) {
          warn(
            'default_versions_discarded',
            config,
            `defaultVersions.${registry} must be an object; the registry is dropped`,
          );
          continue;
        }
        for (const [pkg, version] of Object.entries(lines)) {
          if (
            typeof version !== 'string' ||
            !isExactVersion(version, registry)
          ) {
            warn(
              'default_versions_discarded',
              config,
              `defaultVersions.${registry}.${pkg} must be an exact version; the line is dropped`,
            );
            continue;
          }
          defaultVersions[registry][pkg] = version;
        }
      }
    }
  }

  const entries: EntryOutcome[] = [];
  const servers: ServerSpec[] = [];
  const entryKeys = [
    ...Object.keys(ServerEntrySchema.shape),
    ...IGNORED_ENTRY_KEYS,
  ];
  for (const [name, value] of Object.entries(mcpServers ?? {})) {
    const carrier = { kind: 'entry', name } as const;
    if (isObject(value)) unknown(value, entryKeys, carrier, '');
    const reasons: string[] = [];
    if (!SERVER_NAME_PATTERN.test(name)) {
      reasons.push(`the name must match ${SERVER_NAME_PATTERN.source}`);
    }
    const entry = ServerEntrySchema.safeParse(value);
    if (!entry.success) reasons.push(formatIssues(entry.error));
    else {
      reasons.push(...secretUseFaults(entry.data));
      const plan = planLaunch(entry.data.command, entry.data.args ?? []);
      if (plan.kind === 'invalid') reasons.push(plan.reason);
    }
    if (reasons.length > 0 || !entry.success) {
      const reason = reasons.join('; ');
      entries.push({
        name,
        state: 'invalid',
        reason,
        secrets: writtenSecretRefs(value),
      });
      problems.push({
        code: 'entry_invalid',
        severity: 'error',
        carrier,
        message: reason,
      });
      continue;
    }
    if (entry.data.disabled === true) {
      entries.push({
        name,
        state: 'disabled',
        secrets: writtenSecretRefs(value),
        command: entry.data.command,
        args: entry.data.args ?? [],
      });
      continue;
    }
    const spec: ServerSpec = {
      name,
      command: entry.data.command,
      args: entry.data.args ?? [],
      env: entry.data.env ?? {},
      startupTimeoutMs: durationToMs(
        entry.data.startupTimeout ?? DEFAULT_STARTUP_TIMEOUT,
      ),
      callTimeoutMs: durationToMs(
        entry.data.callTimeout ?? DEFAULT_CALL_TIMEOUT,
      ),
      idleTimeoutMs: idleTimeoutToMs(
        entry.data.idleTimeout ?? settings.idleTimeout,
      ),
      memoryMax: entry.data.memoryMax,
      ...(entry.data.confirmTools !== undefined &&
        entry.data.confirmTools.length > 0 && {
          confirmTools: [...new Set(entry.data.confirmTools)],
        }),
    };
    entries.push({ name, state: 'enabled', spec });
    servers.push(spec);
  }

  return {
    ok: true,
    config: {
      logLevel,
      gatewayMemoryMax,
      settings,
      defaultProfile,
      profiles,
      defaultVersions,
      entries,
      servers,
      problems,
      otelSecretHeaders: writtenOtelRefs(raw.settings),
    },
  };
}
