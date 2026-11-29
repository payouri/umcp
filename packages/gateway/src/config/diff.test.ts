import { describe, expect, test } from 'bun:test';
import { diffConfigs } from './diff.ts';
import { parseConfig } from './parse.ts';

const parse = (config: unknown) => {
  const result = parseConfig(JSON.stringify(config));
  if (!result.ok) throw new Error('the fixture must parse');
  return result.config;
};
const echo = { command: 'echo-server', args: ['a'], env: { A: '1', B: '2' } };

describe('diffConfigs', () => {
  test('entries added, removed, disabled and modified', () => {
    const before = parse({
      mcpServers: { keep: echo, gone: echo, off: echo, edit: echo },
    });
    const after = parse({
      mcpServers: {
        keep: echo,
        fresh: echo,
        off: { ...echo, disabled: true },
        edit: { ...echo, args: ['b'] },
      },
    });
    expect(diffConfigs(before, after)).toEqual({
      added: ['fresh'],
      removed: ['gone', 'off'],
      modified: ['edit'],
      retuned: [],
    });
  });

  test('a re-enabled entry is an added one', () => {
    const before = parse({ mcpServers: { a: { ...echo, disabled: true } } });
    const after = parse({ mcpServers: { a: echo } });
    expect(diffConfigs(before, after).added).toEqual(['a']);
  });

  test('a reordered env, comments and Profiles change no entry', () => {
    const before = parse({ mcpServers: { a: echo } });
    const after = parse({
      mcpServers: {
        a: { ...echo, env: { B: '2', A: '1' } },
      },
      profiles: { p: ['a'] },
      settings: { logLevel: 'debug' },
    });
    expect(diffConfigs(before, after)).toEqual({
      added: [],
      removed: [],
      modified: [],
      retuned: [],
    });
  });

  test('options of the Gateway alone are retuned, not modified', () => {
    const before = parse({ mcpServers: { a: echo } });
    const after = parse({
      mcpServers: { a: { ...echo, callTimeout: '90s', memoryMax: '1G' } },
    });
    const diff = diffConfigs(before, after);
    expect(diff.modified).toEqual([]);
    expect(diff.retuned.map((spec) => spec.name)).toEqual(['a']);
    expect(diff.retuned[0]?.callTimeoutMs).toBe(90_000);
  });

  test('a new confirmTools list is retuned, not modified', () => {
    const before = parse({ mcpServers: { a: echo } });
    const after = parse({
      mcpServers: { a: { ...echo, confirmTools: ['drop-collection'] } },
    });
    const diff = diffConfigs(before, after);
    expect(diff.modified).toEqual([]);
    expect(diff.retuned[0]?.confirmTools).toEqual(['drop-collection']);
  });

  test('a change of the default idleTimeout retunes the entries that follow it', () => {
    const before = parse({ mcpServers: { a: echo } });
    const after = parse({
      mcpServers: { a: echo },
      settings: { idleTimeout: '1m' },
    });
    expect(diffConfigs(before, after).retuned).toHaveLength(1);
  });

  describe('a Version par défaut', () => {
    const following = { command: 'npx', args: ['-y', 'pkg'] };
    const pinned = { command: 'npx', args: ['-y', 'pkg@1.0.0'] };
    const withVersion = (version?: string) => ({
      mcpServers: { follow: following, pin: pinned },
      ...(version !== undefined && {
        defaultVersions: { npm: { pkg: version } },
      }),
    });

    test('a new default modifies the entries that follow it, not the pinned one', () => {
      const diff = diffConfigs(
        parse(withVersion('1.0.0')),
        parse(withVersion('1.1.0')),
      );
      expect(diff.modified).toEqual(['follow']);
    });

    test('a first resolution modifies nothing: the launch that asked for it already uses it', () => {
      const diff = diffConfigs(
        parse(withVersion()),
        parse(withVersion('1.0.0')),
      );
      expect(diff).toEqual({
        added: [],
        removed: [],
        modified: [],
        retuned: [],
      });
    });

    test('a new PyPI default modifies the uvx entries that follow it', () => {
      const python = (version: string) => ({
        mcpServers: {
          py: { command: 'uvx', args: ['pkg'] },
          js: following,
        },
        defaultVersions: { npm: { pkg: '1.0.0' }, pypi: { pkg: version } },
      });
      expect(
        diffConfigs(parse(python('1.0.0')), parse(python('2.0.0'))).modified,
      ).toEqual(['py']);
    });

    test('a default of another package moves no entry', () => {
      const other = (version: string) => ({
        mcpServers: { follow: following },
        defaultVersions: { npm: { pkg: '1.0.0', other: version } },
      });
      expect(diffConfigs(parse(other('1.0.0')), parse(other('2.0.0')))).toEqual(
        {
          added: [],
          removed: [],
          modified: [],
          retuned: [],
        },
      );
    });

    test('a new PyPI default modifies the uvx entries that follow it, not the pinned one', () => {
      const pypi = (version: string) => ({
        mcpServers: {
          follow: { command: 'uvx', args: ['mcp-server-fetch'] },
          pin: { command: 'uvx', args: ['mcp-server-fetch==2025.1.0'] },
        },
        defaultVersions: { pypi: { 'mcp-server-fetch': version } },
      });
      const diff = diffConfigs(
        parse(pypi('2025.1.0')),
        parse(pypi('2025.4.7')),
      );
      expect(diff.modified).toEqual(['follow']);
    });
  });
});
