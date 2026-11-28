import { expect, test } from 'bun:test';
import {
  INSTRUCTIONS_LIMIT,
  type Problem,
  StateServerSchema,
} from '@umcp/contracts';
import {
  assembledInstructions,
  defaultProfileOptions,
  memberNote,
  memberTools,
  profileNameError,
  profileProblems,
  toggleMember,
  unlistedHidden,
} from './profiles-model.ts';

const serverBase = { state: 'sleeping', last_error_seq: 0, calls: [] };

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

test('the tools of a member come from its Snapshot, under their exposed names', () => {
  const servers = {
    mongo: StateServerSchema.parse({
      ...serverBase,
      snapshot: {
        at: '2026-11-28T10:00:00.000Z',
        tools: [{ name: 'find' }, { name: 'list.all' }],
      },
    }),
    echo: StateServerSchema.parse({ ...serverBase, name: 'echo' }),
  };
  expect(memberTools(['echo', 'mongo'], servers)).toEqual([
    {
      server: 'mongo',
      tools: [
        { tool: 'find', exposed: 'mongo_find' },
        { tool: 'list.all', exposed: 'mongo_list_all' },
      ],
    },
    { server: 'echo', tools: undefined },
  ]);
  expect(memberTools(['mongo'], servers)).toHaveLength(1);
});

test('the assembled text takes the members with instructions, in the order of the Config', () => {
  const servers = {
    mongo: StateServerSchema.parse({
      ...serverBase,
      snapshot: {
        at: '2026-11-28T10:00:00.000Z',
        tools: [],
        instructions: 'M',
      },
    }),
    off: StateServerSchema.parse({
      ...serverBase,
      state: 'disabled',
      snapshot: {
        at: '2026-11-28T10:00:00.000Z',
        tools: [],
        instructions: 'O',
      },
    }),
    echo: StateServerSchema.parse({ ...serverBase, name: 'echo' }),
  };
  expect(assembledInstructions(['echo', 'mongo', 'off'], servers)).toBe(
    '## mongo (tools préfixés mongo_)\nM',
  );
  expect(assembledInstructions(['echo'], servers)).toBeUndefined();
});

test('the hidden names no switch shows are the unknown ones and those of former members', () => {
  const tools = [
    { server: 'mongo', tools: [{ tool: 'find', exposed: 'mongo_find' }] },
    { server: 'echo', tools: undefined },
  ];
  expect(
    unlistedHidden(['mongo_find', 'mongo_fnid', 'github_push'], tools),
  ).toEqual(['mongo_fnid', 'github_push']);
  expect(unlistedHidden(['mongo_find'], tools)).toEqual([]);
});

test('assembledInstructions cuts at the limit like the Gateway', () => {
  const big = (name: string) =>
    StateServerSchema.parse({
      ...serverBase,
      name,
      snapshot: {
        at: '2026-11-28T10:00:00.000Z',
        tools: [],
        instructions: 'x'.repeat(3000),
      },
    });
  const text = assembledInstructions(['mongo', 'grafana'], {
    mongo: big('mongo'),
    grafana: big('grafana'),
  });
  expect(text?.length).toBeLessThanOrEqual(INSTRUCTIONS_LIMIT);
  expect(text).toContain('les derniers serveurs sont omis');
  expect(text).not.toContain('## grafana');
});
