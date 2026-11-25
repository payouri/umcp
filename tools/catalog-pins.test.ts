import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  workspaces: { catalog: Record<string, string> };
};
const spec = readFileSync(join(root, 'docs/spec.md'), 'utf8');

describe('age-encryption pin (spec 4.4)', () => {
  test('is pinned in the workspace catalog to an exact version', () => {
    const version = pkg.workspaces.catalog['age-encryption'];
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test('is recorded in the 4.4 pinned-versions table with the same version', () => {
    const version = pkg.workspaces.catalog['age-encryption'];
    expect(spec).toContain(`| Sauvegarde | \`age-encryption\` | ${version} |`);
  });
});
