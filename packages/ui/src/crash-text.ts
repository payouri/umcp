import type { StateServer } from '@umcp/contracts';
import { ago } from './format.ts';
import type { Texts } from './i18n/fr/index.ts';

/**
 * The crash in a row that puts a server in failure (spec section 9.7). The
 * UI does not import the gateway: this mirrors its `MAX_CONSECUTIVE_CRASHES`.
 */
export const CRASH_LIMIT = 5;

type Crash = NonNullable<StateServer['last_crash']>;

/** How the process ended: « signal SIGKILL » or « code de sortie 1 », when the Gateway knows. */
function crashEnding(t: Texts, { signal, code }: Crash): string | undefined {
  if (signal !== null) return t.runtime.signal(signal);
  if (code !== null) return t.runtime.exitCode(code);
  return undefined;
}

/** Why the process stopped, with how it ended: « le process s’est arrêté (code de sortie 1) ». */
export function crashCause(t: Texts, crash: Crash): string {
  const ending = crashEnding(t, crash);
  const cause = t.runtime.crashCause[crash.cause];
  return ending === undefined ? cause : `${cause} (${ending})`;
}

/**
 * Why a list row is Arrêt inattendu or En échec, on one line, read from `last_crash`
 * and not from the English `reason` of the Gateway. The other states have none.
 */
export function crashRowReason(
  t: Texts,
  { state, crashes, last_crash: crash }: StateServer,
  now: number,
): string | undefined {
  if (state === 'failed') {
    const count = crashes ?? CRASH_LIMIT;
    return crash === undefined
      ? t.runtime.failedRow(count)
      : t.runtime.failedRowLast(count, crashCause(t, crash));
  }
  if (state === 'crashed' && crash !== undefined) {
    return t.runtime.crashedRow(crashCause(t, crash), ago(t, crash.at, now));
  }
  return undefined;
}
