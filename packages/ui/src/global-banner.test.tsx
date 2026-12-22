import { afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { Problem, State, StateServer } from '@umcp/contracts';
import { GlobalBanner, NoProblems } from './global-banner.tsx';
import { STATE_KEY } from './state-query.ts';

afterEach(cleanup);

const failed: Problem = {
  code: 'entry_failed',
  severity: 'error',
  carrier: { kind: 'entry', name: 'mongo' },
  message: '5 consecutive crashes',
};

const warning = (name: string): Problem => ({
  code: 'secret_too_short',
  severity: 'warning',
  carrier: { kind: 'secret', name },
  message: 'the Secret is short',
});

const stateWith = (problems: readonly Problem[]) =>
  ({
    problems,
    servers: {
      mongo: { state: 'failed', last_error_seq: 0, calls: [] },
    } satisfies Record<string, StateServer>,
  }) as unknown as State;

let queryClient = new QueryClient();
afterEach(() => {
  queryClient = new QueryClient();
});

const banner = (data: State | undefined, unreachable = false) => (
  <QueryClientProvider client={queryClient}>
    <GlobalBanner state={{ data }} unseen={[]} unreachable={unreachable} />
  </QueryClientProvider>
);

const announced = () => screen.getByRole('status').textContent;

test('the errors are listed, and an entry Problem shows the state of its server', () => {
  render(banner(stateWith([failed, warning('a/KEY')])));
  const errors = document.getElementById('problems-errors');
  expect(errors?.textContent).toContain('mongo');
  expect(errors?.textContent).toContain('En échec');
  expect(document.getElementById('problems-warnings')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '1 avertissement' }));
  expect(document.getElementById('problems-warnings')?.textContent).toContain(
    'Secret a/KEY',
  );
});

test('with only warnings, the banner is their folded count, as a warning', () => {
  const tenWarnings = Array.from({ length: 10 }, (_, index) =>
    warning(`s/${index}`),
  );
  render(banner(stateWith(tenWarnings)));
  const toggle = screen.getByRole('button', { name: '10 avertissements' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(document.getElementById('problems-errors')).toBeNull();
  expect(document.querySelector('[data-slot="alert"]')?.className).toContain(
    '--warning',
  );
});

test('without a Problem, the banner leaves the content', () => {
  render(banner(stateWith([])));
  expect(document.querySelector('[data-slot="alert"]')).toBeNull();
});

/** A reading of `/api/state`, as the poll writes it in the query cache. */
const read = (data: State) =>
  act(() => {
    queryClient.setQueryData(STATE_KEY, data);
  });

test('a new Problem is said once, neither on the first reading nor when it goes', () => {
  render(banner(undefined));
  read(stateWith([warning('a/KEY')]));
  expect(announced()).toBe('');

  read(stateWith([warning('a/KEY'), failed]));
  expect(announced()).toBe('Nouveau problème : mongo, en échec');

  read(stateWith([warning('a/KEY')]));
  expect(announced()).toBe('');
});

test('a screen change keeps the previous reading: a Problem that comes with the next screen is said', () => {
  const { unmount } = render(banner(undefined));
  read(stateWith([warning('a/KEY')]));
  unmount();

  render(banner(undefined));
  read(stateWith([warning('a/KEY'), failed]));
  expect(announced()).toBe('Nouveau problème : mongo, en échec');
});

test('a reading already in the cache is the baseline, not news', () => {
  queryClient.setQueryData(STATE_KEY, stateWith([warning('a/KEY')]));
  render(banner(undefined));
  read(stateWith([warning('a/KEY')]));
  expect(announced()).toBe('');
});

test('the live region stays while the Gateway is unreachable', () => {
  const { rerender } = render(banner(stateWith([])));
  rerender(banner(stateWith([]), true));
  expect(screen.getByRole('alert').textContent).toContain(
    'Gateway injoignable',
  );
  expect(screen.getByRole('status')).toBeDefined();
});

test('« Aucun problème » shows once the state is read, without a Problem', () => {
  render(<NoProblems state={{ data: stateWith([]) }} unreachable={false} />);
  expect(screen.getByText('Aucun problème')).toBeDefined();
});

test('nothing says « Aucun problème » before the first read, when unreachable, or with a Problem', () => {
  render(
    <>
      <NoProblems state={{ data: undefined }} unreachable={false} />
      <NoProblems state={{ data: stateWith([]) }} unreachable />
      <NoProblems state={{ data: stateWith([failed]) }} unreachable={false} />
    </>,
  );
  expect(screen.queryByText('Aucun problème')).toBeNull();
});
