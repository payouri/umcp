import {
  type CallToolResult,
  CLIENT_CAPABILITIES_META_KEY,
  type ClientCapabilities,
  type InputRequiredResult,
  isInputRequiredResult,
  LOG_LEVEL_META_KEY,
  type LoggingLevel,
} from '@modelcontextprotocol/client';
import {
  createMcpHandler,
  type McpHttpHandler,
  type McpRequestContext,
  ProtocolError,
  ProtocolErrorCode,
  Server,
  type Tool,
} from '@modelcontextprotocol/server';
import {
  ElicitationCapabilitySchema,
  exposedName,
  MAX_EXPOSED_NAME_LENGTH,
} from '@umcp/contracts';
import type { Logger } from '../log/logger.ts';
import type { Masker } from '../log/masker.ts';
import { truncateBytes } from '../log/truncate.ts';
import type { OtelExport } from '../otel/otel-export.ts';
import type { AggregatedServer } from '../servers/aggregated-server.ts';
import {
  CallCancelledError,
  type CallProgress,
  ConfirmationRefusedError,
  ServerCallError,
  ServerCancelledError,
} from '../servers/running-server.ts';
import { GATEWAY_VERSION } from '../version.ts';
import type { ViewExposure } from './profiles.ts';

interface Route {
  server: AggregatedServer;
  /** The name the aggregated server knows the tool by. */
  tool: string;
}

/** What the table could not expose as asked: a Problem for the entry. */
export type ToolIssue =
  | { kind: 'collision'; server: string; name: string }
  | {
      kind: 'too_long';
      server: string;
      name: string;
      length: number;
      limit: number;
    };

export interface ToolTable {
  readonly issues: readonly ToolIssue[];
  /** The tools as a Session sees them, under their exposed names. */
  readonly tools: readonly Tool[];
  /** The table the Gateway routes by: never a split of the exposed name. */
  readonly routes: ReadonlyMap<string, Route>;
}

/**
 * The part of a table that the view's servers provide, less the hidden tools,
 * and, for a server in Selection, only the tools it keeps: its Selection wins
 * over the mask. A tool left out has no route: a call to it fails as a call to
 * an unknown tool, and a tool the server adds later is left out too.
 */
export function restrictTable(
  table: ToolTable,
  { servers, hidden, selected }: ViewExposure,
): ToolTable {
  const routes = new Map(
    [...table.routes].filter(
      ([name, route]) =>
        servers.has(route.server.name) &&
        (selected.get(route.server.name)?.has(name) ?? !hidden.has(name)),
    ),
  );
  return {
    issues: table.issues,
    routes,
    tools: table.tools.filter((tool) => routes.has(tool.name)),
  };
}

/** Builds the exposed-name table. A collision keeps the first tool. */
export function buildToolTable(
  servers: readonly AggregatedServer[],
  log: Logger,
): ToolTable {
  const tools: Tool[] = [];
  const routes = new Map<string, Route>();
  const issues: ToolIssue[] = [];
  for (const server of servers) {
    for (const tool of server.tools) {
      const name = exposedName(server.name, tool.name);
      if (routes.has(name)) {
        log.warn('tool.collision', { server: server.name, tool: name });
        issues.push({ kind: 'collision', server: server.name, name });
        continue;
      }
      if (name.length > MAX_EXPOSED_NAME_LENGTH) {
        log.warn('tool.name_too_long', {
          server: server.name,
          tool: name,
          length: name.length,
        });
        issues.push({
          kind: 'too_long',
          server: server.name,
          name,
          length: name.length,
          limit: MAX_EXPOSED_NAME_LENGTH,
        });
      }
      routes.set(name, { server, tool: tool.name });
      tools.push({ ...tool, name });
    }
  }
  return { tools, routes, issues };
}

const LOGGING_LEVELS: readonly LoggingLevel[] = [
  'debug',
  'info',
  'notice',
  'warning',
  'error',
  'critical',
  'alert',
  'emergency',
];

/** A reserved key of the Session's request envelope, whatever its shape. */
function envelopeValue(envelope: unknown, key: string): unknown {
  return typeof envelope === 'object' && envelope !== null
    ? Reflect.get(envelope, key)
    : undefined;
}

/** The Session's `logLevel`, when its request carries a valid one. */
function sessionLogLevel(envelope: unknown): LoggingLevel | undefined {
  const level = envelopeValue(envelope, LOG_LEVEL_META_KEY);
  return LOGGING_LEVELS.find((known) => known === level);
}

/**
 * The `elicitation` capability of the Session, when its request declares one.
 * A malformed declaration is no declaration, and is never forwarded to the
 * server.
 */
function sessionElicitation(
  envelope: unknown,
): ClientCapabilities['elicitation'] {
  const capabilities = envelopeValue(envelope, CLIENT_CAPABILITIES_META_KEY);
  const parsed = ElicitationCapabilitySchema.safeParse(
    envelopeValue(capabilities, 'elicitation'),
  );
  return parsed.success ? parsed.data : undefined;
}

/**
 * Only an elicitation the Session said it can answer goes back to it:
 * `roots` and `sampling` are never relayed (spec section 5.6).
 */
function isRelayableInput(
  result: InputRequiredResult,
  elicitation: ClientCapabilities['elicitation'],
): boolean {
  return (
    elicitation !== undefined &&
    Object.values(result.inputRequests ?? {}).every(
      (request) => request.method === 'elicitation/create',
    )
  );
}

const byteLength = (value: unknown) =>
  value === undefined ? 0 : Buffer.byteLength(JSON.stringify(value));

export interface Relay {
  readonly handler: McpHttpHandler;
  /**
   * The `/mcp` endpoint: `handler.fetch`, with the listen streams made
   * cuttable. `token` is the name of the Jeton that made the request.
   */
  fetch(request: Request, token: string): Promise<Response>;
  /** Cuts every open `subscriptions/listen` stream. Calls in flight go on. */
  closeStreams(): void;
  /** Tells the Sessions that listen that the tool table changed. */
  notifyToolsChanged(): void;
}

export interface RelayOptions {
  profile: string;
  masker: Masker;
  logPayloads?: boolean;
  /** Gives each call its span, when the export is on. */
  startCall?: OtelExport['startCall'];
  /** The `instructions` announced at `initialize`: the Profile's, assembled. */
  getInstructions?: () => string | undefined;
}

/**
 * The business code a Module writes at the start of an error, as `code: message`
 * (spec section 12.3). An error in another shape carries no code the Gateway can read.
 */
function moduleErrorCode(result: CallToolResult): string | undefined {
  const first = result.content.find((block) => block.type === 'text');
  return first?.type === 'text'
    ? /^([a-z][a-z0-9_]*): /.exec(first.text)?.[1]
    : undefined;
}

/**
 * The `/mcp` endpoint. Both protocol revisions are served by the same factory:
 * each HTTP request gets a fresh `Server` that reads the shared table and
 * re-emits every call through the aggregated server's one SDK client.
 */
export function createRelay(
  getTable: () => ToolTable,
  log: Logger,
  {
    profile,
    masker,
    logPayloads = false,
    startCall,
    getInstructions,
  }: RelayOptions,
): Relay {
  const safeError = (error: unknown) => {
    if (!(error instanceof Error)) return error;
    const message = masker.mask(error.message);
    // A ProtocolError carries `data` to the Session even when its message is clean.
    if (message === error.message && !(error instanceof ProtocolError)) {
      return error;
    }
    return new ProtocolError(
      error instanceof ProtocolError
        ? error.code
        : ProtocolErrorCode.InternalError,
      message,
      error instanceof ProtocolError ? masker.maskDeep(error.data) : undefined,
    );
  };
  const payload = (value: unknown) =>
    truncateBytes(masker.mask(JSON.stringify(value) ?? ''));
  const factory = (ctx: McpRequestContext) => {
    const tokenName = ctx.authInfo?.clientId;
    const instructions = getInstructions?.();
    const server = new Server(
      { name: 'umcp', version: GATEWAY_VERSION },
      {
        capabilities: { tools: { listChanged: true } },
        ...(instructions !== undefined && { instructions }),
      },
    );

    server.setRequestHandler('tools/list', () => ({
      tools: [...getTable().tools],
    }));

    server.setRequestHandler('tools/call', async (request, ctx) => {
      const started = performance.now();
      const requestId = String(ctx.mcpReq.id);
      const base = {
        requestId,
        token: tokenName,
        ...(ctx.sessionId !== undefined && { session: ctx.sessionId }),
        profile,
        tool: request.params.name,
        argsBytes: byteLength(request.params.arguments),
      };
      const span = startCall?.(
        `tools/call ${request.params.name}`,
        ctx.mcpReq._meta,
      );
      const traceIds = span && { traceId: span.traceId, spanId: span.spanId };
      log.debug('tool.call.start', {
        ...base,
        ...traceIds,
        ...(logPayloads && { args: payload(request.params.arguments) }),
      });
      /** The one end of a call: its `tool.call` line, and its span. */
      const done = (
        level: 'info' | 'warn',
        fields: { outcome: string } & Record<string, unknown>,
      ) => {
        const call = {
          ...base,
          durationMs: Math.round(performance.now() - started),
          ...fields,
        };
        log[level]('tool.call', { ...call, ...traceIds });
        span?.end(call);
      };

      const route = getTable().routes.get(request.params.name);
      if (route === undefined) {
        done('warn', {
          outcome: 'protocol_error',
          errorCode: 'unknown_tool',
        });
        throw new ProtocolError(
          ProtocolErrorCode.InvalidParams,
          masker.mask(`Unknown tool: ${request.params.name}`),
        );
      }

      // The Session's token goes back to the Session and nowhere else: the
      // aggregated server only ever sees the one of the Gateway's client.
      const progressToken = ctx.mcpReq._meta?.progressToken;
      const toSession = (progress: CallProgress) => {
        void ctx.mcpReq
          .notify({
            method: 'notifications/progress',
            params: { progressToken, ...progress },
          })
          .catch(() => {});
      };

      const elicitation = sessionElicitation(ctx.mcpReq.envelope);
      const requestState = ctx.mcpReq.requestState();

      // The Session lacks a capability: not a degraded service, so `info`.
      const refuse = (message: string) => {
        const errorCode = ConfirmationRefusedError.errorCode;
        done('info', {
          server: route.server.name,
          outcome: 'confirmation_refused',
          errorCode,
        });
        return new ProtocolError(
          ProtocolErrorCode.InvalidRequest,
          masker.mask(message),
          { errorCode },
        );
      };

      // Without the capability, the server would take the silence for a yes
      // (spec section 5.6): the call never reaches it.
      const needsConfirmation = route.server.needsConfirmation(route.tool);
      if (needsConfirmation && elicitation === undefined) {
        throw refuse(
          `tool ${request.params.name} needs a confirmation, and this Session does not declare the elicitation capability`,
        );
      }

      try {
        const result = await route.server.call(
          route.tool,
          request.params.arguments,
          {
            signal: ctx.mcpReq.signal,
            ...(tokenName !== undefined && { token: tokenName }),
            logLevel: sessionLogLevel(ctx.mcpReq.envelope),
            ...(span && { trace: span.context }),
            ...(needsConfirmation && { needsConfirmation }),
            ...(elicitation !== undefined && { elicitation }),
            ...(ctx.mcpReq.inputResponses !== undefined && {
              inputResponses: ctx.mcpReq.inputResponses,
            }),
            ...(typeof requestState === 'string' && { requestState }),
            ...(progressToken !== undefined && {
              onProgress: toSession,
              onHeartbeat: toSession,
            }),
          },
        );
        // A server's error can print its env: only what is not an error goes
        // out as is. `requestState` is opaque and goes back byte for byte.
        let relayed: CallToolResult | InputRequiredResult;
        let outcome: 'ok' | 'tool_error' | 'input_required';
        let errorCode: string | undefined;
        if (isInputRequiredResult(result)) {
          if (!isRelayableInput(result, elicitation)) {
            throw new ServerCallError(
              'server_failed',
              `server ${route.server.name} asked for input that the Session did not offer`,
            );
          }
          outcome = 'input_required';
          relayed = {
            ...result,
            ...(result.inputRequests !== undefined && {
              inputRequests: masker.maskDeep(result.inputRequests),
            }),
          };
        } else if (result.isError) {
          outcome = 'tool_error';
          relayed = masker.maskDeep(result);
          errorCode = moduleErrorCode(relayed);
        } else {
          outcome = 'ok';
          relayed = result;
        }
        done('info', {
          server: route.server.name,
          outcome,
          ...(errorCode !== undefined && { errorCode }),
          resultBytes: byteLength(result),
        });
        if (logPayloads) {
          log.debug('tool.call.result', {
            requestId,
            tool: request.params.name,
            result: payload(relayed),
            ...traceIds,
          });
        }
        return relayed;
      } catch (error) {
        if (error instanceof ConfirmationRefusedError) {
          throw refuse(error.message);
        }
        if (error instanceof CallCancelledError) {
          done('info', { server: route.server.name, outcome: 'cancelled' });
          throw error;
        }
        if (error instanceof ServerCancelledError) {
          done('info', { server: route.server.name, outcome: 'cancelled' });
          await ctx.mcpReq
            .notify({
              method: 'notifications/cancelled',
              params: {
                requestId: ctx.mcpReq.id,
                ...(error.reason !== undefined && { reason: error.reason }),
              },
            })
            .catch(() => {});
          throw new ProtocolError(
            ProtocolErrorCode.InternalError,
            masker.mask(error.message),
          );
        }
        if (error instanceof ServerCallError) {
          done('warn', {
            server: route.server.name,
            outcome: 'gateway_error',
            errorCode: error.errorCode,
          });
          throw new ProtocolError(
            ProtocolErrorCode.InternalError,
            masker.mask(error.message),
            { errorCode: error.errorCode },
          );
        }
        done('warn', {
          server: route.server.name,
          outcome: 'protocol_error',
          errorCode: 'server_failed',
        });
        throw safeError(error);
      }
    });
    return server;
  };

  // Sessions speak `2026-07-28` only (ADR 0005): a stateless `2025-11-25`
  // Session would lose its cancellations. The refusal reaches `onerror`.
  const handler = createMcpHandler(factory, {
    legacy: 'reject',
    onerror: (error) => log.warn('mcp.error', { message: error.message }),
  });

  // `handler.close()` also aborts the calls in flight, which a stop wants to
  // drain. The listen streams hold nothing: they get their own signal.
  const streams = new Set<AbortController>();
  const isListen = async (request: Request) => {
    if (request.method !== 'POST') return false;
    try {
      const body: unknown = await request.clone().json();
      return (
        typeof body === 'object' &&
        body !== null &&
        Reflect.get(body, 'method') === 'subscriptions/listen'
      );
    } catch {
      return false;
    }
  };
  return {
    handler,
    async fetch(request, token) {
      // The handler checks no token itself: it only hands `authInfo` to the factory.
      const authInfo = { token: '', clientId: token, scopes: [] };
      if (!(await isListen(request)))
        return handler.fetch(request, { authInfo });
      const stream = new AbortController();
      streams.add(stream);
      request.signal.addEventListener('abort', () => streams.delete(stream), {
        once: true,
      });
      return handler.fetch(
        new Request(request, {
          signal: AbortSignal.any([request.signal, stream.signal]),
        }),
        { authInfo },
      );
    },
    closeStreams() {
      for (const stream of streams) stream.abort();
      streams.clear();
    },
    notifyToolsChanged: () => handler.notify.toolsChanged(),
  };
}
