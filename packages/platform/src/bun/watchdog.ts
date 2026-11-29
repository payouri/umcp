import type { Watchdog } from '../platform.ts';
import { run } from './run.ts';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Bun cannot write a datagram on a Unix socket, so the beat goes through
 * `systemd-notify`, a child of the Gateway. The unit says `NotifyAccess=all`,
 * since the sender is not the main process. The child is only started from a
 * timer of the event loop: a blocked loop starts none, and systemd restarts.
 */
export function createWatchdog(env: Env): Watchdog {
  const socket = env.NOTIFY_SOCKET;
  const usec = Number(env.WATCHDOG_USEC);
  // `$WATCHDOG_PID` names the process the watchdog is meant for: a Gateway
  // that inherited the variables of another process must not answer for it.
  const pid = env.WATCHDOG_PID;
  const forUs = pid === undefined || pid === '' || pid === String(process.pid);
  const intervalMs =
    socket && forUs && Number.isFinite(usec) && usec > 0
      ? usec / 1000
      : undefined;
  return {
    intervalMs,
    async notify() {
      if (socket === undefined || intervalMs === undefined) return;
      const result = await run({
        command: 'systemd-notify',
        args: ['WATCHDOG=1'],
        env: { PATH: env.PATH ?? '/usr/bin:/bin', NOTIFY_SOCKET: socket },
      });
      if (result.code !== 0) {
        throw new Error(
          `systemd-notify failed (code ${result.code}): ${result.output.trim()}`,
        );
      }
    },
  };
}
