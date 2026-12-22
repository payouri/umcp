import { expect, test } from 'bun:test';
import { filterTools } from './profile-tools.ts';

const tools = [
  {
    tool: 'list_apps',
    exposed: 'coolify_list_apps',
    description: 'Lists Apps',
  },
  { tool: 'deploy', exposed: 'coolify_deploy', description: 'Ship a build' },
  { tool: 'logs', exposed: 'coolify_logs' },
];
const all = { query: '', filter: 'all' as const };
const mask = (hide: string[]) => ({ hide, only: {} });

test('the search ignores case and reads the exposed name, the original name and the description', () => {
  const names = (query: string) =>
    filterTools('coolify', tools, { ...all, query }, mask([]), mask([])).map(
      (t) => t.tool,
    );
  expect(names('COOLIFY_DEP')).toEqual(['deploy']);
  expect(names('list_')).toEqual(['list_apps']);
  expect(names('ship A')).toEqual(['deploy']);
  expect(names('zzz')).toEqual([]);
});

test('the filters keep visible, hidden or changed tools', () => {
  const hide = mask(['coolify_deploy', 'coolify_logs']);
  const saved = mask(['coolify_logs', 'coolify_list_apps']);
  const run = (filter: 'visible' | 'hidden' | 'changed') =>
    filterTools('coolify', tools, { query: '', filter }, hide, saved).map(
      (t) => t.tool,
    );
  expect(run('visible')).toEqual(['list_apps']);
  expect(run('hidden')).toEqual(['deploy', 'logs']);
  // list_apps is shown again, deploy newly hidden, logs is as saved.
  expect(run('changed')).toEqual(['list_apps', 'deploy']);
});

test('on a server in Sélection, the filters read the Sélection and ignore the mask', () => {
  const exposure = {
    hide: ['coolify_list_apps'],
    only: { coolify: ['coolify_list_apps'] },
  };
  const run = (filter: 'visible' | 'hidden' | 'changed') =>
    filterTools(
      'coolify',
      tools,
      { query: '', filter },
      exposure,
      exposure,
    ).map((t) => t.tool);
  expect(run('visible')).toEqual(['list_apps']);
  expect(run('hidden')).toEqual(['deploy', 'logs']);
  expect(run('changed')).toEqual([]);
});
