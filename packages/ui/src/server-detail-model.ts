import type { Problem, ServerState, StateServer } from '@umcp/contracts';
import { CRASH_LIMIT } from './crash-text.ts';
import type { EditorState } from './editor-state.ts';
import { describeCause } from './runtime-error-text.ts';

/** A piece of the reason: plain text, or a technical name the header sets in mono. */
export type ReasonPart = string | { mono: string };

type ProbeOutcome = NonNullable<
  NonNullable<StateServer['last_crash']>['after_probe']
>['outcome'];

const PROBE_MET: Record<ProbeOutcome, string> = {
  silence: 'n’a pas répondu à ',
  exit: 's’est arrêté sur ',
};

/** A start that failed twice: the probe got no answer, then `initialize` failed. */
function probeFailure(outcome: ProbeOutcome, cause: string): ReasonPart[] {
  return [
    PROBE_MET[outcome],
    { mono: 'server/discover' },
    ', puis a échoué sur ',
    { mono: 'initialize' },
    ` : ${cause}`,
  ];
}

const PROBE_MESSAGE =
  /(did not answer|exited on) server\/discover, then failed on initialize: ([\s\S]*)$/;

/** The same, read back from a message of the Gateway, which may quote it after a lead. */
export function probeFailureIn(message: string): ReasonPart[] | undefined {
  const match = PROBE_MESSAGE.exec(message);
  if (match === null) return undefined;
  const [, met, cause = ''] = match;
  return probeFailure(met === 'exited on' ? 'exit' : 'silence', cause);
}

export const reasonText = (parts: readonly ReasonPart[]) =>
  parts.map((part) => (typeof part === 'string' ? part : part.mono)).join('');

function missingReason(missing: readonly string[]): ReasonPart[] {
  const lead =
    missing.length > 1 ? 'Secrets absents ou vides' : 'Secret absent ou vide';
  const names = missing.flatMap((name, index): ReasonPart[] =>
    index === 0 ? [{ mono: name }] : [', ', { mono: name }],
  );
  return [
    ...(names.length === 0 ? [lead] : [`${lead} : `, ...names]),
    '. Le serveur n’a jamais été lancé.',
  ];
}

const REASONS: Record<ServerState, (server: StateServer) => ReasonPart[]> = {
  failed: ({ crashes }) => [
    `${crashes ?? CRASH_LIMIT} crashs de suite : le Gateway ne le relance plus et les appels échouent tout de suite. Relancer le remet en route.`,
  ],
  crashed: ({ crashes }) => [
    `Arrêté sans qu’on le demande : le Gateway le relance après un délai (crash ${crashes ?? 1} sur ${CRASH_LIMIT}).`,
  ],
  config_missing: ({ missing }) => missingReason(missing ?? []),
  invalid: () => ['L’entrée est invalide : corrigez-la ci-dessous.'],
  disabled: () => ['Désactivé : il ne fournit aucun tool.'],
  sleeping: () => ['Endormi : il démarre au prochain appel.'],
  running: () => ['Actif.'],
  starting: () => ['Démarrage en cours.'],
  stopping: () => ['Arrêt en cours.'],
};

/** Why the server is in its state, in one sentence, for the header of its page. */
export function serverReason(
  server: StateServer,
  discoveryFailed: Problem | undefined,
): ReasonPart[] {
  const reason = REASONS[server.state](server);
  return discoveryFailed === undefined
    ? reason
    : [
        ...reason,
        ' La Découverte, qui lance le serveur pour lire ses tools, a échoué : aucun tool exposé.',
      ];
}

/**
 * What made a Discovery fail, as the Gateway wrote it. The reason already
 * says that it failed: only the cause is left to show.
 */
export function discoveryCause(problem: Problem): string | undefined {
  return /^Discovery failed, no tool exposed: ([\s\S]+)$/.exec(
    problem.message,
  )?.[1];
}

/**
 * The « Cause » line of the header: what the two attempts of a start met, in
 * `crashed` and `failed`, or else what made a Discovery fail.
 */
export function headerCause(
  { state, last_crash: crash }: StateServer,
  discoveryFailed: Problem | undefined,
): ReasonPart[] | undefined {
  const twice =
    state === 'crashed' || state === 'failed' ? crash?.after_probe : undefined;
  if (twice !== undefined) return probeFailure(twice.outcome, twice.cause);
  if (discoveryFailed === undefined) return undefined;
  const cause = discoveryCause(discoveryFailed);
  if (cause === undefined) return undefined;
  return probeFailureIn(cause) ?? [describeCause(cause)];
}

export type DetailSection = 'errors' | 'crash' | 'calls' | 'snapshot';

/** A crash that holds the server down is told in the header, not in the history. */
const CRASH_IN_HEADER: ReadonlySet<ServerState> = new Set([
  'crashed',
  'failed',
]);

/**
 * The sections of « Ce qui s'est passé » that hold something, in their order,
 * and the line that names the empty ones. A failed Discovery is never empty:
 * its reason is in the header.
 */
export function detailSections({
  server,
  discoveryFailed,
  errors,
}: {
  server: StateServer;
  discoveryFailed: boolean;
  errors: { count: number; loading: boolean; failed: boolean };
}): { shown: DetailSection[]; empty: string | undefined } {
  const shown: DetailSection[] = [];
  const empty: string[] = [];

  if (errors.count > 0 || errors.loading || errors.failed) shown.push('errors');
  if (server.last_crash === undefined) empty.push('aucun crash');
  else if (!CRASH_IN_HEADER.has(server.state)) shown.push('crash');
  if (server.calls.length > 0) shown.push('calls');
  if (!discoveryFailed && server.snapshot !== undefined) shown.push('snapshot');

  if (!shown.includes('errors')) empty.push('aucune erreur d’exécution');
  if (server.calls.length === 0) empty.push('aucun appel en cours');
  if (!discoveryFailed && server.snapshot === undefined) {
    empty.push('pas encore découvert');
  }

  const line = empty.join(' · ');
  return {
    shown,
    empty:
      line === ''
        ? undefined
        : `${line.charAt(0).toUpperCase()}${line.slice(1)}`,
  };
}

/** The states whose fix is in the entry: its form opens on its own. */
const OPENS_THE_ENTRY: ReadonlySet<ServerState> = new Set([
  'invalid',
  'config_missing',
]);

export const entryOpensOnLoad = (state: ServerState) =>
  OPENS_THE_ENTRY.has(state);

/**
 * Whether the entry is open once the state moves from `previous` to
 * `current`. It opens when the state enters one that needs the fix, and never
 * closes on its own, so a draft is never hidden.
 */
export const nextEntryOpen = (
  open: boolean,
  previous: ServerState,
  current: ServerState,
) => open || (previous !== current && OPENS_THE_ENTRY.has(current));

/** Keys sorted, so that the same entry written in another order compares equal. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => [key, canonical(item)]),
  );
}

const fingerprint = (state: EditorState) =>
  JSON.stringify(
    canonical({
      draft: state.draft,
      env: state.env.map(({ variable, value, secret, fill, reference }) => ({
        variable,
        value,
        secret,
        fill,
        reference,
      })),
    }),
  );

/** The editor no longer matches the entry it loaded: leaving would lose a draft. */
export const entryEdited = (loaded: EditorState, current: EditorState) =>
  current.jsonError !== undefined ||
  fingerprint(loaded) !== fingerprint(current);
