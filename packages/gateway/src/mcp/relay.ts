import {
  createMcpHandler,
  type McpHttpHandler,
  ProtocolError,
  ProtocolErrorCode,
  Server,
  type Tool,
} from '@modelcontextprotocol/server';
import type { Logger } from '../log/logger.ts';
import {
  type AggregatedServer,
  CallCancelledError,
  ServerCallError,
} from '../servers/aggregated-server.ts';
import { GATEWAY_VERSION } from '../version.ts';
import { exposedName, MAX_EXPOSED_NAME_LENGTH } from './exposed-name.ts';

interface Route {
  server: AggregatedServer;
  /** The name the aggregated server knows the tool by. */
  tool: string;
}

export interface ToolTable {
  /** The tools as a Session sees them, under their exposed names. */
  readonly tools: readonly Tool[];
  /** The table the Gateway routes by: never a split of the exposed name. */
  readonly routes: ReadonlyMap<string, Route>;
}

/** Builds the exposed-name table. A collision keeps the first tool. */
export function buildToolTable(
  servers: readonly AggregatedServer[],
  log: Logger,
): ToolTable {
  const tools: Tool[] = [];
  const routes = new Map<string, Route>();
  for (const server of servers) {
    for (const tool of server.tools) {
      const name = exposedName(server.name, tool.name);
      if (routes.has(name)) {
        log.warn('tool.collision', { server: server.name, tool: name });
        continue;
      }
      if (name.length > MAX_EXPOSED_NAME_LENGTH) {
        log.warn('tool.name_too_long', {
          server: server.name,
          tool: name,
          length: name.length,
        });
      }
      routes.set(name, { server, tool: tool.name });
      tools.push({ ...tool, name });
    }
  }
  return { tools, routes };
}

const byteLength = (value: unknown) =>
  value === undefined ? 0 : Buffer.byteLength(JSON.stringify(value));

export interface Relay {
  readonly handler: McpHttpHandler;
}

export interface RelayOptions {
  /** The Jeton's name for the `token` field of `tool.call`. Never its value. */
  tokenName: string;
}

/**
 * The `/mcp` endpoint. Both protocol revisions are served by the same factory:
 * each HTTP request gets a fresh `Server` that reads the shared table and
 * re-emits every call through the aggregated server's one SDK client.
 */
export function createRelay(
  table: ToolTable,
  log: Logger,
  { tokenName }: RelayOptions,
): Relay {
  const factory = () => {
    const server = new Server(
      { name: 'umcp', version: GATEWAY_VERSION },
      // No resources, no prompts: tools only.
      { capabilities: { tools: { listChanged: true } } },
    );

    server.setRequestHandler('tools/list', () => ({ tools: [...table.tools] }));

    server.setRequestHandler('tools/call', async (request, ctx) => {
      const started = performance.now();
      const requestId = String(ctx.mcpReq.id);
      const base = {
        requestId,
        token: tokenName,
        tool: request.params.name,
        argsBytes: byteLength(request.params.arguments),
      };
      const line = (fields: Record<string, unknown>) => ({
        ...base,
        durationMs: Math.round(performance.now() - started),
        ...fields,
      });

      const route = table.routes.get(request.params.name);
      if (route === undefined) {
        log.warn(
          'tool.call',
          line({ outcome: 'protocol_error', errorCode: 'unknown_tool' }),
        );
        throw new ProtocolError(
          ProtocolErrorCode.InvalidParams,
          `Unknown tool: ${request.params.name}`,
        );
      }

      try {
        const result = await route.server.call(
          route.tool,
          request.params.arguments,
          ctx.mcpReq.signal,
        );
        log.info(
          'tool.call',
          line({
            server: route.server.name,
            outcome: result.isError ? 'tool_error' : 'ok',
            resultBytes: byteLength(result),
          }),
        );
        return result;
      } catch (error) {
        if (error instanceof CallCancelledError) {
          log.info(
            'tool.call',
            line({ server: route.server.name, outcome: 'cancelled' }),
          );
          throw error;
        }
        if (error instanceof ServerCallError) {
          log.warn(
            'tool.call',
            line({
              server: route.server.name,
              outcome: 'gateway_error',
              errorCode: error.errorCode,
            }),
          );
          throw new ProtocolError(
            ProtocolErrorCode.InternalError,
            error.message,
            { errorCode: error.errorCode },
          );
        }
        log.warn(
          'tool.call',
          line({
            server: route.server.name,
            outcome: 'protocol_error',
            errorCode: 'server_failed',
          }),
        );
        throw error;
      }
    });
    return server;
  };

  return {
    handler: createMcpHandler(factory, {
      onerror: (error) => log.warn('mcp.error', { message: error.message }),
    }),
  };
}
