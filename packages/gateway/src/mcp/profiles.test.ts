import { describe, expect, test } from 'bun:test';
import { INSTRUCTIONS_LIMIT } from '@umcp/contracts';
import { parseConfig } from '../config/parse.ts';
import {
  assembleInstructions,
  profileProblems,
  resolveView,
  viewHidden,
  viewSelected,
  viewServers,
} from './profiles.ts';

function config(raw: Record<string, unknown>) {
  const result = parseConfig(JSON.stringify(raw));
  if (!result.ok) throw new Error('bad fixture');
  return result.config;
}

const servers = {
  a: { command: 'x' },
  b: { command: 'x' },
  c: { command: 'x', disabled: true },
};

describe('resolveView', () => {
  test('a Profile, all, and an unknown name', () => {
    const parsed = config({ mcpServers: servers, profiles: { p: ['a'] } });
    expect(resolveView(parsed, 'p')).toBe('p');
    expect(resolveView(parsed, 'all')).toBe('all');
    expect(resolveView(parsed, 'nope')).toBeUndefined();
    expect(resolveView(parsed, 'constructor')).toBeUndefined();
  });

  test('/mcp serves the default Profile when defined and enabled, else everything', () => {
    const profiles = { p: ['a'] };
    const view = (defaultProfile?: unknown) =>
      resolveView(config({ profiles, defaultProfile }), undefined);
    expect(view()).toBe('all');
    expect(view({ name: 'p', enabled: true })).toBe('p');
    expect(view({ name: 'p', enabled: false })).toBe('all');
    expect(view({ name: 'ghost', enabled: true })).toBe('all');
    expect(view({ name: 'all', enabled: true })).toBe('all');
  });
});

describe('viewServers', () => {
  test('keeps the order of the Config and skips what is not enabled', () => {
    const parsed = config({
      mcpServers: servers,
      profiles: { p: ['b', 'c', 'ghost', 'a'], empty: [] },
    });
    expect([...viewServers(parsed, 'p')]).toEqual(['a', 'b']);
    expect([...viewServers(parsed, 'empty')]).toEqual([]);
    expect([...viewServers(parsed, 'all')]).toEqual(['a', 'b']);
  });
});

describe('viewHidden', () => {
  const parsed = config({
    mcpServers: servers,
    profiles: { p: { servers: ['a'], hide: ['a_drop'] }, plain: ['a'] },
  });

  test('a Profile hides its mask, a list Profile and `all` hide nothing', () => {
    expect([...viewHidden(parsed, 'p')]).toEqual(['a_drop']);
    expect([...viewHidden(parsed, 'plain')]).toEqual([]);
    expect([...viewHidden(parsed, 'all')]).toEqual([]);
  });

  test('/mcp applies the mask of the default Profile only when it is active', () => {
    const withDefault = (enabled: boolean) =>
      config({
        mcpServers: servers,
        profiles: { p: { servers: ['a'], hide: ['a_drop'] } },
        defaultProfile: { name: 'p', enabled },
      });
    const hiddenOnMcp = (enabled: boolean) => {
      const raw = withDefault(enabled);
      const view = resolveView(raw, undefined) ?? '';
      return [...viewHidden(raw, view)];
    };
    expect(hiddenOnMcp(true)).toEqual(['a_drop']);
    expect(hiddenOnMcp(false)).toEqual([]);
  });
});

describe('viewSelected', () => {
  const parsed = config({
    mcpServers: servers,
    profiles: {
      p: {
        servers: ['a', 'b'],
        hide: ['a_drop', 'b_drop'],
        only: { a: ['a_x'], c: ['c_y'] },
      },
      plain: ['a'],
    },
  });

  test('a member in Selection keeps the names it lists, a non-member is ignored', () => {
    expect([...viewSelected(parsed, 'p')]).toEqual([['a', new Set(['a_x'])]]);
    expect([...viewSelected(parsed, 'plain')]).toEqual([]);
  });

  test('all ignores the Selections', () => {
    expect([...viewSelected(parsed, 'all')]).toEqual([]);
  });

  test('a server in Selection has its hide lines ignored, the others keep theirs', () => {
    expect([...viewHidden(parsed, 'p')]).toEqual(['b_drop']);
  });

  test('an empty Selection exposes nothing of the server', () => {
    const empty = config({
      mcpServers: servers,
      profiles: { p: { servers: ['a'], only: { a: [] } } },
    });
    expect(viewSelected(empty, 'p').get('a')?.size).toBe(0);
  });
});

describe('assembleInstructions', () => {
  const parsed = config({ mcpServers: servers, profiles: { p: ['b', 'a'] } });
  const said: Record<string, string> = { a: 'Use A.', b: 'Use B.' };

  test('one block per server with instructions, in the order of the Config', () => {
    const result = assembleInstructions(parsed, 'p', (name) => said[name]);
    expect(result).toEqual({
      text: '## a (tools préfixés a_)\nUse A.\n\n## b (tools préfixés b_)\nUse B.',
      truncated: false,
    });
  });

  test('no instructions at all gives no text', () => {
    expect(assembleInstructions(parsed, 'p', () => undefined)).toEqual({
      text: undefined,
      truncated: false,
    });
  });

  test('past the limit the last whole blocks fall, and a line says so', () => {
    const big = 'x'.repeat(2500);
    const result = assembleInstructions(parsed, 'p', () => big);
    expect(result.truncated).toBe(true);
    const text = result.text ?? '';
    expect(text.length).toBeLessThanOrEqual(INSTRUCTIONS_LIMIT);
    expect(text).toContain('## a (tools préfixés a_)');
    expect(text).not.toContain('## b ');
    expect(text.endsWith(')')).toBe(true);
    expect(text).toContain('coupées');
  });

  test('exactly at the limit is not cut', () => {
    const header = '## a (tools préfixés a_)\n';
    const only = config({ mcpServers: { a: { command: 'x' } } });
    const fits = 'x'.repeat(INSTRUCTIONS_LIMIT - header.length);
    expect(assembleInstructions(only, 'all', () => fits).truncated).toBe(false);
    expect(assembleInstructions(only, 'all', () => `${fits}x`).truncated).toBe(
      true,
    );
  });
});

describe('a Profile with instructions of its own', () => {
  const own = (instructions: string) =>
    config({
      mcpServers: servers,
      profiles: { p: { servers: ['a'], instructions } },
    });

  test('they replace the assembled text, as they are', () => {
    expect(assembleInstructions(own('Use a_x.'), 'p', () => 'from a')).toEqual({
      text: 'Use a_x.',
      truncated: false,
    });
  });

  test('another view keeps the assembled text', () => {
    const text = assembleInstructions(own('Use a_x.'), 'all', () => 'from a');
    expect(text.text).toContain('## a (tools préfixés a_)');
  });

  test('written by hand past the limit, they are cut with a line, and a Problem is raised', () => {
    const parsed = own('y'.repeat(INSTRUCTIONS_LIMIT + 10));
    const result = assembleInstructions(parsed, 'p', () => undefined);
    expect(result.truncated).toBe(true);
    expect(result.text?.length).toBe(INSTRUCTIONS_LIMIT);
    expect(result.text).toContain('coupées');
    const problems = profileProblems(parsed, () => undefined, new Set());
    expect(problems.map((p) => [p.code, p.carrier])).toEqual([
      ['instructions_truncated', { kind: 'profile', name: 'p' }],
    ]);
  });

  test('an empty text is no text of its own: the assembled text is sent', () => {
    const result = assembleInstructions(own(''), 'p', (name) =>
      name === 'a' ? 'from a' : undefined,
    );
    expect(result).toEqual({
      text: '## a (tools préfixés a_)\nfrom a',
      truncated: false,
    });
  });

  test('exactly at the limit is not cut', () => {
    const result = assembleInstructions(
      own('y'.repeat(INSTRUCTIONS_LIMIT)),
      'p',
      () => undefined,
    );
    expect(result.truncated).toBe(false);
  });
});

describe('profileProblems', () => {
  test('a mask no Snapshot knows is a warning, and the Profile stays', () => {
    const parsed = config({
      mcpServers: servers,
      profiles: { p: { servers: ['a'], hide: ['a_drop', 'a_ghost'] } },
    });
    const problems = profileProblems(
      parsed,
      () => undefined,
      new Set(['a_drop']),
    );
    expect(problems.map((p) => `${p.code}:${p.carrier.name}`)).toEqual([
      'profile_unknown_tool:p',
    ]);
    expect(problems[0]?.message).toContain('a_ghost');
    expect(problems[0]?.message).not.toContain('a_drop');
    expect(Object.keys(parsed.profiles)).toEqual(['p']);
  });

  test('a selected name no Snapshot knows, or that is not of its server, is a warning', () => {
    const parsed = config({
      mcpServers: servers,
      profiles: {
        p: { servers: ['a', 'b'], only: { a: ['a_x', 'a_ghost', 'b_y'] } },
      },
    });
    const problems = profileProblems(
      parsed,
      () => undefined,
      new Set(['a_x', 'b_y']),
    );
    expect(problems.map((p) => `${p.code}:${p.carrier.name}`)).toEqual([
      'profile_unknown_selected_tool:p',
    ]);
    expect(problems[0]?.message).toContain('a_ghost');
    expect(problems[0]?.message).toContain('b_y');
    expect(problems[0]?.message).not.toContain('a_x,');
  });

  test('a Profile that hides and selects on the same server raises a Problem, and keeps the Selection', () => {
    const parsed = config({
      mcpServers: servers,
      profiles: {
        p: {
          servers: ['a', 'b'],
          hide: ['a_drop', 'b_drop'],
          only: { a: ['a_x'] },
        },
      },
    });
    const problems = profileProblems(
      parsed,
      () => undefined,
      new Set(['a_x', 'a_drop', 'b_drop']),
    );
    expect(problems.map((p) => `${p.code}:${p.carrier.name}`)).toEqual([
      'profile_hide_and_only:p',
    ]);
    expect(problems[0]?.message).toContain('on a:');
    expect([...viewSelected(parsed, 'p').keys()]).toEqual(['a']);
  });

  test('a missing entry is a warning, a disabled one is not, an empty Profile is fine', () => {
    const parsed = config({
      mcpServers: servers,
      profiles: { broken: ['a', 'ghost'], off: ['c'], empty: [] },
    });
    const problems = profileProblems(parsed, () => undefined, new Set());
    expect(problems.map((p) => `${p.code}:${p.carrier.name}`)).toEqual([
      'profile_unknown_entry:broken',
    ]);
    expect(problems[0]?.severity).toBe('warning');
  });

  test('cut instructions raise a Problem on the view', () => {
    const parsed = config({
      mcpServers: servers,
      profiles: { p: ['a', 'b'] },
    });
    const problems = profileProblems(parsed, () => 'x'.repeat(3000), new Set());
    expect(problems.map((p) => `${p.code}:${p.carrier.name}`)).toEqual([
      'instructions_truncated:all',
      'instructions_truncated:p',
    ]);
  });
});
