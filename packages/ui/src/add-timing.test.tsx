import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { Router } from 'wouter';
import { INSTANT_CLOCK } from '../test/clock.ts';
import { startGateway, type TestGateway, TOKEN } from '../test/gateway.ts';
import { holdingFetch } from '../test/hold.ts';
import { App } from './app.tsx';

type Fetch = typeof globalThis.fetch;

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('umcp.token', TOKEN);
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

/** Starts a Gateway and renders the add page on `wrap` of its fetch. */
async function openAdd(
  config: Record<string, unknown>,
  wrap: (inner: Fetch) => Fetch,
) {
  gateway = await startGateway(config);
  history.pushState({}, '', '/ui/add');
  render(
    <Router base="/ui">
      <App fetch={wrap(gateway.fetch)} clock={INSTANT_CLOCK} />
    </Router>,
  );
  return gateway;
}

async function paste(value: unknown) {
  fireEvent.change(await screen.findByLabelText('Bloc mcpServers'), {
    target: { value: JSON.stringify(value) },
  });
}

const importButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'Importer' });

test('Importer stays blocked until the entry to replace has been read', async () => {
  let gate = holding(globalThis.fetch, () => false);
  await openAdd({ echo: { command: 'old' } }, (inner) => {
    gate = holding(
      inner,
      (request) => request.method === 'GET' && request.url.endsWith('/echo'),
    );
    return gate.fetch;
  });
  await paste({ echo: { command: 'new' } });
  await screen.findByText(/existe déjà/);

  const replace = screen.getByLabelText<HTMLInputElement>(
    "Remplacer l'entrée existante",
  );
  const rename = screen.getByLabelText<HTMLInputElement>(
    "Renommer l'entrée collée",
  );
  const importing = importButton();
  fireEvent.click(replace);
  await waitFor(() =>
    expect(importing.getAttribute('aria-disabled')).toBe('true'),
  );
  expect(importing.disabled).toBe(false);
  await waitFor(() =>
    expect(
      within(importing).queryAllByRole('img', { name: 'En cours' }),
    ).toHaveLength(1),
  );
  for (const radio of [replace, rename]) {
    expect(radio.getAttribute('aria-disabled')).toBe('true');
    expect(radio.disabled).toBe(false);
  }
  const field = screen.getByLabelText<HTMLTextAreaElement>('Bloc mcpServers');
  expect(field.readOnly).toBe(false);
  expect(field.hasAttribute('aria-disabled')).toBe(false);
  expect(
    screen
      .getByLabelText<HTMLInputElement>('Commande')
      .hasAttribute('aria-disabled'),
  ).toBe(false);
  fireEvent.click(rename);
  expect(rename.checked).toBe(false);

  gate.release();
  await waitFor(() =>
    expect(importButton().hasAttribute('aria-disabled')).toBe(false),
  );
  expect(replace.checked).toBe(true);
  expect(replace.hasAttribute('aria-disabled')).toBe(false);
  fireEvent.click(importButton());
  await screen.findByText('Importée : echo');
});

test('the fields are locked while an import runs', async () => {
  let gate = holding(globalThis.fetch, () => false);
  await openAdd({}, (inner) => {
    gate = holding(
      inner,
      (request) =>
        request.method === 'PUT' && request.url.includes('/api/secrets/'),
    );
    return gate.fetch;
  });
  await paste({
    mcpServers: { heroku: { command: 'npx', env: { HEROKU_API_KEY: 'k' } } },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Importer' }));
  await waitFor(() =>
    expect(importButton().getAttribute('aria-disabled')).toBe('true'),
  );
  const paste_ = screen.getByLabelText<HTMLTextAreaElement>('Bloc mcpServers');
  expect(paste_.readOnly).toBe(true);
  expect(
    screen.getByLabelText<HTMLInputElement>('Valeur de HEROKU_API_KEY')
      .readOnly,
  ).toBe(true);

  gate.release();
  await screen.findByText('Importée : heroku');
});

test('a refused token during an import logs out', async () => {
  const refuse = (inner: Fetch): Fetch =>
    Object.assign(
      (input: Parameters<Fetch>[0], init?: RequestInit) =>
        init?.method === 'PUT' && String(input).includes('/api/secrets/')
          ? Promise.resolve(Response.json({ error: 'x' }, { status: 401 }))
          : inner(input, init),
      { preconnect: () => {} },
    );
  await openAdd({}, refuse);
  await paste({
    mcpServers: { heroku: { command: 'npx', env: { HEROKU_API_KEY: 'k' } } },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Importer' }));
  expect(
    await screen.findByText(
      'Le Gateway a refusé le Jeton. Collez-en un autre.',
    ),
  ).toBeDefined();
  expect(localStorage.getItem('umcp.token')).toBeNull();
});

test('the results of an import show together, once the action is over', async () => {
  let gate = holding(globalThis.fetch, () => false);
  await openAdd({}, (inner) => {
    gate = holding(
      inner,
      (request) =>
        request.method === 'PUT' && request.url.includes('/api/secrets/'),
    );
    return gate.fetch;
  });
  await paste({
    mcpServers: {
      first: { command: 'npx' },
      second: { command: 'npx', env: { SECOND_KEY: 'k' } },
    },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Importer' }));
  await waitFor(() =>
    expect(importButton().getAttribute('aria-disabled')).toBe('true'),
  );
  await waitFor(() =>
    expect(gateway?.requests).toContain('PUT /api/secrets/second%2FSECOND_KEY'),
  );
  expect(gateway?.requests).toContain('POST /api/servers');
  expect(screen.queryByText('Importée : first')).toBeNull();
  expect(screen.getByLabelText('Entrée first')).toBeDefined();

  gate.release();
  await screen.findByText('Importée : first');
  expect(screen.getByText('Importée : second')).toBeDefined();
});

test('a later read of the entry to replace clears the failed read', async () => {
  let failing = true;
  await openAdd({ echo: { command: 'old' } }, (inner) =>
    Object.assign(
      (input: Parameters<Fetch>[0], init?: RequestInit) =>
        failing &&
        (init?.method ?? 'GET') === 'GET' &&
        String(input).endsWith('/api/servers/echo')
          ? Promise.resolve(Response.json({ error: 'x' }, { status: 500 }))
          : inner(input, init),
      { preconnect: () => {} },
    ),
  );
  await paste({ echo: { command: 'new' } });
  await screen.findByText(/existe déjà/);
  const replace = screen.getByLabelText<HTMLInputElement>(
    "Remplacer l'entrée existante",
  );
  fireEvent.click(replace);
  await screen.findByText("Impossible de lire l'entrée à remplacer.");
  failing = false;
  fireEvent.click(replace);
  await waitFor(() => expect(replace.checked).toBe(true));
  expect(
    screen.queryByText("Impossible de lire l'entrée à remplacer."),
  ).toBeNull();
});

test('a paste made before the state arrives shows no entry until the collision can be told', async () => {
  let gate = holding(globalThis.fetch, () => false);
  await openAdd({ echo: { command: 'old' } }, (inner) => {
    gate = holding(
      inner,
      (request) =>
        request.method === 'GET' && request.url.endsWith('/api/state'),
    );
    return gate.fetch;
  });
  await paste({ echo: { command: 'new' } });
  const field = screen.getByLabelText('Bloc mcpServers');
  expect(field.closest('[aria-busy]')?.getAttribute('aria-busy')).toBe('true');
  expect(screen.queryByLabelText('Entrée echo')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Importer' })).toBeNull();

  gate.release();
  await screen.findByText(/existe déjà/);
  expect(field.closest('[aria-busy]')?.getAttribute('aria-busy')).toBe('false');
  expect(importButton()).toBeDefined();
});
