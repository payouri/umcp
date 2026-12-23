import { z } from 'zod';
import { headerValueFault } from './secrets.ts';

/** Entries and Profiles: the name is a URL segment and the tool prefix. */
export const SERVER_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** The longest name SERVER_NAME_PATTERN takes. */
export const SERVER_NAME_MAX_LENGTH = 32;

/** A number and a unit (`ms`, `s`, `m`, `h`): "60s", "5m". */
export const DURATION_PATTERN = /^\d+(ms|s|m|h)$/;

const UNIT_MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const;

/** setTimeout fires at once above this, so a longer Duration is refused. */
export const MAX_TIMER_MS = 2_147_483_647;

export const DEFAULT_STARTUP_TIMEOUT = '60s';
export const DEFAULT_CALL_TIMEOUT = '5m';
export const DEFAULT_IDLE_TIMEOUT = '10m';

/** `idleTimeout` value that keeps a server running once launched. */
export const IDLE_NEVER = 'never';

/** "60s" to 60000. Only meaningful for a text that matches DURATION_PATTERN. */
export function durationToMs(text: string): number {
  const match = /^(\d+)(ms|s|m|h)$/.exec(text);
  if (match === null) throw new Error(`not a duration: ${text}`);
  return Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS];
}

const Duration = z
  .string()
  .regex(DURATION_PATTERN)
  .refine(
    (text) => {
      if (!DURATION_PATTERN.test(text)) return true; // the regex reports it
      const ms = durationToMs(text);
      return ms >= 1 && ms <= MAX_TIMER_MS;
    },
    { message: 'must be at least 1ms and at most 2147483647ms (about 596h)' },
  );

const IdleTimeout = z.union([Duration, z.literal(IDLE_NEVER)]);

const EnvValue = z.union([z.string(), z.record(z.string(), z.string())]);

/** systemd syntax in base 1024, copied as is into `memory.max`: "512M", "1G". */
export const MEMORY_MAX_PATTERN = /^[1-9]\d*[KMGT]?$/;

const MEMORY_UNITS: Record<string, number> = {
  K: 1024,
  M: 1024 ** 2,
  G: 1024 ** 3,
  T: 1024 ** 4,
};

/**
 * `memoryMax` in the systemd syntax, base 1024 (`"512M"`), as the bytes that go
 * to `memory.max`. Undefined for a text that does not match the syntax.
 */
export function memoryMaxBytes(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const match = /^(\d+)([KMGT])?$/.exec(value);
  if (match === null) return undefined;
  const unit = match[2] === undefined ? 1 : (MEMORY_UNITS[match[2]] ?? 1);
  return Number(match[1]) * unit;
}

/** The ceiling of the Gateway's own cgroup when `settings` sets none. */
export const DEFAULT_GATEWAY_MEMORY_MAX = '1G';

/** About three times what an installed Gateway peaks at: below, it could be OOM-killed in a loop. */
export const MIN_GATEWAY_MEMORY_MAX = '256M';

const GATEWAY_MEMORY_MAX_MESSAGE = `write a number followed by M or G, at least ${MIN_GATEWAY_MEMORY_MAX}, like 1536M or 2G`;

const GatewayMemoryMax = z
  .string()
  .regex(MEMORY_MAX_PATTERN, { message: GATEWAY_MEMORY_MAX_MESSAGE })
  .refine(
    (text) => {
      if (!MEMORY_MAX_PATTERN.test(text)) return true; // the regex reports it
      return (
        (memoryMaxBytes(text) ?? 0) >=
        (memoryMaxBytes(MIN_GATEWAY_MEMORY_MAX) ?? 0)
      );
    },
    { message: GATEWAY_MEMORY_MAX_MESSAGE },
  );

/** Keys Claude Code knows on an entry: accepted and ignored, no Problem. */
export const IGNORED_ENTRY_KEYS = [
  'timeout',
  'alwaysLoad',
  'bareElicitationCapability',
] as const;

/** One entry of `mcpServers`: the `mcpServers` format plus flat options. */
export const ServerEntrySchema = z.object({
  type: z.literal('stdio').optional().meta({
    description: 'Accepted and ignored. Only stdio is aggregated.',
    default: 'stdio',
  }),
  command: z
    .string()
    .min(1)
    .meta({ description: 'The executable the Gateway launches.' }),
  args: z
    .array(z.string())
    .optional()
    .meta({ description: 'The arguments of the command.', default: [] }),
  env: z.record(z.string(), EnvValue).optional().meta({
    description: `Environment of the server. An object value is serialized to JSON at launch. A value, or a value of an object, may be a whole \${secret:<name>} reference to the Vault.`,
    default: {},
  }),
  disabled: z.boolean().optional().meta({
    description:
      'When true, the Gateway does not launch the entry. Remove the key to enable it again.',
    default: false,
  }),
  startupTimeout: Duration.optional().meta({
    description: 'How long the server may take to answer its handshake.',
    default: DEFAULT_STARTUP_TIMEOUT,
  }),
  callTimeout: Duration.optional().meta({
    description: 'How long a tool call may take before the Gateway cancels it.',
    default: DEFAULT_CALL_TIMEOUT,
  }),
  idleTimeout: IdleTimeout.optional().meta({
    description:
      'How long the server may stay without a call before the Gateway stops it. "never" keeps it running. Defaults to settings.idleTimeout.',
    default: DEFAULT_IDLE_TIMEOUT,
  }),
  memoryMax: z
    .string()
    .regex(MEMORY_MAX_PATTERN, {
      message: 'must be a number with an optional K, M, G or T suffix',
    })
    .optional()
    .meta({
      description:
        'Memory ceiling of the server, in the systemd syntax (base 1024): "512M", "1G". No limit when absent.',
    }),
  confirmTools: z.array(z.string().min(1)).optional().meta({
    description:
      'The tools of this server, under its own names (`drop-collection`, not `mongo-write_drop-collection`), that must be confirmed by the user. The Gateway refuses them to a Session that does not declare elicitation, and on a server that does not speak 2026-07-28.',
    default: [],
  }),
});
export type ServerEntry = z.infer<typeof ServerEntrySchema>;

export const LogLevelSchema = z.enum(['error', 'warn', 'info', 'debug']);
export type LogLevel = z.infer<typeof LogLevelSchema>;

/** A token of RFC 9110: what a header name is made of. */
const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

const HeaderValue = z.string().superRefine((value, context) => {
  const fault = headerValueFault(value);
  if (fault !== undefined) {
    context.addIssue({ code: 'custom', message: fault });
  }
});

export const OtelSettingsSchema = z.object({
  endpoint: z
    .url({ protocol: /^https?$/, message: 'must be an http or https URL' })
    .meta({
      description:
        'Base URL of an OTLP/HTTP collector, such as "http://127.0.0.1:4318". The Gateway posts to `<endpoint>/v1/logs` and `<endpoint>/v1/traces`.',
    }),
  headers: z
    .record(z.string().regex(HEADER_NAME_PATTERN), HeaderValue)
    .optional()
    .meta({
      description: `HTTP headers added to every send, such as "Authorization". A value is plain, or a whole \${secret:<name>} reference to the Vault.`,
      default: {},
    }),
});
export type OtelSettings = z.infer<typeof OtelSettingsSchema>;

export const SettingsSchema = z.object({
  openapi: z.boolean().optional().meta({
    description: 'Whether the Gateway serves its OpenAPI document.',
    default: false,
  }),
  logLevel: LogLevelSchema.optional().meta({
    description: 'The least severe level the Gateway writes.',
    default: 'info',
  }),
  idleTimeout: IdleTimeout.optional().meta({
    description:
      'The idleTimeout of every entry that does not set its own. "never" keeps servers running.',
    default: DEFAULT_IDLE_TIMEOUT,
  }),
  gatewayMemoryMax: GatewayMemoryMax.optional().meta({
    description: `Memory ceiling of the Gateway itself, the npm and uv installs included, in the systemd syntax (base 1024): "1536M", "2G". At least ${MIN_GATEWAY_MEMORY_MAX}. Past it, the Gateway is killed and restarted. Applied in cgroup mode only.`,
    default: DEFAULT_GATEWAY_MEMORY_MAX,
  }),
  otel: OtelSettingsSchema.optional().meta({
    description:
      'Sends every log line and a span per tool call to an OpenTelemetry collector. Absent: nothing is sent.',
  }),
});
export type Settings = z.infer<typeof SettingsSchema>;

/** The name `all` is reserved for the Profile that exposes every server. */
export const RESERVED_PROFILE_NAME = 'all';

export const DefaultProfileSchema = z.object({
  name: z.string().regex(SERVER_NAME_PATTERN).meta({
    description:
      'The Profile a Session sees when it picks none. `all` is accepted.',
  }),
  enabled: z.boolean().meta({
    description:
      'When false, the name is kept but Sessions see every tool, as with no default Profile.',
  }),
});
export type DefaultProfile = z.infer<typeof DefaultProfileSchema>;

const PROFILE_SERVERS = z.array(z.string()).meta({
  description: 'The entries this Profile exposes. The order does not matter.',
});

/** A Profile as an object: its servers, the tools it hides from them, and the only tools it exposes of some. */
export const ProfileObjectSchema = z.object({
  servers: PROFILE_SERVERS,
  hide: z.array(z.string()).optional().meta({
    description:
      'The exposed names (entry prefix included, as in `mongo-write_drop-collection`) of the tools this Profile hides. A hidden tool is absent from `tools/list` and refused like an unknown tool. `/mcp/all` ignores it.',
    default: [],
  }),
  only: z.record(z.string(), z.array(z.string())).optional().meta({
    description:
      'The Selection: for a member entry, the only tools the Profile exposes of it, by exposed name (entry prefix included, as in `coolify_list_applications`). The other tools of the entry, those it adds later too, are absent from `tools/list` and refused like an unknown tool. An entry in `only` ignores its `hide` lines. `/mcp/all` ignores it.',
    default: {},
  }),
  instructions: z.string().optional().meta({
    description:
      'The `instructions` of the Profile `initialize`, which replace all the text the Gateway assembles from the Snapshots. Past 4096 characters they are cut, with a Problem.',
  }),
});

/** A Profile: a list of server names, or an object that also hides tools. */
export const ProfileSchema = z.union([PROFILE_SERVERS, ProfileObjectSchema]);
export type Profile = z.infer<typeof ProfileSchema>;

/** Exact versions only: no range, no tag, no wildcard. */
export const EXACT_VERSION_PATTERN = /^\d+(\.\d+)*[0-9A-Za-z.+_-]*$/;

const IMAGE_DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

const NPM_EXACT_VERSION =
  /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/** npm reads `1.2` or `3` as a range, so it needs the full `x.y.z`; PyPI takes shorter releases. */
export function isExactVersion(text: string, registry: Registry): boolean {
  // An image is pinned by its digest: a tag moves.
  if (registry === 'docker') return IMAGE_DIGEST_PATTERN.test(text);
  if (registry === 'npm') return NPM_EXACT_VERSION.test(text);
  return (
    EXACT_VERSION_PATTERN.test(text) &&
    !text.split(/[.+_-]/).some((part) => part === 'x' || part === 'X')
  );
}

const packageVersions = (registry: Registry) =>
  z.record(
    z.string(),
    z.string().refine((text) => isExactVersion(text, registry), {
      message: 'must be an exact version (no range, tag or wildcard)',
    }),
  );

export const REGISTRIES = ['npm', 'pypi', 'docker'] as const;
export type Registry = (typeof REGISTRIES)[number];

export const DefaultVersionsSchema = z.object({
  npm: packageVersions('npm').optional().meta({
    description: 'Exact version of each npm package the Gateway installs.',
    default: {},
  }),
  pypi: packageVersions('pypi').optional().meta({
    description: 'Exact version of each PyPI package the Gateway installs.',
    default: {},
  }),
  docker: packageVersions('docker').optional().meta({
    description:
      'Digest of each image tag the Gateway runs, `image:tag` to `sha256:…`.',
    default: {},
  }),
});
export type DefaultVersions = z.infer<typeof DefaultVersionsSchema>;

/**
 * The Config file, first level included. The Gateway does not parse it in one
 * go: it validates each part on its own so that one mistake drops only what
 * is broken. This schema is the source of the JSON Schema, the example test
 * and the types. Unknown keys are ignored, with a Problem.
 */
export const ConfigSchema = z.object({
  $schema: z.string().optional().meta({
    description: 'Path of the JSON Schema the editor reads.',
    default: './config.schema.json',
  }),
  settings: SettingsSchema.optional().meta({
    description: 'Gateway-wide settings, reloaded without a restart.',
    default: {},
  }),
  defaultProfile: DefaultProfileSchema.optional().meta({
    description:
      'The Profile served on /mcp. Absent: /mcp exposes every server, as a disabled default does.',
    default: { name: 'all', enabled: false },
  }),
  profiles: z
    .record(
      z
        .string()
        .regex(SERVER_NAME_PATTERN)
        .refine((name) => name !== RESERVED_PROFILE_NAME, {
          message: '`all` is reserved',
        }),
      ProfileSchema,
    )
    .optional()
    .meta({
      description: 'The Profiles, by name.',
      default: {},
    }),
  defaultVersions: DefaultVersionsSchema.optional().meta({
    description:
      'The default Version of each package, by registry. Written by the Gateway and the UI.',
    default: {},
  }),
  mcpServers: z
    .record(z.string().regex(SERVER_NAME_PATTERN), ServerEntrySchema)
    .optional()
    .meta({
      description: 'The aggregated servers, by entry name.',
      default: {},
    }),
});
export type Config = z.infer<typeof ConfigSchema>;

/** The JSON Schema written next to the Config, for the editor. */
export function configJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(ConfigSchema, { io: 'input' });
}

/** What the Gateway writes when the Config file is missing. */
export const EMPTY_CONFIG_TEXT = `${JSON.stringify(
  { $schema: './config.schema.json', mcpServers: {} },
  null,
  2,
)}\n`;
