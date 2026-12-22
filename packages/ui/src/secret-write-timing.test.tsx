import { afterEach, beforeEach, expect, test } from 'bun:test';
import { configure } from '@testing-library/dom';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { Router } from 'wouter';
import { createFakeClock, type FakeClock } from '../test/clock.ts';
import { urlOf } from '../test/fetch-input.ts';
import { startGateway, type TestGateway, TOKEN } from '../test/gateway.ts';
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

async function openSecrets(clock: FakeClock, hold: boolean) {
  gateway = await startGateway({});
  localStorage.setItem('umcp.token', TOKEN);
  const gate = holding(
    gateway.fetch,
    (request) => hold && request.method === 'PUT',
  );
  render(
    <Router base="/ui">
      <App fetch={gate.fetch} clock={clock} />
    </Router>,
  );
  fireEvent.click(await screen.findByRole('link', { name: 'Secrets' }));
  await screen.findByText('Aucun Secret dans le Coffre.');
  return { gateway, gate };
}

/** How many status regions announce the write of this Secret. No toast does. */
const toasts = (name = 'slow/TOKEN') =>
  screen
    .queryAllByRole('status')
    .filter((region) => region.textContent === `Secret ${name} enregistré.`)
    .length;
const saveButton = () => screen.getByRole('button', { name: /Enregistrer/ });
function fillAndSave(name = 'slow/TOKEN') {
  fireEvent.change(screen.getByLabelText('Nom du Secret'), {
    target: { value: name },
  });
  fireEvent.change(screen.getByLabelText('Valeur'), {
    target: { value: 'hunter2' },
  });
  fireEvent.click(saveButton());
}

const puts = (started: TestGateway) =>
  started.requests.filter((request) => request.startsWith('PUT')).length;

test('a write blocks at once, shows after the delay, and publishes after the minimum', async () => {
  const clock = createFakeClock();
  const { gateway: started, gate } = await openSecrets(clock, true);

  fillAndSave();
  await waitFor(() => expect(puts(started)).toBe(1));
  expect(saveButton().getAttribute('aria-disabled')).toBe('true');
  expect(saveButton().hasAttribute('data-pending')).toBe(false);
  expect(spinners().length).toBe(0);

  fireEvent.click(saveButton());
  fireEvent.submit(screen.getByRole('form', { name: 'Nouveau Secret' }));
  expect(puts(started)).toBe(1);

  fireEvent.change(screen.getByLabelText('Nom du Secret'), {
    target: { value: 'other' },
  });
  expect(screen.getByLabelText<HTMLInputElement>('Nom du Secret').value).toBe(
    'slow/TOKEN',
  );

  act(() => clock.advance(clock.delay - 1));
  expect(spinners().length).toBe(0);
  act(() => clock.advance(1));
  expect(saveButton().hasAttribute('data-pending')).toBe(true);
  expect(spinners().length).toBe(1);

  act(() => clock.advance(10));
  gate.release();
  await waitFor(() =>
    expect(
      started.requests.filter((r) => r === 'GET /api/secrets').length,
    ).toBe(2),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(spinners().length).toBe(1);
  expect(toasts()).toBe(0);

  act(() => clock.advance(clock.minDuration - 11));
  expect(spinners().length).toBe(1);
  expect(toasts()).toBe(0);

  act(() => clock.advance(1));
  await waitFor(() => expect(toasts()).toBe(1));
  expect(spinners().length).toBe(0);
  expect(saveButton().hasAttribute('aria-disabled')).toBe(false);
  expect(saveButton().hasAttribute('data-pending')).toBe(false);
  expect(screen.getByLabelText<HTMLInputElement>('Nom du Secret').value).toBe(
    '',
  );
});

test('a fast write never shows the indicator', async () => {
  const clock = createFakeClock();
  const { gateway: started } = await openSecrets(clock, false);
  fillAndSave('quick/TOKEN');
  await waitFor(() => expect(toasts('quick/TOKEN')).toBe(1));
  expect(spinners().length).toBe(0);
  expect(puts(started)).toBe(1);
});

test('a refused write shows its error in the form until the next attempt', async () => {
  const clock = createFakeClock();
  gateway = await startGateway({});
  localStorage.setItem('umcp.token', TOKEN);
  const real = gateway.fetch;
  let failing = true;
  const flaky = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      failing && init?.method === 'PUT'
        ? Promise.resolve(new Response('{}', { status: 500 }))
        : real(input, init),
    { preconnect: () => {} },
  );
  render(
    <Router base="/ui">
      <App fetch={flaky} clock={clock} />
    </Router>,
  );
  fireEvent.click(await screen.findByRole('link', { name: 'Secrets' }));
  await screen.findByText('Aucun Secret dans le Coffre.');

  fillAndSave('retry/TOKEN');
  await screen.findByText("Impossible d'écrire retry/TOKEN.");
  expect(toasts('retry/TOKEN')).toBe(0);

  failing = false;
  fireEvent.click(saveButton());
  await waitFor(() => expect(toasts('retry/TOKEN')).toBe(1));
  expect(screen.queryAllByText(/Impossible d'écrire/).length).toBe(0);
});

test('a refused write error closes on request', async () => {
  const clock = createFakeClock();
  gateway = await startGateway({});
  localStorage.setItem('umcp.token', TOKEN);
  const real = gateway.fetch;
  const refusing = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      init?.method === 'PUT'
        ? Promise.resolve(new Response('{}', { status: 500 }))
        : real(input, init),
    { preconnect: () => {} },
  );
  render(
    <Router base="/ui">
      <App fetch={refusing} clock={clock} />
    </Router>,
  );
  fireEvent.click(await screen.findByRole('link', { name: 'Secrets' }));
  await screen.findByText('Aucun Secret dans le Coffre.');

  fillAndSave('close/TOKEN');
  await screen.findByText("Impossible d'écrire close/TOKEN.");
  fireEvent.click(
    screen.getByRole('button', {
      name: "Fermer l'erreur d'écriture de close/TOKEN",
    }),
  );
  expect(screen.queryAllByText(/Impossible d'écrire/).length).toBe(0);
});

test('the first load of the Secrets page is busy from the start, shows a spinner after the delay and no placeholder text', async () => {
  const clock = createFakeClock();
  gateway = await startGateway({});
  localStorage.setItem('umcp.token', TOKEN);
  const real = gateway.fetch;
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const slow = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const response = await real(input, init);
      if (urlOf(input).endsWith('/api/secrets')) await held;
      return response;
    },
    { preconnect: () => {} },
  );
  render(
    <Router base="/ui">
      <App fetch={slow} clock={clock} />
    </Router>,
  );
  fireEvent.click(await screen.findByRole('link', { name: 'Secrets' }));
  const section = await screen.findByRole('region', { name: 'Secrets' });
  expect(section.getAttribute('aria-busy')).toBe('true');
  expect(spinners().length).toBe(0);
  act(() => clock.advance(clock.delay));
  expect(spinners().length).toBe(1);
  expect(document.body.textContent).not.toContain('Chargement');

  act(() => clock.advance(clock.minDuration - clock.delay));
  release();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(section.getAttribute('aria-busy')).toBe('true');
  expect(spinners().length).toBe(1);
  act(() => clock.advance(clock.delay));
  expect(section.getAttribute('aria-busy')).toBe('false');
  expect(spinners().length).toBe(0);
  await screen.findByText('Aucun Secret dans le Coffre.');
});
