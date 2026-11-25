import { describe, expect, test } from 'bun:test';
import { createFakePlatform } from '@umcp/platform';
import { parseConfig } from '../config/parse.ts';
import { createLogger } from '../log/logger.ts';
import {
  compareVersions,
  createUpdateChecker,
  followedPackages,
  followers,
} from './versions.ts';

describe('compareVersions', () => {
  test.each([
    ['1.0.0', '1.0.0', 0],
    ['3.3.0', '3.2.2', 1],
    ['3.2.2', '3.3.0', -1],
    ['10.0.0', '9.9.9', 1],
    ['1.2', '1.2.0', 0],
    ['1.0.0', '1.0.0-beta.1', 1],
    ['1.0.0-alpha', '1.0.0-beta', -1],
    ['1.0.0+build', '1.0.0', 0],
  ])('%s against %s is %d', (a, b, expected) => {
    expect(compareVersions(a, b)).toBe(expected);
  });
});

const configOf = (raw: Record<string, unknown>) => {
  const parsed = parseConfig(JSON.stringify(raw));
  if (!parsed.ok) throw new Error('the fixture must parse');
  return parsed.config;
};

describe('followers', () => {
  test('an entry follows a package that it names without a version, or at latest', () => {
    expect(followedPackages('npm', 'npx', ['-y', 'pkg'])).toEqual(['pkg']);
    expect(followedPackages('npm', 'npx', ['pkg@latest'])).toEqual(['pkg']);
    expect(
      followedPackages('npm', 'npx', ['-p', 'a@1.0.0', '-p', 'b', 'run']),
    ).toEqual(['b']);
  });

  test('a uvx entry follows its PyPI packages, by normalised name', () => {
    expect(followedPackages('pypi', 'uvx', ['My_Pkg'])).toEqual(['my-pkg']);
    expect(
      followedPackages('pypi', 'uvx', [
        '--from',
        'a==1.0.0',
        '--with',
        'b',
        'run',
      ]),
    ).toEqual(['b']);
    expect(followedPackages('npm', 'uvx', ['pkg'])).toEqual([]);
    expect(followedPackages('pypi', 'npx', ['pkg'])).toEqual([]);
  });

  test('a pinned entry, a node entry and another launcher follow nothing', () => {
    expect(followedPackages('npm', 'npx', ['pkg@1.0.0'])).toEqual([]);
    expect(followedPackages('pypi', 'uvx', ['pkg==1.0.0'])).toEqual([]);
    expect(followedPackages('npm', 'node', ['x.js'])).toEqual([]);
    expect(followedPackages('npm', 'docker', ['run', 'x'])).toEqual([]);
  });

  test('only enabled entries are listed, on the registry asked', () => {
    const config = configOf({
      mcpServers: {
        on: { command: 'npx', args: ['pkg'] },
        off: { command: 'npx', args: ['pkg'], disabled: true },
        pinned: { command: 'npx', args: ['pkg@1.0.0'] },
        python: { command: 'uvx', args: ['pkg'] },
      },
    });
    expect(followers(config, 'npm', 'pkg')).toEqual(['on']);
    expect(followers(config, 'pypi', 'pkg')).toEqual(['python']);
  });
});

describe('the update checker', () => {
  const checker = (
    raw: Record<string, unknown>,
    latest: Record<string, string>,
  ) => {
    const asked: string[] = [];
    const config = configOf(raw);
    const updates = createUpdateChecker({
      platform: createFakePlatform(),
      config: () => config,
      fetchLatest: (registry, name) => {
        asked.push(`${registry}:${name}`);
        const version = latest[`${registry}:${name}`];
        return version === undefined
          ? Promise.reject(new Error('404'))
          : Promise.resolve(version);
      },
      log: createLogger({ write: () => {} }),
    });
    return { updates, asked };
  };

  test('proposes a newer PyPI version to the uvx entries that follow it', async () => {
    const { updates, asked } = checker(
      {
        mcpServers: { fetch: { command: 'uvx', args: ['mcp-server-fetch'] } },
        defaultVersions: { pypi: { 'mcp-server-fetch': '2025.1.0' } },
      },
      { 'pypi:mcp-server-fetch': '2025.4.7' },
    );
    expect(await updates.check()).toEqual([
      {
        registry: 'pypi',
        package: 'mcp-server-fetch',
        current: '2025.1.0',
        latest: '2025.4.7',
        entries: ['fetch'],
      },
    ]);
    expect(asked).toEqual(['pypi:mcp-server-fetch']);
  });

  test('keeps a package of the same name on npm and PyPI apart', async () => {
    const { updates } = checker(
      {
        mcpServers: {
          js: { command: 'npx', args: ['pkg'] },
          py: { command: 'uvx', args: ['pkg'] },
        },
        defaultVersions: { npm: { pkg: '1.0.0' }, pypi: { pkg: '5.0.0' } },
      },
      { 'npm:pkg': '2.0.0', 'pypi:pkg': '5.0.0' },
    );
    expect(await updates.check()).toEqual([
      {
        registry: 'npm',
        package: 'pkg',
        current: '1.0.0',
        latest: '2.0.0',
        entries: ['js'],
      },
    ]);
  });
});
