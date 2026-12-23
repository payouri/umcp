import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { openEntry } from '../test/entry.ts';
import type { TestGateway } from '../test/gateway.ts';
import { openApp } from '../test/open-app.tsx';

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(async () => {
  cleanup();
  history.replaceState(null, '', '/ui/');
  await gateway?.close();
  gateway = undefined;
});

const servers = { echo: { command: 'ping-server' } };
const config = { profiles: { work: ['echo'] } };

/** Clicks the way a pointer does: the button takes the focus first. */
const click = (button: HTMLElement) => {
  button.focus();
  fireEvent.click(button);
};
const escape = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: 'Escape',
  });
const deletes = () =>
  gateway?.requests.filter((line) => line.startsWith('DELETE')) ?? [];

test('Retirer opens a dialog on Annuler, and Escape gives the focus back to Retirer', async () => {
  gateway = await openApp('/servers/echo', servers, { config });
  await openEntry();
  const opener = await screen.findByRole('button', { name: 'Retirer' });
  click(opener);
  await screen.findByRole('dialog', { name: 'Retirer echo de la Config ?' });
  await waitFor(() =>
    expect(document.activeElement?.textContent).toBe('Annuler'),
  );
  escape();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(opener);
  expect(deletes()).toEqual([]);
});

test('Supprimer a Profile opens a dialog on Annuler, and Escape gives the focus back', async () => {
  gateway = await openApp('/profiles/work', servers, { config });
  const opener = await screen.findByRole('button', { name: 'Supprimer work' });
  click(opener);
  await screen.findByRole('dialog', { name: 'Supprimer le Profil work ?' });
  await waitFor(() =>
    expect(document.activeElement?.textContent).toBe('Annuler'),
  );
  escape();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(opener);
  expect(deletes()).toEqual([]);
});

test('the removal cannot be confirmed until the Profiles it touches are read', async () => {
  const held = Promise.withResolvers<void>();
  gateway = await openApp('/servers/echo', servers, {
    config,
    answer: async (request) => {
      if (request.url.endsWith('/api/profiles')) await held.promise;
      return undefined;
    },
  });
  await openEntry();
  click(await screen.findByRole('button', { name: 'Retirer' }));
  const confirm = within(await screen.findByRole('dialog')).getByRole(
    'button',
    { name: 'Confirmer le retrait' },
  );
  expect(confirm.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(confirm);
  held.resolve();
  await waitFor(() => expect(confirm.getAttribute('aria-disabled')).toBeNull());
  expect(deletes()).toEqual([]);
});

test('Escape does not close the dialog while its action runs', async () => {
  const held = Promise.withResolvers<void>();
  gateway = await openApp('/profiles/work', servers, {
    config,
    answer: async (request) => {
      if (request.method === 'DELETE') await held.promise;
      return undefined;
    },
  });
  click(await screen.findByRole('button', { name: 'Supprimer work' }));
  const dialog = await screen.findByRole('dialog');
  click(
    within(dialog).getByRole('button', { name: 'Confirmer la suppression' }),
  );
  await waitFor(() =>
    expect(
      within(dialog)
        .getByRole('button', { name: 'Annuler' })
        .getAttribute('aria-disabled'),
    ).toBe('true'),
  );
  escape();
  expect(screen.queryByRole('dialog')).not.toBeNull();
  held.resolve();
  await waitFor(() => expect(location.pathname).toBe('/ui/'));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 1, name: 'Serveurs' }),
    ),
  );
});

test('when what opened the dialog is gone, the focus goes to the h1', async () => {
  gateway = await openApp('/tokens', servers);
  await screen.findByRole('heading', { level: 1, name: 'Jetons' });
  fireEvent.change(screen.getByLabelText('Nom du Jeton'), {
    target: { value: 'agent-ci' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Créer un Jeton' }));
  await screen.findByRole('heading', { name: 'agent-ci' });
  click(screen.getByRole('button', { name: 'Révoquer agent-ci' }));
  const dialog = await screen.findByRole('dialog');
  const [, confirm] = within(dialog).getAllByRole('button');
  click(confirm as HTMLElement);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 1, name: 'Jetons' }),
    ),
  );
});
