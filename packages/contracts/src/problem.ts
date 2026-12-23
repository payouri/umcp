import { z } from 'zod';

export const ProblemSeveritySchema = z.enum(['error', 'warning']);
export type ProblemSeverity = z.infer<typeof ProblemSeveritySchema>;

/** What carries a Problem: the thing the UI links to. */
export const ProblemCarrierKindSchema = z.enum([
  'config',
  'entry',
  'profile',
  'secret',
  'gateway',
]);

export const ProblemCodeSchema = z.enum([
  'config_unreadable',
  'entry_invalid',
  'entry_failed',
  'config_missing',
  'discovery_failed',
  'unknown_key',
  'setting_discarded',
  'profile_discarded',
  'default_versions_discarded',
  'default_profile_discarded',
  'default_profile_unknown',
  'profile_unknown_entry',
  'profile_unknown_tool',
  'profile_unknown_selected_tool',
  'profile_hide_and_only',
  'instructions_truncated',
  'name_collision',
  'name_too_long',
  'memory_max_ignored',
  'secret_plaintext',
  'secret_too_short',
  'payloads_logged',
  'secret_in_command_line',
  'launched_with_wrapper',
  'docker_name_replaced',
  'docker_memory_replaced',
  'gateway_memory_limit_failed',
  'gateway_memory_max_too_low',
  'gateway_memory_max_ignored',
  'otel_secret_unusable',
  'collector_unreachable',
]);
export type ProblemCode = z.infer<typeof ProblemCodeSchema>;

/**
 * A Problem is deduced from the current state and lasts as long as its cause:
 * there is nothing to acknowledge.
 */
export const ProblemSchema = z.object({
  code: ProblemCodeSchema,
  severity: ProblemSeveritySchema,
  carrier: z.object({
    kind: ProblemCarrierKindSchema,
    name: z.string().optional(),
  }),
  message: z.string(),
  line: z.number().int().positive().optional(),
  column: z.number().int().positive().optional(),
});
export type Problem = z.infer<typeof ProblemSchema>;
