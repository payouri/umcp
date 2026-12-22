import { afterEach, beforeEach, expect, test } from 'bun:test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createClient, entryOptions, listSecretsRoute } from '@umcp/contracts';
import { Router } from 'wouter';
import { INSTANT_CLOCK } from '../test/clock.ts';
import { openEntry } from '../test/entry.ts';
import { urlOf } from '../test/fetch-input.ts';
import { startGateway, type TestGateway, TOKEN } from '../test/gateway.ts';
import { App } from './app.tsx';
import { optionHint } from './entry-editor.tsx';

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.setItem('umcp.token', TOKEN);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(async () => {
  cleanup();
  window.history.pushState({}, '', '/ui/');
  await gateway?.close();
  gateway = undefined;
});

async function open(
  path: string,
  config: Record<string, unknown> = {},
  wrap: (fetch: typeof globalThis.fetch) => typeof globalThis.fetch = (f) => f,
) {
  gateway = await startGateway(config);
  window.history.pushState({}, '', `/ui${path}`);
  render(
    <Router base="/ui">
      <App fetch={wrap(gateway.fetch)} clock={INSTANT_CLOCK} />
    </Router>,
  );
  if (path.startsWith('/servers/')) await openEntry();
  return gateway;
}

const configFile = (g: TestGateway) =>
  join(g.dir, 'universal-mcp', 'config.jsonc');

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function paste(value: unknown) {
  const field = await screen.findByLabelText('Bloc mcpServers');
  // The entries show once the state and the Secrets have loaded.
  await waitFor(() =>
    expect(field.closest('[aria-busy]')?.getAttribute('aria-busy')).toBe(
      'false',
    ),
  );
  type('Bloc mcpServers', JSON.stringify(value));
}

const importButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'Importer' });

const card = (name: string) => within(screen.getByLabelText(`Entrée ${name}`));

// The editor shows the saved entry once its refetch lands, after the request
// answers: an element held from before belongs to the replaced form.
const secretField = () =>
  screen.getByLabelText<HTMLInputElement>('Valeur de API_KEY');

// `requests` notes a request when it leaves. A replace needs the ETag of the
// answer: an Importer clicked before it lands sends no If-Match and gets 428.
const noteAnswers =
  (answered: string[]) =>
  (inner: typeof fetch): typeof fetch =>
    Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const response = await inner(input, init);
        answered.push(`${init?.method} ${urlOf(input)}`);
        return response;
      },
      { preconnect: () => {} },
    );

test('a pasted block gives one form per entry, with the secret box ticked by name', async () => {
  await open('/add');
  await paste({
    mcpServers: {
      heroku: { command: 'npx', env: { HEROKU_API_KEY: 'k', MODE: 'x' } },
      mongo: { command: 'npx' },
    },
  });
  const heroku = card('heroku');
  expect(card('mongo')).toBeDefined();
  const boxes = heroku.getAllByRole<HTMLInputElement>('checkbox');
  expect(boxes.map((b) => b.checked)).toEqual([true, false]);
  expect(
    heroku.getByLabelText<HTMLInputElement>('Valeur de HEROKU_API_KEY').type,
  ).toBe('password');
});

test('Importer sends one operation per entry, and a secret value never reaches the file', async () => {
  const g = await open('/add');
  await paste({
    mcpServers: {
      heroku: {
        command: 'npx',
        env: { HEROKU_API_KEY: 'hunter2-plain', MODE: 'fast' },
      },
      mongo: { command: 'npx', callTimeout: '2m' },
    },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Importer' }));
  await screen.findByText('Importée : heroku');
  await screen.findByText('Importée : mongo');

  expect(g.requests.filter((r) => r === 'POST /api/servers')).toHaveLength(2);
  const file = await readFile(configFile(g), 'utf8');
  expect(file).not.toContain('hunter2-plain');
  expect(file).toContain(`\${secret:heroku/HEROKU_API_KEY}`);
  expect(file).toContain('"MODE": "fast"');
  expect(file).toContain('"callTimeout": "2m"');
  expect(file).not.toContain('startupTimeout');

  const { secrets } = await createClient({
    token: TOKEN,
    fetch: g.fetch,
  }).call(listSecretsRoute);
  expect(secrets.map((s) => s.name)).toEqual(['heroku/HEROKU_API_KEY']);
});

test(`\${VAR} are converted and the ones in args are reported`, async () => {
  await open('/add');
  await paste({
    a: {
      command: 'sh',
      args: ['-c', `echo \${HOME}`],
      env: { A: `\${X:-fallback}`, B: `\${Y:-}`, C: `\${Z}` },
    },
  });
  const a = card('a');
  expect(a.getByLabelText<HTMLInputElement>('Valeur de A').value).toBe(
    'fallback',
  );
  expect(a.queryByLabelText('Valeur de B')).toBeNull();
  expect(a.getByText('À remplir', { selector: 'span' })).toBeDefined();
  expect(a.getByText(/args\.1 contient/)).toBeDefined();

  fireEvent.click(screen.getByRole('button', { name: 'Importer' }));
  expect(
    await a.findByText('valeur à remplir, ou ligne à supprimer'),
  ).toBeDefined();
});

test('the eye reveals what is being typed, and the JSON view never holds env', async () => {
  await open('/add');
  await paste({ a: { command: 'x', env: { API_KEY: 'typed-secret' } } });
  const a = card('a');
  const input = a.getByLabelText<HTMLInputElement>('Valeur de API_KEY');
  expect(input.type).toBe('password');
  fireEvent.click(
    a.getByRole('button', { name: 'Révéler la valeur de API_KEY' }),
  );
  expect(input.type).toBe('text');

  fireEvent.click(a.getByRole('button', { name: 'Afficher le JSON brut' }));
  const json = a.getByLabelText<HTMLTextAreaElement>(/JSON de l'entrée/);
  expect(json.value).not.toContain('env');
  expect(json.value).not.toContain('typed-secret');
  fireEvent.change(json, {
    target: { value: '{"command":"x","env":{"A":"b"}}' },
  });
  expect(a.getByRole('alert').textContent).toContain('env');
  expect(
    a
      .getByRole('button', { name: 'Afficher le formulaire' })
      .hasAttribute('disabled'),
  ).toBe(false);
});

test('a collision is replaced after a conflict check, or renamed', async () => {
  const answered: string[] = [];
  const g = await open(
    '/add',
    { echo: { command: 'old' } },
    noteAnswers(answered),
  );
  await paste({ echo: { command: 'new' }, other: { command: 'o' } });
  await waitFor(() =>
    expect(card('echo').getByText(/existe déjà/)).toBeDefined(),
  );

  fireEvent.click(screen.getByRole('button', { name: 'Importer' }));
  await screen.findByText(/choisissez de remplacer ou de renommer/);
  await screen.findByText('Importée : other');
  expect(await readFile(configFile(g), 'utf8')).toContain('"old"');

  fireEvent.click(card('echo').getByLabelText("Remplacer l'entrée existante"));
  await waitFor(() => expect(answered).toContain('GET /api/servers/echo'));
  await waitFor(() => expect(importButton().disabled).toBe(false));
  fireEvent.click(importButton());
  await screen.findByText('Importée : echo');
  const file = await readFile(configFile(g), 'utf8');
  expect(file).toContain('"new"');
  expect(file).not.toContain('"old"');
  expect(g.requests).toContain('PUT /api/servers/echo');
});

test('a replace whose entry changed on disk is refused with 412', async () => {
  const answered: string[] = [];
  const g = await open(
    '/add',
    { echo: { command: 'old' } },
    noteAnswers(answered),
  );
  await paste({ echo: { command: 'new' } });
  await waitFor(() =>
    expect(card('echo').getByText(/existe déjà/)).toBeDefined(),
  );
  fireEvent.click(card('echo').getByLabelText("Remplacer l'entrée existante"));
  await waitFor(() => expect(answered).toContain('GET /api/servers/echo'));
  await waitFor(() => expect(importButton().disabled).toBe(false));
  await writeFile(
    configFile(g),
    JSON.stringify({ mcpServers: { echo: { command: 'by-hand' } } }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Importer' }));
  expect(await screen.findByText(/a changé dans le fichier/)).toBeDefined();
  expect(await readFile(configFile(g), 'utf8')).toContain('by-hand');
});

test('a collision can be renamed', async () => {
  const g = await open('/add', { echo: { command: 'old' } });
  await paste({ echo: { command: 'new' } });
  await waitFor(() =>
    expect(card('echo').getByText(/existe déjà/)).toBeDefined(),
  );
  fireEvent.click(card('echo').getByLabelText("Renommer l'entrée collée"));
  fireEvent.click(screen.getByRole('button', { name: 'Importer' }));
  expect(
    await card('echo').findByText('Ce nom existe déjà : changez-le.'),
  ).toBeDefined();
  type('Nom', 'echo-2');
  fireEvent.click(screen.getByRole('button', { name: 'Importer' }));
  await screen.findByText('Importée : echo-2');
  const file = await readFile(configFile(g), 'utf8');
  expect(file).toContain('"old"');
  expect(file).toContain('"echo-2"');
});

test('a 422 from the Gateway lands on its field', async () => {
  const refuse = (inner: typeof fetch): typeof fetch =>
    Object.assign(
      (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
        init?.method === 'POST' && urlOf(input) === '/api/servers'
          ? Promise.resolve(
              Response.json(
                {
                  error: 'x',
                  errors: [
                    { path: 'entry.command', message: 'refusé en haut' },
                  ],
                },
                { status: 422 },
              ),
            )
          : inner(input, init),
      { preconnect: () => {} },
    );
  await open('/add', {}, refuse);
  await paste({ a: { command: 'npx' } });
  fireEvent.click(screen.getByRole('button', { name: 'Importer' }));
  expect(await card('a').findByText('refusé en haut')).toBeDefined();
  expect(screen.queryByText('Importée : a')).toBeNull();
});

test('an entry from the file opens, masks a likely secret, and moves it into the Vault', async () => {
  const g = await open('/servers/echo', {
    echo: {
      command: 'ping-server',
      env: { API_KEY: 'plain-in-file', MODE: 'fast' },
    },
  });
  const input =
    await screen.findByLabelText<HTMLInputElement>('Valeur de API_KEY');
  expect(input.type).toBe('password');
  expect(
    screen.queryByRole('button', { name: /Révéler la valeur de API_KEY/ }),
  ).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>('Valeur de MODE').type).toBe(
    'text',
  );

  fireEvent.click(
    screen.getByRole('button', { name: 'Déplacer dans le Coffre' }),
  );
  await waitFor(() =>
    expect(g.requests).toContain('POST /api/secrets/import-plaintext'),
  );
  await waitFor(async () =>
    expect(await readFile(configFile(g), 'utf8')).not.toContain(
      'plain-in-file',
    ),
  );
  await waitFor(() => expect(screen.getByText('OK')).toBeDefined());
  await waitFor(() => expect(secretField().value).toBe(''));
});

test('only edited options are written, and a saved secret field comes back empty', async () => {
  const g = await open('/servers/echo', {
    echo: {
      command: 'ping-server',
      env: { API_KEY: `\${secret:echo/API_KEY}` },
    },
  });
  const input =
    await screen.findByLabelText<HTMLInputElement>('Valeur de API_KEY');
  type("Délai d'appel", '90s');
  fireEvent.change(input, { target: { value: 'rotated' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  // The toast can outlive its test, so the write is what this waits for.
  await waitFor(async () =>
    expect(await readFile(configFile(g), 'utf8')).toContain(
      '"callTimeout": "90s"',
    ),
  );
  const file = await readFile(configFile(g), 'utf8');
  expect(file).toContain('"callTimeout": "90s"');
  expect(file).not.toContain('startupTimeout');
  expect(file).not.toContain('rotated');
  await waitFor(() => expect(secretField().value).toBe(''));
  expect(g.requests).toContain('PUT /api/secrets/echo%2FAPI_KEY');
});

test('an invalid entry opens in the JSON view with its error and is repaired from the UI', async () => {
  const g = await open('/servers/bad', {
    bad: { command: 'ping-server', callTimeout: 'soon' },
  });
  const json =
    await screen.findByLabelText<HTMLTextAreaElement>(/JSON de l'entrée/);
  expect(json.value).toContain('soon');
  expect(await screen.findByText('Cette entrée est invalide :')).toBeDefined();

  fireEvent.change(json, {
    target: { value: '{"command":"ping-server","callTimeout":"30s"}' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(async () =>
    expect(await readFile(configFile(g), 'utf8')).toContain('"30s"'),
  );
});

test('an invalid entry lists its errors once, and its warnings apart', async () => {
  await open('/servers/bad', {
    bad: { command: 'ping-server', callTimeout: 'soon', url: 'http://x' },
  });
  await screen.findByText('Cette entrée est invalide :');
  const summary = screen
    .getByText('Cette entrée est invalide :')
    .closest('div') as HTMLElement;
  expect(within(summary).queryByText(/url/)).toBeNull();
  const warnings = (await screen.findByText('Avertissements :')).closest(
    'div',
  ) as HTMLElement;
  expect(warnings.textContent).toContain('url');
  const onPage = screen
    .queryAllByText(/callTimeout/)
    .filter((text) => text.closest('#problems-errors') === null);
  expect(onPage.length).toBeLessThanOrEqual(2);
});

test('a 412 reloads the entry', async () => {
  const g = await open('/servers/echo', { echo: { command: 'ping-server' } });
  await screen.findByLabelText('Commande');
  type('Commande', 'mine');
  await writeFile(
    configFile(g),
    JSON.stringify({ mcpServers: { echo: { command: 'by-hand' } } }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(await screen.findByText(/est rechargée/)).toBeDefined();
  await waitFor(() =>
    expect(screen.getByLabelText<HTMLInputElement>('Commande').value).toBe(
      'by-hand',
    ),
  );
});

test('an env that is not an object is left to the file', async () => {
  await open('/servers/odd', { odd: { command: 'x', env: 'nope' } });
  expect((await screen.findByRole('alert')).textContent).toContain('à la main');
});

const option = (key: string) => {
  const found = entryOptions().find((item) => item.key === key);
  if (found === undefined) throw new Error(`no option ${key}`);
  return found;
};

test('the idle timeout hint reads the global setting, and the built-in value only without it', () => {
  const idle = option('idleTimeout');
  expect(optionHint(idle, '30m')).toEqual({
    hint: 'Par défaut : 30m (réglage global)',
    placeholder: '30m',
  });
  expect(optionHint(idle, undefined)).toEqual({
    hint: `Par défaut : ${idle.default}`,
    placeholder: idle.default ?? '',
  });
});

test('the global idle timeout leaves the other options alone', () => {
  const call = option('callTimeout');
  expect(optionHint(call, '30m').hint).toBe(`Par défaut : ${call.default}`);
  expect(optionHint(option('memoryMax'), '30m')).toEqual({
    hint: 'Sans limite par défaut.',
    placeholder: '',
  });
});
