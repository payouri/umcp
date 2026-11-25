import { expect, test } from 'bun:test';
import type { Problem } from '@umcp/contracts';
import {
  defaultProfileOptions,
  memberNote,
  profileNameError,
  profileProblems,
  toggleMember,
} from './profiles-model.ts';

test('a Profile name is refused when it is all, malformed or already taken', () => {
  expect(profileNameError('all', [])).toContain('réservé');
  expect(profileNameError('Workspace', [])).toBeDefined();
  expect(profileNameError('', [])).toBeDefined();
  expect(profileNameError('workspace', ['workspace'])).toContain('déjà');
  expect(profileNameError('workspace', ['other'])).toBeUndefined();
});

test('toggling a member adds it once and removes it, keeping the others', () => {
  expect(toggleMember(['echo'], 'mongo', true)).toEqual(['echo', 'mongo']);
  expect(toggleMember(['echo', 'mongo'], 'mongo', true)).toEqual([
    'echo',
    'mongo',
  ]);
  expect(toggleMember(['echo', 'mongo'], 'echo', false)).toEqual(['mongo']);
});

test('only a disabled or failed server carries a note next to its name', () => {
  expect(memberNote('disabled')).toBe('Désactivé');
  expect(memberNote('failed')).toBe('En échec');
  expect(memberNote('running')).toBeUndefined();
  expect(memberNote(undefined)).toBeUndefined();
});

test('a Profile row shows the Problems carried by that Profile only', () => {
  const broken: Problem = {
    code: 'profile_unknown_entry',
    severity: 'error',
    carrier: { kind: 'profile', name: 'workspace' },
    message: 'x',
  };
  const problems: Problem[] = [
    broken,
    {
      code: 'instructions_truncated',
      severity: 'warning',
      carrier: { kind: 'profile', name: 'other' },
      message: 'y',
    },
    {
      code: 'entry_failed',
      severity: 'error',
      carrier: { kind: 'entry', name: 'workspace' },
      message: 'z',
    },
  ];
  expect(profileProblems(problems, 'workspace')).toEqual([broken]);
});

test('the default selector offers every Profile, all, and the current default even when it is gone', () => {
  expect(defaultProfileOptions(['workspace'])).toEqual(['workspace', 'all']);
  expect(defaultProfileOptions(['workspace'], 'ghost')).toEqual([
    'workspace',
    'all',
    'ghost',
  ]);
});
