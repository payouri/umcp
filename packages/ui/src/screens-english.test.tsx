import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { configure } from '@testing-library/dom';
import {
  cleanup,
  fireEvent,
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
import { type TestGateway, TOKEN } from '../test/gateway.ts';
import { openApp } from '../test/open-app.tsx';
import { fakePolls, realQueryTimers } from '../test/polls.ts';

configure({ asyncUtilTimeout: 20_000 });

/** A letter French writes and English does not. */
const FRENCH = /[àâçéèêîôùû]/i;

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('umcp.language', 'en');
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(async () => {
  cleanup();
  realQueryTimers();
  history.replaceState(null, '', '/ui/');
  await gateway?.close();
  gateway = undefined;
});

/** What the screen says, its names for screen readers included. */
function spoken(element: Element) {
  const labels = [...element.querySelectorAll('[aria-label]')].map((node) =>
    node.getAttribute('aria-label'),
  );
  return [element.textContent, ...labels].join('\n');
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

test('a Secret is stored and deleted in English', async () => {
  gateway = await openApp('/secrets', {});
  await screen.findByText('No secrets in the vault.');
  press('Save');
  await screen.findByText('Give the secret a name.');
  type('Secret name', 'a KEY');
  expect(
    screen.getByText(
      'Remove the space. Unaccented letters, digits, _ . / - only.',
    ),
  ).toBeDefined();

  type('Secret name', 'a/KEY');
  expect(
    screen.getByText(
      'Unaccented letters, digits, _ . / -, 128 characters at most.',
    ),
  ).toBeDefined();
  expect(
    screen.getByText('At least 8 characters for reliable masking in the logs.'),
  ).toBeDefined();
  type('Value', 'short');
  expect(
    screen.getByText('Short value: masked in the logs, with no guarantee.'),
  ).toBeDefined();
  press('Save');
  await screen.findByRole('button', { name: 'Replace the value of a/KEY' });
  type('Secret name', 'a/KEY');
  expect(
    screen.getByText(
      'This secret already exists: saving will replace its value.',
    ),
  ).toBeDefined();
  expect(screen.getByText('Unused')).toBeDefined();
  expect(screen.getByText('No entry uses it yet.')).toBeDefined();
  await screen.findByText(
    'This Secret is very short: it is masked, but a short value can show up in a log by chance, so masking is not reliable.',
  );
  press('Replace the value of a/KEY');
  expect(screen.getByLabelText('New value of a/KEY')).toBeDefined();
  expect(spoken(screen.getByRole('region', { name: 'Secrets' }))).not.toMatch(
    FRENCH,
  );

  press('Delete a/KEY');
  const dialog = await screen.findByRole('dialog', { name: 'Delete a/KEY?' });
  expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDefined();
  expect(spoken(dialog)).not.toMatch(FRENCH);
}, 60_000);

test.each([
  [
    ['Authorization'],
    'Sent with the logs and traces in the Authorization header of the Collector.',
    'The export of logs and traces will stop: this secret fills the Authorization header of the Collector.',
  ],
  [
    ['Authorization', 'X-Key'],
    'Sent with the logs and traces in the Authorization, X-Key headers of the Collector.',
    'The export of logs and traces will stop: this secret fills the Authorization, X-Key headers of the Collector.',
  ],
])(
  'a Secret the headers %j of the Collector cite says so in English',
  async (names, sent, stops) => {
    const headers = Object.fromEntries(
      names.map((name) => [name, `\${secret:otel/KEY}`]),
    );
    gateway = await openApp(
      '/secrets',
      {},
      {
        config: {
          settings: { otel: { endpoint: 'http://127.0.0.1:9', headers } },
        },
      },
    );
    await screen.findByText('No secrets in the vault.');
    type('Secret name', 'otel/KEY');
    type('Value', 'some long value');
    press('Save');
    await screen.findByRole('button', { name: 'Delete otel/KEY' });
    const row = document.getElementById('secret-otel/KEY');
    expect(row?.textContent).toContain(sent);

    press('Delete otel/KEY');
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain(stops);
    expect(spoken(dialog)).not.toMatch(FRENCH);
  },
  60_000,
);

test('a Jeton is created and revoked in English, with the same command', async () => {
  gateway = await openApp('/tokens', {});
  await screen.findByText('Used by this UI');
  expect(
    screen.getByText('Lowercase a-z, digits, hyphens, 32 characters at most.'),
  ).toBeDefined();
  type('Token name', '-ci');
  expect(screen.getByText('Start with a letter or a digit.')).toBeDefined();
  type('Token name', 'agent-ci');
  press('Create token');

  expect((await screen.findByTestId('connect-command')).textContent).toBe(
    `claude mcp add --transport http --scope user umcp ${window.location.origin}/mcp \\\n  --header 'Authorization: Bearer \${UMCP_TOKEN}'`,
  );
  await screen.findByRole('button', { name: 'Revoke agent-ci' });
  expect(screen.getByText('not used since startup')).toBeDefined();
  expect(spoken(screen.getByRole('region', { name: 'Tokens' }))).not.toMatch(
    FRENCH,
  );

  press('Revoke agent-ci');
  const dialog = await screen.findByRole('dialog', {
    name: 'Revoke the token agent-ci?',
  });
  expect(dialog.textContent).toContain('Last used: not used since startup.');
  expect(spoken(dialog)).not.toMatch(FRENCH);
}, 60_000);

test('a file that is not a backup is refused in English', async () => {
  gateway = await openApp('/backup', {});
  await screen.findByRole('heading', { name: 'Backup' });
  press('Export and download');
  await screen.findByText('Choose a passphrase.');
  press('Read file');
  await screen.findByText('Choose an .age file.');
  expect(screen.getByText("Enter the file's passphrase.")).toBeDefined();

  fireEvent.change(screen.getByLabelText('.age file'), {
    target: { files: [new File(['not a backup'], 'x.age')] },
  });
  type('File passphrase', 'wrong');
  press('Read file');
  await screen.findByText(
    'The file does not open: wrong passphrase, or it is not a umcp backup.',
  );
  expect(spoken(screen.getByRole('region', { name: 'Backup' }))).not.toMatch(
    FRENCH,
  );
}, 60_000);

test('a backup is exported, read and restored in English', async () => {
  const downloads: Blob[] = [];
  const spies = [
    spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      downloads.push(blob as Blob);
      return 'blob:test';
    }),
    spyOn(URL, 'revokeObjectURL').mockImplementation(() => {}),
    spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {}),
  ];
  try {
    gateway = await openApp('/backup', {});
    await createClient({ token: TOKEN, fetch: gateway.fetch }).call(
      putSecretRoute,
      { params: { name: 'a/KEY' }, body: { value: 'some value' } },
    );
    await screen.findByRole('heading', { name: 'Backup' });
    type('Passphrase', 'a long phrase');
    type('Confirm passphrase', 'a long phrase');
    press('Export and download');
    await screen.findByText(/\.age downloaded\.$/);

    fireEvent.change(screen.getByLabelText('.age file'), {
      target: { files: [new File([downloads[0] as Blob], 'x.age')] },
    });
    type('File passphrase', 'a long phrase');
    press('Read file');
    await screen.findByRole('list', { name: 'Secrets in the file' });
    expect(screen.getByText('Already exists')).toBeDefined();
    expect(
      screen.getByRole('group', { name: 'Choice for a/KEY' }),
    ).toBeDefined();
    expect(spoken(screen.getByRole('region', { name: 'Backup' }))).not.toMatch(
      FRENCH,
    );
    fireEvent.click(screen.getByLabelText('Overwrite'));
    press('Restore');
    await screen.findByText('1 secret written, none kept.');
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}, 60_000);

test('the offer to delete an unused Secret is in English', async () => {
  const polls = fakePolls();
  const started = await openApp('/secrets', {
    echo: { command: 'ping-server', env: { KEY: `\${secret:echo/KEY}` } },
  });
  gateway = started;
  await screen.findByText('No secrets in the vault.');
  type('Secret name', 'echo/KEY');
  type('Value', 'some long value');
  press('Save');
  fireEvent.click(
    await screen.findByRole('button', { name: 'Delete echo/KEY' }),
  );
  const warned = await screen.findByRole('dialog');
  expect(warned.textContent).toContain('These entries will switch to');
  fireEvent.click(within(warned).getByRole('button', { name: 'Cancel' }));

  const api = createClient({ token: TOKEN, fetch: started.fetch });
  const params = { name: 'echo' };
  const { headers } = await api.callWithHeaders(getServerRoute, { params });
  const timers = started.platform.pendingTimers;
  await api.call(deleteServerRoute, {
    params,
    headers: { 'if-match': headers.get('etag') ?? '' },
  });
  await waitFor(() =>
    expect(started.platform.pendingTimers).toBeGreaterThan(timers),
  );
  await started.platform.advance(200);
  await started.gateway.settled();
  polls.next();

  const remove = await screen.findByRole('button', {
    name: 'Delete the secret echo/KEY',
  });
  const offer = remove.closest('[role=status], output');
  expect(offer?.textContent).toBe(
    'No entry uses the secret echo/KEY any more. Delete it?Keep itDelete',
  );
  fireEvent.click(remove);
  const dialog = await screen.findByRole('dialog', {
    name: 'Delete echo/KEY?',
  });
  expect(dialog.textContent).toContain('The value will be lost');
  expect(spoken(dialog)).not.toMatch(FRENCH);
}, 60_000);

test('a setting that was refused is told in the language chosen since', async () => {
  localStorage.setItem('umcp.language', 'fr');
  gateway = await openApp(
    '/settings',
    {},
    {
      answer: (request) =>
        request.method !== 'GET' &&
        new URL(request.url).pathname === '/api/settings'
          ? new Response('', { status: 500 })
          : undefined,
    },
  );
  fireEvent.change(await screen.findByLabelText("Délai d'inactivité"), {
    target: { value: 'soon' },
  });
  await screen.findByText(/^Une durée comme 30s/);
  type("Délai d'inactivité", '20m');
  press('Enregistrer');
  await screen.findByText(
    "Le réglage « Délai d'inactivité » n'a pas été enregistré.",
  );

  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Langue' }), {
    key: 'Enter',
  });
  fireEvent.click(await screen.findByRole('option', { name: 'English' }));

  await waitFor(() =>
    expect(
      screen.getByText('The “Idle timeout” setting was not saved.'),
    ).toBeDefined(),
  );
  type('Idle timeout', '0s');
  expect(screen.getByText('A duration between 1ms and 596h.')).toBeDefined();
  type('Idle timeout', 'soon');
  expect(
    screen.getByText(
      'A duration such as 30s, 5m or 1h, or never to keep the server running.',
    ),
  ).toBeDefined();
  expect(
    spoken(screen.getByRole('form', { name: 'Global settings' })),
  ).not.toMatch(FRENCH);
}, 60_000);

test('the memory ceiling of the Gateway reads in English, its Problem included', async () => {
  gateway = await openApp(
    '/settings',
    {},
    { config: { settings: { gatewayMemoryMax: '2G' } } },
  );
  const field = await screen.findByLabelText('Maximum memory of the Gateway');
  expect(document.getElementById('gateway-memory-help')?.textContent).toBe(
    'A number followed by M or G, such as 1536M or 2G, 256M at least. npm and uv installs count towards this ceiling. If it is exceeded, the Gateway is stopped, then restarted.',
  );
  // The fake Gateway runs in process group mode: the key is ignored.
  await waitFor(() =>
    expect(
      document.getElementById('gateway-memory-problems')?.textContent,
    ).toBe('gatewayMemoryMax is ignored in process group mode'),
  );

  fireEvent.change(field, { target: { value: '255M' } });
  await screen.findByText(
    'A number followed by M or G is expected, 256M at least.',
  );
  expect(
    spoken(screen.getByRole('form', { name: 'Global settings' })),
  ).not.toMatch(FRENCH);
}, 60_000);
