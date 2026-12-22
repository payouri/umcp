import { afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
import { createClient, prewarmRoute } from '@umcp/contracts';
import type { FakeProgram, RunOptions, RunResult } from '@umcp/platform';
import { Router } from 'wouter';
import { INSTANT_CLOCK } from '../test/clock.ts';
import { openEntry } from '../test/entry.ts';
import { urlOf } from '../test/fetch-input.ts';
import {
  pingProgram,
  startGateway,
  type TestGateway,
  TOKEN,
  TOKEN_NAME,
} from '../test/gateway.ts';
import { fakePolls, realQueryTimers } from '../test/polls.ts';
import { App } from './app.tsx';
import { readSeen } from './seen-store.ts';
import { STATE_POLL_MS, stateQueryOptions } from './state-query.ts';

const servers = {
  echo: { command: 'ping-server' },
  off: { command: 'ping-server', disabled: true },
  bad: { command: 'ping-server', env: { KEY: `\${secret:bad/KEY}` } },
};

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/ui/');
  // The page updates itself from polls and answers that arrive between two
  // awaits of a test: none of them can be wrapped in `act`.
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(async () => {
  cleanup();
  realQueryTimers();
  await gateway?.close();
  gateway = undefined;
});

async function open(
  config: Record<string, unknown> = servers,
  programs?: Record<string, FakeProgram>,
) {
  gateway = await startGateway(config, programs);
  const view = render(
    <Router base="/ui">
      <App fetch={gateway.fetch} clock={INSTANT_CLOCK} />
    </Router>,
  );
  return { ...view, gateway };
}

async function signIn() {
  const started = await open();
  fireEvent.change(screen.getByLabelText('Jeton'), {
    target: { value: TOKEN },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
  await screen.findByRole('heading', { name: 'Serveurs' });
  return started;
}

const row = (name: string) => {
  const found = document.getElementById(`server-${name}`);
  if (found === null) throw new Error(`no row for ${name}`);
  return within(found);
};

test('a refused Jeton stays on the login page and stores nothing', async () => {
  await open();
  fireEvent.change(screen.getByLabelText('Jeton'), {
    target: { value: 'nope' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Jeton refusé par le Gateway.',
  );
  expect(localStorage.length).toBe(0);
});

test('a good Jeton is checked by whoami, kept in localStorage, and no cookie is set', async () => {
  const { gateway } = await signIn();
  await screen.findByText(TOKEN_NAME);
  expect(gateway.requests).toContain('GET /api/whoami');
  expect(localStorage.getItem('umcp.token')).toBe(TOKEN);
  expect(document.cookie).toBe('');
});

test('a stored Jeton goes straight to the servers, in French, with the Problems banner', async () => {
  localStorage.setItem('umcp.token', TOKEN);
  await open();
  await screen.findByRole('heading', { name: 'Serveurs' });
  await waitFor(() =>
    expect(document.getElementById('server-bad')).not.toBeNull(),
  );

  expect(row('echo').getByText('Endormi')).toBeDefined();
  expect(row('off').getByText('Désactivé')).toBeDefined();
  expect(row('bad').getByText('Config manquante')).toBeDefined();
  expect(row('echo').getByText('—')).toBeDefined();
  expect(row('bad').getByText('1 problème')).toBeDefined();
  expect(
    row('echo')
      .getByRole('switch', { name: 'Désactiver echo' })
      .getAttribute('aria-checked'),
  ).toBe('true');
  expect(
    row('off')
      .getByRole('switch', { name: 'Activer off' })
      .getAttribute('aria-checked'),
  ).toBe('false');

  const errors = document.getElementById('problems-errors');
  if (errors === null) throw new Error('the errors are not listed');
  const problem = within(errors).getByRole('button', { name: /bad/ });
  expect(within(problem).getByText('Config manquante')).toBeDefined();
  fireEvent.click(problem);
  expect(document.activeElement?.id).toBe('server-bad');
  expect(screen.queryByText('Aucun problème')).toBeNull();
});

test('without Problems the header says so, and the banner leaves the content', async () => {
  localStorage.setItem('umcp.token', TOKEN);
  await open({ echo: { command: 'ping-server' } });
  const none = await screen.findByText('Aucun problème');
  expect(none.closest('header')).not.toBeNull();
  expect(document.querySelector('[data-slot="alert"]')).toBeNull();
});

test('a 401 sends the operator back to the login page and empties localStorage', async () => {
  localStorage.setItem('umcp.token', 'revoked');
  await open();
  expect((await screen.findByRole('alert')).textContent).toContain('refusé');
  expect(screen.getByLabelText('Jeton')).toBeDefined();
  expect(localStorage.length).toBe(0);
});

test('logging out empties localStorage and shows the login page', async () => {
  await signIn();
  fireEvent.click(screen.getByRole('button', { name: /Se déconnecter/ }));
  expect(await screen.findByLabelText('Jeton')).toBeDefined();
  expect(localStorage.length).toBe(0);
});

test('the switch writes `disabled` into the Config, and the list follows', async () => {
  const polls = fakePolls();
  const { gateway } = await signIn();
  await waitFor(() =>
    expect(document.getElementById('server-echo')).not.toBeNull(),
  );
  const timers = gateway.platform.pendingTimers;

  fireEvent.click(row('echo').getByRole('switch', { name: 'Désactiver echo' }));
  await waitFor(() =>
    expect(gateway.requests).toContain('PATCH /api/servers/echo'),
  );
  const file = join(gateway.dir, 'universal-mcp', 'config.jsonc');
  await waitFor(async () =>
    expect(await readFile(file, 'utf8')).toContain('"disabled": true'),
  );
  await waitFor(() =>
    expect(gateway.platform.pendingTimers).toBeGreaterThan(timers),
  );
  await gateway.platform.advance(200);
  await gateway.gateway.settled();
  polls.next();

  await waitFor(() => expect(row('echo').getByText('Désactivé')).toBeDefined());
});

test('Relancer posts to restart and the state is fetched again', async () => {
  const { gateway } = await signIn();
  await waitFor(() =>
    expect(document.getElementById('server-echo')).not.toBeNull(),
  );
  const before = gateway.requests.filter((r) => r === 'GET /api/state').length;

  fireEvent.click(row('echo').getByRole('button', { name: 'Relancer echo' }));
  await waitFor(() =>
    expect(gateway.requests).toContain('POST /api/servers/echo/restart'),
  );
  await waitFor(() =>
    expect(
      gateway.requests.filter((r) => r === 'GET /api/state').length,
    ).toBeGreaterThan(before),
  );
  expect(screen.queryByText(/Impossible de/)).toBeNull();
});

test('Arrêter puts a running server to sleep', async () => {
  localStorage.setItem('umcp.token', TOKEN);
  const polls = fakePolls();
  const { gateway } = await open({ echo: { command: 'ping-server' } });
  await createClient({ token: TOKEN, fetch: gateway.fetch }).call(prewarmRoute);
  polls.next();
  await waitFor(() => expect(row('echo').getByText('Actif')).toBeDefined());

  fireEvent.click(row('echo').getByRole('button', { name: 'Arrêter echo' }));
  await waitFor(() => expect(row('echo').getByText('Endormi')).toBeDefined());
  expect(gateway.requests).toContain('POST /api/servers/echo/stop');
});

test('a refused action is reported', async () => {
  localStorage.setItem('umcp.token', TOKEN);
  const { gateway } = await open({ echo: { command: 'ping-server' } });
  await waitFor(() =>
    expect(document.getElementById('server-echo')).not.toBeNull(),
  );
  // The entry leaves the Config under the page: the next restart is a 404.
  await gateway.gateway.stop();
  fireEvent.click(row('echo').getByRole('button', { name: 'Relancer echo' }));
  expect(
    (await screen.findByText(/Impossible de relancer echo/)).textContent,
  ).toBeDefined();
});

test('the state is polled every 2 s and not in a hidden tab', () => {
  const options = stateQueryOptions(createClient({ token: 't' }));
  expect(options.refetchInterval).toBe(STATE_POLL_MS);
  expect(STATE_POLL_MS).toBe(2000);
  expect(options.refetchIntervalInBackground).toBe(false);
});

/** `npm view` says `3.3.0`, and `npm install` leaves a package that declares one executable. */
async function npm(run: RunOptions): Promise<RunResult> {
  if (run.command === 'tar') return { code: 0, output: '' };
  if (run.args[0] === 'view') return { code: 0, output: '3.3.0\n' };
  const prefix = run.args[run.args.indexOf('--prefix') + 1] as string;
  const spec = run.args.at(-1) as string;
  const dir = join(
    prefix,
    'node_modules',
    spec.slice(0, spec.lastIndexOf('@')),
  );
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), JSON.stringify({ bin: 'cli.js' }));
  return { code: 0, output: '' };
}

test('the check button offers the update, and accepting it writes the new default', async () => {
  localStorage.setItem('umcp.token', TOKEN);
  const polls = fakePolls();
  const started = await startGateway(
    {
      followed: { command: 'npx', args: ['-y', 'pkg'] },
      pinned: { command: 'npx', args: ['-y', '-p', 'other@1.0.0', 'pkg'] },
    },
    { pkg: pingProgram },
    {
      config: { defaultVersions: { npm: { pkg: '3.2.2' } } },
      platform: { run: npm },
    },
  );
  gateway = started;
  render(
    <Router base="/ui">
      <App fetch={started.fetch} clock={INSTANT_CLOCK} />
    </Router>,
  );
  await screen.findByText('Aucune mise à jour proposée.');

  fireEvent.click(
    screen.getByRole('button', { name: 'Vérifier les mises à jour' }),
  );
  const accept = await screen.findByRole('button', {
    name: 'Mettre à jour pkg 3.2.2 → 3.3.0',
  });
  expect(accept.textContent).toBe('mettre à jour 3.2.2 → 3.3.0');
  expect(screen.getByText('Suivie par followed')).toBeDefined();
  expect(started.requests).toContain('POST /api/versions/check');

  const timers = started.platform.pendingTimers;
  fireEvent.click(accept);
  await waitFor(() =>
    expect(started.requests).toContain('POST /api/versions/npm/pkg'),
  );
  const file = join(started.dir, 'universal-mcp', 'config.jsonc');
  await waitFor(async () =>
    expect(await readFile(file, 'utf8')).toContain('3.3.0'),
  );
  await waitFor(() =>
    expect(started.platform.pendingTimers).toBeGreaterThan(timers),
  );
  await started.platform.advance(200);
  await started.gateway.settled();
  polls.next();

  await screen.findByText('Aucune mise à jour proposée.');
});

/** A Module-like server that reports an auth failure as soon as it is up. */
const alertingProgram: FakeProgram = async ({ stdin, stdout }) => {
  const server = new McpServer(
    { name: 'fs', version: '1.0.0' },
    { capabilities: { logging: {} } },
  );
  server.registerTool('ping', { description: 'Answers.' }, () => ({
    content: [{ type: 'text', text: 'pong' }],
  }));
  server.server.oninitialized = () => {
    void server.sendLoggingMessage({
      level: 'error',
      logger: 'fs',
      data: { module: 'fs', reason: 'auth_rejected' },
    });
  };
  await server.connect(new StdioServerTransport(stdin, stdout));
};

const crashingProgram: FakeProgram = ({ stderr, exit }) => {
  stderr.write('boom: out of memory\n');
  exit(9);
};

/** The Discovery that `startGateway` waits for starts the server, which reports its error. */
function openWithAlerts() {
  localStorage.setItem('umcp.token', TOKEN);
  return open(
    { fs: { command: 'fs-server' } },
    { 'fs-server': alertingProgram },
  );
}

test('an unseen Runtime error shows in the banner and on the row, and opening the page marks it seen', async () => {
  await openWithAlerts();
  await screen.findByText('1 erreur d’exécution non vue', undefined, {
    timeout: 5000,
  });
  await waitFor(() => expect(row('fs')).toBeDefined());
  expect(row('fs').getByText(/dernière erreur/)).toBeDefined();

  fireEvent.click(row('fs').getByRole('link', { name: 'fs' }));
  await screen.findByRole('heading', { name: 'fs' });
  expect(
    await screen.findByText("Module fs : l'API a refusé la clé (401)"),
  ).toBeDefined();
  expect(screen.queryByText(/erreur d’exécution non vue/)).toBeNull();
  expect(readSeen()?.cursors).toEqual({ fs: 1 });

  // The header's Nav also links to « Serveurs »: click the page's back link.
  const back = screen
    .getAllByRole('link', { name: /Serveurs/ })
    .find((link) => link.closest('nav') === null);
  if (back === undefined) throw new Error('no back link on the detail page');
  fireEvent.click(back);
  await screen.findByRole('heading', { name: 'Serveurs' });
  expect(screen.queryByText(/erreur d’exécution non vue/)).toBeNull();
}, 15_000);

test('a cursor of another run of the Gateway counts for nothing', async () => {
  localStorage.setItem(
    'umcp.seen',
    JSON.stringify({ bootId: 'an-old-boot', cursors: { fs: 1 } }),
  );
  await openWithAlerts();
  await screen.findByText('1 erreur d’exécution non vue', undefined, {
    timeout: 5000,
  });
  expect(readSeen()?.cursors).toEqual({});
}, 15_000);

test('the detail page shows the Snapshot, no crash and no call', async () => {
  localStorage.setItem('umcp.token', TOKEN);
  await open({ echo: { command: 'ping-server' } });
  await waitFor(() =>
    expect(document.getElementById('server-echo')).not.toBeNull(),
  );
  fireEvent.click(row('echo').getByRole('link', { name: 'echo' }));

  await screen.findByRole('heading', { name: 'echo' });
  expect(await screen.findByText(/1 tool, dernière Découverte/)).toBeDefined();
  expect(screen.getByText('ping')).toBeDefined();
  expect(
    screen.getByText(
      'Aucun crash · aucune erreur d’exécution · aucun appel en cours.',
    ),
  ).toBeDefined();
});

test('a failed Discovery and the last crash, with the end of stderr, are shown', async () => {
  localStorage.setItem('umcp.token', TOKEN);
  await open(
    { bad: { command: 'crash-server' } },
    { 'crash-server': crashingProgram, 'ping-server': pingProgram },
  );
  await waitFor(() =>
    expect(document.getElementById('server-bad')).not.toBeNull(),
  );
  fireEvent.click(row('bad').getByRole('link', { name: 'bad' }));

  expect(
    await screen.findByText(/Découverte en échec : aucun tool exposé\./),
  ).toBeDefined();
  expect(screen.getByText(/échec au démarrage/)).toBeDefined();
  expect(screen.getByRole('log').textContent).toContain('boom: out of memory');
});

test('the stderr tail has a Copier button that copies it, and the Jeton name is in mono', async () => {
  const writeText = mock(async (_text: string) => {});
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  try {
    localStorage.setItem('umcp.token', TOKEN);
    await open(
      { bad: { command: 'crash-server' } },
      { 'crash-server': crashingProgram, 'ping-server': pingProgram },
    );
    await waitFor(() =>
      expect(document.getElementById('server-bad')).not.toBeNull(),
    );
    expect(screen.getByText(TOKEN_NAME).className).toContain('font-mono');
    expect(screen.getByText('Jeton').className).not.toContain('font-mono');
    fireEvent.click(row('bad').getByRole('link', { name: 'bad' }));
    await screen.findByRole('log');
    fireEvent.click(screen.getByRole('button', { name: /Copier/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]?.[0]).toContain('boom: out of memory');
  } finally {
    if (original === undefined) Reflect.deleteProperty(navigator, 'clipboard');
    else Object.defineProperty(navigator, 'clipboard', original);
  }
});

test('a crash that wrote nothing on stderr does not claim a restart', async () => {
  localStorage.setItem('umcp.token', TOKEN);
  await open(
    { quiet: { command: 'quiet-server' } },
    {
      'quiet-server': ({ exit }) => exit(1),
      'ping-server': pingProgram,
    },
  );
  await waitFor(() =>
    expect(document.getElementById('server-quiet')).not.toBeNull(),
  );
  fireEvent.click(row('quiet').getByRole('link', { name: 'quiet' }));

  expect(
    await screen.findByText('Le process n’a rien écrit sur stderr.'),
  ).toBeDefined();
  expect(screen.queryByText(/a redémarré depuis/)).toBeNull();
});

test('a name that is not in the Config says so', async () => {
  localStorage.setItem('umcp.token', TOKEN);
  history.replaceState(null, '', '/ui/servers/ghost');
  await open({ echo: { command: 'ping-server' } });
  expect(
    await screen.findByText('Aucun serveur ne s’appelle ghost.'),
  ).toBeDefined();
});

test('Retirer lists the Profiles it touches, warns of an empty one, and removes the entry', async () => {
  localStorage.setItem('umcp.token', TOKEN);
  const { gateway } = await open({
    echo: { command: 'ping-server' },
    other: { command: 'ping-server' },
    profiles: undefined,
  });
  // Profiles are written through the API, as the operator would.
  for (const profile of [
    { name: 'duo', servers: ['echo', 'other'] },
    { name: 'solo', servers: ['echo'] },
  ]) {
    await gateway.fetch('/api/profiles', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${TOKEN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(profile),
    });
  }
  await gateway.gateway.settled();
  history.replaceState(null, '', '/ui/servers/echo');
  cleanup();
  render(
    <Router base="/ui">
      <App fetch={gateway.fetch} clock={INSTANT_CLOCK} />
    </Router>,
  );

  await openEntry();
  fireEvent.click(await screen.findByRole('button', { name: 'Retirer' }));
  const dialog = await screen.findByRole('alertdialog');
  await waitFor(() =>
    expect(dialog.textContent).toContain(
      'Profils touchés : duo, solo. Le serveur en sera retiré.',
    ),
  );
  expect(dialog.textContent).toContain('Le Profil solo deviendra vide.');
  // Names of entries and Profiles are set in mono (design.md).
  // solo is listed as touched and as emptied: two mono spans.
  expect(
    within(dialog).getAllByText('solo', { selector: 'span.mono-inline' }),
  ).toHaveLength(2);
  expect(
    within(dialog).getByText('echo', { selector: 'span.mono-inline' }),
  ).toBeDefined();

  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Confirmer le retrait' }),
  );
  await waitFor(() =>
    expect(gateway.requests).toContain('DELETE /api/servers/echo'),
  );
  await screen.findByRole('heading', { name: 'Serveurs' });
  // Right after the redirect, before any refetch, the entry is already gone.
  expect(screen.queryByRole('link', { name: /echo/ })).toBeNull();
  const file = await readFile(
    join(gateway.dir, 'universal-mcp', 'config.jsonc'),
    'utf8',
  );
  expect(file).not.toContain('"echo"');
}, 15_000);

test('cancelling the confirmation removes nothing', async () => {
  localStorage.setItem('umcp.token', TOKEN);
  const { gateway } = await open({ echo: { command: 'ping-server' } });
  await waitFor(() =>
    expect(document.getElementById('server-echo')).not.toBeNull(),
  );
  fireEvent.click(row('echo').getByRole('link', { name: 'echo' }));
  await openEntry();
  fireEvent.click(await screen.findByRole('button', { name: 'Retirer' }));
  const dialog = await screen.findByRole('alertdialog');
  expect(
    within(dialog).getByText('Aucun Profil ne liste ce serveur.'),
  ).toBeDefined();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(gateway.requests.some((r) => r.startsWith('DELETE'))).toBe(false);
});

test('the Gateway banner shows after two failed polls in a row, on every page, in place of the Problems, and goes at the next good poll', async () => {
  localStorage.setItem('umcp.token', TOKEN);
  const polls = fakePolls();
  gateway = await startGateway(servers);
  const real = gateway.fetch;
  let failing = false;
  let failed = 0;
  const wrapped = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (failing && urlOf(input).endsWith('/api/state')) {
        failed += 1;
        return Promise.reject(new TypeError('network down'));
      }
      return real(input, init);
    },
    { preconnect: () => {} },
  );
  render(
    <Router base="/ui">
      <App fetch={wrapped} clock={INSTANT_CLOCK} />
    </Router>,
  );
  await screen.findByRole('heading', { name: 'Serveurs' });
  const banner = () => screen.queryByText(/Gateway injoignable/);
  const problems = () => document.getElementById('problems-errors');
  await waitFor(() => expect(problems()).not.toBeNull());
  const settle = () => new Promise((resolve) => setTimeout(resolve, 100));
  const statePolls = () =>
    gateway?.requests.filter((line) => line === 'GET /api/state').length ?? 0;

  failing = true;
  polls.next();
  await waitFor(() => expect(failed).toBe(1));
  await settle();
  expect(banner()).toBeNull();
  failing = false;
  const seen = statePolls();
  polls.next();
  await waitFor(() => expect(statePolls()).toBeGreaterThan(seen));
  await settle();
  expect(banner()).toBeNull();

  failing = true;
  polls.next();
  await waitFor(() => expect(failed).toBe(2));
  await settle();
  expect(banner()).toBeNull();
  polls.next();
  await waitFor(() => expect(failed).toBe(3));
  await waitFor(() => expect(banner()).not.toBeNull());
  expect(problems()).toBeNull();
  expect(screen.queryByText(/Le Gateway ne répond pas/)).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: 'Secrets' }));
  expect(banner()).not.toBeNull();
  expect(problems()).toBeNull();
  // The Secrets page reads the state as it opens: a poll fired before that
  // read ends would join it, and fail with it.
  await settle();

  failing = false;
  const polled = statePolls();
  polls.next();
  await waitFor(() => expect(statePolls()).toBeGreaterThan(polled));
  await waitFor(() => expect(banner()).toBeNull());
  expect(problems()).not.toBeNull();
});
