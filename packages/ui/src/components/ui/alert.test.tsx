import { afterEach, expect, test } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';
import { Alert, DismissibleAlert } from './alert.tsx';

afterEach(cleanup);

test.each(['destructive', 'warning', 'success'] as const)(
  'a %s alert carries an icon in its own state color, not the border alone',
  (variant) => {
    render(<Alert variant={variant}>Message</Alert>);
    const icon = document.querySelector('[data-slot="alert-icon"]');
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute('class')).toContain(`--${variant})`);
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
  },
);

test('a dismissible alert carries the icon too', () => {
  render(
    <DismissibleAlert label="Fermer" onDismiss={() => {}}>
      Échec
    </DismissibleAlert>,
  );
  expect(document.querySelector('[data-slot="alert-icon"]')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Fermer' })).not.toBeNull();
});
