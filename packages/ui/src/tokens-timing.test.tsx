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
import { createClient, createTokenRoute } from '@umcp/contracts';
import { Router } from 'wouter';
import { createFakeClock } from '../test/clock.ts';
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
  holdingFetch(inner, matches, { latch: true });

const isTokens = (request: Request) =>
  new URL(request.url).pathname === '/api/tokens';

async function openTokens(fetchImpl: typeof fetch, clock = createFakeClock()) {
  localStorage.setItem('umcp.token', TOKEN);
  render(
    <Router base="/ui">
      <App fetch={fetchImpl} clock={clock} />
    </Router>,
  );
  fireEvent.click(await screen.findByRole('link', { name: 'Jetons' }));
  return clock;
}

const tokenRow = (name: string) => {
  const row = screen
    .getByRole('heading', { name })
    .closest('li') as HTMLElement | null;
  if (row === null) throw new Error(`no row for ${name}`);
  return within(row);
};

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

test('the first load of the page shows one spinner for the Jetons and the global settings', async () => {
  gateway = await startGateway({});
  const gate = holding(
    gateway.fetch,
    (request) =>
      request.method === 'GET' &&
      ['/api/tokens', '/api/settings'].includes(new URL(request.url).pathname),
  );
  const clock = await openTokens(gate.fetch);
  await screen.findByRole('region', { name: 'Jetons' });

  act(() => clock.advance(clock.delay));
  expect(spinners().length).toBe(1);

  gate.release();
  await new Promise((resolve) => setTimeout(resolve, 50));
  act(() => clock.advance(clock.minDuration));
  await screen.findByRole('heading', { name: TOKEN_NAME });
  await screen.findByLabelText("Délai d'inactivité");
  expect(spinners().length).toBe(0);
});

test('revoking one Jeton blocks its own row only', async () => {
  gateway = await startGateway({});
  await createClient({ token: TOKEN, fetch: gateway.fetch }).call(
    createTokenRoute,
    { body: { name: 'agent-ci' } },
  );
  const gate = holding(
    gateway.fetch,
    (request) =>
      request.method === 'DELETE' &&
      new URL(request.url).pathname === '/api/tokens/agent-ci',
  );
  await openTokens(gate.fetch);
  await screen.findByRole('heading', { name: 'agent-ci' });

  fireEvent.click(
    tokenRow('agent-ci').getByRole('button', { name: 'Révoquer agent-ci' }),
  );
  await waitFor(() =>
    expect(
      tokenRow('agent-ci')
        .getByRole('button', { name: 'Révoquer agent-ci' })
        .getAttribute('aria-disabled'),
    ).toBe('true'),
  );
  expect(
    tokenRow(TOKEN_NAME)
      .getByRole('button', { name: `Révoquer ${TOKEN_NAME}` })
      .hasAttribute('aria-disabled'),
  ).toBe(false);

  gate.release();
  await waitFor(() =>
    expect(screen.queryAllByRole('heading', { name: 'agent-ci' }).length).toBe(
      0,
    ),
  );
});

test('the confirmation of the Jeton the UI uses cannot be closed while its request runs', async () => {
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
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Révoquer quand même' }),
  );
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

test('the global settings show no value before the Gateway answers, and the spinner only after the delay', async () => {
  gateway = await startGateway({});
  const gate = holding(
    gateway.fetch,
    (request) =>
      request.method === 'GET' &&
      new URL(request.url).pathname === '/api/settings',
  );
  const clock = await openTokens(gate.fetch);
  await screen.findByRole('region', { name: 'Jetons' });

  expect(screen.queryByLabelText("Délai d'inactivité")).toBeNull();
  expect(screen.queryByLabelText('Niveau de journal')).toBeNull();
  expect(screen.queryByRole('switch', { name: 'Document OpenAPI' })).toBeNull();
  act(() => clock.advance(clock.delay));
  expect(spinners().length).toBeGreaterThan(0);

  gate.release();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(screen.queryByLabelText("Délai d'inactivité")).toBeNull();
  act(() => clock.advance(clock.minDuration));
  await screen.findByLabelText("Délai d'inactivité");
  expect(screen.getByDisplayValue('10m')).toBeDefined();
});

test('a write to one global setting blocks the three of them until it is done, and the delay and the log level confirm with a toast', async () => {
  gateway = await startGateway({});
  const gate = holding(
    gateway.fetch,
    (request) =>
      request.method === 'PATCH' &&
      new URL(request.url).pathname === '/api/settings',
  );
  await openTokens(gate.fetch);
  const toggle = await screen.findByRole('switch', {
    name: 'Document OpenAPI',
  });
  const input = await screen.findByLabelText("Délai d'inactivité");
  const level = await screen.findByLabelText('Niveau de journal');

  fireEvent.change(input, { target: { value: 'never' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() =>
    expect(toggle.getAttribute('aria-disabled')).toBe('true'),
  );
  expect(input.getAttribute('aria-disabled')).toBe('true');
  expect(level.getAttribute('aria-disabled')).toBe('true');
  expect(input.hasAttribute('disabled')).toBe(false);
  expect(level.hasAttribute('disabled')).toBe(false);

  gate.release();
  await screen.findByText("Délai d'inactivité enregistré.");
  await waitFor(() => expect(input.getAttribute('aria-disabled')).toBeNull());
  expect(toggle.getAttribute('aria-disabled')).toBeNull();

  fireEvent.change(level, { target: { value: 'debug' } });
  await screen.findByText('Niveau de journal enregistré.');
});

const spinnersIn = (element: Element) =>
  element.querySelectorAll('[role="img"][aria-label="En cours"]');

test('changing the log level shows the indicator on the list alone, not on the OpenAPI switch nor on Enregistrer', async () => {
  gateway = await startGateway({});
  const gate = holding(
    gateway.fetch,
    (request) =>
      request.method === 'PATCH' &&
      new URL(request.url).pathname === '/api/settings',
  );
  const clock = await openTokens(gate.fetch);
  const toggle = await screen.findByRole('switch', {
    name: 'Document OpenAPI',
  });
  const level = await screen.findByLabelText('Niveau de journal');

  fireEvent.change(level, { target: { value: 'warn' } });
  await waitFor(() =>
    expect(gateway?.requests).toContain('PATCH /api/settings'),
  );
  act(() => clock.advance(clock.delay));
  expect(document.querySelector('[data-slot="select-bar"]')).not.toBeNull();
  expect(toggle.hasAttribute('data-working')).toBe(false);
  expect(spinners().length).toBe(0);

  gate.release();
  act(() => clock.advance(clock.minDuration));
  await screen.findByText('Niveau de journal enregistré.');
});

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
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Révoquer quand même' }),
  );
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
