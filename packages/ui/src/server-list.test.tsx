import { afterEach, expect, test } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';
import type { Problem, ServerState, StateServer } from '@umcp/contracts';
import { INSTANT_CLOCK } from '../test/clock.ts';
import { ActionsProvider } from './action.tsx';
import { Badge } from './components/ui/badge.tsx';
import { fr } from './i18n/fr/index.ts';
import { STATE_VARIANTS } from './labels.ts';
import { ServerRow, StateLabel, serverRowId } from './server-list.tsx';

afterEach(cleanup);

const server: StateServer = {
  state: 'config_missing',
  memory_mib: undefined,
  tools: 0,
  in_flight: 0,
  crashes: 0,
} as unknown as StateServer;

const problem: Problem = {
  code: 'config_missing',
  severity: 'error',
  carrier: { kind: 'entry', name: 'mongo' },
  message: 'the Secret or variable MDB_API_KEY is absent or empty',
};

function renderRow(
  name: string,
  problems: readonly Problem[],
  state: ServerState = server.state,
  more: Partial<StateServer> = {},
) {
  render(
    <ActionsProvider clock={INSTANT_CLOCK}>
      <ul>
        <ServerRow
          name={name}
          server={{ ...server, state, ...more }}
          problems={problems}
          now={Date.now()}
          perform={async () => {}}
        />
      </ul>
    </ActionsProvider>,
  );
}

/** The Problem marker: its name is a hidden text, its detail the `title`. */
function problemMarker() {
  const marker = screen.getByText('1 problème').closest('[title]');
  if (marker === null) throw new Error('no Problem marker');
  return marker;
}

test('the Problem dot shows the French text of a code the banner translates', () => {
  renderRow('mongo', [problem]);
  const dot = problemMarker();
  expect(dot.getAttribute('title')).not.toBe(problem.message);
  expect(dot.getAttribute('title')).toContain('absent ou vide');
});

test('the Problem dot keeps the message as sent for a code without a French text', () => {
  renderRow('mongo', [{ ...problem, code: 'unknown_key', message: 'clé x' }]);
  expect(problemMarker().getAttribute('title')).toBe('clé x');
});

test('a server name is shown in full, with a title that carries the whole name', () => {
  const name = 'a'.repeat(32);
  renderRow(name, []);
  const link = screen.getByRole('link', { name });
  expect(link.getAttribute('title')).toBe(name);
});

test('the Problem marker is an icon, so it does not read as a status light', () => {
  renderRow('mongo', [problem]);
  const marker = problemMarker();
  expect(marker.classList.contains('led')).toBe(false);
  expect(marker.classList.contains('rounded-full')).toBe(false);
  expect(marker.querySelector('svg')).not.toBeNull();
});

test.each([
  ['failed', true],
  ['crashed', false],
  ['invalid', false],
] as const)('a %s server gets the attention frame: %p', (state, framed) => {
  renderRow('mongo', [], state);
  const row = document.getElementById(serverRowId('mongo'));
  expect(row?.hasAttribute('data-attention')).toBe(framed);
});

const lightOf = (element: Element) =>
  [...element.classList].filter((name) => name.startsWith('[--c:'));

test.each(Object.keys(fr.states.server) as ServerState[])(
  'a %s server has the same light in a list row and in a badge',
  (state) => {
    render(
      <>
        <StateLabel state={state} />
        <Badge variant={STATE_VARIANTS[state]}>badge</Badge>
      </>,
    );
    const label = screen.getByText(fr.states.server[state]);
    const badge = screen.getByText('badge');
    expect(lightOf(label)).toHaveLength(1);
    expect(lightOf(label)).toEqual(lightOf(badge));
    cleanup();
  },
);

test('a crashed row says why, whole on a narrow screen, in place of its last error', () => {
  const reason = 'le process s’est arrêté (code de sortie 1), il y a 2 min';
  renderRow('mongo', [], 'crashed', {
    last_error_at: new Date().toISOString(),
    last_crash: {
      at: new Date(Date.now() - 2 * 60_000).toISOString(),
      cause: 'exit',
      code: 1,
      signal: null,
      stderr_tail: [],
    },
  });
  const line = screen.getByText(reason);
  expect(line.getAttribute('title')).toBe(reason);
  expect(line.className).toContain('md:truncate');
  expect(screen.queryByText(/dernière erreur/)).toBeNull();
});

test('a running row keeps its last error', () => {
  renderRow('mongo', [], 'running', {
    last_error_at: new Date().toISOString(),
  });
  expect(screen.getByText(/dernière erreur/)).toBeDefined();
});
