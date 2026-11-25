import { z } from 'zod';

/**
 * The part of the Claude Code settings file that `umcp install` touches: `env`.
 * Every other key is the user's and is carried through untouched.
 */
export const ClaudeSettingsSchema = z.looseObject({
  env: z.record(z.string(), z.unknown()).optional(),
});
export type ClaudeSettings = z.infer<typeof ClaudeSettingsSchema>;
