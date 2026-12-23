import type { OtelSettings } from '@umcp/contracts';
import type { Platform, Timer } from '@umcp/platform';
import type { SecretLookup } from '../secrets/env.ts';
import { resolveHeaders } from './headers.ts';

/** What may wait for the collector, per signal: past it, the oldest is lost. */
export const QUEUE_MAX_LINES = 2048;
export const BATCH_MAX_LINES = 512;
export const SEND_DELAY_MS = 1000;
/** The pause after a send that failed, on top of the retries of the SDK. */
export const RETRY_DELAY_MS = 5000;
/**
 * How long a stop goes on sending. With the 10 s of the drain, the 4 s of the
 * stop sequence and the timeout of a last send, it stays under the
 * `TimeoutStopSec=20s` of the unit (spec section 14.2).
 */
export const STOP_FLUSH_MS = 2000;

export interface ExportSender<Item> {
  /** Rejects when the collector did not take the items. */
  send(
    items: readonly Item[],
    headers: Readonly<Record<string, string>>,
  ): Promise<void>;
  close(): Promise<void>;
}

export type OpenExportSender<Item> = (
  target: OtelSettings,
) => Promise<ExportSender<Item>>;

export interface ExportQueue<Item> {
  /** Takes one item. Never waits, never throws. */
  push: (item: Item) => void;
  /**
   * The `settings.otel` of the Config in service. Until the first call the
   * items are kept, so that those of the start leave too.
   */
  configure(target: OtelSettings | undefined): void;
  /** Sends what waits, for `STOP_FLUSH_MS` at most. */
  close(): Promise<void>;
}

export interface ExportQueueOptions<Item> {
  platform: Pick<Platform, 'setTimer'>;
  /** The SDK did not load, so nothing can leave. */
  onLoadFailure: (error: unknown) => void;
  open: OpenExportSender<Item>;
  /**
   * The Vault, read again for each batch: a replaced value leaves with the next
   * one. While a header cites a Secret that cannot be sent, nothing leaves.
   */
  secrets: SecretLookup;
}

/** A collector that answered with a refusal would refuse the same lines again. */
const isRefusal = (error: unknown) =>
  error instanceof Error && 'code' in error && typeof error.code === 'number';

export function createExportQueue<Item>(
  options: ExportQueueOptions<Item>,
): ExportQueue<Item> {
  const { platform, onLoadFailure, open, secrets } = options;
  let target: OtelSettings | undefined;
  let decided = false;
  let closed = false;
  let queue: Item[] = [];
  let sender: Promise<ExportSender<Item>> | undefined;
  let sending: Promise<boolean> | undefined;
  let timer: Timer | undefined;
  let failing = false;

  const trim = () => {
    if (queue.length > QUEUE_MAX_LINES) {
      queue.splice(0, queue.length - QUEUE_MAX_LINES);
    }
  };

  const closeSender = () => {
    const old = sender;
    sender = undefined;
    // A collector that is down has nothing to say about closing.
    void old?.then((open) => open.close()).catch(() => {});
  };

  const stopTimer = () => {
    timer?.cancel();
    timer = undefined;
  };

  const schedule = () => {
    if (closed || target === undefined || sending !== undefined) return;
    if (queue.length === 0) return;
    if (!failing && queue.length >= BATCH_MAX_LINES) {
      void pump();
      return;
    }
    timer ??= platform.setTimer(
      () => {
        timer = undefined;
        void pump();
      },
      failing ? RETRY_DELAY_MS : SEND_DELAY_MS,
    );
  };

  const sendBatch = async (to: OtelSettings): Promise<boolean> => {
    const resolved = resolveHeaders(to.headers, secrets);
    // The items wait in the queue, and the next try reads the Vault again.
    if (!resolved.ok) return false;
    const batch = queue.splice(0, BATCH_MAX_LINES);
    try {
      sender ??= open(to).catch((error: unknown) => {
        onLoadFailure(error);
        throw error;
      });
      await (await sender).send(batch, resolved.headers);
      return true;
    } catch (error) {
      // Back in front, unless the export was turned off meanwhile.
      if (target !== undefined && !isRefusal(error)) {
        queue = batch.concat(queue);
        trim();
      }
      return false;
    }
  };

  /** One send at a time: a slow collector fills the queue, nothing else. */
  const pump = (): Promise<boolean> => {
    if (sending !== undefined) return sending;
    if (target === undefined || queue.length === 0) {
      return Promise.resolve(true);
    }
    stopTimer();
    const to = target;
    sending = sendBatch(to).then((sent) => {
      sending = undefined;
      // A send to the collector that was replaced says nothing of the new one.
      failing = !sent && to === target;
      schedule();
      return sent;
    });
    return sending;
  };

  return {
    push(item) {
      if (closed || (decided && target === undefined)) return;
      queue.push(item);
      trim();
      schedule();
    },

    configure(next) {
      decided = true;
      // The whole setting: any change of it takes a new sender.
      if (next !== undefined && JSON.stringify(next) === JSON.stringify(target))
        return;
      target = next;
      failing = false;
      stopTimer();
      closeSender();
      if (next === undefined) queue = [];
      else schedule();
    },

    async close() {
      closed = true;
      stopTimer();
      if (target === undefined) return;
      let expired = false;
      let deadline: Timer | undefined;
      const late = new Promise<void>((resolve) => {
        deadline = platform.setTimer(() => {
          expired = true;
          resolve();
        }, STOP_FLUSH_MS);
      });
      const drain = async () => {
        await sending;
        while (!expired && queue.length > 0) {
          if (!(await pump())) break;
        }
      };
      await Promise.race([drain(), late]);
      deadline?.cancel();
      closeSender();
    },
  };
}
