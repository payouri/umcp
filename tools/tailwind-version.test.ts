import { describe, expect, test } from 'bun:test';
import {
  assertTailwindVersion,
  embeddedTailwindVersion,
  installedTailwindVersions,
} from './tailwind-version.ts';

describe('embeddedTailwindVersion', () => {
  test('reads the version the bundler inlined', () => {
    const bundle = [
      'import { pathToFileURL as nt } from "url";',
      '',
      '// ../tailwindcss/package.json',
      'var version = "4.1.14";',
    ].join('\n');
    expect(embeddedTailwindVersion(bundle)).toBe('4.1.14');
  });

  test('fails when the marker is gone', () => {
    expect(() => embeddedTailwindVersion('var version = "4.1.14";')).toThrow(
      'no longer states',
    );
  });
});

describe('assertTailwindVersion', () => {
  test('passes when the catalog matches the bundled compiler', () => {
    expect(() => assertTailwindVersion('4.1.14', '4.1.14')).not.toThrow();
  });

  test('fails when the catalog pins another Tailwind', () => {
    expect(() => assertTailwindVersion('4.1.14', '4.3.5')).toThrow('4.3.5');
  });
});

test('the catalog pins the Tailwind that bun-plugin-tailwind compiles with', () => {
  const { embedded, pinned } = installedTailwindVersions();
  expect(pinned).toBe(embedded);
});
