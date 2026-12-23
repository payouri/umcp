import { expect, test } from 'bun:test';
import { toolMatrix } from './tool-matrix-model.ts';

const entries = (server: string, names: string[]) =>
  names.map((tool) => ({ tool, exposed: `${server}_${tool}` }));

/** Each row as `object: action, action`, the columns set aside. */
const rows = (names: string[], server = 'coolify') =>
  toolMatrix(server, entries(server, names)).map(
    ({ object, cells }) =>
      `${object ?? '-'}: ${Object.values(cells)
        .flat()
        .map(({ action }) => action)
        .join(', ')}`,
  );

test('the tools on one object share its row, singular and plural alike', () => {
  expect(
    rows([
      'list_projects',
      'get_project',
      'list_repositories',
      'create_repository',
    ]),
  ).toEqual(['project: list, get', 'repository: list, create']);
});

test('a row puts each action in the column of its nature', () => {
  const [row] = toolMatrix(
    'coolify',
    entries('coolify', [
      'list_services',
      'create_service',
      'delete_service',
      'restart_service',
    ]),
  );
  expect(
    Object.entries(row?.cells ?? {}).map(([nature, cells]) => [
      nature,
      cells.map(({ action }) => action),
    ]),
  ).toEqual([
    ['read', ['list']],
    ['write', ['create']],
    ['destructive', ['delete']],
    ['other', ['restart']],
  ]);
});

test('an object of one tool joins the nearest shared one, and keeps its words in the action', () => {
  expect(
    rows([
      'list_applications',
      'get_application',
      'get_application_logs',
      'create_dockerfile_application',
      'create_private_github_app_application',
      'list_github_apps',
      'create_github_app',
    ]),
  ).toEqual([
    'application: list, get, get logs, create dockerfile, create private github app',
    'github app: list, create',
  ]);
});

test('a tool that already carries the prefix of its server is read without it', () => {
  const [row] = toolMatrix('fs', [
    { tool: 'fs_list_directory', exposed: 'fs_list_directory' },
    { tool: 'fs_create_directory', exposed: 'fs_create_directory' },
  ]);
  expect(row?.object).toBe('directory');
  expect(row?.cells.read?.map(({ action }) => action)).toEqual(['list']);
});

test('a plural in -es joins its singular', () => {
  expect(
    rows([
      'list_branches',
      'create_branch',
      'list_boxes',
      'get_box',
      'list_databases',
      'get_database',
      'list_caches',
      'get_cache',
    ]),
  ).toEqual([
    'box: list, get',
    'branch: list, create',
    'cache: list, get',
    'database: list, get',
  ]);
});

test('two tools of one cell never read the same', () => {
  expect(rows(['get_user', 'get_users', 'delete_user'])).toEqual([
    'user: get user, get users, delete',
  ]);
});

test('objects of one tool each share a row when they start alike', () => {
  expect(
    rows(['get_hetzner_images', 'get_hetzner_ssh_keys', 'get_version']),
  ).toEqual(['hetzner: get images, get ssh keys', '-: get version']);
});

test('a name that starts by its object reads the other way round', () => {
  expect(
    rows(['pg_info', 'pg_kill', 'list-databases', 'mongodb-logs'], 'heroku'),
  ).toEqual(['pg: info, kill', '-: list databases, mongodb logs']);
});

test('a bulk action keeps its verb', () => {
  expect(rows(['list_envs', 'bulk_update_envs'])).toEqual([
    'env: list, bulk update',
  ]);
});

test('every tool has one place, whatever its name', () => {
  const names = ['get', 'list', '_', 'Get-Thing', 'things', 'delete__things'];
  const placed = toolMatrix('x', entries('x', names)).flatMap(({ cells }) =>
    Object.values(cells).flat(),
  );
  expect(placed.map(({ entry }) => entry.tool).toSorted()).toEqual(
    names.toSorted(),
  );
  expect(placed.every(({ action }) => action !== '')).toBe(true);
});
