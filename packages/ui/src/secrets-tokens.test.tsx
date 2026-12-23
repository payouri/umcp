import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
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
  getSettingsRoute,
  listSecretsRoute,
  listTokensRoute,
  putSecretRoute,
  deleteTokenRoute,
  patchSettingsRoute,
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

/** `refuses` answers 500 to every request whose JSON body it matches. */
async function openOn(
  screenName: 'Secrets' | 'Jetons' | 'Réglages',
  refuses: (body: string) => boolean = () => false,
  options: Parameters<typeof startGateway>[2] = {},
) {
  gateway = await startGateway(servers, undefined, options);
  const { fetch: toGateway } = gateway;
  const doFetch = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      typeof init?.body === 'string' && refuses(init.body)
        ? Promise.resolve(new Response('{}', { status: 500 }))
        : toGateway(input, init),
    { preconnect: () => {} },
  );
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
      <App fetch={doFetch} clock={INSTANT_CLOCK} />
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

test('the Secrets list shows name, dates, entries and state, and shows an unused one neutrally', async () => {
  await openOn('Secrets');
  await screen.findByRole('heading', { name: 'echo/KEY' });

  const used = secretRow('echo/KEY');
  expect(used.getByText('OK')).toBeDefined();
  expect(used.getByText('echo, twin')).toBeDefined();
  expect(used.getByText('Créé')).toBeDefined();
  expect(used.getByText('Modifié')).toBeDefined();

  const orphan = secretRow('old/KEY');
  expect(orphan.getByText('Inutilisé')).toBeDefined();
  expect(orphan.getByText("Aucune entrée ne l'utilise encore.")).toBeDefined();
  expect(orphan.queryByText(/Vous pouvez le supprimer/)).toBeNull();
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

test('a Secret that a header of the collector cites is used, and its deletion says so', async () => {
  const polls = fakePolls();
  const started = await openOn('Secrets');
  await screen.findByRole('heading', { name: 'old/KEY' });
  const timers = started.platform.pendingTimers;
  await api().call(patchSettingsRoute, {
    body: {
      otel: {
        endpoint: 'http://127.0.0.1:9',
        headers: { Authorization: `\${secret:old/KEY}` },
      },
    },
  });
  // As above: the clock moves once the reload has armed its debounce.
  await waitFor(() =>
    expect(started.platform.pendingTimers).toBeGreaterThan(timers),
  );
  await started.platform.advance(200);
  await started.gateway.settled();
  polls.next();
  await screen.findByRole('heading', { name: 'old/KEY' });
  await waitFor(() =>
    expect(secretRow('old/KEY').queryByText('Inutilisé')).toBeNull(),
  );
  const row = document.getElementById('secret-old/KEY');
  expect(row?.textContent).toContain(
    'Envoyé avec les logs et les traces dans l’en-tête Authorization du Collecteur.',
  );

  fireEvent.click(screen.getByRole('button', { name: 'Supprimer old/KEY' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toContain(
    'L’export des logs et des traces s’arrêtera : ce Secret remplit l’en-tête Authorization du Collecteur.',
  );
  expect(dialog.textContent).not.toContain('config_missing');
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
  const dialog = await screen.findByRole('dialog');
  // Nothing is deleted before the confirmation.
  expect((await api().call(listSecretsRoute)).secrets.length).toBe(2);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Supprimer' }));
  await waitFor(() => expect(offer.isConnected).toBe(false));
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
    'Commencez par une lettre ou un chiffre.',
  );
  expect(screen.getByRole('button', { name: 'Créer un Jeton' })).toHaveProperty(
    'disabled',
    false,
  );
});

test('another Jeton is revoked once the dialog is confirmed, and not before', async () => {
  const started = await openOn('Jetons');
  await screen.findByRole('heading', { name: TOKEN_NAME });
  fireEvent.change(screen.getByLabelText('Nom du Jeton'), {
    target: { value: 'agent-ci' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Créer un Jeton' }));
  await screen.findByRole('heading', { name: 'agent-ci' });

  fireEvent.click(screen.getByRole('button', { name: 'Révoquer agent-ci' }));
  const dialog = await screen.findByRole('dialog');
  expect(
    within(dialog).getByRole('heading', {
      name: 'Révoquer le Jeton agent-ci ?',
    }),
  ).toBeDefined();
  expect(dialog.textContent).toContain(
    'pas encore utilisé depuis le démarrage',
  );
  expect(dialog.textContent).toContain(
    "Les Sessions qui l'utilisent perdront l'accès",
  );
  expect(dialog.textContent).toContain('définitive');
  expect(dialog.textContent).not.toContain('page de connexion');
  expect(started.requests).not.toContain('DELETE /api/tokens/agent-ci');

  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryAllByRole('dialog').length).toBe(0));
  expect(started.requests).not.toContain('DELETE /api/tokens/agent-ci');

  fireEvent.click(screen.getByRole('button', { name: 'Révoquer agent-ci' }));
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Révoquer',
    }),
  );
  await waitFor(() =>
    expect(screen.queryAllByRole('heading', { name: 'agent-ci' }).length).toBe(
      0,
    ),
  );
  expect(started.requests).toContain('DELETE /api/tokens/agent-ci');
  await waitFor(() => expect(screen.queryAllByRole('dialog').length).toBe(0));
});

test('a failed revocation shows in the dialog, which stays open', async () => {
  const started = await openOn('Jetons');
  await screen.findByRole('heading', { name: TOKEN_NAME });
  fireEvent.change(screen.getByLabelText('Nom du Jeton'), {
    target: { value: 'agent-ci' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Créer un Jeton' }));
  await screen.findByRole('heading', { name: 'agent-ci' });
  // Revoked behind the page's back: the Gateway now answers 404.
  await api().call(deleteTokenRoute, { params: { name: 'agent-ci' } });

  fireEvent.click(screen.getByRole('button', { name: 'Révoquer agent-ci' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Révoquer' }));
  expect((await within(dialog).findByRole('alert')).textContent).toContain(
    'Impossible de révoquer agent-ci.',
  );
  expect(screen.queryAllByRole('dialog').length).toBe(1);
  expect(started.requests).toContain('DELETE /api/tokens/agent-ci');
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
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Révoquer',
    }),
  );
  await waitFor(() =>
    expect(screen.queryAllByTestId('created-token').length).toBe(0),
  );
  expect(screen.queryAllByRole('button', { name: /Copier/ }).length).toBe(0);
  expect(started.requests).toContain('DELETE /api/tokens/agent-ci');
});

test('revoking the Jeton the UI uses asks first, says the UI will lose its access, then sends the operator to the login page', async () => {
  const started = await openOn('Jetons');
  await screen.findByRole('heading', { name: TOKEN_NAME });

  fireEvent.click(
    screen.getByRole('button', { name: `Révoquer ${TOKEN_NAME}` }),
  );
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toContain('page de connexion');
  expect(started.requests).not.toContain(`DELETE /api/tokens/${TOKEN_NAME}`);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryAllByRole('dialog').length).toBe(0));
  expect(started.requests).not.toContain(`DELETE /api/tokens/${TOKEN_NAME}`);

  fireEvent.click(
    screen.getByRole('button', { name: `Révoquer ${TOKEN_NAME}` }),
  );
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Révoquer',
    }),
  );
  expect(await screen.findByLabelText('Jeton')).toBeDefined();
  expect(started.requests).toContain(`DELETE /api/tokens/${TOKEN_NAME}`);
});

test('a new Jeton comes with the value to set in UMCP_TOKEN and the command that reads it', async () => {
  await openOn('Jetons');
  await screen.findByRole('heading', { name: TOKEN_NAME });
  fireEvent.change(screen.getByLabelText('Nom du Jeton'), {
    target: { value: 'agent-ci' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Créer un Jeton' }));

  const value = (await screen.findByTestId('created-token')).textContent ?? '';
  const command = screen.getByTestId('connect-command').textContent ?? '';
  expect(command).toBe(
    `claude mcp add --transport http --scope user umcp ${window.location.origin}/mcp \\\n  --header 'Authorization: Bearer \${UMCP_TOKEN}'`,
  );
  expect(command).not.toContain(value);
  expect(
    screen.getByRole('button', { name: 'Copier la commande' }),
  ).toBeDefined();
  expect(
    screen.getByRole('button', { name: 'Copier le Jeton agent-ci' }),
  ).toBeDefined();
});

test('the Jetons screen no longer carries the global settings', async () => {
  await openOn('Jetons');
  await screen.findByRole('heading', { name: TOKEN_NAME });
  expect(screen.queryByLabelText("Délai d'inactivité")).toBeNull();
  expect(screen.queryByLabelText('Niveau de journal')).toBeNull();
  expect(screen.queryByLabelText('Document OpenAPI')).toBeNull();
});

test('the openapi box is saved with the one button, which then shows the URL of the document', async () => {
  const started = await openOn('Réglages');
  const box = await screen.findByRole('checkbox', {
    name: 'Document OpenAPI',
  });
  const save = screen.getByRole('button', { name: 'Enregistrer' });
  await waitFor(() => expect(box.getAttribute('aria-disabled')).toBeNull());
  expect((box as HTMLInputElement).checked).toBe(false);
  expect(screen.queryAllByTestId('openapi-url').length).toBe(0);

  const timers = started.platform.pendingTimers;
  fireEvent.click(box);
  // Checked but not saved: no URL yet, and nothing sent.
  expect(screen.queryAllByTestId('openapi-url').length).toBe(0);
  expect(started.requests).not.toContain('PATCH /api/settings');
  fireEvent.click(save);
  await waitFor(() =>
    expect(started.requests).toContain('PATCH /api/settings'),
  );
  expect((await screen.findByTestId('openapi-url')).textContent).toBe(
    'http://127.0.0.1:7337/api/openapi.json',
  );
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

test('saving sends the changed settings only, and the delay is checked before it can be saved', async () => {
  const started = await openOn('Réglages');
  const input = await screen.findByLabelText("Délai d'inactivité");
  const save = screen.getByRole('button', { name: 'Enregistrer' });
  await waitFor(() => expect(input.getAttribute('aria-disabled')).toBeNull());
  expect((input as HTMLInputElement).value).toBe('10m');
  fireEvent.click(save);
  expect(await screen.findByText('Aucun réglage n’a changé.')).toBeDefined();

  fireEvent.change(input, { target: { value: 'soon' } });
  const reason = await screen.findByText(/ou never pour ne jamais/);
  expect(input.getAttribute('aria-describedby')).toContain(reason.id);
  fireEvent.click(save);
  await waitFor(() => expect(document.activeElement).toBe(input));
  expect(started.requests).not.toContain('PATCH /api/settings');
  fireEvent.change(input, { target: { value: 'never' } });
  fireEvent.click(save);
  await waitFor(() =>
    expect(started.requests.filter((r) => r === 'PATCH /api/settings')).toEqual(
      ['PATCH /api/settings'],
    ),
  );
  await waitFor(() => expect(save.hasAttribute('aria-disabled')).toBe(false));

  const level = await screen.findByLabelText('Niveau de journal');
  await chooseOption(level, 'debug');
  await waitFor(() => expect(level.textContent).toBe('debug'));
  expect(
    started.requests.filter((r) => r === 'PATCH /api/settings').length,
  ).toBe(1);
  fireEvent.click(save);
  await waitFor(() =>
    expect(
      started.requests.filter((r) => r === 'PATCH /api/settings').length,
    ).toBe(2),
  );
}, 15_000);

test('the memory ceiling shows 1G, blocks a refused value and saves a new one', async () => {
  await openOn('Réglages');
  const input = await screen.findByLabelText<HTMLInputElement>(
    'Mémoire maximale du Gateway',
  );
  const save = screen.getByRole('button', { name: 'Enregistrer' });
  await waitFor(() => expect(input.getAttribute('aria-disabled')).toBeNull());
  expect(input.value).toBe('1G');
  expect(input.getAttribute('aria-describedby')).toBe('gateway-memory-help');

  fireEvent.change(input, { target: { value: '255M' } });
  const reason = await screen.findByText(/Il faut un nombre/);
  expect(input.getAttribute('aria-describedby')).toBe(reason.id);
  fireEvent.click(save);
  await waitFor(() => expect(document.activeElement).toBe(input));
  expect((await api().call(getSettingsRoute)).gatewayMemoryMax).toBeUndefined();

  fireEvent.change(input, { target: { value: '1536M' } });
  fireEvent.click(save);
  expect(await screen.findByText('Réglages enregistrés.')).toBeDefined();
  expect((await api().call(getSettingsRoute)).gatewayMemoryMax).toBe('1536M');
}, 15_000);

test('a ceiling saved but not applied shows under the field, in French', async () => {
  const started = await openOn('Réglages');
  const input = await screen.findByLabelText<HTMLInputElement>(
    'Mémoire maximale du Gateway',
  );
  await waitFor(() => expect(input.getAttribute('aria-disabled')).toBeNull());
  const timers = started.platform.pendingTimers;
  fireEvent.change(input, { target: { value: '2G' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() =>
    expect(started.platform.pendingTimers).toBeGreaterThan(timers),
  );
  await started.platform.advance(200);
  await started.gateway.settled();

  // The fake Gateway runs in process-group mode: the key is ignored.
  await waitFor(
    () =>
      expect(input.getAttribute('aria-describedby')).toContain(
        'gateway-memory-problems',
      ),
    { timeout: 8000 },
  );
  expect(document.getElementById('gateway-memory-problems')?.textContent).toBe(
    'gatewayMemoryMax est ignoré en mode groupe de processus',
  );
}, 15_000);

test('a ceiling too low and a failed write show under the field and in the banner', async () => {
  await openOn('Réglages', undefined, {
    config: { settings: { gatewayMemoryMax: '256M' } },
    platform: {
      isolation: 'cgroup',
      gatewayUsedMemoryBytes: 300 * 1024 ** 2,
      gatewayMemoryLimitError: 'EACCES',
    },
  });
  await screen.findByLabelText('Mémoire maximale du Gateway');
  const texts = [
    'le memory.max du Gateway n’a pas pu être écrit, une fuite n’est donc pas plafonnée : EACCES',
    'gatewayMemoryMax 256M est sous les 300M que le Gateway utilise : aucun plafond n’est écrit',
  ];
  const under = await waitFor(() => {
    const list = document.getElementById('gateway-memory-problems');
    if (list === null) throw new Error('no Problem yet');
    return list;
  });
  expect(
    [...under.querySelectorAll('li')].map((item) => item.textContent),
  ).toEqual(texts);
  const toggle = document.querySelector('[aria-controls="problems-warnings"]');
  if (toggle?.getAttribute('aria-expanded') === 'false') {
    fireEvent.click(toggle);
  }
  for (const text of texts) {
    await waitFor(() =>
      expect(screen.getAllByText(text, { exact: false })).toHaveLength(2),
    );
  }
}, 15_000);

test('a setting that does not go through is named, and the others are saved', async () => {
  await openOn('Réglages', (body) => body.includes('logLevel'));
  const input = await screen.findByLabelText("Délai d'inactivité");
  const level = screen.getByLabelText('Niveau de journal');
  const save = screen.getByRole('button', { name: 'Enregistrer' });
  await waitFor(() => expect(input.getAttribute('aria-disabled')).toBeNull());

  fireEvent.change(input, { target: { value: 'never' } });
  await chooseOption(level, 'debug');
  fireEvent.click(save);
  expect((await screen.findByRole('alert')).textContent).toBe(
    "Le réglage « Niveau de journal » n'a pas été enregistré.",
  );
  const settings = await api().call(getSettingsRoute);
  expect(settings.idleTimeout).toBe('never');
  expect(settings.logLevel).not.toBe('debug');
  expect(level.textContent).toBe('debug');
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

test('a value of 1 to 7 characters is warned about in both forms, and still saves', async () => {
  const started = await openOn('Secrets');
  await screen.findByRole('heading', { name: 'echo/KEY' });
  const warning = () => screen.queryByText(/Valeur courte/);

  const value = screen.getByLabelText('Valeur');
  expect(warning()).toBeNull();
  fireEvent.change(value, { target: { value: '1234567' } });
  expect(warning()).not.toBeNull();
  expect(value.getAttribute('aria-describedby')).toBe(warning()?.id ?? '');
  // The value is masked all the same: only the reliability is in doubt.
  expect(warning()?.textContent).toContain('masquée dans les journaux');
  const line = warning();
  expect(value.getAttribute('aria-invalid')).toBeNull();
  fireEvent.change(value, { target: { value: '12345678' } });
  expect(warning()).toBeNull();
  // The same line under the field, before and after: nothing on the page moves.
  expect(line?.textContent).toContain('8 caractères au moins');
  fireEvent.change(value, { target: { value: '' } });
  expect(warning()).toBeNull();

  fireEvent.change(screen.getByLabelText('Nom du Secret'), {
    target: { value: 'short/KEY' },
  });
  fireEvent.change(value, { target: { value: 'abc' } });
  const save = screen.getByRole('button', { name: 'Enregistrer' });
  expect(save.getAttribute('aria-disabled')).toBeNull();
  fireEvent.click(save);
  await screen.findByRole('heading', { name: 'short/KEY' });
  expect(started.requests).toContain('PUT /api/secrets/short%2FKEY');

  fireEvent.click(
    screen.getByRole('button', { name: 'Remplacer la valeur de old/KEY' }),
  );
  fireEvent.change(screen.getByLabelText('Nouvelle valeur de old/KEY'), {
    target: { value: 'abc' },
  });
  expect(screen.queryAllByText(/Valeur courte/).length).toBe(1);
  expect(
    screen
      .getByLabelText('Nouvelle valeur de old/KEY')
      .getAttribute('aria-describedby'),
  ).toBe('value-old/KEY-help');
});

test('the card of a Secret with a too short Problem warns, and no other card does', async () => {
  const polls = fakePolls();
  await openOn('Secrets');
  await screen.findByRole('heading', { name: 'old/KEY' });
  fireEvent.change(screen.getByLabelText('Nom du Secret'), {
    target: { value: 'tiny/KEY' },
  });
  fireEvent.change(screen.getByLabelText('Valeur'), {
    target: { value: 'abc' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await screen.findByRole('heading', { name: 'tiny/KEY' });
  polls.next();
  const tiny = secretRow('tiny/KEY');
  await tiny.findByText(/Ce Secret est très court/, {}, { timeout: 5000 });
  expect(secretRow('old/KEY').queryByText(/très court/)).toBeNull();
});

test('creating a Secret opens no toast, scrolls its card into view and announces it', async () => {
  const scrolled = spyOn(Element.prototype, 'scrollIntoView');
  await openOn('Secrets');
  await screen.findByRole('heading', { name: 'echo/KEY' });
  fireEvent.change(screen.getByLabelText('Nom du Secret'), {
    target: { value: 'fresh/TOKEN' },
  });
  fireEvent.change(screen.getByLabelText('Valeur'), {
    target: { value: WRITTEN },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  const heading = await screen.findByRole('heading', { name: 'fresh/TOKEN' });
  await waitFor(() =>
    expect(
      scrolled.mock.contexts.some(
        (element) => element === heading.closest('li'),
      ),
    ).toBe(true),
  );
  expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' });
  scrolled.mockRestore();
  await waitFor(() =>
    expect(
      screen
        .getAllByRole('status')
        .some(
          (region) => region.textContent === 'Secret fresh/TOKEN enregistré.',
        ),
    ).toBe(true),
  );
  expect(
    [...document.querySelectorAll('[data-sonner-toast]')].filter((toast) =>
      toast.textContent?.includes('fresh/TOKEN'),
    ).length,
  ).toBe(0);
});

test('replacing a value puts the focus back on the card button', async () => {
  await openOn('Secrets');
  await screen.findByRole('heading', { name: 'old/KEY' });
  const open = screen.getByRole('button', {
    name: 'Remplacer la valeur de old/KEY',
  });
  fireEvent.click(open);
  fireEvent.change(screen.getByLabelText('Nouvelle valeur de old/KEY'), {
    target: { value: WRITTEN },
  });
  fireEvent.click(
    within(
      screen.getByRole('form', { name: 'Remplacement de old/KEY' }),
    ).getByRole('button', { name: 'Enregistrer' }),
  );
  await waitFor(() => expect(document.activeElement).toBe(open));
});

test('cancelling the orphan offer confirmation keeps the Secret', async () => {
  const polls = fakePolls();
  const started = await openOn('Secrets');
  await screen.findByRole('heading', { name: 'echo/KEY' });
  for (const name of ['echo', 'twin']) {
    const { headers } = await api().callWithHeaders(getServerRoute, {
      params: { name },
    });
    const timers = started.platform.pendingTimers;
    await api().call(deleteServerRoute, {
      params: { name },
      headers: { 'if-match': headers.get('etag') ?? '' },
    });
    await waitFor(() =>
      expect(started.platform.pendingTimers).toBeGreaterThan(timers),
    );
    await started.platform.advance(200);
    await started.gateway.settled();
  }
  polls.next();
  const offer = (
    await screen.findByText(/Plus aucune entrée n'utilise/)
  ).closest('output');
  if (offer === null) throw new Error('no offer');
  fireEvent.click(
    within(offer).getByRole('button', { name: 'Supprimer le Secret echo/KEY' }),
  );
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText(/La valeur sera perdue/)).toBeDefined();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryAllByRole('dialog').length).toBe(0));
  expect(started.requests).not.toContain('DELETE /api/secrets/echo%2FKEY');
});
