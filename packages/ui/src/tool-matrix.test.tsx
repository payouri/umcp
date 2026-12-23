import { afterEach, expect, test } from 'bun:test';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { StateServerSchema } from '@umcp/contracts';
import { useState } from 'react';
import { ProfileToolsPanel } from './profile-tools-panel.tsx';
import { NO_SEARCH } from './profile-tools.ts';
import type { ExposureLists } from './profiles-model.ts';

afterEach(cleanup);

const servers = {
  coolify: StateServerSchema.parse({
    state: 'running',
    last_error_seq: 0,
    calls: [],
    snapshot: {
      at: '2026-11-28T10:00:00.000Z',
      tools: [
        { name: 'list_projects', description: 'Lists the projects.' },
        { name: 'get_project', description: 'Reads one project.' },
        { name: 'delete_project', description: 'Deletes it for good.' },
        { name: 'list_servers', description: 'Lists the servers.' },
        { name: 'get_server', description: 'Reads one server.' },
      ],
    },
  }),
};

let draft: ExposureLists = { hide: [], only: {} };

function Harness({ hide = [] }: { hide?: string[] }) {
  const [search, setSearch] = useState(NO_SEARCH);
  const [exposure, setExposure] = useState<ExposureLists>({ hide, only: {} });
  return (
    <ProfileToolsPanel
      server="coolify"
      members={['coolify']}
      servers={servers}
      exposure={exposure}
      saved={{ hide, only: {} }}
      view="matrix"
      search={search}
      onSearch={setSearch}
      onChange={(next) => {
        draft = next;
        setExposure(next);
      }}
    />
  );
}

const tool = (name: string | RegExp) => screen.getByRole('button', { name });
const box = (name: string) =>
  screen.getByRole<HTMLInputElement>('checkbox', { name });

test('a tool is pressed when a Session sees it, and a click writes the draft', () => {
  render(<Harness />);
  const list = tool('list, coolify_list_projects');
  expect(list.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(list);
  expect(draft.hide).toEqual(['coolify_list_projects']);
  // The name says the change, which the dashes of the border show.
  expect(
    tool('list, coolify_list_projects, modifié').getAttribute('aria-pressed'),
  ).toBe('false');
});

test('the box of a row and the box of a column take their tools together', () => {
  render(<Harness hide={['coolify_get_project']} />);
  expect(box('project de coolify').indeterminate).toBe(true);
  expect(box('server de coolify').checked).toBe(true);
  fireEvent.click(box('project de coolify'));
  expect(draft.hide).toEqual([]);
  fireEvent.click(box('Lecture de coolify'));
  expect(draft.hide.toSorted()).toEqual([
    'coolify_get_project',
    'coolify_get_server',
    'coolify_list_projects',
    'coolify_list_servers',
  ]);
  expect(box('Destructif de coolify').checked).toBe(true);
});

test('the tool under the pointer or the focus shows its full name and its description', () => {
  render(<Harness />);
  const details = within(
    screen.getByRole('region', { name: 'Détail du tool' }),
  );
  expect(details.getByText('Lists the projects.')).toBeDefined();
  fireEvent.focus(tool('delete, coolify_delete_project'));
  expect(details.getByText('Deletes it for good.')).toBeDefined();
  fireEvent.mouseEnter(tool('get, coolify_get_server'));
  expect(details.getByText('Reads one server.')).toBeDefined();
});

test('a search keeps the rows of its results, and the boxes touch only those', () => {
  render(<Harness />);
  fireEvent.change(screen.getByLabelText('Rechercher un tool'), {
    target: { value: 'reads' },
  });
  expect(
    screen.getAllByRole('rowheader').map((head) => head.textContent),
  ).toEqual(['project', 'server']);
  expect(screen.queryByRole('button', { name: /list_projects/ })).toBeNull();
  // A nature without result keeps its column, with no box to click.
  expect(
    screen.queryByRole('checkbox', { name: 'Destructif de coolify' }),
  ).toBeNull();
  fireEvent.click(box('project de coolify'));
  expect(draft.hide).toEqual(['coolify_get_project']);
});
