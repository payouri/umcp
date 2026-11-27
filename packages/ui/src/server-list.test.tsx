import { afterEach, expect, test } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';
import type { Problem, StateServer } from '@umcp/contracts';
import { INSTANT_CLOCK } from '../test/clock.ts';
import { ActionsProvider } from './action.tsx';
import { ServerRow } from './server-list.tsx';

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

function renderRow(name: string, problems: readonly Problem[]) {
  render(
    <ActionsProvider clock={INSTANT_CLOCK}>
      <ul>
        <ServerRow
          name={name}
          server={server}
          problems={problems}
          perform={async () => {}}
        />
      </ul>
    </ActionsProvider>,
  );
}

test('the Problem dot shows the French text of a code the banner translates', () => {
  renderRow('mongo', [problem]);
  const dot = screen.getByRole('img', { name: '1 problème' });
  expect(dot.getAttribute('title')).not.toBe(problem.message);
  expect(dot.getAttribute('title')).toContain('absent ou vide');
});

test('the Problem dot keeps the message as sent for a code without a French text', () => {
  renderRow('mongo', [{ ...problem, code: 'unknown_key', message: 'clé x' }]);
  expect(
    screen.getByRole('img', { name: '1 problème' }).getAttribute('title'),
  ).toBe('clé x');
});

test('a server name is shown in full, with a title that carries the whole name', () => {
  const name = 'a'.repeat(32);
  renderRow(name, []);
  const link = screen.getByRole('link', { name });
  expect(link.getAttribute('title')).toBe(name);
});
