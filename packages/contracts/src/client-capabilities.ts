import { z } from 'zod';

/**
 * The `elicitation` capability a Session declares in the `_meta` of a request.
 * An empty object means form mode only. Unknown keys are dropped.
 */
export const ElicitationCapabilitySchema = z.object({
  form: z.record(z.string(), z.json()).optional(),
  url: z.record(z.string(), z.json()).optional(),
});
export type ElicitationCapability = z.infer<typeof ElicitationCapabilitySchema>;
