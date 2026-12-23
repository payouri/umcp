import { afterEach, beforeEach, expect, test } from 'bun:test';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import type { TestGateway } from '../test/gateway.ts';
import { browserLanguages } from '../test/language.ts';
import { openApp } from '../test/open-app.tsx';

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  browserLanguages('en-US');
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});
afterEach(async () => {
  cleanup();
  browserLanguages('fr-FR');
  await gateway?.close();
  gateway = undefined;
});

const ENTRIES = {
  ping: { command: 'ping-server' },
  broken: {
    command: 'ping-server',
    env: { API_KEY: `\${secret:broken/API_KEY}` },
  },
  wrong: { command: 'ping-server', callTimeout: 'soon' },
};

/** A letter or a word of French a screen in English would not hold. */
const FRENCH =
  /[àâçéèêîôûù«»]|\b(le|la|les|une|des|est|aucune?|serveurs?|entrée|jeton|erreurs?|retirer|ajouter|enregistrer|annuler)\b/i;

const SPOKEN = ['aria-label', 'title', 'placeholder'];

/** Every text of the page, the ones only a screen reader or a tooltip says included. */
function everyText() {
  const said = [document.body.textContent, document.title];
  for (const name of SPOKEN) {
    for (const element of document.querySelectorAll(`[${name}]`)) {
      said.push(element.getAttribute(name) ?? '');
    }
  }
  return said.join('\n');
}

const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

test('the list reads in English', async () => {
  gateway = await openApp('/', ENTRIES);
  await screen.findByRole('link', { name: 'ping' });
  expect(
    screen.getByRole('heading', { level: 1, name: 'Servers' }),
  ).toBeDefined();
  expect(screen.getByRole('navigation', { name: 'Screens' })).toBeDefined();
  expect(screen.getByRole('button', { name: 'Restart ping' })).toBeDefined();
  expect(screen.getByText('Package updates')).toBeDefined();
  expect(screen.getAllByText('Missing config').length).toBeGreaterThan(0);
  // The Profiles are translated by their own ticket.
  for (const part of document.querySelectorAll(
    'header, [aria-labelledby="servers-title"], [aria-labelledby="updates-title"]',
  )) {
    expect(part.textContent).not.toMatch(FRENCH);
  }
});

test.each([
  ['ping', 'Asleep: it starts on the next call.'],
  ['broken', 'Secret absent or empty'],
  ['wrong', 'The entry is invalid: fix it below.'],
])('the page of %s reads in English', async (name, reason) => {
  gateway = await openApp(`/servers/${name}`, ENTRIES);
  await screen.findByText('Name');
  expect(document.body.textContent).toContain(reason);
  if (name === 'ping') press('Edit the entry');
  expect(everyText()).not.toMatch(FRENCH);
});

test('the removal dialog reads in English', async () => {
  gateway = await openApp('/servers/ping', ENTRIES);
  await screen.findByText('Name');
  press('Edit the entry');
  press('Remove');
  expect(
    await screen.findByText('No Profile lists this server.'),
  ).toBeDefined();
  expect(screen.getByRole('dialog').textContent).not.toMatch(FRENCH);
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDefined();
});

test('the add page, its faults and its collision read in English', async () => {
  gateway = await openApp('/add', ENTRIES);
  const block = await screen.findByLabelText('mcpServers block');
  fireEvent.change(block, { target: { value: '[]' } });
  expect(
    await screen.findByText('The pasted text must be a JSON object.'),
  ).toBeDefined();
  fireEvent.change(block, {
    target: {
      value: JSON.stringify({
        mcpServers: {
          ping: { command: '', env: { TOKEN_A: `\${HOME}` } },
          'My Server': { command: 'x', args: [`\${HOME}`] },
        },
      }),
    },
  });
  await screen.findByText('2 entries to import');
  press('Import');
  await screen.findByText('Choose to replace or to rename.');
  expect(everyText()).not.toMatch(FRENCH);
});
