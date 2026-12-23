import { PassThrough } from 'node:stream';
import {
  CLIENT_CAPABILITIES_META_KEY,
  LOG_LEVEL_META_KEY,
} from '@modelcontextprotocol/client';
import {
  acceptedContent,
  inputRequired,
  McpServer,
} from '@modelcontextprotocol/server';
import {
  StdioServerTransport,
  serveStdio,
} from '@modelcontextprotocol/server/stdio';
import type { FakeProgram } from '@umcp/platform';
import { z } from 'zod';

/** What the fake server saw, for the test that lives in the same process. */
export interface RelayServerSpy {
  /** The `progressToken` of each `tools/call` it received. */
  tokens: unknown[];
  /** The `_meta` keys of each `tools/call` it received. */
  metaKeys: string[][];
  /** The trace context of each `tools/call` it received, in `_meta`. */
  traces: { traceparent: unknown; tracestate: unknown }[];
  /** The `logLevel` of each `tools/call` it received, in `_meta`. */
  logLevels: unknown[];
  /** The reason of each call that was cancelled while it ran. */
  cancelled: string[];
  /** The levels of the `logging/setLevel` requests it received. */
  setLevels: string[];
  /** What it was answered when it asked its client for something. */
  clientAnswers: string[];
  /**
   * The client capabilities it was told: one entry at `initialize` for a
   * `2025-11-25` client, one per `tools/call` envelope for a `2026-07-28` one.
   */
  capabilities: unknown[];
  /** The `requestState` of each `confirm` call that carried one. */
  requestStates: unknown[];
  /** The `inputResponses` of each `confirm` call that carried some. */
  inputResponses: unknown[];
  /** Lets the `wait` and `trickle` tools answer. */
  release(): void;
  /** While true, the server leaves every `ping` unanswered. */
  mutePing: boolean;
  /** Makes the running `trickle` call report one progress. */
  emitProgress(progress: number): Promise<void>;
}

export function createRelaySpy(): RelayServerSpy {
  return {
    tokens: [],
    metaKeys: [],
    traces: [],
    logLevels: [],
    cancelled: [],
    setLevels: [],
    clientAnswers: [],
    capabilities: [],
    requestStates: [],
    inputResponses: [],
    // Replaced by the server, which owns the gate.
    mutePing: false,
    release: () => {},
    emitProgress: () => Promise.reject(new Error('no trickle call is running')),
  };
}

/** A fake aggregated server that reports progress, waits, logs and asks. */
export function createRelayServer(spy: RelayServerSpy): McpServer {
  const server = new McpServer(
    { name: 'relay', version: '1.0.0' },
    { capabilities: { logging: {} } },
  );
  const text = (value: string) => ({
    content: [{ type: 'text' as const, text: value }],
  });

  server.server.setRequestHandler('logging/setLevel', (request) => {
    spy.setLevels.push(request.params.level);
    return {};
  });
  server.server.setRequestHandler('ping', () =>
    spy.mutePing ? new Promise<never>(() => {}) : {},
  );
  server.server.oninitialized = () => {
    spy.capabilities.push(server.server.getClientCapabilities());
  };

  let gate = new Promise<void>(() => {});
  const arm = () => {
    gate = new Promise<void>((resolve) => {
      spy.release = () => {
        resolve();
        arm();
      };
    });
  };
  arm();

  const observe = (ctx: {
    mcpReq: {
      _meta?: {
        progressToken?: unknown;
        traceparent?: unknown;
        tracestate?: unknown;
      };
      envelope?: unknown;
    };
  }) => {
    spy.tokens.push(ctx.mcpReq._meta?.progressToken);
    spy.metaKeys.push(Object.keys(ctx.mcpReq._meta ?? {}));
    spy.traces.push({
      traceparent: ctx.mcpReq._meta?.traceparent,
      tracestate: ctx.mcpReq._meta?.tracestate,
    });
    const envelope = ctx.mcpReq.envelope;
    const read = (key: string): unknown =>
      typeof envelope === 'object' && envelope !== null
        ? Reflect.get(envelope, key)
        : undefined;
    spy.logLevels.push(read(LOG_LEVEL_META_KEY));
    const capabilities = read(CLIENT_CAPABILITIES_META_KEY);
    if (capabilities !== undefined) spy.capabilities.push(capabilities);
  };

  server.registerTool(
    'steps',
    {
      description: 'Reports three steps of progress, then answers.',
      inputSchema: z.object({}),
    },
    async (_args, ctx) => {
      observe(ctx);
      for (const progress of [1, 2, 3]) {
        await ctx.mcpReq.notify({
          method: 'notifications/progress',
          params: {
            progressToken: ctx.mcpReq._meta?.progressToken ?? 'none',
            progress,
            total: 3,
            message: `step ${progress}`,
          },
        });
      }
      return text('done');
    },
  );
  server.registerTool(
    'wait',
    {
      description: 'Answers once the test releases it.',
      inputSchema: z.object({}),
    },
    async (_args, ctx) => {
      observe(ctx);
      await gate;
      return text('released');
    },
  );
  server.registerTool(
    'trickle',
    {
      description:
        'Reports progress when the test asks, and answers once released.',
      inputSchema: z.object({}),
    },
    async (_args, ctx) => {
      observe(ctx);
      spy.emitProgress = (progress) =>
        ctx.mcpReq.notify({
          method: 'notifications/progress',
          params: {
            progressToken: ctx.mcpReq._meta?.progressToken ?? 'none',
            progress,
          },
        });
      await gate;
      return text('released');
    },
  );
  server.registerTool(
    'wait_for_cancel',
    {
      description: 'Waits until its request is cancelled.',
      inputSchema: z.object({}),
    },
    (_args, ctx) =>
      new Promise((resolve) => {
        observe(ctx);
        ctx.mcpReq.signal.addEventListener('abort', () => {
          spy.cancelled.push(String(ctx.mcpReq.signal.reason));
          resolve(text('cancelled'));
        });
      }),
  );
  server.registerTool(
    'ask_client',
    {
      description: 'Sends a request to its client and reports the answer.',
      inputSchema: z.object({}),
    },
    async (_args, ctx) => {
      try {
        await ctx.mcpReq.send({ method: 'roots/list' });
        spy.clientAnswers.push('answered');
      } catch (error) {
        spy.clientAnswers.push(
          error instanceof Error ? error.message : String(error),
        );
      }
      return text('asked');
    },
  );
  const confirmation = z.object({ confirm: z.boolean() });
  server.registerTool(
    'confirm',
    {
      description:
        'Asks its client to confirm, then answers once the confirmation comes back.',
      inputSchema: z.object({}),
    },
    (_args, ctx) => {
      observe(ctx);
      const state = ctx.mcpReq.requestState();
      if (state !== undefined) spy.requestStates.push(state);
      if (ctx.mcpReq.inputResponses !== undefined) {
        spy.inputResponses.push(ctx.mcpReq.inputResponses);
      }
      const answer = ctx.mcpReq.inputResponses?.confirm;
      if (answer === undefined) {
        return inputRequired({
          inputRequests: {
            confirm: inputRequired.elicit({
              message: 'Drop the collection?',
              requestedSchema: confirmation,
            }),
          },
          requestState: 'round-1',
        });
      }
      const accepted = acceptedContent(ctx.mcpReq.inputResponses, 'confirm');
      return text(accepted?.confirm === true ? 'confirmed' : 'declined');
    },
  );
  server.registerTool(
    'ask_roots',
    {
      description: 'Asks its client for its roots, in an inputRequired result.',
      inputSchema: z.object({}),
    },
    (_args, ctx) => {
      observe(ctx);
      return inputRequired({
        inputRequests: { roots: inputRequired.listRoots() },
      });
    },
  );
  server.registerTool(
    'cancel_self',
    {
      description: 'Cancels the very request it is answering, then waits.',
      inputSchema: z.object({}),
    },
    async (_args, ctx) => {
      await ctx.mcpReq.notify({
        method: 'notifications/cancelled',
        params: { requestId: ctx.mcpReq.id, reason: 'the server gave up' },
      });
      return new Promise(() => {});
    },
  );
  server.registerTool(
    'cancel_stranger',
    {
      description: 'Cancels a request id nobody knows, then answers.',
      inputSchema: z.object({}),
    },
    async (_args, ctx) => {
      await ctx.mcpReq.notify({
        method: 'notifications/cancelled',
        params: { requestId: 987654, reason: 'not yours' },
      });
      return text('still here');
    },
  );
  server.registerTool(
    'speak',
    { description: 'Logs once.', inputSchema: z.object({}) },
    async (_args, ctx) => {
      observe(ctx);
      await ctx.mcpReq.log('error', 'something went wrong inside');
      return text('spoke');
    },
  );
  return server;
}

/**
 * The fake process. `legacy` speaks `2025-11-25` only, so a probe with
 * `server/discover` fails and the client falls back to `initialize`; `modern`
 * answers `server/discover` and serves `2026-07-28`.
 */
export function relayProgram(
  spy: () => RelayServerSpy,
  era: 'legacy' | 'modern',
): FakeProgram {
  return ({ stdin, stdout }) => {
    const transport = new StdioServerTransport(stdin, stdout);
    if (era === 'legacy') {
      return createRelayServer(spy()).connect(transport);
    }
    serveStdio(() => createRelayServer(spy()), { transport });
  };
}

/** How one process of `probeShyProgram` behaves. */
export interface ProbeShyBehaviour {
  /**
   * What `server/discover` does, when it comes first. `silence` leaves it
   * unanswered and exits with code 1 at the next line, as `mcp/time` does.
   */
  onProbe?: 'silence' | 'exit';
  /** What `initialize` does: `serve` by default. */
  onInitialize?: 'serve' | 'refuse' | 'silence' | 'exit';
  /** The version the server declares. */
  version?: string;
  /** What it writes on stderr as it starts. */
  stderr?: string;
}

/**
 * A fake `2025-11-25` process whose SDK does not survive `server/discover`.
 * `behaviour` is read at each launch, with the number of the process. Each
 * launch adds to `firstMethods` the method it was sent first.
 */
export function probeShyProgram(
  firstMethods: string[],
  behaviour: (launch: number) => ProbeShyBehaviour = () => ({}),
): FakeProgram {
  let launches = 0;
  return ({ stdin, stdout, stderr, exit }) => {
    const {
      onProbe = 'silence',
      onInitialize = 'serve',
      version = '1.0.0',
      stderr: written,
    } = behaviour(launches++);
    if (written !== undefined) stderr.write(`${written}\n`);
    const input = new PassThrough();
    let opened = false;
    let deaf = false;
    stdin.on('end', () => exit(deaf ? 1 : 0));
    stdin.on('data', (chunk: Buffer) => {
      if (deaf) return exit(1);
      if (opened) return void input.write(chunk);
      opened = true;
      const { id, method } = z
        .object({ id: z.number().or(z.string()), method: z.string() })
        .parse(JSON.parse(String(chunk).split('\n')[0] ?? ''));
      firstMethods.push(method);
      if (method === 'server/discover') {
        if (onProbe === 'exit') return exit(1);
        deaf = true;
        return;
      }
      if (onInitialize === 'exit') return exit(2);
      if (onInitialize === 'silence') return;
      if (onInitialize === 'refuse') {
        const error = { code: -32603, message: 'initialize refused' };
        return void stdout.write(
          `${JSON.stringify({ jsonrpc: '2.0', id, error })}\n`,
        );
      }
      const server = new McpServer({ name: 'shy', version });
      server.registerTool(
        'ping_me',
        { description: 'Answers.', inputSchema: z.object({}) },
        () => ({ content: [{ type: 'text', text: 'pong' }] }),
      );
      void server.connect(new StdioServerTransport(input, stdout));
      input.write(chunk);
    });
  };
}
