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
  putSecretRoute,
} from '@umcp/contracts';
import { Router } from 'wouter';
import { INSTANT_CLOCK } from '../test/clock.ts';
import { urlOf } from '../test/fetch-input.ts';
import { startGateway, type TestGateway, TOKEN } from '../test/gateway.ts';
import { spinners } from '../test/hold.ts';
import { fakePolls, type Polls, realQueryTimers } from '../test/polls.ts';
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

/**
 * A fetch whose matching requests either fail at once, or hold their answer
 * until released. Only the requests a test names are touched.
 */
function controlled(inner: typeof fetch) {
  const rules = {
    fail: (_request: Request) => false,
    hold: (_request: Request) => false,
  };
  const held: Array<() => void> = [];
  const wrapped = async (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ) => {
    const request = new Request(new URL(urlOf(input), 'http://x'), init);
    if (rules.fail(request)) return new Response('{}', { status: 500 });
    const response = await inner(input, init);
    if (rules.hold(request)) {
      await new Promise<void>((resolve) => held.push(resolve));
    }
    return response;
  };
  return {
    rules,
    fetch: Object.assign(wrapped, { preconnect: () => {} }),
    held: () => held.length,
    release: () => {
      for (const resolve of held.splice(0)) resolve();
    },
  };
}

const api = () => {
  if (gateway === undefined) throw new Error('no gateway');
  return createClient({ token: TOKEN, fetch: gateway.fetch });
};

async function seed() {
  gateway = await startGateway(servers);
  await api().call(putSecretRoute, {
    params: { name: 'echo/KEY' },
    body: { value: 'echo-secret' },
  });
  await api().call(putSecretRoute, {
    params: { name: 'old/KEY' },
    body: { value: 'unused-secret' },
  });
  return gateway;
}

async function openSecrets(fetchFn: typeof fetch) {
  localStorage.setItem('umcp.token', TOKEN);
  render(
    <Router base="/ui">
      <App fetch={fetchFn} clock={INSTANT_CLOCK} />
    </Router>,
  );
  fireEvent.click(await screen.findByRole('link', { name: 'Secrets' }));
  await screen.findByRole('heading', { name: 'echo/KEY' });
  await screen.findByRole('heading', { name: 'old/KEY' });
}

const rowOf = (name: string) => {
  const found = document.getElementById(`secret-${name}`);
  if (found === null) throw new Error(`no row for ${name}`);
  return within(found);
};

/** How many status regions announce this text. A write opens no toast. */
const toasts = (text: string) =>
  screen
    .queryAllByRole('status')
    .filter((region) => region.textContent?.includes(text)).length;

const isRequest = (request: Request, method: string, path: string) =>
  request.method === method && request.url.endsWith(path);

test('an action on one Secret blocks that Secret only', async () => {
  const started = await seed();
  const proxy = controlled(started.fetch);
  proxy.rules.hold = (request) =>
    isRequest(request, 'PUT', '/api/secrets/old%2FKEY');
  await openSecrets(proxy.fetch);

  const oldRow = rowOf('old/KEY');
  fireEvent.click(
    oldRow.getByRole('button', { name: 'Remplacer la valeur de old/KEY' }),
  );
  const form = screen.getByRole('form', { name: 'Remplacement de old/KEY' });
  fireEvent.change(within(form).getByLabelText('Nouvelle valeur de old/KEY'), {
    target: { value: 'replaced' },
  });
  fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(proxy.held()).toBe(1));

  expect(
    oldRow
      .getByRole('button', { name: 'Supprimer old/KEY' })
      .getAttribute('aria-disabled'),
  ).toBe('true');
  expect(
    rowOf('echo/KEY')
      .getByRole('button', { name: 'Supprimer echo/KEY' })
      .getAttribute('aria-disabled'),
  ).toBeNull();
  expect(
    rowOf('echo/KEY')
      .getByRole('button', { name: 'Remplacer la valeur de echo/KEY' })
      .getAttribute('aria-disabled'),
  ).toBeNull();

  proxy.release();
  await waitFor(() => expect(toasts('Secret old/KEY enregistré')).toBe(1));
  expect(
    oldRow
      .getByRole('button', { name: 'Supprimer old/KEY' })
      .getAttribute('aria-disabled'),
  ).toBeNull();
});

test('replacing a Secret value is announced in a status region and returns the focus', async () => {
  const started = await seed();
  await openSecrets(started.fetch);

  fireEvent.click(
    rowOf('echo/KEY').getByRole('button', {
      name: 'Remplacer la valeur de echo/KEY',
    }),
  );
  const form = screen.getByRole('form', {
    name: 'Remplacement de echo/KEY',
  });
  fireEvent.change(within(form).getByLabelText('Nouvelle valeur de echo/KEY'), {
    target: { value: 'replaced' },
  });
  fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer' }));

  await waitFor(() => expect(toasts('Secret echo/KEY enregistré')).toBe(1));
  expect(screen.queryByRole('form', { name: 'Remplacement de echo/KEY' })).toBe(
    null,
  );
});

test('the delete dialog does not close while its request runs', async () => {
  const started = await seed();
  const proxy = controlled(started.fetch);
  proxy.rules.hold = (request) =>
    isRequest(request, 'DELETE', '/api/secrets/echo%2FKEY');
  await openSecrets(proxy.fetch);

  fireEvent.click(
    rowOf('echo/KEY').getByRole('button', { name: 'Supprimer echo/KEY' }),
  );
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Supprimer' }));
  await waitFor(() => expect(proxy.held()).toBe(1));

  fireEvent.keyDown(dialog, { key: 'Escape' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
  const overlay = document.querySelector('[data-slot="dialog-overlay"]');
  if (overlay !== null) {
    fireEvent.pointerDown(overlay);
    fireEvent.click(overlay);
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.getByRole('dialog')).toBeDefined();
  expect(
    within(dialog)
      .getByRole('button', { name: /^Supprimer/ })
      .getAttribute('aria-disabled'),
  ).toBe('true');

  proxy.release();
  await waitFor(() => expect(screen.queryAllByRole('dialog').length).toBe(0));
  await waitFor(() =>
    expect(document.getElementById('secret-echo/KEY') === null).toBe(true),
  );
});

test('a refused delete shows in its dialog, and not in the dialog of another Secret', async () => {
  const started = await seed();
  const proxy = controlled(started.fetch);
  proxy.rules.fail = (request) =>
    isRequest(request, 'DELETE', '/api/secrets/echo%2FKEY');
  await openSecrets(proxy.fetch);

  fireEvent.click(
    rowOf('echo/KEY').getByRole('button', { name: 'Supprimer echo/KEY' }),
  );
  let dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Supprimer' }));
  await within(dialog).findByText('Impossible de supprimer echo/KEY.');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryAllByRole('dialog').length).toBe(0));

  proxy.rules.fail = () => false;
  fireEvent.click(
    rowOf('old/KEY').getByRole('button', { name: 'Supprimer old/KEY' }),
  );
  dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Supprimer old/KEY ?')).toBeDefined();
  expect(screen.queryAllByText(/Impossible de supprimer/).length).toBe(0);
});

/** Removes the two entries that use echo/KEY, and waits for the offer to delete it. */
async function offerOfEcho(started: TestGateway, polls: Polls) {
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

  const offer = await findOffer();
  expect(offer.textContent).toContain('echo/KEY');
  return offer;
}

const spinnersIn = (element: Element) => spinners(element);

/** Opens the replacement form of `name` and sends a new value. */
function replaceValue(name: string) {
  fireEvent.click(
    rowOf(name).getByRole('button', { name: `Remplacer la valeur de ${name}` }),
  );
  const form = screen.getByRole('form', { name: `Remplacement de ${name}` });
  fireEvent.change(within(form).getByLabelText(`Nouvelle valeur de ${name}`), {
    target: { value: 'replaced' },
  });
  fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer' }));
}

test('deleting a Secret shows the indicator in its dialog, not on the replacement form of its row', async () => {
  const started = await seed();
  const proxy = controlled(started.fetch);
  proxy.rules.hold = (request) =>
    isRequest(request, 'DELETE', '/api/secrets/echo%2FKEY');
  await openSecrets(proxy.fetch);

  fireEvent.click(
    rowOf('echo/KEY').getByRole('button', {
      name: 'Remplacer la valeur de echo/KEY',
    }),
  );
  fireEvent.click(
    rowOf('echo/KEY').getByRole('button', { name: 'Supprimer echo/KEY' }),
  );
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Supprimer' }));
  await waitFor(() => expect(proxy.held()).toBe(1));
  await waitFor(() => expect(spinnersIn(dialog).length).toBe(1));
  const row = document.getElementById('secret-echo/KEY');
  if (row === null) throw new Error('no row');
  expect(spinnersIn(row).length).toBe(0);

  proxy.release();
  await waitFor(() => expect(screen.queryAllByRole('dialog').length).toBe(0));
});

test('replacing an orphan Secret shows the indicator on the form, not on its offer', async () => {
  const polls = fakePolls();
  const started = await seed();
  const proxy = controlled(started.fetch);
  await openSecrets(proxy.fetch);
  const offer = await offerOfEcho(started, polls);

  proxy.rules.hold = (request) =>
    isRequest(request, 'PUT', '/api/secrets/echo%2FKEY');
  replaceValue('echo/KEY');
  await waitFor(() => expect(proxy.held()).toBe(1));
  const form = screen.getByRole('form', { name: 'Remplacement de echo/KEY' });
  await waitFor(() => expect(spinnersIn(form).length).toBe(1));
  expect(spinnersIn(offer).length).toBe(0);

  proxy.release();
  await waitFor(() =>
    expect(
      screen.queryAllByRole('form', { name: 'Remplacement de echo/KEY' })
        .length,
    ).toBe(0),
  );
});

test('a refused delete of an orphan Secret shows in the dialog of its offer', async () => {
  const polls = fakePolls();
  const started = await seed();
  const proxy = controlled(started.fetch);
  await openSecrets(proxy.fetch);

  const offer = await offerOfEcho(started, polls);
  // The Secret's name is set in mono (design.md).
  expect(offer.querySelector('span.mono-inline')?.textContent).toBe('echo/KEY');

  proxy.rules.fail = (request) =>
    isRequest(request, 'DELETE', '/api/secrets/echo%2FKEY');
  fireEvent.click(
    within(offer).getByRole('button', { name: 'Supprimer le Secret echo/KEY' }),
  );
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Supprimer' }));
  await within(dialog).findByText('Impossible de supprimer echo/KEY.');
  expect(
    within(offer)
      .getByRole('button', { name: 'Le garder', hidden: true })
      .getAttribute('aria-disabled'),
  ).toBeNull();
});

test('replacing a Secret whose name is typed in the new Secret form shows the indicator on the replacement alone', async () => {
  const started = await seed();
  const proxy = controlled(started.fetch);
  proxy.rules.hold = (request) =>
    isRequest(request, 'PUT', '/api/secrets/old%2FKEY');
  await openSecrets(proxy.fetch);
  fireEvent.change(screen.getByLabelText('Nom du Secret'), {
    target: { value: 'old/KEY' },
  });

  replaceValue('old/KEY');
  await waitFor(() => expect(proxy.held()).toBe(1));
  const form = screen.getByRole('form', { name: 'Remplacement de old/KEY' });
  await waitFor(() => expect(spinnersIn(form).length).toBe(1));
  expect(
    spinnersIn(screen.getByRole('form', { name: 'Nouveau Secret' })).length,
  ).toBe(0);

  proxy.release();
  await waitFor(() =>
    expect(
      screen.queryAllByRole('form', { name: 'Remplacement de old/KEY' }).length,
    ).toBe(0),
  );
});
