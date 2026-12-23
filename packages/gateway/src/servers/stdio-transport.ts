import {
  isJSONRPCErrorResponse,
  isJSONRPCResultResponse,
  type JSONRPCMessage,
  ReadBuffer,
  serializeMessage,
  type Transport,
} from '@modelcontextprotocol/client';
import type {
  ExitStatus,
  Platform,
  SpawnedProcess,
  SpawnOptions,
  Timer,
} from '@umcp/platform';

/** How long each polite step of the stop waits (spec section 9.1). */
const STOP_STEP_MS = 2000;
/**
 * How long stdout may still deliver once the child has exited. Another process
 * of the group (the server behind `npm exec`) can hold it open for good.
 */
const STDOUT_DRAIN_MS = 500;

export interface StdioTransportOptions extends SpawnOptions {
  /** Each line the child writes on stderr. */
  onStderrLine?(line: string): void;
  /**
   * Sees each message on its way out, and returns the one that is written.
   * The Gateway reads the id the SDK client gave a request here.
   */
  tapOutgoing?(message: JSONRPCMessage): JSONRPCMessage;
  /**
   * Each time the server answers a request, result or error. An error that
   * names no request answers none: the SDK client would go on waiting.
   */
  onResponse?(): void;
  /**
   * Called wherever the server ends or is stopped, to kill the container the
   * process leads: `docker run` does not stop it when the client is killed
   * (spec section 9.5). Never rejects.
   */
  killContainer?(): Promise<void>;
}

/**
 * MCP over the stdin and stdout of a process spawned through `Platform`.
 *
 * The end of the server is read from the process itself, never from a write
 * error: a write to a dead child is dropped, and `onclose` fires at the first
 * of the end of stdout and the exit of the child. After the exit, what stdout
 * still holds gets a short time to be delivered.
 *
 * A server that ends on its own leaves nothing behind: the rest of its group is
 * killed at once. One that is stopped goes through the stop sequence, from
 * closing its stdin to `SIGKILL`.
 */
export class PlatformStdioTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;

  private child?: SpawnedProcess;
  private stdout?: ReadableStreamDefaultReader<Uint8Array>;
  private ended = false;
  private closing?: Promise<void>;
  private selfEnded = false;

  constructor(
    private readonly platform: Platform,
    private readonly options: StdioTransportOptions,
  ) {}

  get pid(): number | undefined {
    return this.child?.pid;
  }

  /** What the server holds in memory, when the platform can tell. */
  memoryBytes(): Promise<number | undefined> {
    return this.child?.memoryBytes() ?? Promise.resolve(undefined);
  }

  /** How the process ended, once it has. Undefined until a spawn succeeded. */
  get exitStatus(): Promise<ExitStatus> | undefined {
    return this.child?.exited;
  }

  /** The server ended before anyone asked it to stop. */
  get endedByItself(): boolean {
    return this.selfEnded;
  }

  start(): Promise<void> {
    if (this.child !== undefined) {
      return Promise.reject(new Error('the transport is already started'));
    }
    const child = this.platform.spawn(this.options);
    this.child = child;

    const stdoutDone = this.pumpStdout(child);
    void this.pumpStderr(child);
    void child.exited.then(() => {
      if (!this.closing) this.reap(child);
    });
    const exitedAndDrained = child.exited.then(() => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const drained = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, STDOUT_DRAIN_MS);
      });
      return Promise.race([stdoutDone, drained]).finally(() =>
        clearTimeout(timer),
      );
    });
    void Promise.race([stdoutDone, exitedAndDrained]).then(() => this.end());
    return Promise.resolve();
  }

  private end(): void {
    if (this.ended) return;
    this.ended = true;
    // Another process of the server's group can still hold stdout: it must
    // neither be heard nor outlive the server.
    this.stdout?.cancel().catch(() => {});
    if (!this.closing) {
      this.selfEnded = true;
      if (this.child !== undefined) this.reap(this.child);
    }
    this.onclose?.();
  }

  /** Once per transport: the end of the process and the stop can both ask. */
  private killing?: Promise<void>;
  private killContainer(): Promise<void> {
    this.killing ??= this.options.killContainer?.() ?? Promise.resolve();
    return this.killing;
  }

  /** Empties the server's cgroup, or process group, without a word of warning. */
  private reap(child: SpawnedProcess): void {
    child.kill('SIGKILL');
    void this.killContainer();
    child.release().catch((error: unknown) => this.reportError(error));
  }

  async send(message: JSONRPCMessage): Promise<void> {
    if (this.child === undefined)
      throw new Error('the transport is not started');
    if (this.ended) throw new Error('the server process has exited');
    await this.child.write(
      serializeMessage(this.options.tapOutgoing?.(message) ?? message),
    );
  }

  /**
   * The stop sequence: close stdin and wait 2 s; `SIGTERM` to every process
   * of the server and wait 2 s; then `SIGKILL`. Resolves once nothing is left.
   */
  close(): Promise<void> {
    const child = this.child;
    if (child === undefined) return Promise.resolve();
    // The SDK closes too: each caller waits for the same end.
    this.closing ??= this.stopProcess(child);
    return this.closing;
  }

  private async stopProcess(child: SpawnedProcess): Promise<void> {
    const platform = this.platform;
    const gone = child.release();
    // A rejection is read by the last step, or it would go unhandled.
    gone.catch(() => {});
    const within = async (ms: number): Promise<boolean> => {
      let timer: Timer | undefined;
      const late = new Promise<false>((resolve) => {
        timer = platform.setTimer(() => resolve(false), ms);
      });
      try {
        return await Promise.race([gone.then(() => true as const), late]);
      } catch {
        return false;
      } finally {
        timer?.cancel();
      }
    };
    // In parallel with the first step, and bounded by it: the stop sequence
    // keeps its budget.
    const killed = this.killContainer();
    child.closeStdin();
    try {
      if (await within(STOP_STEP_MS)) return;
      child.kill('SIGTERM');
      if (await within(STOP_STEP_MS)) return;
      child.kill('SIGKILL');
      await gone;
    } finally {
      await killed;
    }
  }

  private async pumpStdout(child: SpawnedProcess): Promise<void> {
    const buffer = new ReadBuffer();
    const reader = child.stdout.getReader();
    this.stdout = reader;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || this.ended) return;
        try {
          buffer.append(Buffer.from(value));
        } catch (error) {
          // The buffer is full: the server cannot be followed any more, and
          // the end of this pump ends the transport.
          this.reportError(error);
          return;
        }
        for (;;) {
          // A line that is not a JSON-RPC message is skipped, not fatal: some
          // servers log on stdout.
          let message: JSONRPCMessage | null;
          try {
            message = buffer.readMessage();
          } catch (error) {
            this.reportError(error);
            continue;
          }
          if (message === null) break;
          if (
            isJSONRPCResultResponse(message) ||
            (isJSONRPCErrorResponse(message) && message.id !== undefined)
          ) {
            this.options.onResponse?.();
          }
          this.onmessage?.(message);
        }
      }
    } catch (error) {
      if (!this.ended) this.reportError(error);
    }
  }

  private reportError(error: unknown): void {
    this.onerror?.(error instanceof Error ? error : new Error(String(error)));
  }

  private async pumpStderr(child: SpawnedProcess): Promise<void> {
    const decoder = new TextDecoder();
    let pending = '';
    try {
      for await (const chunk of child.stderr) {
        pending += decoder.decode(chunk, { stream: true });
        const lines = pending.split('\n');
        pending = lines.pop() ?? '';
        for (const line of lines) this.options.onStderrLine?.(line);
      }
    } catch {
      // stderr is diagnostic only.
    }
    if (pending) this.options.onStderrLine?.(pending);
  }
}
