import { afterEach, beforeEach, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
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
import { App } from './app.tsx';

const servers = {
  echo: { command: 'ping-server' },
  off: { command: 'ping-server', disabled: true },
};

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  // Files share one process, in an order that varies between checkouts: the
  // URL left by another file would open another page than the servers.
  history.replaceState(null, '', '/ui/');
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(async () => {
  cleanup();
  await gateway?.close();
  gateway = undefined;
});

async function open(extra: Record<string, unknown>) {
  gateway = await startGateway(servers, undefined, { config: extra });
  render(
    <Router base="/ui">
      <App fetch={gateway.fetch} clock={INSTANT_CLOCK} />
    </Router>,
  );
  fireEvent.change(screen.getByLabelText('Jeton'), {
    target: { value: TOKEN },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
  await screen.findByRole('heading', { name: 'Profils' });
  return gateway;
}

const profileRow = async (name: string) => {
  let found: HTMLElement | null = null;
  await waitFor(() => {
    found = document.getElementById(`profile-${name}`);
    expect(found).not.toBeNull();
  });
  if (found === null) throw new Error(`no row for ${name}`);
  return within(found);
};

const configFile = (dir: string) => join(dir, 'universal-mcp', 'config.jsonc');

test('the Profiles are listed with their servers, and all cannot be created', async () => {
  const started = await open({ profiles: { workspace: ['echo'] } });
  const row = await profileRow('workspace');
  const echo: HTMLInputElement = row.getByRole('checkbox', { name: 'echo' });
  const off: HTMLInputElement = row.getByRole('checkbox', { name: /off/ });
  expect(echo.checked).toBe(true);
  expect(off.checked).toBe(false);
  expect(row.getByText('Désactivé')).toBeDefined();

  fireEvent.change(screen.getByLabelText('Nouveau Profil'), {
    target: { value: 'all' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Créer le Profil' }));
  expect(await screen.findByText(/réservé/)).toBeDefined();
  expect(started.requests).not.toContain('POST /api/profiles');
});

test('a new Profile is created empty, then a server is checked into it', async () => {
  const started = await open({ profiles: {} });
  fireEvent.change(await screen.findByLabelText('Nouveau Profil'), {
    target: { value: 'coolify' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Créer le Profil' }));
  const row = await profileRow('coolify');
  expect(started.requests).toContain('POST /api/profiles');

  fireEvent.click(row.getByRole('checkbox', { name: 'echo' }));
  await waitFor(() =>
    expect(started.requests).toContain('PUT /api/profiles/coolify'),
  );
  await waitFor(async () =>
    expect(await readFile(configFile(started.dir), 'utf8')).toContain(
      '"coolify"',
    ),
  );
});

test('the default Profile is chosen and its switch turns it off in the Config', async () => {
  const started = await open({
    profiles: { workspace: ['echo'] },
    defaultProfile: { name: 'workspace', enabled: true },
  });
  const selector = (await screen.findByLabelText(
    'Profil par défaut',
  )) as HTMLSelectElement;
  await waitFor(() => expect(selector.value).toBe('workspace'));

  fireEvent.click(
    screen.getByRole('switch', { name: 'Profil par défaut actif' }),
  );
  await waitFor(() =>
    expect(started.requests).toContain('PUT /api/default-profile'),
  );
  await waitFor(async () =>
    expect(await readFile(configFile(started.dir), 'utf8')).toContain(
      '"enabled": false',
    ),
  );
});

test('a Profile refused by Problems shows them on its own row', async () => {
  await open({ profiles: { workspace: ['echo', 'ghost'] } });
  const row = await profileRow('workspace');
  expect(await row.findByText(/cite ghost/)).toBeDefined();
}, 15_000);

test('a Profile is deleted only after a confirmation', async () => {
  const started = await open({ profiles: { workspace: ['echo'] } });
  const row = await profileRow('workspace');
  fireEvent.click(row.getByRole('button', { name: 'Supprimer workspace' }));
  expect(started.requests).not.toContain('DELETE /api/profiles/workspace');
  fireEvent.click(
    row.getByRole('button', { name: 'Confirmer la suppression' }),
  );
  await waitFor(() =>
    expect(started.requests).toContain('DELETE /api/profiles/workspace'),
  );
});

test('a Problem carried by a Profile in the banner leads to that Profile', async () => {
  await open({ profiles: { workspace: ['echo', 'ghost'] } });
  await profileRow('workspace');
  fireEvent.click(await screen.findByRole('button', { name: /problème/ }));
  const list = document.getElementById('problems-list');
  if (list === null) throw new Error('the Problems list is closed');
  fireEvent.click(
    within(list).getByRole('button', { name: /Profil workspace/ }),
  );
  await waitFor(() =>
    expect(document.activeElement?.id).toBe('profile-workspace'),
  );
});

test('a tool switched off in a Profile is written to its hide list', async () => {
  const started = await open({ profiles: { workspace: ['echo'] } });
  const row = await profileRow('workspace');
  fireEvent.click(await row.findByRole('switch', { name: /echo_ping/ }));
  await waitFor(() =>
    expect(started.requests).toContain('PUT /api/profiles/workspace'),
  );
  await waitFor(async () =>
    expect(await readFile(configFile(started.dir), 'utf8')).toContain(
      '"echo_ping"',
    ),
  );
}, 15_000);

test('a tool can be switched off on a Profile whose hand-written instructions are over the limit', async () => {
  const long = 'x'.repeat(5000);
  const started = await open({
    profiles: { workspace: { servers: ['echo'], instructions: long } },
  });
  const row = await profileRow('workspace');
  fireEvent.click(await row.findByRole('switch', { name: /echo_ping/ }));
  await waitFor(async () =>
    expect(await readFile(configFile(started.dir), 'utf8')).toContain(
      '"echo_ping"',
    ),
  );
  expect(await readFile(configFile(started.dir), 'utf8')).toContain(long);
}, 15_000);

test('a hidden name no switch shows can still be taken out of the mask', async () => {
  const started = await open({
    profiles: { workspace: { servers: ['echo'], hide: ['echo_gone'] } },
  });
  const row = await profileRow('workspace');
  fireEvent.click(
    await row.findByRole('button', { name: 'Retirer echo_gone du masque' }),
  );
  await waitFor(async () =>
    expect(await readFile(configFile(started.dir), 'utf8')).not.toContain(
      'echo_gone',
    ),
  );
}, 15_000);

test('a server without a Snapshot says so instead of an empty list', async () => {
  await open({ profiles: { workspace: ['off'] } });
  const row = await profileRow('workspace');
  expect(await row.findByText(/Pas encore d'Instantané/)).toBeDefined();
});

test('instructions are written, and the assembled text comes back in one click', async () => {
  const started = await open({ profiles: { workspace: ['echo'] } });
  const row = await profileRow('workspace');
  fireEvent.change(row.getByLabelText('Instructions du Profil'), {
    target: { value: 'Consigne test' },
  });
  expect(row.getByText('13 / 4096 caractères')).toBeDefined();
  fireEvent.click(
    row.getByRole('button', { name: 'Enregistrer les instructions' }),
  );
  await waitFor(async () =>
    expect(await readFile(configFile(started.dir), 'utf8')).toContain(
      '"instructions": "Consigne test"',
    ),
  );

  fireEvent.click(
    await row.findByRole('button', { name: 'Revenir au texte assemblé' }),
  );
  await waitFor(async () =>
    expect(await readFile(configFile(started.dir), 'utf8')).not.toContain(
      'instructions',
    ),
  );
}, 15_000);

test('the identifiers of the Profiles section all share the 13px mono size', async () => {
  await open({ profiles: { workspace: ['echo'] } });
  const row = await profileRow('workspace');
  expect(row.getByRole('heading', { name: 'echo' }).className).toContain(
    'mono-inline',
  );
  const section = screen
    .getByRole('heading', { name: 'Profils' })
    .closest('section');
  if (section === null) throw new Error('Profils is not in a section');
  const small = [...section.querySelectorAll('.font-mono')].filter(
    (element) =>
      element.classList.contains('text-xs') ||
      element.classList.contains('text-sm'),
  );
  expect(small).toEqual([]);
});
