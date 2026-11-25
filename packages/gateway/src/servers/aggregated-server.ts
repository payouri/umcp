import {
  type CallToolResult,
  Client,
  SdkError,
  SdkErrorCode,
  type Tool,
} from '@modelcontextprotocol/client';
import type { Platform } from '@umcp/platform';
import type { ServerSpec } from '../config/load.ts';
import type { Logger } from '../log/logger.ts';
import { GATEWAY_VERSION } from '../version.ts';
import { PlatformStdioTransport } from './stdio-transport.ts';

/** The `errorCode` values of the `tool.call` log line that a server causes. */
export type ServerErrorCode = 'timeout' | 'server_failed' | 'crashed';

/** A call that failed because of the aggregated server, not of the caller. */
export class ServerCallError extends Error {
  constructor(
    readonly errorCode: ServerErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** A call that the Session cancelled: not a fault of the server. */
export class CallCancelledError extends Error {
  constructor(server: string) {
    super(`call to server ${server} was cancelled`);
  }
}

// The Gateway is a client of the aggregated server, and says so.
const CLIENT_INFO = { name: 'umcp-gateway', version: GATEWAY_VERSION };

export interface AggregatedServer {
  readonly name: string;
  readonly tools: readonly Tool[];
  call(
    tool: string,
    args: Record<string, unknown> | undefined,
    signal?: AbortSignal,
  ): Promise<CallToolResult>;
  stop(): Promise<void>;
}

/**
 * Launches one entry and keeps the single SDK client that every Session shares.
 * Concurrent calls go through it without a lock or a queue: the client assigns
 * its own request ids.
 */
export async function startAggregatedServer(
  spec: ServerSpec,
  platform: Platform,
  log: Logger,
  env: Readonly<Record<string, string>>,
): Promise<AggregatedServer> {
  const client = new Client(CLIENT_INFO, { capabilities: {} });
  const transport = new PlatformStdioTransport(platform, {
    command: spec.command,
    args: spec.args,
    env: { ...env, ...spec.env },
    // The child's stderr is drained and dropped: it can carry the entry's env,
    // and nothing masks a log line yet (spec §15.1 keeps its re-emission out of V0).
  });

  let ready = false;
  let stopping = false;
  let crashed = false;
  client.onclose = () => {
    // Until the handshake is over, the failure is reported by `start` itself.
    if (!ready || stopping) return;
    crashed = true;
    log.error('server.crashed', { server: spec.name });
  };
  client.onerror = (error) => {
    log.warn('server.error', { server: spec.name, message: error.message });
  };

  try {
    await client.connect(transport, { timeout: spec.startupTimeoutMs });
  } catch (error) {
    await transport.close().catch(() => {});
    throw error;
  }
  let tools: Tool[];
  try {
    ({ tools } = await client.listTools(undefined, {
      timeout: spec.startupTimeoutMs,
    }));
  } catch (error) {
    stopping = true;
    await client.close().catch(() => {});
    throw error;
  }
  ready = true;
  log.info('server.started', {
    server: spec.name,
    pid: transport.pid,
    tools: tools.length,
  });

  return {
    name: spec.name,
    tools,
    async call(tool, args, signal) {
      if (crashed) {
        throw new ServerCallError('crashed', `server ${spec.name} has exited`);
      }
      try {
        return await client.request(
          { method: 'tools/call', params: { name: tool, arguments: args } },
          { timeout: spec.callTimeoutMs, signal },
        );
      } catch (error) {
        // The SDK reports a cancel as a RequestTimeout: it is the Session's doing.
        if (signal?.aborted) throw new CallCancelledError(spec.name);
        if (error instanceof SdkError) {
          if (error.code === SdkErrorCode.RequestTimeout) {
            throw new ServerCallError(
              'timeout',
              `server ${spec.name} did not answer within ${spec.callTimeoutMs} ms`,
            );
          }
          if (error.code === SdkErrorCode.ConnectionClosed) {
            throw new ServerCallError(
              'crashed',
              `server ${spec.name} exited during the call`,
            );
          }
        }
        throw error;
      }
    },
    async stop() {
      stopping = true;
      await client.close();
    },
  };
}
