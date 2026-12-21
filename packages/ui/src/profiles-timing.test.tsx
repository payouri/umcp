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
import { createFakeClock } from '../test/clock.ts';
import { urlOf } from '../test/fetch-input.ts';
import { startGateway, type TestGateway, TOKEN } from '../test/gateway.ts';
import { holdingFetch, spinners } from '../test/hold.ts';
import { fakePolls, realQueryTimers } from '../test/polls.ts';
import { App } from './app.tsx';

configure({ asyncUtilTimeout: 5000 });

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/ui/');
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  holds.matches = () => false;
  refuses.matches = () => false;
});
afterEach(async () => {
  cleanup();
  realQueryTimers();
  await gateway?.close();
  gateway = undefined;
});

const holding = (inner: typeof fetch, matches: (request: Request) => boolean) =>
  holdingFetch(inner, matches, { when: 'request' });

/** What the test holds back, and what it makes fail, as it goes. */
const holds = { matches: (_request: Request) => false };
const refuses = { matches: (_request: Request) => false };

async function openProfiles(
  clock: ReturnType<typeof createFakeClock>,
  profiles: Record<string, string[]> = { workspace: ['echo'] },
) {
  const started = await startGateway(
    { echo: { command: 'ping-server' } },
    undefined,
    {
      config: {
        profiles,
        defaultProfile: { name: 'workspace', enabled: true },
      },
    },
  );
  gateway = started;
  localStorage.setItem('umcp.token', TOKEN);
  const gate = holding(started.fetch, (request) => holds.matches(request));
  const wrapped = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const request = new Request(new URL(urlOf(input), 'http://x'), init);
      if (refuses.matches(request)) {
        return new Response('{}', { status: 500 });
      }
      return gate.fetch(input, init);
    },
    { preconnect: () => {} },
  );
  render(
    <Router base="/ui">
      <App fetch={wrapped} clock={clock} />
    </Router>,
  );
  return { started, gate };
}

const isPut = (path: string) => (request: Request) =>
  request.method === 'PUT' && request.url.endsWith(path);
const profileSwitch = () =>
  screen.getByRole('switch', { name: 'Profil par défaut actif' });
const newName = () => screen.getByLabelText('Nouveau Profil');
const createButton = () =>
  screen.getByRole('button', { name: 'Créer le Profil' });
const defaultSelect = () =>
  document.getElementById('default-profile') as HTMLSelectElement;
const echoBox = () => screen.getByRole('checkbox', { name: 'echo' });

test('an action on a Profile blocks the whole section, and shows its indicator after the delay', async () => {
  const clock = createFakeClock();
  const { gate } = await openProfiles(clock);
  await screen.findByRole('switch', { name: 'Profil par défaut actif' });
  await waitFor(() => expect(defaultSelect().value).toBe('workspace'));
  holds.matches = isPut('/api/default-profile');

  fireEvent.click(profileSwitch());
  await waitFor(() =>
    expect(profileSwitch().getAttribute('aria-disabled')).toBe('true'),
  );
  expect(defaultSelect().getAttribute('aria-disabled')).toBe('true');
  expect(newName().getAttribute('aria-disabled')).toBe('true');
  expect(createButton().getAttribute('aria-disabled')).toBe('true');
  expect(echoBox().getAttribute('aria-disabled')).toBe('true');
  expect(profileSwitch().hasAttribute('data-pending')).toBe(false);

  fireEvent.change(newName(), { target: { value: 'coolify' } });
  expect(newName().getAttribute('value')).not.toBe('coolify');
  expect((newName() as HTMLInputElement).value).toBe('');

  act(() => clock.advance(clock.delay));
  expect(profileSwitch().hasAttribute('data-pending')).toBe(true);
  expect(defaultSelect().hasAttribute('data-pending')).toBe(true);
  const working = screen
    .getAllByRole('status')
    .filter((status) => status.textContent === 'En cours');
  expect(working.length).toBe(1);
  expect(
    profileSwitch()
      .closest('label')
      ?.contains(working[0] ?? null),
  ).toBe(true);

  holds.matches = () => false;
  gate.release();
  await waitFor(() => {
    act(() => clock.advance(clock.minDuration));
    expect(profileSwitch().hasAttribute('aria-disabled')).toBe(false);
  });
  expect(newName().hasAttribute('aria-disabled')).toBe(false);
  expect(echoBox().hasAttribute('aria-disabled')).toBe(false);
}, 15_000);

test('the section shows its indicator on the first load, never an empty list', async () => {
  const clock = createFakeClock();
  holds.matches = (request) =>
    request.method === 'GET' && request.url.endsWith('/api/profiles');
  const { gate } = await openProfiles(clock);
  await screen.findByRole('heading', { name: 'Profils' });

  expect(document.body.textContent).not.toContain(
    'Aucun Profil dans la Config.',
  );
  expect(document.getElementById('profile-workspace')).toBeNull();
  expect(
    screen
      .getByRole('heading', { name: 'Profils' })
      .closest('section')
      ?.getAttribute('aria-busy'),
  ).toBe('true');

  act(() => clock.advance(clock.delay));
  expect(spinners().length).toBe(1);
  expect(document.body.textContent).not.toContain(
    'Aucun Profil dans la Config.',
  );
  expect(document.getElementById('default-profile')).toBeNull();
  expect(
    screen.queryByRole('switch', { name: 'Profil par défaut actif' }),
  ).toBeNull();
  expect(screen.queryByLabelText('Nouveau Profil')).toBeNull();

  holds.matches = () => false;
  gate.release();
  await waitFor(() => {
    act(() => clock.advance(clock.minDuration));
    expect(document.getElementById('profile-workspace')).not.toBeNull();
  });
}, 15_000);

test('the default Profile stays blocked on its old value until the state shows the new one', async () => {
  const clock = createFakeClock();
  const polls = fakePolls();
  const { started } = await openProfiles(clock, {
    workspace: ['echo'],
    coolify: [],
  });
  await waitFor(() => expect(defaultSelect().value).toBe('workspace'));
  const settle = async (path: string, written: () => void) => {
    const before = started.requests.filter((r) => r === path).length;
    const timers = started.platform.pendingTimers;
    written();
    await waitFor(() =>
      expect(started.requests.filter((r) => r === path).length).toBe(
        before + 1,
      ),
    );
    await waitFor(() =>
      expect(started.platform.pendingTimers).toBeGreaterThan(timers),
    );
    // The state was read again after the PUT, and the Config has not reloaded.
    await new Promise((resolve) => setTimeout(resolve, 100));
  };
  const reload = async () => {
    await started.platform.advance(200);
    await started.gateway.settled();
    polls.next();
  };

  await settle('PUT /api/default-profile', () =>
    fireEvent.change(defaultSelect(), { target: { value: 'coolify' } }),
  );
  expect(defaultSelect().value).toBe('workspace');
  expect(defaultSelect().getAttribute('aria-disabled')).toBe('true');
  expect(profileSwitch().getAttribute('aria-disabled')).toBe('true');
  await reload();
  await waitFor(() => expect(defaultSelect().value).toBe('coolify'));
  expect(defaultSelect().hasAttribute('aria-disabled')).toBe(false);

  await settle('PUT /api/default-profile', () =>
    fireEvent.click(profileSwitch()),
  );
  expect(profileSwitch().getAttribute('aria-checked')).toBe('true');
  expect(profileSwitch().getAttribute('aria-disabled')).toBe('true');
  await reload();
  await waitFor(() =>
    expect(profileSwitch().getAttribute('aria-checked')).toBe('false'),
  );
  expect(profileSwitch().hasAttribute('aria-disabled')).toBe(false);
  expect(defaultSelect().value).toBe('coolify');
});

test('a default Profile the Config does not reload within 10 s shows an error in the section', async () => {
  const clock = createFakeClock();
  const { started } = await openProfiles(clock, {
    workspace: ['echo'],
    coolify: [],
  });
  await waitFor(() => expect(defaultSelect().value).toBe('workspace'));
  const timers = started.platform.pendingTimers;

  fireEvent.change(defaultSelect(), { target: { value: 'coolify' } });
  await waitFor(() =>
    expect(started.requests).toContain('PUT /api/default-profile'),
  );
  await waitFor(() =>
    expect(started.platform.pendingTimers).toBeGreaterThan(timers),
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  act(() => clock.advance(10_000));

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain("la Config ne s'est pas rechargée");
  expect(defaultSelect().hasAttribute('aria-disabled')).toBe(false);
}, 15_000);

test('a refused action shows its error in the section until it is closed', async () => {
  const clock = createFakeClock({ delay: 0, minDuration: 0 });
  await openProfiles(clock);
  await waitFor(() => expect(defaultSelect().value).toBe('workspace'));
  refuses.matches = isPut('/api/default-profile');

  fireEvent.click(profileSwitch());
  const failure = await screen.findByText(/L'écriture a échoué/);
  expect(failure.closest('[role="alert"]')).not.toBeNull();

  // It stays through the refresh that follows the refused write.
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(screen.getByText(/L'écriture a échoué/)).toBeDefined();

  fireEvent.click(
    screen.getByRole('button', { name: "Fermer l'erreur des Profils" }),
  );
  expect(screen.queryByText(/L'écriture a échoué/)).toBeNull();
}, 15_000);

test('a submit while a create finishes does not call the new name taken', async () => {
  const clock = createFakeClock();
  await openProfiles(clock);
  await waitFor(() => expect(defaultSelect().value).toBe('workspace'));
  fireEvent.change(newName(), { target: { value: 'coolify' } });
  const create = createButton();
  fireEvent.click(create);
  act(() => clock.advance(clock.delay));
  await waitFor(() =>
    expect(document.getElementById('profile-coolify')).not.toBeNull(),
  );
  expect(create.getAttribute('aria-disabled')).toBe('true');
  expect((newName() as HTMLInputElement).value).toBe('coolify');

  const form = newName().closest('form');
  if (form === null) throw new Error('the create form is missing');
  fireEvent.submit(form);
  expect(screen.queryByText('Un Profil porte déjà ce nom.')).toBeNull();

  act(() => clock.advance(clock.minDuration));
  await waitFor(() => expect((newName() as HTMLInputElement).value).toBe(''));
}, 15_000);
