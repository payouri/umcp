import { z } from 'zod';

/**
 * The on-disk format of a Snapshot. A binary that changes the shape of a
 * Snapshot raises this number: a file that carries another one is unreadable,
 * so every server is discovered again (spec 9.6).
 */
export const SNAPSHOT_FORMAT = 1;

/** A tool as the aggregated server declared it, kept whole but for its name. */
const SnapshotTool = z.looseObject({
  name: z.string(),
  description: z.string().optional(),
  inputSchema: z.looseObject({ type: z.literal('object') }),
});

/**
 * What the Gateway knows of an aggregated server without launching it: its
 * tools, its instructions, its version and the protocol revision it spoke.
 */
export const SnapshotSchema = z.object({
  format: z.literal(SNAPSHOT_FORMAT),
  tools: z.array(SnapshotTool),
  instructions: z.string().optional(),
  serverVersion: z.object({ name: z.string(), version: z.string() }).optional(),
  protocolVersion: z.string(),
});
export type Snapshot = z.infer<typeof SnapshotSchema>;
