import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const css = readFileSync(join(root, 'styles.css'), 'utf8');
const sources = readdirSync(import.meta.dir, {
  recursive: true,
  encoding: 'utf8',
})
  .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
  .map((f) => [f, readFileSync(join(import.meta.dir, f), 'utf8')] as const);

test('the header rule and its halo live in styles.css, not in the call sites', () => {
  expect(css).toContain('.header-rule');
  const copies = sources.filter(([, s]) => s.includes('(-10px*var(--halo))'));
  expect(copies.map(([f]) => f)).toEqual([]);
  expect(sources.find(([n]) => n === 'shell.tsx')?.[1]).toContain(
    'header-rule',
  );
});

// The DOM of the tests applies no cascade layers, so the check reads the file:
// inside a layer, the rule loses to the outline-none every control carries.
test('the focus ring is not in a cascade layer', () => {
  const at = css.indexOf('.focus-ring:focus-visible');
  expect(at).toBeGreaterThan(-1);
  const before = css.slice(0, at).replace(/\/\*[\s\S]*?\*\//g, '');
  const depth = before.split('{').length - 1 - (before.split('}').length - 1);
  expect(depth).toBe(0);
});

test('the inline mono size is defined once, in styles.css', () => {
  expect(css).toContain('.mono-inline');
  const copies = sources.filter(([, s]) => s.includes('font-mono text-[13px]'));
  expect(copies.map(([f]) => f)).toEqual([]);
});
