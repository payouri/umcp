import { expect, test } from 'bun:test';
import { configPath } from './paths.ts';

test('the Config lives under XDG_CONFIG_HOME', () => {
  expect(configPath({ XDG_CONFIG_HOME: '/x' }, '/home/u')).toBe(
    '/x/universal-mcp/config.jsonc',
  );
});

test('the Config falls back to ~/.config', () => {
  expect(configPath({}, '/home/u')).toBe(
    '/home/u/.config/universal-mcp/config.jsonc',
  );
  expect(configPath({ XDG_CONFIG_HOME: '' }, '/home/u')).toBe(
    '/home/u/.config/universal-mcp/config.jsonc',
  );
});
