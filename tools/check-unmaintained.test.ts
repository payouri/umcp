import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  assess,
  githubRepoOf,
  type PackageFacts,
  readPackument,
  renderReport,
  staleAfterDays,
} from './check-unmaintained.ts';
import { finishedPackages } from './finished-packages.ts';

const now = new Date('2026-12-21T00:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
const healthy: PackageFacts = {
  deprecated: undefined,
  lastPublish: daysAgo(30),
  githubRepo: 'lukeed/clsx',
};

describe('githubRepoOf', () => {
  test.each([
    [{ url: 'git+https://github.com/lukeed/clsx.git' }, 'lukeed/clsx'],
    ['git://github.com/socketio/socket.io.git', 'socketio/socket.io'],
    [
      { url: 'https://github.com/radix-ui/primitives/tree/main/packages/x' },
      'radix-ui/primitives',
    ],
    ['github:honojs/hono', 'honojs/hono'],
    ['honojs/hono', 'honojs/hono'],
  ])('reads %p', (repository, expected) => {
    expect(githubRepoOf(repository)).toBe(expected);
  });

  test('ignores a repository hosted elsewhere', () => {
    expect(githubRepoOf({ url: 'https://gitlab.com/a/b.git' })).toBeUndefined();
  });
});

describe('readPackument', () => {
  test('takes the newest version date, not time.modified', () => {
    const facts = readPackument('2.1.1', {
      time: {
        created: '2018-01-01T00:00:00Z',
        modified: '2026-09-18T00:00:00Z',
        '2.1.0': '2023-12-01T00:00:00Z',
        '2.1.1': '2024-04-23T00:00:00Z',
      },
      versions: { '2.1.1': {} },
    });
    expect(facts.lastPublish?.toISOString()).toBe('2024-04-23T00:00:00.000Z');
    expect(facts.deprecated).toBeUndefined();
  });

  test('reads the deprecation message of the pinned version only', () => {
    const facts = readPackument('1.0.0', {
      versions: {
        '0.9.0': { deprecated: 'old' },
        '1.0.0': { deprecated: 'use other-pkg' },
      },
    });
    expect(facts.deprecated).toBe('use other-pkg');
  });

  test('fails on a body that is not an object', () => {
    expect(() => readPackument('1.0.0', 'Not Found')).toThrow();
  });
});

describe('assess', () => {
  test('finds nothing on a maintained package', () => {
    expect(assess(healthy, 'active', now)).toEqual([]);
  });

  test('flags a deprecated version', () => {
    expect(
      assess({ ...healthy, deprecated: 'use other-pkg' }, 'active', now),
    ).toEqual(['version dépréciée : use other-pkg']);
  });

  test('flags a package with no release in the window', () => {
    const facts = { ...healthy, lastPublish: daysAgo(staleAfterDays + 1) };
    expect(assess(facts, 'active', now)[0]).toStartWith(
      'aucune version publiée',
    );
  });

  test('accepts a release right at the edge of the window', () => {
    const facts = { ...healthy, lastPublish: daysAgo(staleAfterDays) };
    expect(assess(facts, 'active', now)).toEqual([]);
  });

  test('lets a finished package go without releases', () => {
    const facts = { ...healthy, lastPublish: daysAgo(staleAfterDays * 2) };
    expect(assess(facts, 'active', now, true)).toEqual([]);
  });

  test('still flags a finished package once it is deprecated or archived', () => {
    const facts = {
      ...healthy,
      deprecated: 'use other-pkg',
      lastPublish: daysAgo(staleAfterDays * 2),
    };
    expect(assess(facts, 'archived', now, true)).toEqual([
      'version dépréciée : use other-pkg',
      'dépôt lukeed/clsx archivé sur GitHub',
    ]);
  });

  test('flags an archived or vanished repository', () => {
    expect(assess(healthy, 'archived', now)).toEqual([
      'dépôt lukeed/clsx archivé sur GitHub',
    ]);
    expect(assess(healthy, 'missing', now)).toEqual([
      'dépôt lukeed/clsx introuvable sur GitHub',
    ]);
  });
});

describe('renderReport', () => {
  test('is empty when every package is maintained', () => {
    expect(renderReport([])).toBe('');
  });

  test('lists each package with its signals', () => {
    const report = renderReport([
      { name: 'clsx', version: '2.1.1', reasons: ['a', 'b'] },
    ]);
    expect(report).toContain('| `clsx` | 2.1.1 | a<br>b |');
  });
});

describe('finishedPackages', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { workspaces: { catalog: Record<string, string> } };

  test.each(Object.entries(finishedPackages))(
    '%s is still in the catalog and says why it is finished',
    (name, reason) => {
      expect(Object.keys(manifest.workspaces.catalog)).toContain(name);
      expect(reason.trim()).not.toBe('');
    },
  );
});
