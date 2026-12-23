import { afterEach, beforeEach, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { ProfilesListSchema } from '@umcp/contracts';
import type { FakeProgram } from '@umcp/platform';
import { Router } from 'wouter';
import { INSTANT_CLOCK } from '../test/clock.ts';
import { urlOf } from '../test/fetch-input.ts';
import {
  pingProgram,
  startGateway,
  type TestGateway,
  TOKEN,
} from '../test/gateway.ts';
import { App } from './app.tsx';

const servers = {
  echo: { command: 'ping-server' },
  off: { command: 'ping-server', disabled: true },
};

/** A server with three tools, enough for a Selection that keeps some. */
const appsProgram: FakeProgram = ({ stdin, stdout }) => {
  const server = new McpServer({ name: 'apps', version: '1.0.0' });
  for (const name of ['list_things', 'get_thing', 'delete_thing']) {
    server.registerTool(name, { description: `Does ${name}.` }, () => ({
      content: [{ type: 'text', text: name }],
    }));
  }
  return server.connect(new StdioServerTransport(stdin, stdout));
};

const withApps = { ...servers, apps: { command: 'apps-server' } };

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

interface Setup {
  entries?: Record<string, unknown>;
  /** Answers 500 in place of the Gateway to the requests it picks. */
  refuse?: (method: string, path: string) => boolean;
}

/** A Gateway, and the UI logged in on whatever page the URL names. */
async function start(
  extra: Record<string, unknown>,
  { entries = servers, refuse = () => false }: Setup = {},
) {
  const started = await startGateway(
    entries,
    { 'ping-server': pingProgram, 'apps-server': appsProgram },
    { config: extra },
  );
  gateway = started;
  const toGateway = (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    refuse(
      init?.method ?? 'GET',
      new URL(urlOf(input), 'http://127.0.0.1').pathname,
    )
      ? Promise.resolve(Response.json({ title: 'refused' }, { status: 500 }))
      : started.fetch(input, init);
  render(
    <Router base="/ui">
      <App
        fetch={Object.assign(toGateway, { preconnect: () => {} })}
        clock={INSTANT_CLOCK}
      />
    </Router>,
  );
  fireEvent.change(screen.getByLabelText('Jeton'), {
    target: { value: TOKEN },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
  return started;
}

async function open(extra: Record<string, unknown>, setup?: Setup) {
  const started = await start(extra, setup);
  await screen.findByRole('heading', { name: 'Profils' });
  return started;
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

/** From the dashboard to the page of a Profile, through its « Composer » link. */
const pageOf = async (name: string) => {
  const card = await profileRow(name);
  fireEvent.click(card.getByRole('link', { name: `Composer ${name}` }));
  await screen.findByRole('heading', { level: 1, name });
  return within(document.body);
};

/** The instructions share the main area with the tools: their entry of the panel opens them. */
const openInstructions = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^Instructions/ }));
  return screen.getByLabelText('Instructions du Profil');
};

const save = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

const configFile = (dir: string) => join(dir, 'universal-mcp', 'config.jsonc');

test('the Profiles are listed with their servers, and all cannot be created', async () => {
  const started = await open({ profiles: { workspace: ['echo'] } });
  await profileRow('workspace');
  fireEvent.change(screen.getByLabelText('Nouveau Profil'), {
    target: { value: 'all' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Créer le Profil' }));
  expect(await screen.findByText(/réservé/)).toBeDefined();
  expect(started.requests).not.toContain('POST /api/profiles');

  const page = await pageOf('workspace');
  const echo: HTMLInputElement = page.getByRole('checkbox', {
    name: 'echo dans le Profil',
  });
  const off: HTMLInputElement = page.getByRole('checkbox', { name: /off/ });
  expect(echo.checked).toBe(true);
  expect(off.checked).toBe(false);
  expect(page.getByText('Désactivé')).toBeDefined();
});

test('a new Profile is created empty, then a server is checked into it', async () => {
  const started = await open({ profiles: {} });
  fireEvent.change(await screen.findByLabelText('Nouveau Profil'), {
    target: { value: 'coolify' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Créer le Profil' }));
  await profileRow('coolify');
  expect(started.requests).toContain('POST /api/profiles');

  const page = await pageOf('coolify');
  fireEvent.click(
    page.getByRole('checkbox', {
      name: 'echo dans le Profil',
    }),
  );
  expect(started.requests).not.toContain('PUT /api/profiles/coolify');
  expect(page.getByText('1 changement')).toBeDefined();
  save();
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
  const selector = await screen.findByLabelText('Profil par défaut');
  await waitFor(() => expect(selector.textContent).toBe('workspace'));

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

test('a Profile refused by Problems shows them on its card and on its page', async () => {
  await open({ profiles: { workspace: ['echo', 'ghost'] } });
  const card = await profileRow('workspace');
  expect(await card.findByText(/cite ghost/)).toBeDefined();
  const page = await pageOf('workspace');
  expect(await page.findByText(/cite ghost/)).toBeDefined();
}, 15_000);

test('a Profile is deleted only after a confirmation', async () => {
  const started = await open({ profiles: { workspace: ['echo'] } });
  const page = await pageOf('workspace');
  fireEvent.click(page.getByRole('button', { name: 'Supprimer workspace' }));
  expect(started.requests).not.toContain('DELETE /api/profiles/workspace');
  fireEvent.click(
    page.getByRole('button', { name: 'Confirmer la suppression' }),
  );
  await waitFor(() =>
    expect(started.requests).toContain('DELETE /api/profiles/workspace'),
  );
  // Back on the dashboard, where the Profile is gone.
  await screen.findByRole('heading', { name: 'Profils' });
  expect(location.pathname).toBe('/ui/');
  await waitFor(() =>
    expect(document.getElementById('profile-workspace')).toBeNull(),
  );
});

test('a Problem carried by a Profile in the banner leads to that Profile', async () => {
  await open({ profiles: { workspace: ['echo', 'ghost'] } });
  await profileRow('workspace');
  fireEvent.click(await screen.findByRole('button', { name: /avertissement/ }));
  const list = document.getElementById('problems-warnings');
  if (list === null) throw new Error('the warnings are folded');
  fireEvent.click(
    within(list).getByRole('button', { name: /Profil workspace/ }),
  );
  await waitFor(() =>
    expect(document.activeElement?.id).toBe('profile-workspace'),
  );
});

test('a tool switched off in a Profile is written to its hide list', async () => {
  const started = await open({ profiles: { workspace: ['echo'] } });
  const row = await pageOf('workspace');
  fireEvent.click(await row.findByRole('switch', { name: /echo_ping/ }));
  expect(started.requests).not.toContain('PUT /api/profiles/workspace');
  save();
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
  const row = await pageOf('workspace');
  fireEvent.click(await row.findByRole('switch', { name: /echo_ping/ }));
  save();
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
  const row = await pageOf('workspace');
  fireEvent.click(
    await row.findByRole('button', { name: 'Retirer echo_gone du masque' }),
  );
  save();
  await waitFor(async () =>
    expect(await readFile(configFile(started.dir), 'utf8')).not.toContain(
      'echo_gone',
    ),
  );
}, 15_000);

test('a server without a Snapshot says so instead of an empty list', async () => {
  await open({ profiles: { workspace: ['off'] } });
  const row = await pageOf('workspace');
  expect(await row.findByText(/Pas encore d'Instantané/)).toBeDefined();
});

test('instructions are written, and the assembled text comes back in one click', async () => {
  const started = await open({ profiles: { workspace: ['echo'] } });
  const row = await pageOf('workspace');
  fireEvent.change(await openInstructions(), {
    target: { value: 'Consigne test' },
  });
  expect(row.getByText('13 / 4096 caractères')).toBeDefined();
  save();
  await waitFor(async () =>
    expect(await readFile(configFile(started.dir), 'utf8')).toContain(
      '"instructions": "Consigne test"',
    ),
  );

  fireEvent.click(
    await row.findByRole('button', { name: 'Revenir au texte assemblé' }),
  );
  save();
  await waitFor(async () =>
    expect(await readFile(configFile(started.dir), 'utf8')).not.toContain(
      'instructions',
    ),
  );
}, 15_000);

test('the identifiers of the Profiles section all share the 13px mono size', async () => {
  await open({ profiles: { workspace: ['echo'] } });
  await profileRow('workspace');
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

  const page = await pageOf('workspace');
  const server = page.getByRole('button', { name: /^echo/ });
  expect(server.querySelector('.mono-inline')?.textContent).toBe('echo');
});

test('a card sums up the members and the visible tools, following the mask', async () => {
  await open({
    profiles: { workspace: { servers: ['echo'], hide: ['echo_ping'] } },
  });
  const card = await profileRow('workspace');
  await waitFor(() => expect(card.getByText(/\/ [1-9]/)).toBeDefined());
  expect(card.getByText('echo')).toBeDefined();
  expect(card.getByText(/^0 \/ 1$/)).toBeDefined();
  expect(card.getByText(/tool visible/)).toBeDefined();
  expect(card.queryByRole('switch')).toBeNull();
}, 15_000);

test('a Profile that hides and selects on one server shows its Problem, and a save writes the held hide line back', async () => {
  // Written by hand: the hide line of a server in Sélection is ignored.
  const started = await open({
    profiles: {
      workspace: {
        servers: ['echo'],
        hide: ['echo_ping'],
        only: { echo: ['echo_ping'] },
      },
    },
  });
  const card = await profileRow('workspace');
  await waitFor(() => expect(card.getByText(/\/ [1-9]/)).toBeDefined());
  expect(card.getByText(/^1 \/ 1$/)).toBeDefined();

  const page = await pageOf('workspace');
  expect(await page.findByText(/masque et sélectionne sur echo/)).toBeDefined();
  const tool = await page.findByRole('switch', { name: /echo_ping/ });
  expect(tool.getAttribute('aria-checked')).toBe('true');
  // The ignored hide line is listed apart, so it can leave the mask.
  expect(page.getByText('Masqués sans switch')).toBeDefined();

  fireEvent.change(await openInstructions(), {
    target: { value: 'Consigne' },
  });
  save();
  await waitFor(async () =>
    expect(await readFile(configFile(started.dir), 'utf8')).toContain(
      'Consigne',
    ),
  );
  expect(puts(started)).toHaveLength(1);
  expect(page.queryByRole('alert')).toBeNull();
}, 15_000);

test('a card flags a server without Snapshot instead of counting it for zero', async () => {
  await open({ profiles: { workspace: ['off'] } });
  const card = await profileRow('workspace');
  expect(
    await card.findByText(/Sans Instantané, la liste des tools/),
  ).toBeDefined();
  expect(card.getAllByText('off')).toHaveLength(2);
});

test('an unknown Profile, and all, say so and lead back to the dashboard', async () => {
  await open({ profiles: { workspace: ['echo'] } });
  for (const [name, text] of [
    ['absent', /Aucun Profil ne s’appelle absent/],
    ['all', /Le Profil all .* n’a pas de page/],
  ] as const) {
    history.pushState(null, '', `/ui/profiles/${name}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(await screen.findByText(text)).toBeDefined();
    const back = screen
      .getAllByRole('link', { name: 'Serveurs' })
      .find((link) => link.closest('nav') === null);
    if (back === undefined) throw new Error('no way back');
    fireEvent.click(back);
    await screen.findByRole('heading', { name: 'Profils' });
  }
});

/** The requests a gateway test saw for the Config: a draft writes none. */
const puts = (started: TestGateway) =>
  started.requests.filter((request) => request.startsWith('PUT /api/profiles'));

test('the bar counts the changes, a switch put back stops counting, and Annuler gives the saved state back', async () => {
  const started = await open({ profiles: { workspace: ['echo'] } });
  const page = await pageOf('workspace');
  expect(page.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
  const tool = await page.findByRole('switch', { name: /echo_ping/ });
  fireEvent.click(tool);
  expect(page.getByText('1 changement')).toBeDefined();
  fireEvent.click(page.getByRole('checkbox', { name: /off/ }));
  expect(page.getByText('2 changements')).toBeDefined();
  fireEvent.click(tool);
  expect(page.getByText('1 changement')).toBeDefined();
  // The count of the visible tools follows the draft.
  fireEvent.click(page.getByRole('button', { name: 'Annuler' }));
  expect(page.queryByText(/changement/)).toBeNull();
  expect((tool as HTMLInputElement).getAttribute('aria-checked')).toBe('true');
  const off: HTMLInputElement = page.getByRole('checkbox', { name: /off/ });
  expect(off.checked).toBe(false);
  expect(puts(started)).toEqual([]);
});

test('the visible tools of the page follow the draft, and the card follows the Config', async () => {
  await open({ profiles: { workspace: ['echo'] } });
  const page = await pageOf('workspace');
  const tool = await page.findByRole('switch', { name: /echo_ping/ });
  const nav = within(
    page.getByRole('navigation', { name: 'Serveurs du Profil' }),
  );
  await waitFor(() => expect(nav.getByText('1 / 1')).toBeDefined());
  // The group that holds the tool counts it too.
  const group = () =>
    page.getByRole('checkbox', { name: 'Autre de echo' }).closest('label')
      ?.textContent;
  expect(group()).toContain('1 / 1');
  fireEvent.click(tool);
  expect(nav.getByText('0 / 1')).toBeDefined();
  expect(group()).toContain('0 / 1');
});

test('saving instructions over 4096 characters leads to them and writes nothing', async () => {
  const started = await open({ profiles: { workspace: ['echo'] } });
  const page = await pageOf('workspace');
  fireEvent.change(await openInstructions(), {
    target: { value: 'x'.repeat(4097) },
  });
  const button: HTMLButtonElement = page.getByRole('button', {
    name: 'Enregistrer',
  });
  expect(button.disabled).toBe(false);
  fireEvent.click(await page.findByRole('button', { name: /^echo/ }));
  expect(page.queryByLabelText('Instructions du Profil')).toBeNull();
  fireEvent.click(button);
  const field = page.getByLabelText('Instructions du Profil');
  await waitFor(() => expect(document.activeElement).toBe(field));
  expect(field.getAttribute('aria-invalid')).toBe('true');
  expect(puts(started)).toEqual([]);
});

test('a Profile changed elsewhere keeps the draft and offers to reread, which drops it', async () => {
  const started = await open({ profiles: { workspace: ['echo'] } });
  const page = await pageOf('workspace');
  fireEvent.click(await page.findByRole('switch', { name: /echo_ping/ }));
  // Another writer changes the Profile after the draft began.
  const current = await started.fetch('/api/profiles', {
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  const { profiles } = ProfilesListSchema.parse(await current.json());
  const etag = profiles.find(({ name }) => name === 'workspace')?.etag;
  const elsewhere = await started.fetch('/api/profiles/workspace', {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${TOKEN}`,
      'content-type': 'application/json',
      'if-match': `"${etag}"`,
    },
    body: JSON.stringify({ servers: ['echo', 'off'], hide: [], only: {} }),
  });
  expect(elsewhere.status).toBe(200);

  save();
  expect(await page.findByText(/a changé ailleurs/)).toBeDefined();
  expect(page.getByText('1 changement')).toBeDefined();
  fireEvent.click(page.getByRole('button', { name: 'Relire le Profil' }));
  expect(page.queryByText(/changement/)).toBeNull();
  const off: HTMLInputElement = page.getByRole('checkbox', { name: /off/ });
  expect(off.checked).toBe(true);
}, 15_000);

/** The way back to the dashboard that the page shows, outside the tabs. */
const backLink = () => {
  const back = screen
    .getAllByRole('link', { name: 'Serveurs' })
    .find((link) => link.closest('nav') === null);
  if (back === undefined) throw new Error('no way back');
  return back;
};

test('a draft asks in a dialog before a link leaves the page, Annuler first, and the answer decides', async () => {
  await open({ profiles: { workspace: ['echo'] } });
  const page = await pageOf('workspace');
  fireEvent.click(await page.findByRole('switch', { name: /echo_ping/ }));
  fireEvent.click(backLink());
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText(/ne sont pas enregistrés/)).toBeDefined();
  expect(document.activeElement?.textContent).toBe('Annuler');
  expect(location.pathname).toBe('/ui/profiles/workspace');
  fireEvent.click(dialog.getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(page.getByText('1 changement')).toBeDefined();

  fireEvent.click(backLink());
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Quitter la page',
    }),
  );
  await screen.findByRole('heading', { name: 'Profils' });
  expect(location.pathname).toBe('/ui/');
});

test('Back with a draft stays on the page until the dialog says to leave', async () => {
  await open({ profiles: { workspace: ['echo'] } });
  const page = await pageOf('workspace');
  fireEvent.click(await page.findByRole('switch', { name: /echo_ping/ }));
  history.back();
  const dialog = within(await screen.findByRole('dialog'));
  expect(location.pathname).toBe('/ui/profiles/workspace');
  fireEvent.click(dialog.getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(page.getByText('1 changement')).toBeDefined();
  expect(
    page.getByRole('heading', { level: 1, name: 'workspace' }),
  ).toBeDefined();

  history.back();
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Quitter la page',
    }),
  );
  await screen.findByRole('heading', { name: 'Profils' });
  expect(location.pathname).toBe('/ui/');
});

test('a draft asks before a Problem of the banner leaves the page', async () => {
  await open({ profiles: { workspace: ['echo', 'ghost'] } });
  const page = await pageOf('workspace');
  fireEvent.click(await page.findByRole('switch', { name: /echo_ping/ }));
  fireEvent.click(await screen.findByRole('button', { name: /avertissement/ }));
  const list = document.getElementById('problems-warnings');
  if (list === null) throw new Error('the warnings are folded');
  fireEvent.click(
    within(list).getByRole('button', { name: /Profil workspace/ }),
  );
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText(/changements de ce Profil/)).toBeDefined();
  expect(location.pathname).toBe('/ui/profiles/workspace');
  fireEvent.click(dialog.getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(page.getByText('1 changement')).toBeDefined();
});

test('closing the tab with a draft asks, and without one does not', async () => {
  await open({ profiles: { workspace: ['echo'] } });
  const page = await pageOf('workspace');
  const unload = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(unload()).toBe(false);
  fireEvent.click(await page.findByRole('switch', { name: /echo_ping/ }));
  expect(unload()).toBe(true);
});

test('a server in Selection is counted from its Selection, and its switches write the Selection', async () => {
  const only = { apps: ['apps_list_things'] };
  const started = await open(
    { profiles: { lecture: { servers: ['apps', 'echo'], only } } },
    { entries: withApps },
  );
  const card = await profileRow('lecture');
  await waitFor(() => expect(card.getByText(/^2 \/ 4$/)).toBeDefined());

  const page = await pageOf('lecture');
  const nav = within(
    page.getByRole('navigation', { name: 'Serveurs du Profil' }),
  );
  const apps = await nav.findByRole('button', { name: /^apps/ });
  expect(apps.textContent).toBe('apps1 / 3Sélection');
  fireEvent.click(apps);
  const left = page.getByRole('switch', { name: /apps_delete_thing/ });
  expect(left.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(left);
  expect(apps.textContent).toBe('apps2 / 3Sélection');
  expect(page.getByText('1 changement')).toBeDefined();

  fireEvent.click(nav.getByRole('button', { name: /^echo/ }));
  fireEvent.click(page.getByRole('switch', { name: /echo_ping/ }));
  expect(page.getByText('2 changements')).toBeDefined();
  save();
  await waitFor(() => expect(page.queryByText(/changement/)).toBeNull());
  const file = await readFile(configFile(started.dir), 'utf8');
  expect(file).toContain('"apps_delete_thing"');
  expect(file).toContain('"echo_ping"');
  expect(file).not.toMatch(/"hide":[^\]]*apps_/);
  await waitFor(() => expect(card.getByText(/^2 \/ 4$/)).toBeDefined());
}, 15_000);

test('switching a server to Sélection keeps its visible tools, counts one change, and Annuler or a save follow it', async () => {
  const started = await open(
    { profiles: { lecture: { servers: ['apps'], hide: ['apps_get_thing'] } } },
    { entries: withApps },
  );
  const page = await pageOf('lecture');
  const nav = within(
    page.getByRole('navigation', { name: 'Serveurs du Profil' }),
  );
  const apps = await nav.findByRole('button', { name: /^apps/ });
  await waitFor(() => expect(apps.textContent).toBe('apps2 / 3Masque'));
  const choose = (name: RegExp) =>
    fireEvent.click(page.getByRole('radio', { name }));

  choose(/Seulement ceux choisis/);
  expect(apps.textContent).toBe('apps2 / 3Sélection');
  expect(page.getByText('1 changement')).toBeDefined();
  choose(/Tout sauf les masqués/);
  expect(page.queryByText(/changement/)).toBeNull();

  choose(/Seulement ceux choisis/);
  fireEvent.click(page.getByRole('button', { name: 'Annuler' }));
  expect(apps.textContent).toBe('apps2 / 3Masque');
  expect(
    page.getByRole<HTMLInputElement>('radio', { name: /Tout sauf les masqués/ })
      .checked,
  ).toBe(true);

  choose(/Seulement ceux choisis/);
  save();
  await waitFor(() => expect(page.queryByText(/changement/)).toBeNull());
  const file = await readFile(configFile(started.dir), 'utf8');
  expect(file).toContain('"apps_list_things"');
  expect(file).toContain('"apps_delete_thing"');
  expect(file).not.toContain('apps_get_thing');
  expect(puts(started)).toHaveLength(1);
}, 15_000);

test('a server unchecked then checked back keeps its Selection', async () => {
  const started = await open(
    {
      profiles: {
        lecture: { servers: ['apps'], only: { apps: ['apps_list_things'] } },
      },
    },
    { entries: withApps },
  );
  const page = await pageOf('lecture');
  const apps = () => page.getByRole('checkbox', { name: /^apps/ });
  fireEvent.click(apps());
  expect(page.getByText('1 changement')).toBeDefined();
  fireEvent.click(apps());
  expect(page.queryByText(/changement/)).toBeNull();

  fireEvent.change(await openInstructions(), {
    target: { value: 'Lecture seule' },
  });
  save();
  await waitFor(async () =>
    expect(await readFile(configFile(started.dir), 'utf8')).toContain(
      'Lecture seule',
    ),
  );
  expect(await readFile(configFile(started.dir), 'utf8')).toContain(
    '"apps_list_things"',
  );
}, 15_000);

test('a Profile page whose state does not load says so, never that the Profile does not exist', async () => {
  history.replaceState(null, '', '/ui/profiles/workspace');
  await start(
    { profiles: { workspace: ['echo'] } },
    { refuse: (method, path) => method === 'GET' && path === '/api/state' },
  );
  expect(
    await screen.findByText(/L'état du Gateway ne se lit pas/),
  ).toBeDefined();
  expect(screen.queryByText(/Aucun Profil/)).toBeNull();
});

test('after a refused deletion, a Profile removed elsewhere says so instead of a blank page', async () => {
  const started = await open(
    { profiles: { workspace: ['echo'] } },
    { refuse: (method) => method === 'DELETE' },
  );
  const page = await pageOf('workspace');
  fireEvent.click(page.getByRole('button', { name: 'Supprimer workspace' }));
  fireEvent.click(
    page.getByRole('button', { name: 'Confirmer la suppression' }),
  );
  expect(await page.findByText(/L'écriture a échoué/)).toBeDefined();

  const current = await started.fetch('/api/profiles', {
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  const { profiles } = ProfilesListSchema.parse(await current.json());
  const etag = profiles.find(({ name }) => name === 'workspace')?.etag;
  const removed = await started.fetch('/api/profiles/workspace', {
    method: 'DELETE',
    headers: { authorization: `Bearer ${TOKEN}`, 'if-match': `"${etag}"` },
  });
  expect(removed.status).toBe(204);
  expect(
    await screen.findByText(/Aucun Profil ne s’appelle workspace/, undefined, {
      timeout: 5000,
    }),
  ).toBeDefined();
}, 15_000);
