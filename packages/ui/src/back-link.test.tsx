import { afterEach, expect, test } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';
import { BackLink } from './back-link.tsx';

afterEach(cleanup);

test('the way back to the servers shows the shared focus ring', () => {
  render(<BackLink />);
  const link = screen.getByRole('link', { name: 'Serveurs' });
  expect(link.getAttribute('href')).toBe('/');
  expect(link.className.split(/\s+/)).toContain('focus-ring');
});
