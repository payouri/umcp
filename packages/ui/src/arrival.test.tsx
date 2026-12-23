import { afterEach, beforeEach, expect, test } from 'bun:test';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { chromePopstate } from '../test/chrome-popstate.ts';
import { type TestGateway, TOKEN } from '../test/gateway.ts';
import { openApp } from '../test/open-app.tsx';

let gateway: TestGateway | undefined;
let restorePopstate: (() => void) | undefined;
beforeEach(() => {
  restorePopstate = chromePopstate();
  localStorage.clear();
  sessionStorage.clear();
  window.scrollTo(0, 0);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(async () => {
  cleanup();
  restorePopstate?.();
  history.replaceState(null, '', '/ui/');
  await gateway?.close();
  gateway = undefined;
});

const servers = {
  echo: { command: 'ping-server' },
  other: { command: 'ping-server' },
};
const config = { profiles: { work: ['echo'] } };

const titles = () => screen.getAllByRole('heading', { level: 1 });
/** The one h1 of the page, once it reads `name`. */
async function titleOf(name: string) {
  await waitFor(() => {
    expect(titles().map((title) => title.textContent)).toEqual([name]);
    expect(document.title).toBe(`${name} · umcp`);
  });
  const [title] = titles();
  if (title === undefined) throw new Error('no title');
  return title;
}
const link = (name: string) => screen.getByRole('link', { name });

const PAGES: Array<[path: string, title: string]> = [
  ['/', 'Serveurs'],
  ['/add', 'Ajouter des serveurs'],
  ['/secrets', 'Secrets'],
  ['/tokens', 'Jetons'],
  ['/settings', 'Réglages'],
  ['/backup', 'Sauvegarde'],
  ['/servers/echo', 'echo'],
  ['/servers/ghost', 'ghost'],
  ['/profiles/work', 'work'],
  ['/profiles/ghost', 'ghost'],
  ['/nowhere', 'Page introuvable'],
];

for (const [path, title] of PAGES) {
  test(`${path} has one h1 and its tab title, while it loads and once loaded`, async () => {
    const held = Promise.withResolvers<void>();
    gateway = await openApp(path, servers, {
      config,
      answer: async () => {
        await held.promise;
        return undefined;
      },
    });
    await titleOf(title);
    held.resolve();
    await waitFor(() =>
      expect(document.querySelector('[aria-busy="true"]')).toBeNull(),
    );
    await titleOf(title);
  });
}

test('the login page has its h1 and tab title, and opens on its field with the ring', async () => {
  gateway = await openApp('/', servers, { loggedIn: false });
  await titleOf('Connexion');
  const field = screen.getByLabelText('Jeton');
  await waitFor(() => expect(document.activeElement).toBe(field));
  expect(field.hasAttribute('data-focus-shown')).toBe(true);

  fireEvent.change(field, { target: { value: TOKEN } });
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
  const title = await titleOf('Serveurs');
  await waitFor(() => expect(document.activeElement).toBe(title));
});

test('« Aller au contenu » is the first stop, and leads to the main content', async () => {
  gateway = await openApp('/', servers);
  await titleOf('Serveurs');
  const [first] = document.querySelectorAll<HTMLElement>(
    'a[href], button, input, [tabindex="0"]',
  );
  expect(first?.textContent).toBe('Aller au contenu');
  fireEvent.click(first as HTMLElement);
  const main = screen.getByRole('main');
  expect(document.activeElement).toBe(main);
  expect(main.contains(titles()[0] ?? null)).toBe(true);
  expect(location.pathname).toBe('/ui/');
});

test('a link opens a page at the top, with the focus on its h1 and no ring', async () => {
  gateway = await openApp('/', servers);
  await titleOf('Serveurs');
  window.scrollTo(0, 400);
  fireEvent.click(link('Secrets'));
  const title = await titleOf('Secrets');
  await waitFor(() => expect(document.activeElement).toBe(title));
  expect(title.hasAttribute('data-focus-shown')).toBe(false);
  expect(window.scrollY).toBe(0);
});

test('/add opens on its field, with the ring', async () => {
  gateway = await openApp('/', servers);
  await titleOf('Serveurs');
  window.scrollTo(0, 400);
  fireEvent.click(link('Ajouter'));
  await titleOf('Ajouter des serveurs');
  const field = screen.getByLabelText('Bloc mcpServers');
  await waitFor(() => expect(document.activeElement).toBe(field));
  expect(field.hasAttribute('data-focus-shown')).toBe(true);
  expect(window.scrollY).toBe(0);
});

test('Back and Forward give each page its scroll position back, with the focus on the h1', async () => {
  gateway = await openApp('/', servers);
  await titleOf('Serveurs');
  window.scrollTo(0, 400);
  fireEvent.click(link('Secrets'));
  await titleOf('Secrets');
  await waitFor(() => expect(window.scrollY).toBe(0));
  window.scrollTo(0, 150);

  history.back();
  const servers1 = await titleOf('Serveurs');
  await waitFor(() => expect(window.scrollY).toBe(400));
  expect(document.activeElement).toBe(servers1);

  history.forward();
  const secrets = await titleOf('Secrets');
  await waitFor(() => expect(window.scrollY).toBe(150));
  expect(document.activeElement).toBe(secrets);
});

test('Back still finds its position after the tab was reloaded', async () => {
  gateway = await openApp('/', servers);
  await titleOf('Serveurs');
  window.scrollTo(0, 400);
  fireEvent.click(link('Secrets'));
  await titleOf('Secrets');

  window.dispatchEvent(new Event('pagehide'));
  cleanup();
  await gateway.close();
  gateway = await openApp('/secrets', servers, { state: history.state });
  await titleOf('Secrets');
  history.back();
  await titleOf('Serveurs');
  await waitFor(() => expect(window.scrollY).toBe(400));
});

test('a page whose load ends keeps the focus on its h1', async () => {
  const held = Promise.withResolvers<void>();
  let holding = false;
  gateway = await openApp('/', servers, {
    config,
    answer: async (request) => {
      if (holding && request.url.includes('/api/servers/')) await held.promise;
      return undefined;
    },
  });
  await titleOf('Serveurs');
  holding = true;
  fireEvent.click(await screen.findByRole('link', { name: 'echo' }));
  await titleOf('echo');
  held.resolve();
  await screen.findByRole('region', { name: 'echo' });
  const [title] = titles();
  await waitFor(() => expect(document.activeElement).toBe(title ?? null));
});

test('a departure the operator gives up moves neither the scroll nor the draft', async () => {
  gateway = await openApp('/', servers, { config });
  fireEvent.click(await screen.findByRole('link', { name: 'Composer work' }));
  await titleOf('work');
  fireEvent.click(await screen.findByRole('button', { name: /^Instructions/ }));
  const field = screen.getByLabelText('Instructions du Profil');
  fireEvent.change(field, { target: { value: 'Consigne' } });
  window.scrollTo(0, 250);

  history.back();
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(location.pathname).toBe('/ui/profiles/work');
  expect(window.scrollY).toBe(250);
  expect(
    screen.getByLabelText<HTMLTextAreaElement>('Instructions du Profil').value,
  ).toBe('Consigne');
});

test('a Problem of the banner still leads to its own element', async () => {
  gateway = await openApp('/', servers, {
    config: { profiles: { work: ['echo', 'ghost'] } },
  });
  await screen.findByRole('link', { name: 'Composer work' });
  fireEvent.click(link('Secrets'));
  await titleOf('Secrets');
  fireEvent.click(await screen.findByRole('button', { name: /avertissement/ }));
  const list = document.getElementById('problems-warnings');
  const problem = [...(list?.querySelectorAll('button') ?? [])].find((button) =>
    button.textContent?.includes('work'),
  );
  if (problem === undefined) throw new Error('no Problem for the Profile');
  fireEvent.click(problem);
  await titleOf('Serveurs');
  await waitFor(() => expect(document.activeElement?.id).toBe('profile-work'));
});
