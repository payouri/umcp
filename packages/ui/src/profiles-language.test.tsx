import { afterEach, beforeEach, expect, test } from 'bun:test';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import type { TestGateway } from '../test/gateway.ts';
import { browserLanguages } from '../test/language.ts';
import { openApp } from '../test/open-app.tsx';

let gateway: TestGateway | undefined;
beforeEach(() => {
  localStorage.clear();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  browserLanguages('en-US');
});
afterEach(async () => {
  cleanup();
  browserLanguages('fr-FR');
  await gateway?.close();
  gateway = undefined;
});

const entries = {
  echo: { command: 'ping-server' },
  off: { command: 'ping-server', disabled: true },
  away: { command: 'ping-server', disabled: true },
};

const open = async (path: string, config: Record<string, unknown>) => {
  gateway = await openApp(path, entries, { config });
};

const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

const text = () => document.body.textContent;

test('the Profiles section reads in English', async () => {
  await open('/', {
    profiles: { workspace: ['echo', 'off'], empty: [], both: ['off', 'away'] },
  });
  expect(
    await screen.findByRole('heading', { name: 'Profiles' }),
  ).toBeDefined();
  expect(
    await screen.findByRole('link', { name: 'Compose workspace' }),
  ).toBeDefined();
  expect(screen.getByLabelText('Default profile')).toBeDefined();
  expect(
    screen.getByRole('switch', { name: 'Default profile enabled' }),
  ).toBeDefined();
  expect(text()).toContain('a session connected to /mcp');
  expect(text()).toContain('1 / 1 tool visible');
  expect(text()).toContain('0 / 0 tools visible');
  expect(text()).toContain('No server in this profile.');
  expect(text()).toContain('for off. Its tools are not counted.');
  expect(text()).toContain('for off, away. Their tools are not counted.');

  const field = screen.getByLabelText('New profile');
  expect(text()).toContain(
    'Lowercase a-z, digits, hyphens, 32 characters at most.',
  );
  fireEvent.change(field, { target: { value: 'Work' } });
  expect(
    await screen.findByText('Remove “W”. Lowercase a-z, digits, hyphens only.'),
  ).toBeDefined();
  fireEvent.change(field, { target: { value: 'all' } });
  press('Create profile');
  expect(
    await screen.findByText(
      'The name all is reserved: it stands for every server.',
    ),
  ).toBeDefined();
}, 15_000);

test('the page of a Profile, its draft and its dialogs read in English', async () => {
  await open('/profiles/workspace', {
    profiles: { workspace: { servers: ['echo', 'off'], hide: ['echo_gone'] } },
  });
  await screen.findByRole('switch', { name: 'echo_ping' });
  for (const sentence of [
    'Disabled',
    'Assembled from the servers',
    'All but the hidden ones',
    'A tool that echo adds later',
    'Hidden without a switch',
    'Other',
  ]) {
    expect(text()).toContain(sentence);
  }
  expect(screen.getByLabelText('Search tools')).toBeDefined();
  expect(
    screen.getByRole('checkbox', { name: 'Other tools of echo' }),
  ).toBeDefined();
  expect(
    screen.getByRole('button', {
      name: 'Expand the description of echo_ping',
    }),
  ).toBeDefined();
  expect(
    screen.getByRole('button', { name: 'Remove echo_gone from the Mask' }),
  ).toBeDefined();
  expect(screen.getByRole('button', { name: 'Hide 1 result' })).toBeDefined();

  fireEvent.click(screen.getByRole('button', { name: /^away/ }));
  expect(text()).toContain('away is not in this profile');
  expect(
    screen.getByRole('button', { name: 'Add away to the profile' }),
  ).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: /^Instructions/ }));
  expect(screen.getByLabelText('Profile instructions')).toBeDefined();
  expect(text()).toContain('0 / 4096 characters');
  fireEvent.click(screen.getByRole('button', { name: /^echo/ }));

  fireEvent.click(screen.getByRole('switch', { name: 'echo_ping' }));
  expect(await screen.findByText('1 change')).toBeDefined();
  press('Remove echo_gone from the Mask');
  expect(await screen.findByText('2 changes')).toBeDefined();
  expect(screen.getByRole('button', { name: 'Save' })).toBeDefined();

  fireEvent.click(screen.getByRole('link', { name: 'umcp' }));
  expect(
    await screen.findByRole('dialog', { name: 'Leave without saving?' }),
  ).toBeDefined();
  expect(text()).toContain('The changes to this profile are not saved');
  expect(screen.getByRole('button', { name: 'Leave the page' })).toBeDefined();
  press('Cancel');

  press('Delete workspace');
  expect(
    await screen.findByRole('dialog', {
      // The name has a space where the mono span of the Profile ends.
      name: /^Delete the profile workspace ?\?$/,
    }),
  ).toBeDefined();
  expect(text()).toContain('The servers it lists stay in the Config.');
  expect(
    screen.getByRole('button', { name: 'Confirm deletion' }),
  ).toBeDefined();
}, 15_000);
