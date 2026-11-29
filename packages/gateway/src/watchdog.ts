import type { Platform } from '@umcp/platform';

export interface WatchdogBeat {
  stop(): void;
}

/**
 * Sends `WATCHDOG=1` every `WatchdogSec/2`, from a timer of the main loop: a
 * Gateway whose loop is blocked stops sending, and systemd restarts it (spec
 * section 14.2). Does nothing outside a unit that sets `WatchdogSec=`.
 */
export function startWatchdog(
  platform: Pick<Platform, 'setTimer' | 'watchdog'>,
  onFailure: (error: unknown) => void = () => {},
): WatchdogBeat | undefined {
  const { watchdog } = platform;
  if (watchdog.intervalMs === undefined) return undefined;
  const period = watchdog.intervalMs / 2;
  let failing = false;
  let timer: { cancel(): void } | undefined;
  const beat = () => {
    // Armed first: a slow `systemd-notify` must not stretch the period.
    timer = platform.setTimer(beat, period);
    // One line per streak of failed beats, not one per beat.
    watchdog.notify().then(
      () => {
        failing = false;
      },
      (error: unknown) => {
        if (failing) return;
        failing = true;
        onFailure(error);
      },
    );
  };
  beat();
  return {
    stop() {
      timer?.cancel();
    },
  };
}
