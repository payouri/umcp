import { z } from 'zod';

/** Entries and Profiles: the name is a URL segment and the tool prefix. */
export const SERVER_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** A number and a unit (`ms`, `s`, `m`, `h`): "60s", "5m". */
export const DURATION_PATTERN = /^\d+(ms|s|m|h)$/;

const UNIT_MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const;

/** setTimeout fires at once above this, so a longer Duration is refused. */
export const MAX_TIMER_MS = 2_147_483_647;

export const DEFAULT_STARTUP_TIMEOUT = '60s';
export const DEFAULT_CALL_TIMEOUT = '5m';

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

const EnvValue = z.union([z.string(), z.record(z.string(), z.string())]);

/** One entry of `mcpServers`: the `mcpServers` format plus flat options. */
export const ServerEntrySchema = z.object({
  type: z
    .literal('stdio')
    .optional()
    .meta({ description: 'Accepted and ignored. Only stdio is aggregated.' }),
  command: z
    .string()
    .min(1)
    .meta({ description: 'The executable the Gateway launches.' }),
  args: z
    .array(z.string())
    .optional()
    .meta({ description: 'The arguments of the command.', default: [] }),
  env: z.record(z.string(), EnvValue).optional().meta({
    description:
      'Environment of the server. An object value is serialized to JSON at launch.',
    default: {},
  }),
  disabled: z
    .boolean()
    .optional()
    .meta({ description: 'When true, the Gateway does not launch the entry.' }),
  startupTimeout: Duration.optional().meta({
    description: 'How long the server may take to answer its handshake.',
    default: DEFAULT_STARTUP_TIMEOUT,
  }),
  callTimeout: Duration.optional().meta({
    description: 'How long a tool call may take before the Gateway cancels it.',
    default: DEFAULT_CALL_TIMEOUT,
  }),
});
export type ServerEntry = z.infer<typeof ServerEntrySchema>;

export const LogLevelSchema = z.enum(['error', 'warn', 'info', 'debug']);
export type LogLevel = z.infer<typeof LogLevelSchema>;

export const SettingsSchema = z.object({
  logLevel: LogLevelSchema.optional().meta({
    description: 'The least severe level the Gateway writes.',
    default: 'info',
  }),
});

/**
 * The Config file. The entries are kept as raw values here: the Gateway
 * validates each one on its own with {@link ServerEntrySchema}, so one bad
 * entry never takes the others down. Unknown keys are ignored.
 */
export const ConfigSchema = z.object({
  $schema: z
    .string()
    .optional()
    .meta({ description: 'Path of the JSON Schema the editor reads.' }),
  settings: z
    .unknown()
    .optional()
    .meta({ description: 'Gateway-wide settings.' }),
  mcpServers: z
    .record(z.string(), z.unknown())
    .optional()
    .meta({ description: 'The aggregated servers, by entry name.' }),
});
export type Config = z.infer<typeof ConfigSchema>;

/** What the Gateway writes when the Config file is missing. */
export const EMPTY_CONFIG_TEXT = `${JSON.stringify(
  { $schema: './config.schema.json', mcpServers: {} },
  null,
  2,
)}\n`;
