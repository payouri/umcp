import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { configure } from '@testing-library/dom';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { createClient, putSecretRoute } from '@umcp/contracts';
import { Router } from 'wouter';
import { INSTANT_CLOCK } from '../test/clock.ts';
import { startGateway, type TestGateway, TOKEN } from '../test/gateway.ts';
import { App } from './app.tsx';

configure({ asyncUtilTimeout: 20_000 });

const PASSPHRASE = 'a long phrase to remember';
const VALUE = 'value-that-must-never-show';

let gateway: TestGateway | undefined;
const downloads: Blob[] = [];
const spies: Array<{ mockRestore(): void }> = [];
let downloadName: string | undefined;

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/ui/');
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  downloads.length = 0;
  downloadName = undefined;
  spies.push(
    spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      downloads.push(blob as Blob);
      return 'blob:test';
    }),
    spyOn(URL, 'revokeObjectURL').mockImplementation(() => {}),
    spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloadName = this.download;
    }),
  );
});
afterEach(async () => {
  cleanup();
  for (const spy of spies.splice(0)) spy.mockRestore();
  history.replaceState(null, '', '/ui/');
  await gateway?.close();
  gateway = undefined;
});

async function openBackup() {
  gateway = await startGateway({});
  const api = createClient({ token: TOKEN, fetch: gateway.fetch });
  await api.call(putSecretRoute, {
    params: { name: 'a/KEY' },
    body: { value: VALUE },
  });
  await api.call(putSecretRoute, {
    params: { name: 'b/KEY' },
    body: { value: 'other' },
  });
  localStorage.setItem('umcp.token', TOKEN);
  render(
    <Router base="/ui">
      <App fetch={gateway.fetch} clock={INSTANT_CLOCK} />
    </Router>,
  );
  fireEvent.click(await screen.findByRole('link', { name: 'Sauvegarde' }));
  await screen.findByRole('heading', { name: 'Sauvegarde' });
  return api;
}

test('the export needs the passphrase twice, then downloads the age file', async () => {
  await openBackup();
  const submit = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Exporter et télécharger',
  });
  fireEvent.change(screen.getByLabelText('Phrase de passe'), {
    target: { value: PASSPHRASE },
  });
  fireEvent.click(submit);
  expect(gateway?.requests).not.toContain('POST /api/backup/export');
  fireEvent.change(screen.getByLabelText('Confirmer la phrase de passe'), {
    target: { value: 'something else' },
  });
  await screen.findByText(/ne sont pas identiques/);
  fireEvent.click(submit);
  expect(gateway?.requests).not.toContain('POST /api/backup/export');

  fireEvent.change(screen.getByLabelText('Confirmer la phrase de passe'), {
    target: { value: PASSPHRASE },
  });
  fireEvent.click(submit);

  await screen.findByText(/est téléchargé/);
  expect(downloadName).toMatch(/^umcp-secrets-\d{4}-\d{2}-\d{2}\.age$/);
  const header = new TextDecoder().decode(
    new Uint8Array(await (downloads[0] ?? new Blob()).arrayBuffer()).subarray(
      0,
      21,
    ),
  );
  expect(header).toBe('age-encryption.org/v1');
  expect(screen.getByLabelText<HTMLInputElement>('Phrase de passe').value).toBe(
    '',
  );
  expect(document.body.innerHTML).not.toContain(VALUE);
}, 60_000);

test('the restoration reads first, shows names and conflicts, then applies the choices', async () => {
  const api = await openBackup();
  fireEvent.change(screen.getByLabelText('Phrase de passe'), {
    target: { value: PASSPHRASE },
  });
  fireEvent.change(screen.getByLabelText('Confirmer la phrase de passe'), {
    target: { value: PASSPHRASE },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Exporter et télécharger' }),
  );
  await screen.findByText(/est téléchargé/);
  const exported = new File([downloads[0] as Blob], 'umcp-secrets.age');

  await api.call(putSecretRoute, {
    params: { name: 'a/KEY' },
    body: { value: 'changed' },
  });

  fireEvent.change(screen.getByLabelText('Fichier .age'), {
    target: { files: [exported] },
  });
  fireEvent.change(screen.getByLabelText('Phrase de passe du fichier'), {
    target: { value: PASSPHRASE },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Lire le fichier' }));

  await screen.findByRole('list', { name: 'Secrets du fichier' });
  expect(screen.getAllByText('Existe déjà')).toHaveLength(2);
  expect(document.body.innerHTML).not.toContain(VALUE);
  expect(gateway?.requests.filter((r) => r.includes('restore'))).toEqual([]);

  const choiceForA = screen.getByRole('group', { name: 'Choix pour a/KEY' });
  fireEvent.click(
    Array.from(choiceForA.querySelectorAll('input'))[1] as HTMLInputElement,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Restaurer' }));

  await screen.findByText(/1 Secret écrit, 1 gardé tel quel/);
  expect(gateway?.requests).toContain('POST /api/backup/restore');
  await waitFor(() =>
    expect(
      screen.queryByRole('list', { name: 'Secrets du fichier' }),
    ).toBeNull(),
  );
  expect(document.body.innerHTML).not.toContain(VALUE);
}, 90_000);

test('a wrong passphrase is said plainly and shows no name', async () => {
  await openBackup();
  fireEvent.change(screen.getByLabelText('Fichier .age'), {
    target: { files: [new File(['not an age file'], 'x.age')] },
  });
  fireEvent.change(screen.getByLabelText('Phrase de passe du fichier'), {
    target: { value: 'nope' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Lire le fichier' }));
  await screen.findByText(/phrase de passe fausse/);
  expect(screen.queryByRole('list', { name: 'Secrets du fichier' })).toBeNull();
});
