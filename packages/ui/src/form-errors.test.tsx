import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { openEntry } from '../test/entry.ts';
import { type TestGateway, TOKEN_NAME } from '../test/gateway.ts';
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

const type = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const writes = () =>
  gateway?.requests.filter((line) => !line.startsWith('GET')) ?? [];

/** The rule of every form: the field is marked, described by the message, and has the focus. */
async function expectFieldError(field: HTMLElement, message: string | RegExp) {
  await waitFor(() => expect(document.activeElement).toBe(field));
  expect(field.getAttribute('aria-invalid')).toBe('true');
  expect(field.hasAttribute('data-focus-shown')).toBe(true);
  const reason = document.getElementById(
    field.getAttribute('aria-describedby')?.split(' ')[0] ?? '',
  );
  expect(reason?.textContent).toMatch(message);
  expect(reason?.closest('[role="alert"]')).not.toBeNull();
}

test('Connexion: an empty Jeton, then a refused one, show under the field', async () => {
  gateway = await openApp('/', servers, { loggedIn: false });
  const field = screen.getByLabelText('Jeton');
  press('Se connecter');
  await expectFieldError(field, 'Collez un Jeton.');
  expect(gateway.requests).toEqual([]);

  type(field, 'wrong');
  expect(field.getAttribute('aria-invalid')).toBeNull();
  screen.getByRole('button', { name: 'Se connecter' }).focus();
  press('Se connecter');
  await expectFieldError(field, 'Jeton refusé par le Gateway.');
});

test('Connexion: a Gateway that does not answer shows an alert and leaves the focus', async () => {
  gateway = await openApp('/', servers, {
    loggedIn: false,
    answer: () => new Response('{}', { status: 500 }),
  });
  const field = screen.getByLabelText('Jeton');
  type(field, 'any');
  const submit = screen.getByRole('button', { name: 'Se connecter' });
  submit.focus();
  fireEvent.click(submit);
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Le Gateway ne répond pas.',
  );
  expect(field.getAttribute('aria-invalid')).toBeNull();
  expect(document.activeElement).toBe(submit);
});

test('Nouveau Secret: a missing or invalid name leads to the field', async () => {
  gateway = await openApp('/secrets', servers);
  const field = await screen.findByLabelText('Nom du Secret');
  expect(field.getAttribute('aria-invalid')).toBeNull();
  press('Enregistrer');
  await expectFieldError(field, 'Donnez un nom au Secret.');

  type(field, '-x');
  screen.getByLabelText('Valeur').focus();
  press('Enregistrer');
  await expectFieldError(field, 'Commencez par une lettre ou un chiffre.');
  expect(writes()).toEqual([]);
});

const describedBy = (field: HTMLElement) =>
  document.getElementById(field.getAttribute('aria-describedby') ?? '');

test('Nouveau Secret: the line under the name holds the help, then the error, then the warning', async () => {
  gateway = await openApp('/secrets', servers);
  const field = await screen.findByLabelText('Nom du Secret');
  type(field, 'echo/KEY');
  type(screen.getByLabelText('Valeur'), 'first-value');
  press('Enregistrer');
  await screen.findByRole('heading', { name: 'echo/KEY' });
  const messages = () => field.parentElement?.querySelectorAll('p').length ?? 0;
  const line = () => describedBy(field)?.textContent;

  expect(line()).toStartWith('Lettres sans accent, chiffres');
  expect(messages()).toBe(1);

  // A live region speaks of what enters it: it has to be there before the warning.
  const live = field.parentElement?.querySelector('[aria-live="polite"]');
  expect(live?.textContent).toBe('');

  type(field, 'clé');
  expect(line()).toStartWith('Retirez');
  expect(messages()).toBe(1);

  type(field, 'echo/KEY');
  expect(line()).toBe(
    'Ce Secret existe déjà : enregistrer remplacera sa valeur.',
  );
  expect(field.getAttribute('aria-invalid')).toBeNull();
  expect(messages()).toBe(1);
  expect(describedBy(field)?.closest('[aria-live="polite"]')).toBe(live);

  type(field, 'echo/KEY2');
  expect(line()).toStartWith('Lettres sans accent, chiffres');
});

test('Nouveau Secret: a refused write shows its alert below the row, not among the fields', async () => {
  gateway = await openApp('/secrets', servers, {
    answer: (request) =>
      request.method === 'PUT'
        ? new Response('{}', { status: 500 })
        : undefined,
  });
  const field = await screen.findByLabelText('Nom du Secret');
  type(field, 'fresh/KEY');
  press('Enregistrer');
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain("Impossible d'écrire fresh/KEY.");
  const save = screen.getByRole('button', { name: 'Enregistrer' });
  expect(save.parentElement?.contains(field)).toBe(true);
  expect(save.parentElement?.contains(alert)).toBe(false);
});

test('Nouveau Secret: the warning stays while a taken name is written, and a new name never gets it', async () => {
  const held: (() => void)[] = [];
  gateway = await openApp('/secrets', servers, {
    answer: async (request) => {
      if (request.method === 'PUT') {
        await new Promise<void>((resolve) => held.push(resolve));
      }
      return undefined;
    },
  });
  const field = await screen.findByLabelText<HTMLInputElement>('Nom du Secret');
  const save = screen.getByRole('button', { name: 'Enregistrer' });
  const lines: string[] = [];
  const observer = new MutationObserver(() =>
    lines.push(describedBy(field)?.textContent ?? ''),
  );
  observer.observe(document.body, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  const release = async () => {
    await waitFor(() => expect(held.length).toBe(1));
    held.pop()?.();
    await waitFor(() => expect(field.value).toBe(''));
  };

  type(field, 'echo/KEY');
  fireEvent.click(save);
  await release();
  await screen.findByRole('heading', { name: 'echo/KEY' });
  expect(lines.filter((line) => line.includes('existe déjà'))).toEqual([]);

  type(field, 'echo/KEY');
  fireEvent.click(save);
  await waitFor(() => expect(held.length).toBe(1));
  expect(save.getAttribute('aria-disabled')).toBe('true');
  expect(describedBy(field)?.textContent).toContain('existe déjà');
  await release();
  observer.disconnect();
});

test('Nouveau Jeton: a missing, then a taken name lead to the field', async () => {
  gateway = await openApp('/tokens', servers);
  await screen.findByRole('heading', { name: TOKEN_NAME });
  const field = screen.getByLabelText('Nom du Jeton');
  press('Créer un Jeton');
  await expectFieldError(field, 'Donnez un nom au Jeton.');

  type(field, TOKEN_NAME);
  screen.getByRole('button', { name: 'Créer un Jeton' }).focus();
  press('Créer un Jeton');
  await expectFieldError(field, 'Un Jeton porte déjà ce nom.');
  expect(screen.getAllByRole('alert')).toHaveLength(1);
});

test('Nouveau Profil: a missing name leads to the field', async () => {
  gateway = await openApp('/', servers, { config: { profiles: {} } });
  const field = await screen.findByLabelText('Nouveau Profil');
  press('Créer le Profil');
  await expectFieldError(field, 'Donnez un nom au Profil.');
  expect(writes()).toEqual([]);
});

test('Nouveau Profil: the line under the name holds the help, then the error', async () => {
  gateway = await openApp('/', servers);
  const field = await screen.findByLabelText('Nouveau Profil');
  const messages = () => field.parentElement?.querySelectorAll('p').length ?? 0;
  expect(describedBy(field)?.textContent).toStartWith('Minuscules sans accent');
  expect(messages()).toBe(1);
  type(field, 'Work');
  expect(describedBy(field)?.textContent).toStartWith('Retirez');
  expect(messages()).toBe(1);
});

test('Nouveau Profil: an invalid name is marked while it is typed', async () => {
  gateway = await openApp('/', servers, { config: { profiles: {} } });
  const field = await screen.findByLabelText('Nouveau Profil');
  type(field, 'Foo!');
  expect(field.getAttribute('aria-invalid')).toBe('true');
  type(field, 'foo');
  expect(field.getAttribute('aria-invalid')).toBeNull();
});

test('Nouveau Profil: a name taken meanwhile shows under the field, a Config in error does not', async () => {
  let taken = false;
  gateway = await openApp('/', servers, {
    config: { profiles: {} },
    answer: async (request) => {
      if (request.method !== 'POST') return undefined;
      // Another writer takes the name just before.
      if (taken) {
        await gateway?.fetch('/api/profiles', {
          method: 'POST',
          headers: request.headers,
          body: await request.text(),
        });
      }
      return new Response('{}', { status: 409 });
    },
  });
  const field = await screen.findByLabelText('Nouveau Profil');
  type(field, 'work');
  press('Créer le Profil');
  expect(
    await screen.findByText(/ou le fichier de Config est en erreur/),
  ).toBeDefined();
  expect(field.getAttribute('aria-invalid')).toBeNull();

  taken = true;
  press('Créer le Profil');
  await expectFieldError(field, 'Un Profil porte déjà ce nom.');
  expect(
    screen.queryByText(/ou le fichier de Config est en erreur/),
  ).toBeNull();
});

test('Export: both fields are marked, and the first one takes the focus', async () => {
  gateway = await openApp('/backup', servers);
  const passphrase = await screen.findByLabelText('Phrase de passe');
  const again = screen.getByLabelText('Confirmer la phrase de passe');
  press('Exporter et télécharger');
  await expectFieldError(passphrase, 'Choisissez une phrase de passe.');

  type(passphrase, 'correct horse');
  press('Exporter et télécharger');
  await expectFieldError(again, /ne sont pas identiques/);
  expect(passphrase.getAttribute('aria-invalid')).toBeNull();
  expect(writes()).toEqual([]);
});

test('Restauration: a missing file and passphrase are both marked, then a wrong passphrase shows under its field', async () => {
  gateway = await openApp('/backup', servers);
  const file = await screen.findByLabelText('Fichier .age');
  const passphrase = screen.getByLabelText('Phrase de passe du fichier');
  press('Lire le fichier');
  await expectFieldError(file, 'Choisissez un fichier .age.');
  expect(passphrase.getAttribute('aria-invalid')).toBe('true');
  expect(
    screen.getByText('Saisissez la phrase de passe du fichier.'),
  ).toBeDefined();
  expect(writes()).toEqual([]);

  fireEvent.change(file, {
    target: { files: [new File(['not an age file'], 'x.age')] },
  });
  type(passphrase, 'nope');
  press('Lire le fichier');
  await expectFieldError(passphrase, /phrase de passe fausse/);
});

test('Restauration: once the reading is given up, the file field is empty like the form says', async () => {
  gateway = await openApp('/backup', servers, {
    answer: (request) =>
      request.url.endsWith('/api/backup/inspect')
        ? Response.json({ secrets: [{ name: 'a/KEY', conflict: false }] })
        : undefined,
  });
  const file = await screen.findByLabelText('Fichier .age');
  fireEvent.change(file, { target: { files: [new File(['x'], 'x.age')] } });
  type(screen.getByLabelText('Phrase de passe du fichier'), 'right');
  press('Lire le fichier');
  await screen.findByRole('list', { name: 'Secrets du fichier' });
  press('Annuler');
  const emptied = screen.getByLabelText<HTMLInputElement>('Fichier .age');
  expect(emptied).not.toBe(file);
  expect(emptied.files?.length ?? 0).toBe(0);
  press('Lire le fichier');
  await expectFieldError(emptied, 'Choisissez un fichier .age.');
});

test('Réglages: an invalid delay leads to the field, and nothing is sent', async () => {
  gateway = await openApp('/settings', servers);
  const field = await screen.findByLabelText("Délai d'inactivité");
  await waitFor(() => expect(field.getAttribute('aria-disabled')).toBeNull());
  type(field, 'soon');
  press('Enregistrer');
  await expectFieldError(field, /Une durée comme 30s, 5m ou 1h, ou never/);
  expect(writes()).toEqual([]);
});

test('Entrée: a fault in the advanced settings opens them and takes the focus', async () => {
  gateway = await openApp('/servers/echo', servers);
  await openEntry();
  const field = await screen.findByLabelText('Délai de démarrage');
  const advanced = field.closest('details');
  expect(advanced?.open).toBe(false);
  type(field, 'soon');
  press('Enregistrer');
  await expectFieldError(field, /./);
  expect(advanced?.open).toBe(true);
  expect(writes()).toEqual([]);
});

test('Entrée: a fault no field carries takes the focus on its list', async () => {
  gateway = await openApp('/servers/echo', servers, {
    answer: (request) =>
      request.method === 'PUT'
        ? Response.json(
            {
              error: 'Invalid entry',
              errors: [{ path: 'elsewhere', message: 'refused for a reason' }],
            },
            { status: 422 },
          )
        : undefined,
  });
  await openEntry();
  type(await screen.findByLabelText('Commande'), 'mine');
  press('Enregistrer');
  const reason = await screen.findByText('refused for a reason');
  const list = reason.closest('[data-error-list]');
  await waitFor(() => expect(document.activeElement).toBe(list));
  expect(list?.getAttribute('role')).toBe('alert');
});

test('Ajouter: the focus goes to the first card in error, on its missing choice', async () => {
  gateway = await openApp('/add', servers);
  const paste = await screen.findByLabelText('Bloc mcpServers');
  await waitFor(() =>
    expect(document.querySelector('[aria-busy="true"]')).toBeNull(),
  );
  type(paste, '{"fresh": {"command": "a"}, "echo": {"command": "b"}}');
  const card = within(await screen.findByLabelText('Entrée echo'));
  const replace = await card.findByLabelText("Remplacer l'entrée existante");
  press('Importer');
  await expectFieldError(replace, 'Choisissez de remplacer ou de renommer.');

  fireEvent.click(card.getByLabelText("Renommer l'entrée collée"));
  await waitFor(() => expect(replace.getAttribute('aria-invalid')).toBeNull());
});

test('Ajouter: a card without a command leads to its field', async () => {
  gateway = await openApp('/add', servers);
  const paste = await screen.findByLabelText('Bloc mcpServers');
  await waitFor(() =>
    expect(document.querySelector('[aria-busy="true"]')).toBeNull(),
  );
  type(paste, '{"one": {"command": "a"}, "two": {"command": "b"}}');
  const card = within(await screen.findByLabelText('Entrée two'));
  const field = card.getByLabelText('Commande');
  type(field, '');
  press('Importer');
  await expectFieldError(field, /./);
});

test('Ajouter: a value to fill leads to the value, a name twice to the name', async () => {
  gateway = await openApp('/add', servers);
  const paste = await screen.findByLabelText('Bloc mcpServers');
  await waitFor(() =>
    expect(document.querySelector('[aria-busy="true"]')).toBeNull(),
  );
  type(paste, '{"one": {"command": "a", "env": {"A": "${A}", "B": "b"}}}');
  const card = within(await screen.findByLabelText('Entrée one'));
  const value = card.getByLabelText('Valeur de A');
  const [name] = card.getAllByLabelText('Nom de la variable');
  if (name === undefined) throw new Error('no name field');
  press('Importer');
  await expectFieldError(value, 'valeur à remplir');
  expect(name.getAttribute('aria-invalid')).toBeNull();

  type(value, 'a');
  type(name, 'B');
  press('Importer');
  await expectFieldError(name, 'variable en double');
});

test('Ajouter: a name twice in the list does not hide the other faults of the card', async () => {
  gateway = await openApp('/add', servers);
  const paste = await screen.findByLabelText('Bloc mcpServers');
  await waitFor(() =>
    expect(document.querySelector('[aria-busy="true"]')).toBeNull(),
  );
  type(paste, '{"one": {"command": "a"}, "two": {"command": "b"}}');
  const card = within(await screen.findByLabelText('Entrée two'));
  const name = card.getByLabelText('Nom');
  const command = card.getByLabelText('Commande');
  type(command, '');
  type(name, 'one');
  press('Importer');
  await waitFor(() => expect(name.getAttribute('aria-invalid')).toBe('true'));
  expect(command.getAttribute('aria-invalid')).toBe('true');
});
