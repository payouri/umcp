import { describe, expect, test } from 'bun:test';
import { parseConfig } from '../config/parse.ts';
import {
  assembleInstructions,
  INSTRUCTIONS_LIMIT,
  profileProblems,
  resolveView,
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

describe('profileProblems', () => {
  test('a missing entry is a warning, a disabled one is not, an empty Profile is fine', () => {
    const parsed = config({
      mcpServers: servers,
      profiles: { broken: ['a', 'ghost'], off: ['c'], empty: [] },
    });
    const problems = profileProblems(parsed, () => undefined);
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
    const problems = profileProblems(parsed, () => 'x'.repeat(3000));
    expect(problems.map((p) => `${p.code}:${p.carrier.name}`)).toEqual([
      'instructions_truncated:all',
      'instructions_truncated:p',
    ]);
  });
});
