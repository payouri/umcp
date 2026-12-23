import type { StateServer } from '@umcp/contracts';
import { ago } from './format.ts';

/**
 * The crash in a row that puts a server in failure (spec section 9.7). The
 * UI does not import the gateway: this mirrors its `MAX_CONSECUTIVE_CRASHES`.
 */
export const CRASH_LIMIT = 5;

type Crash = NonNullable<StateServer['last_crash']>;

export const CRASH_CAUSES: Record<Crash['cause'], string> = {
  exit: 'le process s’est arrêté',
  hang: 'le serveur ne répondait plus aux pings',
  start: 'échec au démarrage',
};

/** How the process ended: « signal SIGKILL » or « code de sortie 1 », when the Gateway knows. */
export function crashEnding({ signal, code }: Crash): string | undefined {
  if (signal !== null) return `signal ${signal}`;
  if (code !== null) return `code de sortie ${code}`;
  return undefined;
}

/** Why the process stopped, with how it ended: « le process s’est arrêté (code de sortie 1) ». */
export function crashCause(crash: Crash): string {
  const ending = crashEnding(crash);
  return ending === undefined
    ? CRASH_CAUSES[crash.cause]
    : `${CRASH_CAUSES[crash.cause]} (${ending})`;
}

/**
 * Why a list row is Arrêt inattendu or En échec, on one line, read from `last_crash`
 * and not from the English `reason` of the Gateway. The other states have none.
 */
export function crashRowReason(
  { state, crashes, last_crash: crash }: StateServer,
  now: number,
): string | undefined {
  if (state === 'failed') {
    const count = `${crashes ?? CRASH_LIMIT} crashs de suite`;
    return crash === undefined
      ? count
      : `${count}, le dernier : ${crashCause(crash)}`;
  }
  if (state === 'crashed' && crash !== undefined) {
    return `${crashCause(crash)}, ${ago(crash.at, now)}`;
  }
  return undefined;
}
