import { afterEach, expect, test } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { Nav } from './nav.tsx';

afterEach(cleanup);

function current(path: string) {
  const { hook } = memoryLocation({ path });
  render(
    <Router hook={hook}>
      <Nav />
    </Router>,
  );
  return screen
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent);
}

test.each([
  ['/', 'Serveurs'],
  ['/servers/mongo', 'Serveurs'],
  ['/profiles/workspace', 'Serveurs'],
  ['/add', 'Serveurs'],
  ['/secrets', 'Secrets'],
  ['/tokens', 'Jetons'],
  ['/backup', 'Sauvegarde'],
  ['/settings', 'Réglages'],
])('%s keeps the tab %s active, and only that one', (path, label) => {
  expect(current(path)).toEqual([label]);
  cleanup();
});

test('below md the links do not overhang the scrolling nav', () => {
  const { hook } = memoryLocation({ path: '/' });
  render(
    <Router hook={hook}>
      <Nav />
    </Router>,
  );
  for (const link of screen.getAllByRole('link')) {
    const classes = link.className.split(/\s+/);
    expect(classes).not.toContain('-mb-px');
    expect(classes).toContain('md:-mb-px');
  }
});
