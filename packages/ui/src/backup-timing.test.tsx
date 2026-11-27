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
import {
  createClient,
  exportBackupRoute,
  putSecretRoute,
} from '@umcp/contracts';
import { Router } from 'wouter';
import { createFakeClock, type FakeClock } from '../test/clock.ts';
import { startGateway, type TestGateway, TOKEN } from '../test/gateway.ts';
import { holdingFetch, spinners } from '../test/hold.ts';
import { App } from './app.tsx';

configure({ asyncUtilTimeout: 5000 });

const PASSPHRASE = 'a long phrase to remember';

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/ui/');
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(async () => {
  cleanup();
  history.replaceState(null, '', '/ui/');
  await gateway?.close();
  gateway = undefined;
});

const holding = (inner: typeof fetch, matches: (request: Request) => boolean) =>
  holdingFetch(inner, matches, { latch: true });

const pathIs = (path: string) => (request: Request) =>
  new URL(request.url).pathname === path;

async function openBackup(
  fetchImpl: typeof fetch,
  clock: FakeClock = createFakeClock({ delay: 0, minDuration: 0 }),
) {
  localStorage.setItem('umcp.token', TOKEN);
  render(
    <Router base="/ui">
      <App fetch={fetchImpl} clock={clock} />
    </Router>,
  );
  fireEvent.click(await screen.findByRole('link', { name: 'Sauvegarde' }));
  await screen.findByRole('heading', { name: 'Sauvegarde' });
}

/** The read form, filled with a file and its passphrase. */
function fillRead(file: File) {
  fireEvent.change(screen.getByLabelText('Fichier .age'), {
    target: { files: [file] },
  });
  fireEvent.change(screen.getByLabelText('Phrase de passe du fichier'), {
    target: { value: PASSPHRASE },
  });
}

test('Lire le fichier sends one inspection when it is clicked twice', async () => {
  gateway = await startGateway({});
  const gate = holding(gateway.fetch, pathIs('/api/backup/inspect'));
  await openBackup(gate.fetch);

  fillRead(new File(['not an age file'], 'x.age'));
  const read = screen.getByRole('button', { name: 'Lire le fichier' });
  fireEvent.click(read);
  fireEvent.click(read);
  await waitFor(() => expect(read.getAttribute('aria-disabled')).toBe('true'));

  gate.release();
  await screen.findByText(/phrase de passe fausse/);
  expect(
    gateway.requests.filter((r) => r === 'POST /api/backup/inspect'),
  ).toHaveLength(1);
});

test('Annuler does not answer during the restoration, and its bilan stays in the page', async () => {
  gateway = await startGateway({});
  const api = createClient({ token: TOKEN, fetch: gateway.fetch });
  await api.call(putSecretRoute, {
    params: { name: 'a/KEY' },
    body: { value: 'value' },
  });
  const exported = await api.download(exportBackupRoute, {
    body: { passphrase: PASSPHRASE },
  });
  const gate = holding(gateway.fetch, pathIs('/api/backup/restore'));
  await openBackup(gate.fetch);

  fillRead(new File([exported.file], 'umcp-secrets.age'));
  fireEvent.click(screen.getByRole('button', { name: 'Lire le fichier' }));
  await screen.findByRole('list', { name: 'Secrets du fichier' });

  const restore = screen.getByRole('button', { name: 'Restaurer' });
  const cancel = screen.getByRole('button', { name: 'Annuler' });
  fireEvent.click(restore);
  await waitFor(() =>
    expect(cancel.getAttribute('aria-disabled')).toBe('true'),
  );

  fireEvent.click(cancel);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.getByRole('list', { name: 'Secrets du fichier' })).toBeTruthy();

  act(() => gate.release());
  await screen.findByText(/gardé/);
  expect(screen.queryByRole('list', { name: 'Secrets du fichier' })).toBeNull();
  expect(screen.getByText(/gardé/)).toBeTruthy();
}, 20_000);

test('the passphrase and the choices stay as they were during the restoration', async () => {
  gateway = await startGateway({});
  const api = createClient({ token: TOKEN, fetch: gateway.fetch });
  await api.call(putSecretRoute, {
    params: { name: 'a/KEY' },
    body: { value: 'value' },
  });
  const exported = await api.download(exportBackupRoute, {
    body: { passphrase: PASSPHRASE },
  });
  const gate = holding(gateway.fetch, pathIs('/api/backup/restore'));
  await openBackup(gate.fetch);

  fillRead(new File([exported.file], 'umcp-secrets.age'));
  fireEvent.click(screen.getByRole('button', { name: 'Lire le fichier' }));
  await screen.findByRole('list', { name: 'Secrets du fichier' });

  const passphrase = screen.getByLabelText('Phrase de passe du fichier');
  const overwrite = screen.getByRole('radio', { name: 'Écraser' });
  fireEvent.click(screen.getByRole('button', { name: 'Restaurer' }));
  await waitFor(() =>
    expect(passphrase.getAttribute('aria-disabled')).toBe('true'),
  );

  fireEvent.change(passphrase, { target: { value: 'autre' } });
  fireEvent.click(overwrite);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect((passphrase as HTMLInputElement).value).toBe(PASSPHRASE);
  expect((overwrite as HTMLInputElement).checked).toBe(false);
  expect(screen.getByRole('list', { name: 'Secrets du fichier' })).toBeTruthy();

  act(() => gate.release());
  await screen.findByText(/gardé/);
}, 20_000);

test('a restoration shows the indicator on Restaurer alone, and the choices take the pending look', async () => {
  gateway = await startGateway({});
  const api = createClient({ token: TOKEN, fetch: gateway.fetch });
  await api.call(putSecretRoute, {
    params: { name: 'a/KEY' },
    body: { value: 'value' },
  });
  const exported = await api.download(exportBackupRoute, {
    body: { passphrase: PASSPHRASE },
  });
  const gate = holding(gateway.fetch, pathIs('/api/backup/restore'));
  const clock = createFakeClock();
  await openBackup(gate.fetch, clock);

  fillRead(new File([exported.file], 'umcp-secrets.age'));
  const read = screen.getByRole('button', { name: 'Lire le fichier' });
  fireEvent.click(read);
  await waitFor(() =>
    expect(gateway?.requests).toContain('POST /api/backup/inspect'),
  );
  act(() => clock.advance(clock.delay + clock.minDuration));
  await screen.findByRole('list', { name: 'Secrets du fichier' });

  const restore = screen.getByRole('button', { name: 'Restaurer' });
  fireEvent.click(restore);
  await waitFor(() =>
    expect(gateway?.requests).toContain('POST /api/backup/restore'),
  );
  act(() => clock.advance(clock.delay));
  expect(spinners().length).toBe(1);
  expect(restore.querySelector('[aria-label="En cours"]')).not.toBeNull();
  for (const radio of screen.getAllByRole('radio')) {
    expect(radio.hasAttribute('data-pending')).toBe(true);
  }

  act(() => gate.release());
  await waitFor(() => expect(spinners().length).toBe(1));
  act(() => clock.advance(clock.minDuration));
  await screen.findByText(/gardé/);
}, 20_000);
