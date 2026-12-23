import { afterEach, beforeEach, expect, test } from 'bun:test';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { TestGateway } from '../test/gateway.ts';
import { openApp } from '../test/open-app.tsx';
import { chooseOption } from '../test/select.ts';

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(async () => {
  cleanup();
  await gateway?.close();
  gateway = undefined;
});

const open = async (path: string) => {
  gateway = await openApp(
    path,
    { echo: { command: 'ping-server' } },
    { config: { profiles: { work: ['echo'] } } },
  );
};
const reopen = async (path: string) => {
  cleanup();
  await gateway?.close();
  await open(path);
};

test('the tools show as a list until the settings choose the matrix, for this browser', async () => {
  await open('/profiles/work');
  expect(
    await screen.findByRole('switch', { name: 'echo_ping' }),
  ).toBeDefined();
  expect(screen.queryByRole('table')).toBeNull();
  expect(localStorage.getItem('umcp.tools-view')).toBeNull();

  await reopen('/settings');
  const choice = await screen.findByLabelText("Tools d'un Profil");
  expect(choice.textContent).toBe('Liste');
  await chooseOption(choice, 'Matrice');
  expect(screen.getByText(/Une ligne par objet/)).toBeDefined();
  expect(localStorage.getItem('umcp.tools-view')).toBe('matrix');

  await reopen('/profiles/work');
  expect(
    await screen.findByRole('table', { name: 'Tools de echo' }),
  ).toBeDefined();
  expect(screen.queryByRole('switch', { name: 'echo_ping' })).toBeNull();
}, 15_000);

test('the choice outlives the logout, and an unknown one counts for the list', async () => {
  localStorage.setItem('umcp.tools-view', 'matrix');
  await open('/');
  fireEvent.click(
    await screen.findByRole('button', { name: /Se déconnecter/ }),
  );
  await waitFor(() => expect(localStorage.getItem('umcp.token')).toBeNull());
  expect(localStorage.getItem('umcp.tools-view')).toBe('matrix');

  localStorage.setItem('umcp.tools-view', 'cards');
  await reopen('/profiles/work');
  expect(
    await screen.findByRole('switch', { name: 'echo_ping' }),
  ).toBeDefined();
}, 15_000);
