import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { toast } from 'sonner';
import { Router } from 'wouter';
import { INSTANT_CLOCK } from '../test/clock.ts';
import { openEntry } from '../test/entry.ts';
import { urlOf } from '../test/fetch-input.ts';
import { startGateway, type TestGateway, TOKEN } from '../test/gateway.ts';
import { holdingFetch, spinners } from '../test/hold.ts';
import { App } from './app.tsx';

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  toast.dismiss();
  history.replaceState(null, '', '/ui/');
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(async () => {
  cleanup();
  history.replaceState(null, '', '/ui/');
  await gateway?.close();
  gateway = undefined;
});

const servers = {
  a: { command: 'ping-server', env: { API_KEY: 'plain-in-file' } },
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/**
 * Opens the page of server a. The requests `hold` matches wait for `release`;
 * `answer` can replace the Gateway's answer to a request.
 */
async function openServerPage(
  hold: (request: Request) => boolean = () => false,
  answer: (request: Request) => Response | undefined = () => undefined,
  entries: Record<string, unknown> = servers,
) {
  const started = await startGateway(entries);
  gateway = started;
  localStorage.setItem('umcp.token', TOKEN);
  history.replaceState(null, '', '/ui/servers/a');
  const gate = holdingFetch(async (input, init) => {
    const request = new Request(new URL(urlOf(input), 'http://x'), init);
    return answer(request) ?? started.fetch(input, init);
  }, hold);
  render(
    <Router base="/ui">
      <App fetch={gate.fetch} clock={INSTANT_CLOCK} />
    </Router>,
  );
  await openEntry();
  await screen.findByRole('button', { name: 'Enregistrer' });
  return { g: started, release: gate.release };
}

const save = () => screen.getByRole('button', { name: 'Enregistrer' });
const move = () =>
  screen.getByRole('button', { name: 'Déplacer dans le Coffre' });
const retire = () => screen.getByRole('button', { name: 'Retirer' });
const command = () => screen.getByLabelText<HTMLInputElement>('Commande');
const confirmRemoval = async () => {
  fireEvent.click(retire());
  const dialog = await screen.findByRole('alertdialog');
  await waitFor(() =>
    expect(
      within(dialog)
        .getByRole('button', { name: 'Confirmer le retrait' })
        .getAttribute('disabled'),
    ).toBeNull(),
  );
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Confirmer le retrait' }),
  );
  return dialog;
};
const sent = (g: TestGateway) => g.requests.filter((r) => !r.startsWith('GET'));

test('while the removal runs, Enregistrer and Déplacer ignore clicks', async () => {
  const { g, release } = await openServerPage((r) => r.method === 'DELETE');
  await confirmRemoval();
  await waitFor(() => expect(g.requests).toContain('DELETE /api/servers/a'));

  expect(save().getAttribute('aria-disabled')).toBe('true');
  expect(move().getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(save());
  fireEvent.click(move());
  await settle();
  expect(sent(g)).toEqual(['DELETE /api/servers/a']);
  release();
});

test('while Enregistrer or Déplacer runs, the removal does not open', async () => {
  const { g, release } = await openServerPage(
    (r) => r.method === 'PUT' && r.url.includes('/api/servers/'),
  );
  fireEvent.change(command(), { target: { value: 'mine' } });
  fireEvent.click(save());
  await waitFor(() =>
    expect(sent(g).some((r) => r.startsWith('PUT'))).toBe(true),
  );

  expect(retire().getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(retire());
  await settle();
  expect(screen.queryByRole('alertdialog')).toBeNull();
  release();
});

test('the fields of the editor do not change while the entry is saved', async () => {
  const { g, release } = await openServerPage(
    (r) => r.method === 'PUT' && r.url.includes('/api/servers/'),
  );
  fireEvent.change(command(), { target: { value: 'mine' } });
  fireEvent.click(save());
  await waitFor(() =>
    expect(sent(g).some((r) => r.startsWith('PUT'))).toBe(true),
  );

  fireEvent.change(command(), { target: { value: 'other' } });
  expect(command().value).toBe('mine');
  release();
  await screen.findByText('Entrée enregistrée.');
});

test('a double click on Déplacer dans le Coffre sends one request', async () => {
  const { g, release } = await openServerPage((r) =>
    r.url.endsWith('/api/secrets/import-plaintext'),
  );
  fireEvent.click(move());
  fireEvent.click(move());
  await waitFor(() =>
    expect(g.requests).toContain('POST /api/secrets/import-plaintext'),
  );
  await settle();
  expect(
    g.requests.filter((r) => r === 'POST /api/secrets/import-plaintext'),
  ).toHaveLength(1);
  release();
});

const spinnersIn = (element: HTMLElement) => spinners(element);

test('saving the entry shows the indicator on Enregistrer, not on Confirmer le retrait', async () => {
  const { release } = await openServerPage((r) => r.method === 'PUT');
  fireEvent.click(retire());
  const dialog = await screen.findByRole('alertdialog');
  const confirm = within(dialog).getByRole('button', {
    name: 'Confirmer le retrait',
  });
  await waitFor(() => expect(confirm.getAttribute('disabled')).toBeNull());

  const saving = save();
  fireEvent.click(saving);
  await waitFor(() => expect(spinnersIn(saving).length).toBe(1));
  expect(spinnersIn(confirm).length).toBe(0);
  release();
  await screen.findByText('Entrée enregistrée.');
});

test('Déplacer dans le Coffre shows the indicator on the row it was clicked in', async () => {
  const { release } = await openServerPage(
    (r) => r.url.endsWith('/api/secrets/import-plaintext'),
    () => undefined,
    {
      a: {
        command: 'ping-server',
        env: { API_KEY: 'plain-in-file', DB_PASSWORD: 'also-plain' },
      },
    },
  );
  const [first, second] = screen.getAllByRole('button', {
    name: 'Déplacer dans le Coffre',
  });
  if (first === undefined || second === undefined) throw new Error('no rows');
  fireEvent.click(first);
  await waitFor(() => expect(spinnersIn(first).length).toBe(1));
  expect(spinnersIn(second).length).toBe(0);
  release();
});

test('Annuler of the removal ignores clicks while the removal runs', async () => {
  const { g, release } = await openServerPage((r) => r.method === 'DELETE');
  const dialog = await confirmRemoval();
  await waitFor(() => expect(g.requests).toContain('DELETE /api/servers/a'));

  const cancel = within(dialog).getByRole('button', { name: 'Annuler' });
  expect(cancel.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(cancel);
  expect(screen.queryByRole('alertdialog')).not.toBeNull();
  release();
});

test('a failed removal explains itself in an alert inside the dialog', async () => {
  const { release } = await openServerPage(
    () => false,
    (r) =>
      r.method === 'DELETE' ? new Response('{}', { status: 500 }) : undefined,
  );
  const dialog = await confirmRemoval();
  const alert = await within(dialog).findByRole('alert');
  expect(alert.textContent).toContain('Impossible de retirer a.');
  expect(
    within(dialog)
      .getByRole('button', { name: 'Annuler' })
      .getAttribute('aria-disabled'),
  ).toBeNull();
  release();
});

test('a saved entry confirms with a toast outside the form', async () => {
  await openServerPage();
  fireEvent.change(command(), { target: { value: 'mine' } });
  fireEvent.click(save());
  const toast = await screen.findByText('Entrée enregistrée.');
  expect(toast.closest('form')).toBeNull();
});

test('a refused Jeton on save sends the operator back to the login page', async () => {
  await openServerPage(
    () => false,
    (r) =>
      r.method === 'PUT' && new URL(r.url).pathname === '/api/servers/a'
        ? new Response('{}', { status: 401 })
        : undefined,
  );
  fireEvent.change(command(), { target: { value: 'mine' } });
  fireEvent.click(save());
  expect(await screen.findByLabelText('Jeton')).toBeDefined();
  expect(localStorage.length).toBe(0);
});

test('a refused Jeton on the move into the Coffre sends the operator back to the login page', async () => {
  await openServerPage(
    () => false,
    (r) =>
      r.method === 'POST' && new URL(r.url).pathname.includes('import')
        ? new Response('{}', { status: 401 })
        : undefined,
  );
  fireEvent.click(move());
  expect(await screen.findByLabelText('Jeton')).toBeDefined();
  expect(localStorage.length).toBe(0);
});
