import { afterEach, beforeEach, expect, test } from 'bun:test';
import { configure } from '@testing-library/dom';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { Router } from 'wouter';
import { createFakeClock, type FakeClock } from '../test/clock.ts';
import {
  startGateway,
  type TestGateway,
  TOKEN,
  TOKEN_NAME,
} from '../test/gateway.ts';
import { holdingFetch, spinners } from '../test/hold.ts';
import { App } from './app.tsx';

configure({ asyncUtilTimeout: 5000 });

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/ui/');
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(async () => {
  cleanup();
  history.replaceState(null, '', '/ui/');
  await gateway?.close();
  gateway = undefined;
});

const holding = (inner: typeof fetch, matches: (request: Request) => boolean) =>
  holdingFetch(inner, matches);

const isWhoami = (request: Request) => request.url.endsWith('/api/whoami');

async function openLogin(clock: FakeClock, hold: (r: Request) => boolean) {
  gateway = await startGateway({ a: { command: 'ping-server' } });
  const gate = holding(gateway.fetch, hold);
  render(
    <Router base="/ui">
      <App fetch={gate.fetch} clock={clock} />
    </Router>,
  );
  await screen.findByLabelText('Jeton');
  return gate;
}

test('connecting shows the spinner in the button, not the old Vérification label', async () => {
  const clock = createFakeClock();
  const gate = await openLogin(clock, isWhoami);
  fireEvent.change(screen.getByLabelText('Jeton'), {
    target: { value: TOKEN },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
  expect(document.body.textContent).not.toContain('Vérification');
  expect(spinners().length).toBe(0);
  act(() => clock.advance(clock.delay));
  expect(spinners().length).toBe(1);
  expect(document.body.textContent).not.toContain('Vérification');
  await new Promise((resolve) => setTimeout(resolve, 50));
  gate.release();
  await new Promise((resolve) => setTimeout(resolve, 50));
  act(() => clock.advance(clock.minDuration));
  await screen.findByRole('heading', { name: 'Serveurs' });
  expect(localStorage.getItem('umcp.token')).toBe(TOKEN);
});

test('a double submit sends one whoami request', async () => {
  const clock = createFakeClock();
  const gate = await openLogin(clock, isWhoami);
  const field = screen.getByLabelText('Jeton');
  fireEvent.change(field, { target: { value: TOKEN } });
  const form = field.closest('form') as HTMLFormElement;
  fireEvent.submit(form);
  fireEvent.submit(form);
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  const sent = () =>
    gateway?.requests.filter((r) => r.endsWith('/api/whoami')).length;
  expect(sent()).toBe(1);
  gate.release();
  await screen.findByRole('heading', { name: 'Serveurs' });
});

test('a refused Jeton stays on the login page with its message, and the button is free again', async () => {
  const clock = createFakeClock();
  await openLogin(clock, () => false);
  fireEvent.change(screen.getByLabelText('Jeton'), {
    target: { value: 'nope' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Jeton refusé par le Gateway.',
  );
  expect(localStorage.length).toBe(0);
  expect(document.body.textContent).not.toContain('Vérification');
  await waitFor(() =>
    expect(
      screen
        .getByRole('button', { name: 'Se connecter' })
        .getAttribute('aria-disabled'),
    ).toBeNull(),
  );
});

test('the shell shows no empty identity slot while whoami loads, only a delayed spinner', async () => {
  const clock = createFakeClock();
  gateway = await startGateway({ a: { command: 'ping-server' } });
  localStorage.setItem('umcp.token', TOKEN);
  const gate = holding(gateway.fetch, isWhoami);
  render(
    <Router base="/ui">
      <App fetch={gate.fetch} clock={clock} />
    </Router>,
  );
  const header = await screen.findByRole('banner');
  const slot = () => header.querySelector('[aria-busy]');
  expect(slot()?.getAttribute('aria-busy')).toBe('true');
  expect(spinners().length).toBe(0);
  act(() => clock.advance(clock.delay));
  expect(
    within(header).queryAllByRole('img', { name: 'En cours' }).length,
  ).toBe(1);
  expect(document.body.textContent).not.toContain('Jeton umcp');

  gate.release();
  await new Promise((resolve) => setTimeout(resolve, 50));
  act(() => clock.advance(clock.minDuration));
  await screen.findByText(`Jeton ${TOKEN_NAME}`);
  expect(slot()?.getAttribute('aria-busy')).toBe('false');
});
