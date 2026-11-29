import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

test('the toast takes the design surface, border, radius and shadow over sonner defaults', () => {
  const rule =
    /\[data-sonner-toaster\] \[data-sonner-toast\] \{([^}]*)\}/.exec(
      css,
    )?.[1] ?? '';
  expect(rule).toContain('background: var(--secondary)');
  expect(rule).toContain('color: var(--secondary-foreground)');
  expect(rule).toContain('border: 1px solid var(--border)');
  expect(rule).toContain('border-radius: var(--radius-card)');
  expect(rule).toContain('box-shadow: var(--floating-shadow)');
  expect(css.indexOf('sonner/dist/styles.css')).toBeLessThan(
    css.indexOf('[data-sonner-toast]'),
  );
});
