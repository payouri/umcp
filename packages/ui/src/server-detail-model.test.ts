import { expect, test } from 'bun:test';
import type { Problem, ServerState, StateServer } from '@umcp/contracts';
import { bindFrench } from '../test/french.ts';
import { initialState, setField, setLine } from './editor-state.ts';
import {
  detailSections as detailSectionsIn,
  discoveryCause,
  entryEdited,
  entryOpensOnLoad,
  headerCause as headerCauseIn,
  nextEntryOpen,
  type ReasonPart,
  reasonText,
  serverReason as serverReasonIn,
} from './server-detail-model.ts';

const detailSections = bindFrench(detailSectionsIn);
const headerCause = bindFrench(headerCauseIn);
const reasonParts = bindFrench(serverReasonIn);

const serverReason = (...args: Parameters<typeof reasonParts>) =>
  reasonParts(...args)
    .map((part: ReasonPart) => (typeof part === 'string' ? part : part.mono))
    .join('');

const server = (state: ServerState, more: Partial<StateServer> = {}) =>
  ({
    state,
    last_error_seq: 0,
    calls: [],
    ...more,
  }) satisfies StateServer;

const crash = {
  at: '2026-12-21T10:00:00.000Z',
  cause: 'exit',
  code: 1,
  signal: null,
  stderr_tail: ['npm error ETARGET'],
} satisfies StateServer['last_crash'];

const discovery: Problem = {
  code: 'discovery_failed',
  severity: 'error',
  carrier: { kind: 'entry', name: 'a' },
  message: 'Discovery failed, no tool exposed: timeout',
};

test('each state reads as one sentence', () => {
  expect(serverReason(server('failed', { crashes: 5 }), undefined)).toBe(
    '5 crashs de suite : le Gateway ne le relance plus et les appels échouent tout de suite. Relancer le remet en route.',
  );
  expect(serverReason(server('crashed', { crashes: 2 }), undefined)).toBe(
    'Arrêté sans qu’on le demande : le Gateway le relance après un délai (crash 2 sur 5).',
  );
  expect(
    serverReason(
      server('config_missing', { missing: ['FS_API_KEY'] }),
      undefined,
    ),
  ).toBe(
    'Secret absent ou vide : FS_API_KEY. Le serveur n’a jamais été lancé.',
  );
  expect(
    serverReason(
      server('config_missing', { missing: ['FS_API_KEY', 'FS_URL'] }),
      undefined,
    ),
  ).toBe(
    'Secrets absents ou vides : FS_API_KEY, FS_URL. Le serveur n’a jamais été lancé.',
  );
  expect(serverReason(server('invalid'), undefined)).toBe(
    'L’entrée est invalide : corrigez-la ci-dessous.',
  );
  expect(serverReason(server('disabled'), undefined)).toBe(
    'Désactivé : il ne fournit aucun tool.',
  );
  expect(serverReason(server('sleeping'), undefined)).toBe(
    'Endormi : il démarre au prochain appel.',
  );
  expect(serverReason(server('running'), undefined)).toBe('Actif.');
  expect(serverReason(server('starting'), undefined)).toBe(
    'Démarrage en cours.',
  );
  expect(serverReason(server('stopping'), undefined)).toBe('Arrêt en cours.');
});

test('a failed Discovery is said in the reason', () => {
  expect(serverReason(server('running'), discovery)).toBe(
    'Actif. La Découverte, qui lance le serveur pour lire ses tools, a échoué : aucun tool exposé.',
  );
});

test('a failed server whose count is unknown reads the limit', () => {
  expect(serverReason(server('failed'), undefined)).toStartWith(
    '5 crashs de suite',
  );
});

const sections = (
  s: StateServer,
  more: Partial<Parameters<typeof detailSections>[0]> = {},
) =>
  detailSections({
    server: s,
    discoveryFailed: false,
    errors: { count: 0, loading: false, failed: false },
    ...more,
  });

test('every empty section goes on one line', () => {
  expect(sections(server('sleeping'))).toEqual({
    shown: [],
    empty:
      'Aucun crash · aucune erreur d’exécution · aucun appel en cours · pas encore découvert',
  });
});

test('the sections that hold something come in their order, the others on the line', () => {
  const s = server('running', {
    last_crash: crash,
    calls: [{ id: 1, tool: 'read', elapsed_ms: 10 }],
    snapshot: { at: crash.at, tools: [{ name: 'read' }] },
  });
  expect(
    sections(s, { errors: { count: 2, loading: false, failed: false } }),
  ).toEqual({
    shown: ['errors', 'crash', 'calls', 'snapshot'],
    empty: undefined,
  });
  expect(sections(server('running', { calls: s.calls }))).toEqual({
    shown: ['calls'],
    empty: 'Aucun crash · aucune erreur d’exécution · pas encore découvert',
  });
});

test('errors still loading, or that failed to load, are not empty', () => {
  expect(
    sections(server('running'), {
      errors: { count: 0, loading: true, failed: false },
    }).shown,
  ).toEqual(['errors']);
  expect(
    sections(server('running'), {
      errors: { count: 0, loading: false, failed: true },
    }).shown,
  ).toEqual(['errors']);
});

test('a crash that holds the server down is in the header, neither shown nor empty', () => {
  for (const state of ['crashed', 'failed'] as const) {
    const { shown, empty } = sections(server(state, { last_crash: crash }));
    expect(shown).not.toContain('crash');
    expect(empty).not.toContain('crash');
  }
});

test('a failed Discovery is never counted as empty', () => {
  const { shown, empty } = sections(server('running'), {
    discoveryFailed: true,
  });
  expect(shown).not.toContain('snapshot');
  expect(empty).toBe(
    'Aucun crash · aucune erreur d’exécution · aucun appel en cours',
  );
});

test('the entry opens on load when the fix is in it', () => {
  expect(entryOpensOnLoad('invalid')).toBe(true);
  expect(entryOpensOnLoad('config_missing')).toBe(true);
  expect(entryOpensOnLoad('failed')).toBe(false);
  expect(entryOpensOnLoad('running')).toBe(false);
});

test('the entry opens when the state moves to invalid or config_missing, and never closes', () => {
  expect(nextEntryOpen(false, 'running', 'invalid')).toBe(true);
  expect(nextEntryOpen(false, 'sleeping', 'config_missing')).toBe(true);
  expect(nextEntryOpen(true, 'invalid', 'running')).toBe(true);
  expect(nextEntryOpen(false, 'running', 'sleeping')).toBe(false);
});

test('an entry closed by hand stays closed while the state stays', () => {
  expect(nextEntryOpen(false, 'invalid', 'invalid')).toBe(false);
});

const loaded = () =>
  initialState({
    name: 'a',
    draft: { command: 'npx', args: ['-y', 'pkg'] },
    rows: [{ variable: 'API_KEY', value: 'v', secret: false, fill: false }],
    stored: true,
  });

test('the entry is edited once the editor differs from what was loaded', () => {
  const start = loaded();
  expect(entryEdited(start, start)).toBe(false);
  expect(entryEdited(start, setField(start, 'command', 'node'))).toBe(true);
  const line = start.env[0]?.id ?? 0;
  expect(entryEdited(start, setLine(start, line, { value: 'w' }))).toBe(true);
});

test('typing back the loaded value leaves the entry unedited', () => {
  const start = loaded();
  const back = setField(setField(start, 'command', 'node'), 'command', 'npx');
  expect(entryEdited(start, back)).toBe(false);
});

test('a JSON box that does not parse is an edit', () => {
  const start = loaded();
  expect(
    entryEdited(start, { ...start, mode: 'json', jsonError: 'Unexpected' }),
  ).toBe(true);
  expect(entryEdited(start, { ...start, mode: 'json' })).toBe(false);
});

test('the missing Secrets are set apart, to be written in mono', () => {
  expect(
    reasonParts(
      server('config_missing', { missing: ['FS_API_KEY', 'FS_URL'] }),
      undefined,
    ),
  ).toEqual([
    'Secrets absents ou vides : ',
    { mono: 'FS_API_KEY' },
    ', ',
    { mono: 'FS_URL' },
    '. Le serveur n’a jamais été lancé.',
  ]);
});

test('the cause of a failed Discovery is read from its Problem, without the lead the reason already says', () => {
  expect(discoveryCause(discovery)).toBe('timeout');
  expect(
    discoveryCause({ ...discovery, message: 'the server exposes no tool' }),
  ).toBeUndefined();
});

const failedTwice = (outcome: 'silence' | 'exit') => ({
  ...crash,
  cause: 'start' as const,
  after_probe: { outcome, cause: 'boom (exit code 1)' },
});

test('a start that failed twice says what the probe met, then why initialize failed', () => {
  for (const state of ['crashed', 'failed'] as const) {
    const cause = headerCause(
      server(state, { last_crash: failedTwice('silence') }),
      undefined,
    );
    expect(reasonText(cause ?? [])).toBe(
      'n’a pas répondu à server/discover, puis a échoué sur initialize : boom (exit code 1)',
    );
  }
  const exited = headerCause(
    server('crashed', { last_crash: failedTwice('exit') }),
    discovery,
  );
  expect(reasonText(exited ?? [])).toBe(
    's’est arrêté sur server/discover, puis a échoué sur initialize : boom (exit code 1)',
  );
});

test('the cause of another failed Discovery is shown as written', () => {
  expect(headerCause(server('sleeping'), discovery)).toEqual(['timeout']);
  expect(headerCause(server('sleeping'), undefined)).toBeUndefined();
});

test('a known installation cause of a failed Discovery reads in French', () => {
  const problem: Problem = {
    ...discovery,
    message:
      'Discovery failed, no tool exposed: npm install of pkg@1.0.0 failed (1)',
  };
  expect(headerCause(server('sleeping'), problem)).toEqual([
    'L’installation npm de pkg@1.0.0 a échoué (code 1).',
  ]);
});
