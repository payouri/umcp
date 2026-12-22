import { expect, test } from 'bun:test';
import {
  INSTRUCTIONS_LIMIT,
  type Problem,
  StateServerSchema,
} from '@umcp/contracts';
import {
  assembledInstructions,
  type Exposure,
  defaultProfileOptions,
  entryNature,
  groupState,
  groupTools,
  inSelection,
  isExposed,
  memberNote,
  memberTools,
  natureSource,
  profileNameError,
  profileProblems,
  setListed,
  setMode,
  setVisible,
  toggleMember,
  toolCount,
  toolNature,
  unlistedHidden,
  unlistedSelected,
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
  const mask = (hide: string[]) => ({ hide, only: {} });
  expect(
    unlistedHidden(mask(['mongo_find', 'mongo_fnid', 'github_push']), tools),
  ).toEqual(['mongo_fnid', 'github_push']);
  expect(unlistedHidden(mask(['mongo_find']), tools)).toEqual([]);
});

test('a hide line of a server in Sélection is listed apart: its switch shows the Sélection', () => {
  const tools = [
    { server: 'mongo', tools: [{ tool: 'find', exposed: 'mongo_find' }] },
  ];
  expect(
    unlistedHidden({ hide: ['mongo_find'], only: { mongo: [] } }, tools),
  ).toEqual(['mongo_find']);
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

test('the tool count follows the mask, and a server without Snapshot is listed apart', () => {
  const snap = (names: string[]) =>
    StateServerSchema.parse({
      ...serverBase,
      snapshot: {
        at: '2026-11-28T10:00:00.000Z',
        tools: names.map((name) => ({ name })),
      },
    });
  const servers = {
    echo: snap(['ping', 'pong']),
    mongo: snap(['find']),
    cold: StateServerSchema.parse(serverBase),
    other: snap(['x']),
  };
  expect(
    toolCount(
      ['echo', 'mongo', 'cold'],
      { hide: ['echo_ping', 'gone'], only: {} },
      servers,
    ),
  ).toEqual({
    visible: 2,
    total: 3,
    withoutSnapshot: ['cold'],
  });
  expect(toolCount([], { hide: [], only: {} }, servers)).toEqual({
    visible: 0,
    total: 0,
    withoutSnapshot: [],
  });
});

test('a server in Selection counts its Selection and ignores its mask, as the Gateway does', () => {
  const servers = {
    echo: StateServerSchema.parse({
      ...serverBase,
      snapshot: {
        at: '2026-11-28T10:00:00.000Z',
        tools: [{ name: 'ping' }, { name: 'pong' }, { name: 'drop' }],
      },
    }),
  };
  expect(
    toolCount(
      ['echo'],
      { hide: ['echo_ping'], only: { echo: ['echo_ping'] } },
      servers,
    ),
  ).toEqual({ visible: 1, total: 3, withoutSnapshot: [] });
  expect(
    toolCount(['echo'], { hide: [], only: { echo: [] } }, servers).visible,
  ).toBe(0);
});

// Real tool names, as the Sessions see them (exposed names of the servers
// coolify, grafana and mongo, from their Snapshots).
const coolifyNames = [
  'coolify_list_applications',
  'coolify_get_application',
  'coolify_create_application_env',
  'coolify_update_application',
  'coolify_delete_application',
  'coolify_deploy_by_tag_or_uuid',
  'coolify_start_application',
  'coolify_stop_application',
  'coolify_restart_application',
  'coolify_bulk_update_application_envs',
  'coolify_list_deployments_by_application',
];
const grafanaNames = [
  'grafana_search_dashboards',
  'grafana_get_dashboard_by_uid',
  'grafana_create_annotation',
  'grafana_update_dashboard',
  'grafana_query_loki_logs',
  'grafana_alerting_manage_rules',
  'grafana_api_request',
  'grafana_generate_deeplink',
];
const mongoNames = [
  'mongo_find',
  'mongo_aggregate',
  'mongo_count',
  'mongo_list-collections',
  'mongo_list-connections',
  'mongo_collection-schema',
  'mongo_create',
  'mongo_update',
  'mongo_drop-collection',
  'mongo_connect',
];
const entriesOf = (server: string, names: string[]) =>
  names.map((exposed) => ({
    tool: exposed.slice(server.length + 1),
    exposed,
  }));

test('a tool takes the nature of the verb after its server prefix', () => {
  expect(toolNature('coolify', 'coolify_list_applications')).toBe('read');
  expect(toolNature('coolify', 'coolify_get_application')).toBe('read');
  expect(toolNature('grafana', 'grafana_search_dashboards')).toBe('read');
  expect(toolNature('coolify', 'coolify_create_application_env')).toBe('write');
  expect(toolNature('coolify', 'coolify_deploy_by_tag_or_uuid')).toBe('write');
  expect(toolNature('coolify', 'coolify_start_application')).toBe('write');
  expect(toolNature('coolify', 'coolify_delete_application')).toBe(
    'destructive',
  );
  expect(toolNature('coolify', 'coolify_stop_application')).toBe('destructive');
});

test('the verb is read after the prefix with _ or - as separator', () => {
  expect(toolNature('mongo', 'mongo_list-collections')).toBe('read');
  expect(toolNature('mongo', 'mongo_list-connections')).toBe('read');
  expect(toolNature('mongo-write', 'mongo-write_create')).toBe('write');
  expect(toolNature('mongo', 'mongo_drop-collection')).toBe('destructive');
});

test('a name without a known verb after its prefix is other', () => {
  expect(toolNature('coolify', 'coolify_restart_application')).toBe('other');
  expect(toolNature('coolify', 'coolify_bulk_update_application_envs')).toBe(
    'other',
  );
  expect(toolNature('grafana', 'grafana_query_loki_logs')).toBe('other');
  expect(toolNature('grafana', 'grafana_api_request')).toBe('other');
  expect(toolNature('mongo', 'mongo_connect')).toBe('other');
  expect(toolNature('coolify', 'coolify_application_list')).toBe('other');
});

test('a server prefix that is not in the name leaves the whole name to read', () => {
  expect(toolNature('fs', 'list_files')).toBe('read');
  expect(toolNature('fs', 'unknown_thing')).toBe('other');
});

test('the tools of a server fall into the four groups, empty ones left out', () => {
  const entries = entriesOf('grafana', grafanaNames);
  const groups = groupTools('grafana', entries);
  expect(groups.map(({ nature }) => nature)).toEqual([
    'read',
    'write',
    'other',
  ]);
  expect(groups[0]?.entries.map(({ exposed }) => exposed)).toEqual([
    'grafana_search_dashboards',
    'grafana_get_dashboard_by_uid',
  ]);
  const mongo = groupTools('mongo', entriesOf('mongo', mongoNames));
  expect(mongo.map(({ nature }) => nature)).toEqual([
    'read',
    'write',
    'destructive',
    'other',
  ]);
  expect(groupTools('coolify', [])).toEqual([]);
});

test('a group box is all, none or mixed according to its tools under the mask', () => {
  const entries = entriesOf('coolify', coolifyNames).slice(0, 3);
  const state = (hide: string[]) =>
    groupState({ hide, only: {} }, 'coolify', entries);
  expect(state([])).toBe('all');
  expect(state(['coolify_get_application'])).toBe('mixed');
  expect(state(entries.map(({ exposed }) => exposed))).toBe('none');
  // A hidden name outside the group does not change its box.
  expect(state(['coolify_delete_application'])).toBe('all');
});

test('a group box of a server in Sélection follows the Sélection, not the mask', () => {
  const entries = entriesOf('coolify', coolifyNames).slice(0, 3);
  const selected = (only: string[]) =>
    groupState(
      { hide: ['coolify_list_applications'], only: { coolify: only } },
      'coolify',
      entries,
    );
  expect(selected([])).toBe('none');
  expect(selected(['coolify_list_applications'])).toBe('mixed');
  expect(selected(entries.map(({ exposed }) => exposed))).toBe('all');
});

test('a list takes in or out only the names given, once each', () => {
  const names = entriesOf('coolify', coolifyNames)
    .slice(0, 3)
    .map(({ exposed }) => exposed);
  const other = 'coolify_stop_application';
  const listed = setListed([other], names, true);
  expect(listed).toEqual([other, ...names]);
  expect(setListed(listed, names, false)).toEqual([other]);
  expect(setListed([], names, false)).toEqual([]);
  expect(setListed(['a'], ['a'], true)).toEqual(['a']);
  expect(setListed(['a'], ['b'], true)).toEqual(['a', 'b']);
  expect(setListed(['a'], ['a', 'b', 'a'], true)).toEqual(['a', 'b']);
});

test('setting tools visible writes the mask of a server in Masque', () => {
  const exposure = { hide: ['mongo_find'], only: { mongo: [] } };
  const hidden = setVisible(exposure, 'coolify', ['coolify_a'], false);
  expect(hidden).toEqual({
    hide: ['mongo_find', 'coolify_a'],
    only: { mongo: [] },
  });
  expect(setVisible(hidden, 'coolify', ['coolify_a'], true)).toEqual(exposure);
});

test('setting tools visible writes the Sélection of a server in Sélection, never its mask', () => {
  const exposure = { hide: [], only: { coolify: ['coolify_a'] } };
  const kept = setVisible(exposure, 'coolify', ['coolify_b'], true);
  expect(kept).toEqual({
    hide: [],
    only: { coolify: ['coolify_a', 'coolify_b'] },
  });
  expect(
    setVisible(kept, 'coolify', ['coolify_a', 'coolify_b'], false),
  ).toEqual({ hide: [], only: { coolify: [] } });
});

const switchEntries = entriesOf('coolify', [
  'coolify_list_applications',
  'coolify_get_application',
  'coolify_delete_application',
]);
const switchNames = switchEntries.map(({ exposed }) => exposed);
const exposedOf = (exposure: Exposure) =>
  switchNames.filter((name) => isExposed(exposure, 'coolify', name));

test('going to Sélection keeps the visible tools and drops the mask of that server only', () => {
  const start = {
    hide: ['coolify_get_application', 'coolify_renamed', 'mongo_find'],
    only: {},
  };
  const selection = setMode(
    start,
    'coolify',
    switchEntries,
    'selection',
    start,
  );
  expect(selection).toEqual({
    hide: ['mongo_find'],
    only: {
      coolify: ['coolify_list_applications', 'coolify_delete_application'],
    },
  });
  expect(exposedOf(selection)).toEqual(exposedOf(start));
});

test('going back to Masque hides the tools the Sélection did not keep', () => {
  const start = {
    hide: ['mongo_find'],
    only: {
      coolify: ['coolify_get_application', 'coolify_renamed'],
      mongo: ['mongo_count'],
    },
  };
  const mask = setMode(start, 'coolify', switchEntries, 'mask', start);
  expect(mask).toEqual({
    hide: [
      'mongo_find',
      'coolify_list_applications',
      'coolify_delete_application',
    ],
    only: { mongo: ['mongo_count'] },
  });
  expect(exposedOf(mask)).toEqual(exposedOf(start));
});

test('going back to Masque replaces the hide lines a Sélection ignored, so nothing is hidden that was kept', () => {
  // Written by hand: a hide line on a server in Sélection (profile_hide_and_only).
  const start = {
    hide: ['coolify_get_application'],
    only: { coolify: ['coolify_get_application'] },
  };
  const mask = setMode(start, 'coolify', switchEntries, 'mask', start);
  expect(exposedOf(mask)).toEqual(['coolify_get_application']);
  expect(mask.hide).toEqual([
    'coolify_list_applications',
    'coolify_delete_application',
  ]);
});

test('a round trip between the two modes gives the mask back', () => {
  const start = { hide: ['mongo_find', 'coolify_get_application'], only: {} };
  const there = setMode(start, 'coolify', switchEntries, 'selection', start);
  expect(setMode(there, 'coolify', switchEntries, 'mask', start)).toEqual(
    start,
  );
  expect(setMode(start, 'coolify', switchEntries, 'mask', start)).toEqual(
    start,
  );
});

test('a round trip from Masque gives back the hide lines no tool carries, which a Sélection drops', () => {
  const start = {
    hide: ['coolify_renamed', 'coolify_get_application'],
    only: {},
  };
  const there = setMode(start, 'coolify', switchEntries, 'selection', start);
  expect(there.hide).toEqual([]);
  const back = setMode(there, 'coolify', switchEntries, 'mask', start);
  expect(back.hide.toSorted()).toEqual(start.hide.toSorted());
});

test('a round trip from Sélection gives back its unlisted names and the hide lines it ignored', () => {
  const start = {
    hide: ['coolify_get_application', 'mongo_find'],
    only: { coolify: ['coolify_list_applications', 'coolify_renamed'] },
  };
  const mask = setMode(start, 'coolify', switchEntries, 'mask', start);
  expect(mask.only).toEqual({});
  expect(exposedOf(mask)).toEqual(exposedOf(start));
  const back = setMode(mask, 'coolify', switchEntries, 'selection', start);
  expect(back.only.coolify?.toSorted()).toEqual(start.only.coolify.toSorted());
  expect(back.hide.toSorted()).toEqual(start.hide.toSorted());
  expect(exposedOf(back)).toEqual(exposedOf(start));
});

test('the selected names no Snapshot of their server lists stay listed, for every name when it has no Snapshot', () => {
  const exposure = {
    hide: [],
    only: { coolify: ['coolify_list_applications', 'coolify_renamed'] },
  };
  expect(unlistedSelected(exposure, 'coolify', switchEntries)).toEqual([
    'coolify_renamed',
  ]);
  expect(unlistedSelected(exposure, 'coolify', undefined)).toEqual([
    'coolify_list_applications',
    'coolify_renamed',
  ]);
  expect(unlistedSelected(exposure, 'mongo', [])).toEqual([]);
});

test('a server in Sélection exposes only its selected tools and ignores its hide lines, as the Gateway does', () => {
  const exposure = {
    hide: ['coolify_get_application', 'mongo_find'],
    only: { coolify: ['coolify_list_applications'] },
  };
  expect(inSelection(exposure, 'coolify')).toBe(true);
  expect(inSelection(exposure, 'mongo')).toBe(false);
  expect(isExposed(exposure, 'coolify', 'coolify_list_applications')).toBe(
    true,
  );
  expect(isExposed(exposure, 'coolify', 'coolify_delete_application')).toBe(
    false,
  );
  // The hide line of a server in Sélection does not apply.
  expect(isExposed(exposure, 'coolify', 'coolify_get_application')).toBe(false);
  expect(isExposed(exposure, 'mongo', 'mongo_find')).toBe(false);
  expect(isExposed(exposure, 'mongo', 'mongo_count')).toBe(true);
  // A server name that is also a property of every object is not in Sélection.
  expect(inSelection(exposure, 'constructor')).toBe(false);
  expect(isExposed(exposure, 'constructor', 'constructor_x')).toBe(true);
});

test('the tool count of a server in Sélection is its selected tools', () => {
  const servers = {
    coolify: StateServerSchema.parse({
      ...serverBase,
      snapshot: {
        at: '2026-11-28T10:00:00.000Z',
        tools: coolifyNames.map((exposed) => ({
          name: exposed.slice('coolify_'.length),
        })),
      },
    }),
  };
  expect(
    toolCount(
      ['coolify'],
      {
        hide: [],
        only: {
          coolify: ['coolify_list_applications', 'coolify_get_application'],
        },
      },
      servers,
    ),
  ).toEqual({ visible: 2, total: coolifyNames.length, withoutSnapshot: [] });
});

test('a declared readOnlyHint puts the tool in Lecture whatever its name', () => {
  const entry = { tool: 'delete_all', exposed: 'x_delete_all' };
  expect(entryNature('x', { ...entry, readOnlyHint: true })).toBe('read');
});

test('without readOnlyHint, destructiveHint defaults to true, and false means Écriture', () => {
  const entry = { tool: 'list_all', exposed: 'x_list_all' };
  expect(entryNature('x', { ...entry, readOnlyHint: false })).toBe(
    'destructive',
  );
  expect(entryNature('x', { ...entry, destructiveHint: true })).toBe(
    'destructive',
  );
  expect(entryNature('x', { ...entry, destructiveHint: false })).toBe('write');
  expect(
    entryNature('x', { ...entry, readOnlyHint: false, destructiveHint: false }),
  ).toBe('write');
});

test('a tool with no annotation keeps the nature of its name', () => {
  expect(entryNature('x', { tool: 'list_all', exposed: 'x_list_all' })).toBe(
    'read',
  );
  expect(entryNature('x', { tool: 'ping', exposed: 'x_ping' })).toBe('other');
});

test('a group tells whether its tools are all declared, all named, or mixed', () => {
  const named = { tool: 'list_a', exposed: 'x_list_a' };
  const declared = { tool: 'b', exposed: 'x_b', readOnlyHint: true };
  expect(natureSource([declared])).toBe('declared');
  expect(natureSource([named])).toBe('name');
  expect(natureSource([named, declared])).toBe('mixed');
});
