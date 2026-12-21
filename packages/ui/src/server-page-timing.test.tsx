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
import { openEntry } from '../test/entry.ts';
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

const servers = { a: { command: 'ping-server' } };
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

const holding = (inner: typeof fetch, matches: (request: Request) => boolean) =>
  holdingFetch(inner, matches);

/** Opens the page of server a directly, with the given fetch in front of the Gateway. */
async function openServerPage(
  clock: FakeClock,
  wrap: (inner: typeof fetch) => typeof fetch,
) {
  gateway = await startGateway(servers);
  localStorage.setItem('umcp.token', TOKEN);
  history.replaceState(null, '', '/ui/servers/a');
  render(
    <Router base="/ui">
      <App fetch={wrap(gateway.fetch)} clock={clock} />
    </Router>,
  );
  return gateway;
}

test('opened directly, the page is busy and never says the server does not exist while the state loads', async () => {
  const clock = createFakeClock();
  gateway = await startGateway(servers);
  localStorage.setItem('umcp.token', TOKEN);
  const gate = holding(gateway.fetch, (request) =>
    request.url.endsWith('/api/state'),
  );
  history.replaceState(null, '', '/ui/servers/a');
  render(
    <Router base="/ui">
      <App fetch={gate.fetch} clock={clock} />
    </Router>,
  );

  await settle();
  expect(document.body.textContent).not.toContain('Aucun serveur');
  expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect(spinners().length).toBe(0);
  act(() => clock.advance(clock.delay));
  expect(spinners().length).toBe(1);

  gate.release();
  await settle();
  act(() => clock.advance(clock.minDuration));
  await screen.findByRole('heading', { name: 'a', level: 2 });
  expect(document.body.textContent).not.toContain('Aucun serveur');
  expect(spinners().length).toBe(0);
});

test('the entry editor shows a delayed spinner on its first load, not the placeholder text', async () => {
  const clock = createFakeClock();
  gateway = await startGateway(servers);
  localStorage.setItem('umcp.token', TOKEN);
  const gate = holding(
    gateway.fetch,
    (request) =>
      request.url.endsWith('/api/servers/a') && request.method === 'GET',
  );
  history.replaceState(null, '', '/ui/servers/a');
  render(
    <Router base="/ui">
      <App fetch={gate.fetch} clock={clock} />
    </Router>,
  );

  await screen.findByRole('heading', { name: 'a', level: 2 });
  await openEntry();
  await settle();
  expect(document.body.textContent).not.toContain('Chargement');
  expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  act(() => clock.advance(clock.delay));
  expect(spinners().length).toBe(1);
  expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();

  gate.release();
  act(() => clock.advance(clock.minDuration));
  await screen.findByRole('button', { name: 'Enregistrer' });
  expect(spinners().length).toBe(0);
});

test('a failed read of the runtime errors shows an alert in the page, not an empty list', async () => {
  const clock = createFakeClock();
  const wrap = (inner: typeof fetch): typeof fetch =>
    Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const request = new Request(new URL(urlOf(input), 'http://x'), init);
        if (request.url.endsWith('/api/state')) {
          const response = await inner(input, init);
          const body = (await response.text()).replace(
            '"last_error_seq":0',
            '"last_error_seq":1',
          );
          return new Response(body, response);
        }
        if (request.url.endsWith('/api/servers/a/errors')) {
          return new Response('{}', { status: 500 });
        }
        return inner(input, init);
      },
      { preconnect: () => {} },
    );
  await openServerPage(clock, wrap);

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Impossible de lire les erreurs');
  expect(document.body.textContent).not.toContain('Aucune erreur');
});

test('a removal keeps the page and its spinner until the indicator is done, then leaves', async () => {
  const clock = createFakeClock();
  const gate = holding(
    (
      await startGateway(servers).then((g) => {
        gateway = g;
        return g;
      })
    ).fetch,
    (request) => request.method === 'DELETE',
  );
  localStorage.setItem('umcp.token', TOKEN);
  history.replaceState(null, '', '/ui/servers/a');
  render(
    <Router base="/ui">
      <App fetch={gate.fetch} clock={clock} />
    </Router>,
  );
  await openEntry();
  fireEvent.click(await screen.findByRole('button', { name: 'Retirer' }));
  const dialog = await screen.findByRole('alertdialog');
  const confirm = within(dialog).getByRole('button', {
    name: 'Confirmer le retrait',
  });
  await waitFor(() => expect(confirm.getAttribute('disabled')).toBeNull());
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(gateway?.requests).toContain('DELETE /api/servers/a'),
  );
  act(() => clock.advance(clock.delay));
  expect(spinners().length).toBeGreaterThan(0);

  gate.release();
  await settle();
  expect(screen.queryByRole('alertdialog')).not.toBeNull();
  expect(location.pathname).toBe('/ui/servers/a');
  act(() => clock.advance(clock.minDuration));
  await waitFor(() => expect(location.pathname).toBe('/ui/'));
});

test('while the Secrets load, a reference shows no badge, not a false Absent', async () => {
  const clock = createFakeClock();
  gateway = await startGateway({
    a: { command: 'ping-server', env: { KEY: `\${secret:a/KEY}` } },
  });
  localStorage.setItem('umcp.token', TOKEN);
  const gate = holding(
    gateway.fetch,
    (request) =>
      request.url.endsWith('/api/secrets') && request.method === 'GET',
  );
  history.replaceState(null, '', '/ui/servers/a');
  render(
    <Router base="/ui">
      <App fetch={gate.fetch} clock={clock} />
    </Router>,
  );

  await screen.findByRole('button', { name: 'Enregistrer' });
  await settle();
  expect(document.body.textContent).not.toContain('Absent');

  gate.release();
  act(() => clock.advance(clock.minDuration));
  await screen.findByText('Absent');
});
