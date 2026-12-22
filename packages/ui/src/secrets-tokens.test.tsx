import { afterEach, beforeEach, expect, test } from 'bun:test';
import { configure } from '@testing-library/dom';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import {
  createClient,
  deleteServerRoute,
  getServerRoute,
  listSecretsRoute,
  listTokensRoute,
  putSecretRoute,
} from '@umcp/contracts';
import { Router } from 'wouter';
import { INSTANT_CLOCK } from '../test/clock.ts';
import {
  startGateway,
  type TestGateway,
  TOKEN,
  TOKEN_NAME,
} from '../test/gateway.ts';
import { fakePolls, realQueryTimers } from '../test/polls.ts';
import { chooseOption } from '../test/select.ts';
import { App } from './app.tsx';

/** The offers to delete an orphan Secret: the live region of the Problems is a status too. */
const offers = () =>
  screen
    .queryAllByRole('status')
    .filter((status) => status.getAttribute('data-slot') === 'alert');

async function findOffer() {
  return waitFor(() => {
    const [offer] = offers();
    if (offer === undefined) throw new Error('no offer yet');
    return offer;
  });
}

configure({ asyncUtilTimeout: 5000 });

const servers = {
  echo: { command: 'ping-server', env: { KEY: `\${secret:echo/KEY}` } },
  twin: { command: 'ping-server', env: { KEY: `\${secret:echo/KEY}` } },
};
const WRITTEN = 'hunter2-written-value';

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/ui/');
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(async () => {
  cleanup();
  realQueryTimers();
  history.replaceState(null, '', '/ui/');
  await gateway?.close();
  gateway = undefined;
});

const api = () => {
  if (gateway === undefined) throw new Error('no gateway');
  return createClient({ token: TOKEN, fetch: gateway.fetch });
};

async function openOn(screenName: 'Secrets' | 'Jetons') {
  gateway = await startGateway(servers);
  await api().call(putSecretRoute, {
    params: { name: 'echo/KEY' },
    body: { value: 'echo-secret' },
  });
  await api().call(putSecretRoute, {
    params: { name: 'old/KEY' },
    body: { value: 'unused-secret' },
  });
  localStorage.setItem('umcp.token', TOKEN);
  render(
    <Router base="/ui">
      <App fetch={gateway.fetch} clock={INSTANT_CLOCK} />
    </Router>,
  );
  fireEvent.click(await screen.findByRole('link', { name: screenName }));
  return gateway;
}

const secretRow = (name: string) => {
  const found = document.getElementById(`secret-${name}`);
  if (found === null) throw new Error(`no row for ${name}`);
  return within(found);
};

test('the Secrets list shows name, dates, entries and state, and flags an orphan', async () => {
  await openOn('Secrets');
  await screen.findByRole('heading', { name: 'echo/KEY' });

  const used = secretRow('echo/KEY');
  expect(used.getByText('OK')).toBeDefined();
  expect(used.getByText('echo, twin')).toBeDefined();
  expect(used.getByText('Créé')).toBeDefined();
  expect(used.getByText('Modifié')).toBeDefined();

  const orphan = secretRow('old/KEY');
  expect(orphan.getByText('Orphelin')).toBeDefined();
  expect(
    orphan.getByText(/Aucune entrée ne référence ce Secret/),
  ).toBeDefined();
  expect(document.body.textContent).not.toContain('echo-secret');
});

test('writing a value sends it, then the field is empty and nothing shows it', async () => {
  const started = await openOn('Secrets');
  await screen.findByRole('heading', { name: 'echo/KEY' });

  fireEvent.change(screen.getByLabelText('Nom du Secret'), {
    target: { value: 'fresh/TOKEN' },
  });
  const field = screen.getByLabelText<HTMLInputElement>('Valeur');
  expect(field.type).toBe('password');
  fireEvent.change(field, { target: { value: WRITTEN } });
  fireEvent.click(
    screen.getByRole('button', { name: 'Afficher la valeur saisie' }),
  );
  expect(field.type).toBe('text');
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

  await screen.findByRole('heading', { name: 'fresh/TOKEN' });
  expect(started.requests).toContain('PUT /api/secrets/fresh%2FTOKEN');
  expect(screen.getByLabelText<HTMLInputElement>('Valeur').value).toBe('');
  expect(document.body.innerHTML).not.toContain(WRITTEN);
});

test('replacing a value of a listed Secret goes through its own form', async () => {
  const started = await openOn('Secrets');
  await screen.findByRole('heading', { name: 'old/KEY' });

  fireEvent.click(
    screen.getByRole('button', { name: 'Remplacer la valeur de old/KEY' }),
  );
  fireEvent.change(screen.getByLabelText('Nouvelle valeur de old/KEY'), {
    target: { value: WRITTEN },
  });
  fireEvent.click(
    within(
      screen.getByRole('form', { name: 'Remplacement de old/KEY' }),
    ).getByRole('button', { name: 'Enregistrer' }),
  );

  await waitFor(
    () =>
      expect(
        screen.queryAllByLabelText('Nouvelle valeur de old/KEY').length,
      ).toBe(0),
    { timeout: 5000 },
  );
  expect(started.requests).toContain('PUT /api/secrets/old%2FKEY');
  expect(document.body.innerHTML).not.toContain(WRITTEN);
});

test('deleting a referenced Secret lists the entries that become config_missing', async () => {
  const started = await openOn('Secrets');
  await screen.findByRole('heading', { name: 'echo/KEY' });

  fireEvent.click(screen.getByRole('button', { name: 'Supprimer echo/KEY' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Supprimer echo/KEY ?')).toBeDefined();
  expect(within(dialog).getByText('echo')).toBeDefined();
  expect(within(dialog).getByText('twin')).toBeDefined();
  expect(started.requests).not.toContain('DELETE /api/secrets/echo%2FKEY');

  fireEvent.click(within(dialog).getByRole('button', { name: 'Supprimer' }));
  await waitFor(() =>
    expect(started.requests).toContain('DELETE /api/secrets/echo%2FKEY'),
  );
  await waitFor(() =>
    expect(document.getElementById('secret-echo/KEY') === null).toBe(true),
  );
  const { secrets } = await api().call(listSecretsRoute);
  expect(secrets.map(({ name }) => name)).toEqual(['old/KEY']);
});

test('cancelling the confirmation keeps the Secret', async () => {
  const started = await openOn('Secrets');
  await screen.findByRole('heading', { name: 'old/KEY' });
  fireEvent.click(screen.getByRole('button', { name: 'Supprimer old/KEY' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryAllByRole('dialog').length).toBe(0));
  expect(started.requests).not.toContain('DELETE /api/secrets/old%2FKEY');
});

test('removing the last entry that uses a Secret offers to delete it', async () => {
  const polls = fakePolls();
  const started = await openOn('Secrets');
  expect(offers().length).toBe(0);
  await screen.findByRole('heading', { name: 'echo/KEY' });
  expect(offers().length).toBe(0);

  for (const name of ['echo', 'twin']) {
    const { headers } = await api().callWithHeaders(getServerRoute, {
      params: { name },
    });
    const timers = started.platform.pendingTimers;
    await api().call(deleteServerRoute, {
      params: { name },
      headers: { 'if-match': headers.get('etag') ?? '' },
    });
    // The reload waits on the watcher's debounce, armed when the file event
    // lands. Under load it lands after the DELETE answers, and a clock moved
    // before it would leave the reload pending for good.
    await waitFor(() =>
      expect(started.platform.pendingTimers).toBeGreaterThan(timers),
    );
    await started.platform.advance(200);
    await started.gateway.settled();
  }
  polls.next();

  const offer = await findOffer();
  expect(offer.textContent).toContain('echo/KEY');
  // The Secret that was an orphan on arrival is flagged in its row, not offered.
  expect(offer.textContent).not.toContain('old/KEY');

  fireEvent.click(
    within(offer).getByRole('button', { name: 'Supprimer le Secret echo/KEY' }),
  );
  await waitFor(() => expect(offers().length).toBe(0));
  const { secrets } = await api().call(listSecretsRoute);
  expect(secrets.map(({ name }) => name)).toEqual(['old/KEY']);
});

test('the Jetons list says when a Jeton was last used, and a new one has not been', async () => {
  await openOn('Jetons');
  const own = (
    await screen.findByRole('heading', { name: TOKEN_NAME })
  ).closest('li');
  if (own === null) throw new Error('no row');
  expect(within(own).getByText('Utilisé par cette UI')).toBeDefined();
  expect(within(own).queryAllByText(/pas encore utilisé/).length).toBe(0);

  fireEvent.change(screen.getByLabelText('Nom du Jeton'), {
    target: { value: 'agent-ci' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Créer un Jeton' }));

  const shown = await screen.findByTestId('created-token');
  expect(shown.textContent?.length).toBeGreaterThan(20);
  const value = shown.textContent ?? '';
  const row = (
    await screen.findByRole('heading', { name: 'agent-ci' })
  ).closest('li');
  expect(
    within(row as HTMLElement).getByText(
      /pas encore utilisé depuis le démarrage/,
    ),
  ).toBeDefined();

  fireEvent.click(screen.getByRole('button', { name: "J'ai copié le Jeton" }));
  expect(screen.queryAllByTestId('created-token').length).toBe(0);
  expect(document.body.innerHTML).not.toContain(value);
  const { tokens } = await api().call(listTokensRoute);
  expect(tokens.map(({ name }) => name).sort()).toEqual([
    'agent-ci',
    TOKEN_NAME,
  ]);
});

test('a name already taken is reported', async () => {
  await openOn('Jetons');
  await screen.findByRole('heading', { name: TOKEN_NAME });
  fireEvent.change(screen.getByLabelText('Nom du Jeton'), {
    target: { value: TOKEN_NAME },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Créer un Jeton' }));
  expect((await screen.findByRole('alert')).textContent).toContain(
    'porte déjà ce nom',
  );
});

test('a Jeton name the pattern rejects says why, starting with the first character', async () => {
  await openOn('Jetons');
  await screen.findByRole('heading', { name: TOKEN_NAME });
  fireEvent.change(screen.getByLabelText('Nom du Jeton'), {
    target: { value: '-ci' },
  });
  expect((await screen.findByRole('alert')).textContent).toContain(
    'en commençant par une lettre ou un chiffre',
  );
  expect(screen.getByRole('button', { name: 'Créer un Jeton' })).toHaveProperty(
    'disabled',
    true,
  );
});

test('another Jeton is revoked at once', async () => {
  const started = await openOn('Jetons');
  await screen.findByRole('heading', { name: TOKEN_NAME });
  fireEvent.change(screen.getByLabelText('Nom du Jeton'), {
    target: { value: 'agent-ci' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Créer un Jeton' }));
  await screen.findByRole('heading', { name: 'agent-ci' });

  fireEvent.click(screen.getByRole('button', { name: 'Révoquer agent-ci' }));
  await waitFor(() =>
    expect(screen.queryAllByRole('heading', { name: 'agent-ci' }).length).toBe(
      0,
    ),
  );
  expect(started.requests).toContain('DELETE /api/tokens/agent-ci');
  expect(screen.queryAllByRole('dialog').length).toBe(0);
});

test('revoking the Jeton just created clears its value from the page', async () => {
  const started = await openOn('Jetons');
  await screen.findByRole('heading', { name: TOKEN_NAME });
  fireEvent.change(screen.getByLabelText('Nom du Jeton'), {
    target: { value: 'agent-ci' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Créer un Jeton' }));
  await screen.findByTestId('created-token');

  fireEvent.click(screen.getByRole('button', { name: 'Révoquer agent-ci' }));
  await waitFor(() =>
    expect(screen.queryAllByTestId('created-token').length).toBe(0),
  );
  expect(screen.queryAllByRole('button', { name: /Copier/ }).length).toBe(0);
  expect(started.requests).toContain('DELETE /api/tokens/agent-ci');
});

test('revoking the Jeton the UI uses asks first, then sends the operator to the login page', async () => {
  const started = await openOn('Jetons');
  await screen.findByRole('heading', { name: TOKEN_NAME });

  fireEvent.click(
    screen.getByRole('button', { name: `Révoquer ${TOKEN_NAME}` }),
  );
  const dialog = await screen.findByRole('dialog');
  expect(started.requests).not.toContain(`DELETE /api/tokens/${TOKEN_NAME}`);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryAllByRole('dialog').length).toBe(0));
  expect(started.requests).not.toContain(`DELETE /api/tokens/${TOKEN_NAME}`);

  fireEvent.click(
    screen.getByRole('button', { name: `Révoquer ${TOKEN_NAME}` }),
  );
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Révoquer quand même',
    }),
  );
  expect(await screen.findByLabelText('Jeton')).toBeDefined();
  expect(started.requests).toContain(`DELETE /api/tokens/${TOKEN_NAME}`);
});

test('the openapi switch writes the setting and shows the URL of the document', async () => {
  const started = await openOn('Jetons');
  const toggle = await screen.findByRole('switch', {
    name: 'Document OpenAPI',
  });
  await waitFor(() => expect(toggle.hasAttribute('disabled')).toBe(false));
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(screen.queryAllByTestId('openapi-url').length).toBe(0);

  const timers = started.platform.pendingTimers;
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(started.requests).toContain('PATCH /api/settings'),
  );
  expect((await screen.findByTestId('openapi-url')).textContent).toBe(
    'http://127.0.0.1:7337/api/openapi.json',
  );
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  // The Gateway serves the setting once the watcher reloads the file: a clock
  // moved before the file event lands would leave that reload pending.
  await waitFor(() =>
    expect(started.platform.pendingTimers).toBeGreaterThan(timers),
  );
  await started.platform.advance(200);
  await started.gateway.settled();
  const served = await started.fetch('/api/openapi.json', {
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  expect(served.status).toBe(200);
}, 15_000);

test('the global settings write idleTimeout and logLevel', async () => {
  const started = await openOn('Jetons');
  const input = await screen.findByLabelText("Délai d'inactivité");
  await waitFor(() => expect(input.hasAttribute('disabled')).toBe(false));
  expect((input as HTMLInputElement).value).toBe('10m');

  fireEvent.change(input, { target: { value: 'soon' } });
  expect(await screen.findByText(/Ni une durée/)).toBeDefined();
  fireEvent.change(input, { target: { value: 'never' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() =>
    expect(started.requests).toContain('PATCH /api/settings'),
  );
  await waitFor(() => expect((input as HTMLInputElement).value).toBe('never'));

  const level = await screen.findByLabelText('Niveau de journal');
  await chooseOption(level, 'debug');
  await waitFor(() => expect(level.textContent).toBe('debug'));
  expect(
    started.requests.filter((r) => r === 'PATCH /api/settings').length,
  ).toBe(2);
}, 15_000);

test('the global Problems banner shows on the Secrets screen, and a Secret Problem leads to its row', async () => {
  gateway = await startGateway(servers);
  await api().call(putSecretRoute, {
    params: { name: 'echo/KEY' },
    body: { value: 'abc' },
  });
  localStorage.setItem('umcp.token', TOKEN);
  history.replaceState(null, '', '/ui/tokens');
  render(
    <Router base="/ui">
      <App fetch={gateway.fetch} clock={INSTANT_CLOCK} />
    </Router>,
  );
  fireEvent.click(
    await screen.findByRole('button', { name: '1 avertissement' }),
  );
  const list = document.getElementById('problems-warnings');
  if (list === null) throw new Error('the warnings are folded');
  fireEvent.click(
    within(list).getByRole('button', { name: /Secret echo\/KEY/ }),
  );
  await screen.findByRole('heading', { name: 'echo/KEY' });
  await waitFor(() =>
    expect(document.activeElement?.id).toBe('secret-echo/KEY'),
  );
  expect(screen.getByRole('button', { name: '1 avertissement' })).toBeDefined();
  expect(document.querySelector('header')?.className).toContain('flex-wrap');
});
