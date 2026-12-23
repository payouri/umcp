import { afterEach, beforeEach, expect, test } from 'bun:test';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { TestGateway } from '../test/gateway.ts';
import { TOKEN } from '../test/gateway.ts';
import { browserLanguages } from '../test/language.ts';
import { openApp } from '../test/open-app.tsx';

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(async () => {
  cleanup();
  browserLanguages('fr-FR');
  await gateway?.close();
  gateway = undefined;
});

const openLogin = async () => {
  gateway = await openApp('/', {}, { loggedIn: false });
};

const typeToken = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

test.each(['en-US', 'de-DE'])(
  'a browser in %s gets the login page in English, and nothing is stored',
  async (tag) => {
    browserLanguages(tag);
    await openLogin();
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeDefined();
    expect(screen.getByLabelText('Token')).toBeDefined();
    expect(screen.getByText('Where do I find a token?')).toBeDefined();
    const english = screen.getByRole('button', { name: 'English' });
    expect(english.getAttribute('aria-pressed')).toBe('true');
    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe('Sign in · umcp');
    expect(localStorage.length).toBe(0);
  },
);

test('the help and the errors of the login page are in English too', async () => {
  browserLanguages('en-US');
  gateway = await openApp(
    '/',
    {},
    {
      loggedIn: false,
      answer: (request) =>
        new URL(request.url).pathname === '/api/whoami'
          ? new Response('', { status: 500 })
          : undefined,
    },
  );
  const page = screen.getByRole('main').textContent;
  expect(page).toContain(
    'After umcp install: the value of UMCP_TOKEN, stored by default under the env key of ~/.claude/settings.json.',
  );
  expect(page).toContain(
    'In a container: docker compose run --rm umcp token navigateur creates one and shows it once. If the Gateway is already running, then run docker compose restart.',
  );

  press('Sign in');
  expect(await screen.findByText('Paste a token.')).toBeDefined();
  typeToken('Token', TOKEN);
  press('Sign in');
  expect(
    await screen.findByText('The Gateway is not responding.'),
  ).toBeDefined();
});

test('changing the language keeps the Jeton typed and translates the error on screen', async () => {
  await openLogin();
  typeToken('Jeton', 'wrong');
  press('Se connecter');
  await screen.findByText('Jeton refusé par le Gateway.');

  press('English');

  expect(screen.getByText('The Gateway rejected this token.')).toBeDefined();
  expect(screen.getByLabelText<HTMLInputElement>('Token').value).toBe('wrong');
  expect(document.documentElement.lang).toBe('en');
  expect(localStorage.getItem('umcp.language')).toBe('en');
});

test('a revoked Jeton is told in the language chosen', async () => {
  localStorage.setItem('umcp.token', 'revoked');
  await openLogin();
  await screen.findByText('Le Gateway a refusé le Jeton. Collez-en un autre.');

  press('English');

  expect(
    screen.getByText('The Gateway rejected the token. Paste another one.'),
  ).toBeDefined();
});

test('the choice survives a logout, which forgets the Jeton and the seen errors', async () => {
  browserLanguages('en-US');
  await openLogin();
  press('Français');
  typeToken('Jeton', TOKEN);
  press('Se connecter');
  await screen.findByRole('heading', { name: 'Serveurs' });
  await waitFor(() => expect(localStorage.getItem('umcp.seen')).not.toBeNull());

  fireEvent.click(screen.getByRole('button', { name: /Se déconnecter/ }));
  await screen.findByLabelText('Jeton');

  expect(localStorage.getItem('umcp.token')).toBeNull();
  expect(localStorage.getItem('umcp.seen')).toBeNull();
  expect(localStorage.getItem('umcp.language')).toBe('fr');
  cleanup();
  await gateway?.close();
  await openLogin();
  expect(screen.getByLabelText('Jeton')).toBeDefined();
});

/** By keyboard from end to end: open, one arrow down, Enter. */
async function chooseEnglishInSettings() {
  fireEvent.keyDown(await screen.findByRole('combobox', { name: 'Langue' }), {
    key: 'Enter',
  });
  const current = await screen.findByRole('option', { name: 'Français' });
  await waitFor(() => expect(document.activeElement).toBe(current));
  fireEvent.keyDown(current, { key: 'ArrowDown' });
  const english = screen.getByRole('option', { name: 'English' });
  await waitFor(() => expect(document.activeElement).toBe(english));
  fireEvent.keyDown(english, { key: 'Enter' });
}

test('in the settings the language applies at once, without « Enregistrer »', async () => {
  gateway = await openApp('/settings', {});

  await chooseEnglishInSettings();

  expect(
    await screen.findByRole('region', { name: 'This browser' }),
  ).toBeDefined();
  expect(screen.getByRole('combobox', { name: 'Language' }).textContent).toBe(
    'English',
  );
  expect(document.documentElement.lang).toBe('en');
  expect(localStorage.getItem('umcp.language')).toBe('en');
});

test('the language can be chosen when the Gateway settings do not load', async () => {
  gateway = await openApp(
    '/settings',
    {},
    {
      answer: (request) =>
        new URL(request.url).pathname === '/api/settings'
          ? new Response('', { status: 500 })
          : undefined,
    },
  );
  await screen.findByText('Impossible de lire les réglages.');

  await chooseEnglishInSettings();

  expect(
    await screen.findByRole('region', { name: 'This browser' }),
  ).toBeDefined();
});

test('the language stays on screen while settings that failed are read again', async () => {
  let failing = true;
  gateway = await openApp(
    '/settings',
    {},
    {
      answer: (request) => {
        if (new URL(request.url).pathname !== '/api/settings') return undefined;
        return failing
          ? new Response('', { status: 500 })
          : new Promise<never>(() => {});
      },
    },
  );
  await screen.findByText('Impossible de lire les réglages.');
  const list = screen.getByRole('combobox', { name: 'Langue' });

  failing = false;
  window.dispatchEvent(new Event('visibilitychange'));
  await waitFor(() =>
    expect(screen.queryByText('Impossible de lire les réglages.')).toBeNull(),
  );

  expect(list.isConnected).toBe(true);
});
