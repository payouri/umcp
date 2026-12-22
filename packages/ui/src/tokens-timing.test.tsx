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
import { createFakeClock } from '../test/clock.ts';
import {
  startGateway,
  type TestGateway,
  TOKEN,
  TOKEN_NAME,
} from '../test/gateway.ts';
import { holdingFetch, spinners } from '../test/hold.ts';
import { chooseOption } from '../test/select.ts';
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
  holdingFetch(inner, matches, { latch: true });

const isTokens = (request: Request) =>
  new URL(request.url).pathname === '/api/tokens';

async function openTokens(
  fetchImpl: typeof fetch,
  clock = createFakeClock(),
  screenName = 'Jetons',
) {
  localStorage.setItem('umcp.token', TOKEN);
  render(
    <Router base="/ui">
      <App fetch={fetchImpl} clock={clock} />
    </Router>,
  );
  fireEvent.click(await screen.findByRole('link', { name: screenName }));
  return clock;
}

test('the first load of the Jetons list is busy from the start, shows a spinner after the delay and no placeholder text', async () => {
  gateway = await startGateway({});
  const gate = holding(gateway.fetch, (request) => isTokens(request));
  const clock = await openTokens(gate.fetch);

  const section = await screen.findByRole('region', { name: 'Jetons' });
  expect(section.getAttribute('aria-busy')).toBe('true');
  expect(spinners().length).toBe(0);
  act(() => clock.advance(clock.delay));
  expect(spinners().length).toBe(1);
  expect(document.body.textContent).not.toContain('Chargement');

  gate.release();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(section.getAttribute('aria-busy')).toBe('true');
  expect(spinners().length).toBe(1);
  act(() => clock.advance(clock.minDuration));
  expect(section.getAttribute('aria-busy')).toBe('false');
  expect(spinners().length).toBe(0);
  await screen.findByRole('heading', { name: TOKEN_NAME });
});

test('the first load of the settings page shows one spinner for the whole form', async () => {
  gateway = await startGateway({});
  const gate = holding(
    gateway.fetch,
    (request) =>
      request.method === 'GET' &&
      ['/api/settings'].includes(new URL(request.url).pathname),
  );
  const clock = await openTokens(gate.fetch, createFakeClock(), 'Réglages');
  await screen.findByRole('region', { name: 'Réglages' });

  expect(screen.queryByLabelText("Délai d'inactivité")).toBeNull();
  expect(screen.queryByLabelText('Niveau de journal')).toBeNull();
  expect(
    screen.queryByRole('checkbox', { name: 'Document OpenAPI' }),
  ).toBeNull();
  act(() => clock.advance(clock.delay));
  expect(spinners().length).toBe(1);

  gate.release();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(screen.queryByLabelText("Délai d'inactivité")).toBeNull();
  act(() => clock.advance(clock.minDuration));
  await screen.findByLabelText("Délai d'inactivité");
  expect(screen.getByDisplayValue('10m')).toBeDefined();
  expect(spinners().length).toBe(0);
});

test('the revocation dialog cannot be closed while its request runs', async () => {
  gateway = await startGateway({});
  const gate = holding(
    gateway.fetch,
    (request) =>
      request.method === 'DELETE' &&
      new URL(request.url).pathname === `/api/tokens/${TOKEN_NAME}`,
  );
  await openTokens(gate.fetch);
  await screen.findByRole('heading', { name: TOKEN_NAME });

  fireEvent.click(
    screen.getByRole('button', { name: `Révoquer ${TOKEN_NAME}` }),
  );
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Révoquer' }));
  await waitFor(() =>
    expect(
      within(dialog)
        .getByRole('button', { name: 'Annuler' })
        .getAttribute('aria-disabled'),
    ).toBe('true'),
  );

  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryAllByRole('dialog').length).toBe(1);

  gate.release();
  await waitFor(() => expect(screen.queryAllByRole('dialog').length).toBe(0));
});

test('copying the value of a new Jeton confirms with a toast', async () => {
  gateway = await startGateway({});
  let copied = '';
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        copied = text;
      },
    },
  });
  await openTokens(gateway.fetch);
  await screen.findByRole('heading', { name: TOKEN_NAME });
  fireEvent.change(screen.getByLabelText('Nom du Jeton'), {
    target: { value: 'agent-ci' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Créer un Jeton' }));
  const shown = await screen.findByTestId('created-token');

  fireEvent.click(
    screen.getByRole('button', { name: 'Copier le Jeton agent-ci' }),
  );
  await waitFor(() =>
    expect(
      [...document.querySelectorAll('[data-sonner-toast]')].some((toast) =>
        toast.textContent?.includes('Valeur du Jeton agent-ci copiée.'),
      ),
    ).toBe(true),
  );
  expect(copied).toBe(shown.textContent);
  if (original === undefined) Reflect.deleteProperty(navigator, 'clipboard');
  else Object.defineProperty(navigator, 'clipboard', original);
});

test('saving the settings blocks the whole form until it is done, and confirms with one toast', async () => {
  gateway = await startGateway({});
  const gate = holding(
    gateway.fetch,
    (request) =>
      request.method === 'PATCH' &&
      new URL(request.url).pathname === '/api/settings',
  );
  const clock = await openTokens(gate.fetch, createFakeClock(), 'Réglages');
  const box = await screen.findByRole('checkbox', { name: 'Document OpenAPI' });
  const input = await screen.findByLabelText("Délai d'inactivité");
  const level = await screen.findByLabelText('Niveau de journal');

  fireEvent.change(input, { target: { value: 'never' } });
  await chooseOption(level, 'warn');
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(box.getAttribute('aria-disabled')).toBe('true'));
  expect(input.getAttribute('aria-disabled')).toBe('true');
  expect(level.getAttribute('aria-disabled')).toBe('true');
  expect(input.hasAttribute('disabled')).toBe(false);
  act(() => clock.advance(clock.delay));
  // The indicator is the button's, not the list's.
  expect(document.querySelector('[data-slot="select-bar"]')).toBeNull();
  expect(box.hasAttribute('data-working')).toBe(false);

  gate.release();
  act(() => clock.advance(clock.minDuration));
  await screen.findByText('Réglages enregistrés.');
  await waitFor(() => expect(input.getAttribute('aria-disabled')).toBeNull());
  expect(box.getAttribute('aria-disabled')).toBeNull();
});

const spinnersIn = (element: Element) => spinners(element);

test('revoking the Jeton the UI uses shows the indicator in the dialog, not on the row behind it', async () => {
  gateway = await startGateway({});
  const gate = holding(
    gateway.fetch,
    (request) =>
      request.method === 'DELETE' &&
      new URL(request.url).pathname === `/api/tokens/${TOKEN_NAME}`,
  );
  const clock = await openTokens(gate.fetch);
  const row = (
    await screen.findByRole('heading', { name: TOKEN_NAME })
  ).closest('li');
  if (row === null) throw new Error('no row');

  fireEvent.click(
    screen.getByRole('button', { name: `Révoquer ${TOKEN_NAME}` }),
  );
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Révoquer' }));
  await waitFor(() =>
    expect(gateway?.requests).toContain(`DELETE /api/tokens/${TOKEN_NAME}`),
  );
  act(() => clock.advance(clock.delay));
  expect(spinnersIn(dialog).length).toBe(1);
  expect(spinnersIn(row).length).toBe(0);

  gate.release();
  act(() => clock.advance(clock.minDuration));
  await waitFor(() => expect(screen.queryAllByRole('dialog').length).toBe(0));
});
