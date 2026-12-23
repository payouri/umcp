import type { Problem, ProblemCode, ServerState } from '@umcp/contracts';
import type { Texts } from './i18n/fr/index.ts';
import { carrierLabel, problemText } from './problem-text.ts';

/** The state of a server by its name, when the state lists it. */
export type StateOf = (name: string) => ServerState | undefined;

/** What tells two Problems apart from one reading to the next. */
export const problemKey = ({ code, carrier, message }: Problem) =>
  `${code}:${carrier.kind}:${carrier.name ?? ''}:${message}`;

/** The Problems of `current` that `previous` did not have. Nothing is new on the first reading. */
export function newProblems(
  previous: ReadonlySet<string> | undefined,
  current: readonly Problem[],
): Problem[] {
  if (previous === undefined) return [];
  return current.filter((problem) => !previous.has(problemKey(problem)));
}

/** The entry Problems that hold the server in its state (spec section 11.1). */
const HOLDS_THE_STATE: ReadonlySet<ProblemCode> = new Set([
  'entry_failed',
  'config_missing',
  'entry_invalid',
]);

/** The state of the server an entry Problem holds down, when the server is in the state. */
export function stateShown(
  { code, carrier }: Problem,
  stateOf: StateOf,
): ServerState | undefined {
  if (carrier.kind !== 'entry' || carrier.name === undefined) return undefined;
  if (!HOLDS_THE_STATE.has(code)) return undefined;
  return stateOf(carrier.name);
}

/** One message for the new Problems of a reading, for the live region. Empty when there is none. */
export function announcement(
  t: Texts,
  added: readonly Problem[],
  stateOf: StateOf,
): string {
  if (added.length === 0) return '';
  const lines = added.map((problem) => {
    const state = stateShown(problem, stateOf);
    const detail =
      state === undefined
        ? problemText(t, problem)
        : t.states.server[state].toLowerCase();
    return `${carrierLabel(t, problem)}, ${detail}`;
  });
  return t.problems.announcement(lines);
}
