import type { OtelSettings } from '@umcp/contracts';

/** A collector that does not take what it is sent: what is aimed at, and why. */
export interface Outage {
  endpoint: string;
  cause: string;
}

export interface LostItems {
  lines: number;
  spans: number;
}

export type Signal = keyof LostItems;

/** What the queue of one signal tells of its sends. */
export interface SignalReport {
  /** Items that will never leave. */
  lost(count: number): void;
  passed(target: OtelSettings): void;
  failed(target: OtelSettings, cause: string): void;
  /** `settings.otel` is gone: nothing fails any more, and nothing is counted. */
  off(): void;
}

export interface OutageListeners {
  /** Once, when an outage begins. */
  onUnreachable: (outage: Outage) => void;
  /** Once, when it ends by a send that passes. */
  onReachable: (back: { endpoint: string; lost: LostItems }) => void;
}

export interface OutageTracker {
  of(signal: Signal): SignalReport;
  /** Set while the last send of a signal failed, with the latest cause. */
  current: () => Outage | undefined;
}

/** The address as the journal and the Problem may show it. */
function withoutCredentials(endpoint: string): string {
  const url = new URL(endpoint);
  if (url.username === '' && url.password === '') return endpoint;
  url.username = '';
  url.password = '';
  return url.href;
}

/** The lines and the spans go to one collector: their failures are one outage. */
export function createOutageTracker(listeners: OutageListeners): OutageTracker {
  const { onUnreachable, onReachable } = listeners;
  // The latest failure is the last one.
  const failures = new Map<Signal, { target: OtelSettings; cause: string }>();
  let lost: LostItems = { lines: 0, spans: 0 };

  const current = (): Outage | undefined => {
    const latest = [...failures.values()].at(-1);
    return (
      latest && {
        endpoint: withoutCredentials(latest.target.endpoint),
        cause: latest.cause,
      }
    );
  };

  return {
    current,
    of: (signal) => ({
      lost(count) {
        lost[signal] += count;
      },

      passed(target) {
        const wasOut = failures.size > 0;
        failures.delete(signal);
        // A failure at the collector that was replaced says nothing of this one,
        // and its signal may have nothing left to send.
        for (const [other, failure] of failures) {
          if (failure.target !== target) failures.delete(other);
        }
        if (!wasOut) lost[signal] = 0;
        if (!wasOut || failures.size > 0) return;
        const total = lost;
        lost = { lines: 0, spans: 0 };
        onReachable({
          endpoint: withoutCredentials(target.endpoint),
          lost: total,
        });
      },

      failed(target, cause) {
        const wasOut = failures.size > 0;
        failures.delete(signal);
        failures.set(signal, { target, cause });
        const outage = current();
        if (!wasOut && outage !== undefined) onUnreachable(outage);
      },

      off() {
        failures.delete(signal);
        lost[signal] = 0;
      },
    }),
  };
}
