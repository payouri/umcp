import { afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import type { Client, Update } from '@umcp/contracts';
import { INSTANT_CLOCK } from '../test/clock.ts';
import { ActionsProvider } from './action.tsx';
import { UpdatesPanel } from './updates-panel.tsx';

afterEach(cleanup);

const digest = (letter: string) => `sha256:${letter.repeat(64)}`;

const renderPanel = (updates: Update[]) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ActionsProvider clock={INSTANT_CLOCK}>
        <UpdatesPanel client={{} as Client} updates={updates} />
      </ActionsProvider>
    </QueryClientProvider>,
  );

test('an image proposal sits in the panel with a short digest and its publication date', () => {
  renderPanel([
    {
      registry: 'npm',
      package: 'pkg',
      current: '3.2.2',
      latest: '3.3.0',
      entries: ['a'],
    },
    {
      registry: 'docker',
      package: 'mcp/grafana:latest',
      current: digest('a'),
      latest: digest('b'),
      publishedAt: '2026-11-01T10:00:00.000Z',
      entries: ['grafana'],
    },
  ]);
  expect(screen.getByText('mcp/grafana:latest')).toBeDefined();
  expect(
    screen.getByText('Suivie par grafana, publiée le 2026-11-01'),
  ).toBeDefined();
  expect(
    screen.getByRole('button', {
      name: 'Mettre à jour mcp/grafana:latest sha256:aaaaaaaaaaaa → sha256:bbbbbbbbbbbb',
    }),
  ).toBeDefined();
  expect(screen.getByText('Suivie par a')).toBeDefined();
});
