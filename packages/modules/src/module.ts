import { McpServer } from '@modelcontextprotocol/server';
import type { z } from 'zod';
import {
  type Alert,
  createHttpClient,
  type HttpClient,
  type HttpClientConfig,
  ToolFailure,
} from './http/client.ts';
import { callTrace, traceIdOf, withCallTrace } from './trace.ts';

/** What the Gateway knows of a Module before launching it (spec 12.1). */
export interface ModuleDefinition {
  name: string;
  /** The `<API>_*` variables that must reach the Module, all of them. */
  requiredEnv: readonly string[];
  /** Builds the MCP server from the Module's environment, which is complete. */
  create(env: Readonly<Record<string, string>>): McpServer;
}

export interface ToolSpec<I extends z.ZodObject, O extends z.ZodObject> {
  name: string;
  description: string;
  inputSchema: I;
  outputSchema: O;
  run(input: z.output<I>): Promise<z.input<O>>;
}

/** Creates the server and the HTTP client that reports its alerts through it. */
export function createModuleServer(options: {
  name: string;
  instructions: string;
  http: Omit<HttpClientConfig, 'module' | 'alert'>;
}): { server: McpServer; http: HttpClient } {
  const server = new McpServer(
    { name: `umcp-${options.name}`, version: '1.0.0' },
    { capabilities: { logging: {} }, instructions: options.instructions },
  );
  const alert = async (failure: Alert): Promise<void> => {
    const trace = callTrace();
    const data = trace ? { ...failure, trace_id: traceIdOf(trace) } : failure;
    // A peer that is gone must not hide the failure the tool reports.
    await server
      .sendLoggingMessage({ level: 'error', logger: options.name, data })
      .catch(() => {});
  };
  const http = createHttpClient({
    ...options.http,
    module: options.name,
    alert,
  });
  return { server, http };
}

/** Registers a read-only tool: structured output, plus the same JSON as text. */
export function registerReadOnlyTool(
  server: McpServer,
  spec: ToolSpec<z.ZodObject, z.ZodObject>,
): void {
  server.registerTool(
    spec.name,
    {
      description: spec.description,
      inputSchema: spec.inputSchema,
      outputSchema: spec.outputSchema,
      annotations: { readOnlyHint: true },
    },
    async (input, ctx) =>
      withCallTrace(ctx.mcpReq._meta, async () => {
        try {
          const output: Record<string, unknown> = spec.outputSchema.parse(
            await spec.run(spec.inputSchema.parse(input)),
          );
          return {
            structuredContent: output,
            content: [{ type: 'text' as const, text: JSON.stringify(output) }],
          };
        } catch (error) {
          if (error instanceof ToolFailure) {
            return {
              isError: true,
              content: [{ type: 'text' as const, text: error.message }],
            };
          }
          throw error;
        }
      }),
  );
}
