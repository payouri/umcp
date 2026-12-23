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
import { entryToggle } from '../test/entry.ts';
import { startGateway, type TestGateway, TOKEN } from '../test/gateway.ts';
import { App } from './app.tsx';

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

async function openPage(
  name: string,
  servers: Record<string, unknown>,
  config: Record<string, unknown> = {},
) {
  gateway = await startGateway(servers, undefined, { config });
  localStorage.setItem('umcp.token', TOKEN);
  history.replaceState(null, '', `/ui/servers/${name}`);
  render(
    <Router base="/ui">
      <App fetch={gateway.fetch} clock={INSTANT_CLOCK} />
    </Router>,
  );
  // The h1 already shows while the state loads: the header comes with the server.
  await screen.findByRole('region', { name });
}

const command = () => screen.getByLabelText<HTMLInputElement>('Commande');

async function unfold() {
  fireEvent.click(await waitFor(entryToggle));
  await screen.findByRole('button', { name: 'Enregistrer' });
}

const backLink = () => {
  const back = screen
    .getAllByRole('link', { name: /Serveurs/ })
    .find((link) => link.closest('nav') === null);
  if (back === undefined) throw new Error('no back link');
  return back;
};

test('the entry is folded at first, and folding it again keeps the draft', async () => {
  await openPage('a', { a: { command: 'ping-server' } });
  await waitFor(entryToggle);
  expect(entryToggle().getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retirer' })).toBeNull();

  await unfold();
  fireEvent.change(command(), { target: { value: 'mine' } });
  fireEvent.click(entryToggle());
  expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
  fireEvent.click(entryToggle());
  expect(command().value).toBe('mine');
  expect(screen.getByRole('button', { name: 'Retirer' })).toBeDefined();
});

test('an invalid entry opens on its own, with its reason in the header', async () => {
  await openPage('bad', {
    bad: { command: 'ping-server', callTimeout: 'soon' },
  });
  expect(
    await screen.findByText('L’entrée est invalide : corrigez-la ci-dessous.'),
  ).toBeDefined();
  await screen.findByRole('button', { name: 'Enregistrer' });
  expect(entryToggle().getAttribute('aria-expanded')).toBe('true');
});

test('the actions of the list row are in the header', async () => {
  await openPage('a', { a: { command: 'ping-server' } });
  const header = within(screen.getByRole('region', { name: 'a' }));
  expect(header.getByRole('switch', { name: 'Désactiver a' })).toBeDefined();
  expect(header.getByRole('button', { name: 'Relancer a' })).toBeDefined();
  expect(header.getByRole('button', { name: 'Arrêter a' })).toBeDefined();
  expect(
    header.getByText('Endormi : il démarre au prochain appel.'),
  ).toBeDefined();
});

test('the idle timeout hint reads the global setting', async () => {
  await openPage(
    'a',
    { a: { command: 'ping-server' } },
    { settings: { idleTimeout: '30m' } },
  );
  await unfold();
  expect(screen.getByText('Par défaut : 30m (réglage global)')).toBeDefined();
});

test('with nothing edited, the back link leaves at once', async () => {
  await openPage('a', { a: { command: 'ping-server' } });
  await unfold();
  fireEvent.click(backLink());
  await screen.findByRole('heading', { name: 'Serveurs' });
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('an edited entry asks before the back link leaves, and Annuler stays with the draft', async () => {
  await openPage('a', { a: { command: 'ping-server' } });
  await unfold();
  fireEvent.change(command(), { target: { value: 'mine' } });

  fireEvent.click(backLink());
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Quitter sans enregistrer ?')).toBeDefined();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(location.pathname).toBe('/ui/servers/a');
  expect(command().value).toBe('mine');
});

test('an edited entry asks before a link of the nav leaves, and goes once confirmed', async () => {
  await openPage('a', { a: { command: 'ping-server' } });
  await unfold();
  fireEvent.change(command(), { target: { value: 'mine' } });

  const nav = within(screen.getByRole('navigation', { name: 'Écrans' }));
  fireEvent.click(nav.getByRole('link', { name: 'Secrets' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Quitter la page' }),
  );
  await waitFor(() => expect(location.pathname).toBe('/ui/secrets'));
});

test('an edited entry asks before Forward leaves, and Annuler stays with the draft', async () => {
  await openPage('a', { a: { command: 'ping-server' } });
  const nav = within(screen.getByRole('navigation', { name: 'Écrans' }));
  fireEvent.click(nav.getByRole('link', { name: 'Secrets' }));
  await waitFor(() => expect(location.pathname).toBe('/ui/secrets'));
  history.back();
  await screen.findByRole('heading', { name: 'a', level: 1 });
  await unfold();
  fireEvent.change(command(), { target: { value: 'mine' } });

  history.forward();
  const dialog = await screen.findByRole('dialog');
  expect(location.pathname).toBe('/ui/servers/a');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(command().value).toBe('mine');
});

test('closing or reloading the tab prompts only while the entry is edited', async () => {
  await openPage('a', { a: { command: 'ping-server' } });
  await unfold();
  const unload = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(unload()).toBe(false);
  fireEvent.change(command(), { target: { value: 'mine' } });
  await waitFor(() => expect(unload()).toBe(true));
  fireEvent.change(command(), { target: { value: 'ping-server' } });
  await waitFor(() => expect(unload()).toBe(false));
});

test('opening another server from the Problems asks first, and its page starts afresh', async () => {
  await openPage('a', {
    a: { command: 'ping-server' },
    b: { command: 'ping-server', env: { API_KEY: 'plain-in-file' } },
  });
  await unfold();
  fireEvent.change(command(), { target: { value: 'mine' } });

  fireEvent.click(
    await screen.findByRole('button', { name: '1 avertissement' }),
  );
  fireEvent.click(screen.getByRole('button', { name: /^b / }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Quitter la page' }),
  );
  await screen.findByRole('heading', { name: 'b', level: 1 });
  expect(location.pathname).toBe('/ui/servers/b');
  expect(entryToggle().getAttribute('aria-expanded')).toBe('false');
});
