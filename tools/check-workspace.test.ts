import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  allowedInternal,
  checkPackage,
  type Manifest,
  parseSpecTable,
} from './check-workspace';

const packagesDir = join(import.meta.dir, '..', 'packages');

describe('workspace dependencies (spec 3.3)', () => {
  const packages = readdirSync(packagesDir).filter((pkg) =>
    existsSync(join(packagesDir, pkg, 'package.json')),
  );
  for (const pkg of packages) {
    test(`${pkg} respects the dependency table`, () => {
      const manifest = JSON.parse(
        readFileSync(join(packagesDir, pkg, 'package.json'), 'utf8'),
      ) as Manifest;
      expect(checkPackage(pkg, manifest)).toEqual([]);
    });
  }
});

describe('checkPackage', () => {
  test('accepts a dependency listed in the package row', () => {
    expect(
      checkPackage('gateway', {
        dependencies: { '@umcp/contracts': 'workspace:*', zod: 'catalog:' },
      }),
    ).toEqual([]);
  });

  test('rejects an @umcp dependency missing from the row', () => {
    const [error, ...rest] = checkPackage('gateway', {
      dependencies: { '@umcp/ui': 'workspace:*' },
    });
    expect(rest).toEqual([]);
    expect(error).toContain('gateway');
    expect(error).toContain('@umcp/ui');
    expect(error).toContain('`gateway` | `contracts`');
  });

  test('rejects an internal dependency not in workspace:*', () => {
    const [error] = checkPackage('ui', {
      dependencies: { '@umcp/contracts': '1.0.0' },
    });
    expect(error).toContain('ui');
    expect(error).toContain('@umcp/contracts');
    expect(error).toContain('workspace:*');
  });

  test('rejects a hard-coded external version, in any dependency field', () => {
    const [error] = checkPackage('ui', {
      devDependencies: { react: '19.3.1' },
    });
    expect(error).toContain('ui');
    expect(error).toContain('react');
    expect(error).toContain('catalog:');
  });

  test('rejects a package with no row in the table', () => {
    expect(checkPackage('newpkg', {})[0]).toContain('newpkg');
  });
});

describe('parseSpecTable', () => {
  const table = [
    '| Paquet | Dépend de |',
    '| --- | --- |',
    '| `a` | `b`, `c` (type seul), `d` (`registry`) |',
    '| `d`, `e` | aucun paquet du repo |',
    '',
    'suite',
  ].join('\n');

  test('extracts package names and ignores parenthesised notes', () => {
    const rules = parseSpecTable(table);
    expect(rules.a?.deps).toEqual(['b', 'c', 'd']);
    expect(rules.d?.deps).toEqual([]);
    expect(rules.e?.row).toBe('`d`, `e` | aucun paquet du repo');
  });

  test('reads the real spec 3.3 table', () => {
    expect(allowedInternal.gateway?.deps).toEqual([
      'contracts',
      'platform',
      'modules',
    ]);
    expect(allowedInternal.cli?.deps).toEqual([
      'gateway',
      'platform',
      'modules',
      'ui',
      'contracts',
    ]);
    expect(allowedInternal.contracts?.deps).toEqual([]);
    expect(Object.keys(allowedInternal).sort()).toEqual([
      'cli',
      'contracts',
      'e2e',
      'gateway',
      'modules',
      'platform',
      'ui',
    ]);
  });
});
