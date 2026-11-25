import {
  type JSONRPCMessage,
  ReadBuffer,
  serializeMessage,
  type Transport,
} from '@modelcontextprotocol/client';
import type { Platform, SpawnedProcess, SpawnOptions } from '@umcp/platform';

const KILL_GRACE_MS = 3000;
/**
 * How long stdout may still deliver once the child has exited. Another process
 * of the group (the server behind `npm exec`) can hold it open for good.
 */
const STDOUT_DRAIN_MS = 500;

export interface StdioTransportOptions extends SpawnOptions {
  /** Each line the child writes on stderr. */
  onStderrLine?(line: string): void;
}

/**
 * MCP over the stdin and stdout of a process spawned through `Platform`.
 *
 * The end of the server is read from the process itself, never from a write
 * error: a write to a dead child is dropped, and `onclose` fires at the first
 * of the end of stdout and the exit of the child. After the exit, what stdout
 * still holds gets a short time to be delivered.
 */
export class PlatformStdioTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;

  private child?: SpawnedProcess;
  private stdout?: ReadableStreamDefaultReader<Uint8Array>;
  private ended = false;
  private closing = false;

  constructor(
    private readonly platform: Platform,
    private readonly options: StdioTransportOptions,
  ) {}

  get pid(): number | undefined {
    return this.child?.pid;
  }

  start(): Promise<void> {
    if (this.child !== undefined) {
      return Promise.reject(new Error('the transport is already started'));
    }
    const child = this.platform.spawn(this.options);
    this.child = child;

    const stdoutDone = this.pumpStdout(child);
    void this.pumpStderr(child);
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
    // Whoever still holds stdout is no longer heard.
    this.stdout?.cancel().catch(() => {});
    // Nor left running: the rest of the group goes with the server.
    void this.close();
    this.onclose?.();
  }

  async send(message: JSONRPCMessage): Promise<void> {
    if (this.child === undefined)
      throw new Error('the transport is not started');
    if (this.ended) throw new Error('the server process has exited');
    await this.child.write(serializeMessage(message));
  }

  async close(): Promise<void> {
    const child = this.child;
    if (child === undefined || this.closing) return;
    this.closing = true;
    child.kill('SIGTERM');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const forced = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, KILL_GRACE_MS);
    });
    await Promise.race([child.exited, forced]);
    clearTimeout(timer);
    await child.exited;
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
