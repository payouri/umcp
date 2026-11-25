import {
  type JSONRPCMessage,
  ReadBuffer,
  serializeMessage,
  type Transport,
} from '@modelcontextprotocol/client';
import type { Platform, SpawnedProcess, SpawnOptions } from '@umcp/platform';

const KILL_GRACE_MS = 3000;

export interface StdioTransportOptions extends SpawnOptions {
  /** Each line the child writes on stderr. */
  onStderrLine?(line: string): void;
}

/**
 * MCP over the stdin and stdout of a process spawned through `Platform`.
 *
 * The end of the server is read from the process itself (`exited`), never from
 * a write error: a write to a dead child is dropped, and `onclose` fires once
 * the child has exited and its stdout has been fully delivered.
 */
export class PlatformStdioTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;

  private child?: SpawnedProcess;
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
    void Promise.all([child.exited, stdoutDone]).then(() => {
      this.ended = true;
      this.onclose?.();
    });
    return Promise.resolve();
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
    try {
      for await (const chunk of child.stdout) {
        buffer.append(Buffer.from(chunk));
        for (;;) {
          const message = buffer.readMessage();
          if (message === null) break;
          this.onmessage?.(message);
        }
      }
    } catch (error) {
      this.onerror?.(error instanceof Error ? error : new Error(String(error)));
    }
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
