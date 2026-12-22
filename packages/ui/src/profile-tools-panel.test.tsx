import { afterEach, expect, test } from 'bun:test';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { type StateServer, StateServerSchema } from '@umcp/contracts';
import { useState } from 'react';
import { chooseOption } from '../test/select.ts';
import { ProfileToolsPanel } from './profile-tools-panel.tsx';
import { type ExposureLists, memberTools } from './profiles-model.ts';

afterEach(() => {
  cleanup();
  draft = { hide: [], only: {} };
});

const server = (
  state: string,
  tools?: {
    name: string;
    description?: string;
    readOnlyHint?: boolean;
  }[],
) =>
  StateServerSchema.parse({
    state,
    last_error_seq: 0,
    calls: [],
    ...(tools && { snapshot: { at: '2026-11-28T10:00:00.000Z', tools } }),
  });

const many = Array.from({ length: 200 }, (_, index) => ({
  name: `tool_${index}`,
  description: index % 2 === 0 ? 'Reads a thing' : 'Writes a thing',
}));

const servers: Record<string, StateServer> = {
  coolify: server('running', many),
  grafana: server('failed', [{ name: 'query', description: 'Run a QUERY' }]),
  off: server('disabled', [{ name: 'noop' }]),
  bare: server('sleeping'),
};

/** What the draft holds after the clicks. */
let draft: ExposureLists = { hide: [], only: {} };
const written = () => draft;

function Harness({
  initial = [],
  saved = [],
  only = {},
  savedOnly = only,
  members = ['coolify', 'grafana', 'off', 'bare'],
}: {
  initial?: string[];
  saved?: string[];
  only?: Record<string, string[]>;
  savedOnly?: Record<string, string[]>;
  members?: string[];
}) {
  const [exposure, setExposure] = useState<ExposureLists>({
    hide: initial,
    only,
  });
  return (
    <ProfileToolsPanel
      tools={memberTools(members, servers)}
      servers={servers}
      exposure={exposure}
      saved={{ hide: saved, only: savedOnly }}
      onChange={(next) => {
        draft = next;
        setExposure(next);
      }}
    />
  );
}

const nav = () =>
  within(screen.getByRole('navigation', { name: 'Serveurs du Profil' }));

test('each server shows visible out of total from the draft, and its state', () => {
  render(<Harness initial={['coolify_tool_0', 'grafana_query']} />);
  expect(nav().getByRole('button', { name: /coolify/ }).textContent).toContain(
    '199 / 200',
  );
  const grafana = nav().getByRole('button', { name: /grafana/ });
  expect(grafana.textContent).toContain('0 / 1');
  expect(grafana.textContent).toContain('En échec');
  expect(nav().getByRole('button', { name: /off/ }).textContent).toContain(
    'Désactivé',
  );
  expect(nav().getByRole('button', { name: /bare/ }).textContent).toContain(
    'sans Instantané',
  );
});

test('each server shows its mode in the column, and the chosen one heads its list', () => {
  render(
    <Harness
      initial={['coolify_tool_0', 'grafana_query']}
      only={{ coolify: ['coolify_tool_0', 'coolify_tool_1'] }}
    />,
  );
  const coolify = nav().getByRole('button', { name: /coolify/ });
  expect(coolify.textContent).toBe('coolify2 / 200 · Sélection');
  expect(nav().getByRole('button', { name: /grafana/ }).textContent).toBe(
    'grafana0 / 1 · Masque · En échec',
  );
  const mode = screen.getByRole('group', { name: 'Mode de coolify' });
  expect(
    within(mode).getByRole<HTMLInputElement>('radio', {
      name: /Seulement ceux choisis/,
    }).checked,
  ).toBe(true);
  expect(mode.textContent).toContain(
    'ajoutera plus tard sera visible en Masque',
  );
  expect(mode.textContent).toContain('hors du Profil en Sélection');
});

test('in Sélection the switches, the bulk actions and the group boxes write the Sélection, never the mask', () => {
  render(
    <Harness
      initial={['grafana_query']}
      only={{ coolify: ['coolify_tool_0', 'coolify_tool_1'] }}
    />,
  );
  const coolify = nav().getByRole('button', { name: /coolify/ });
  expect(screen.getAllByText('hors Sélection')).toHaveLength(198);
  const left = screen.getByRole('switch', { name: 'coolify_tool_2' });
  fireEvent.click(left);
  expect(left.getAttribute('aria-checked')).toBe('true');
  expect(coolify.textContent).toContain('3 / 200');
  expect(written()).toEqual({
    hide: ['grafana_query'],
    only: { coolify: ['coolify_tool_0', 'coolify_tool_1', 'coolify_tool_2'] },
  });

  fireEvent.change(screen.getByLabelText('Rechercher un tool'), {
    target: { value: 'writes' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Retenir les 100 résultats' }),
  );
  expect(coolify.textContent).toContain('102 / 200');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Autre de coolify' }));
  expect(coolify.textContent).toContain('2 / 200');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Autre de coolify' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Écarter les 100 résultats' }),
  );
  expect(coolify.textContent).toContain('2 / 200');
  expect(written().hide).toEqual(['grafana_query']);
  expect(written().only.coolify?.toSorted()).toEqual([
    'coolify_tool_0',
    'coolify_tool_2',
  ]);
});

test('in Sélection the filter speaks of the Sélection, and Modifiés compares with the saved one', async () => {
  render(
    <Harness
      only={{ coolify: ['coolify_tool_0', 'coolify_tool_2'] }}
      savedOnly={{ coolify: ['coolify_tool_0', 'coolify_tool_1'] }}
    />,
  );
  const filter = screen.getByLabelText('Filtre');
  fireEvent.pointerDown(filter, {
    button: 0,
    ctrlKey: false,
    pointerType: 'mouse',
  });
  const list = await screen.findByRole('listbox');
  expect(
    within(list)
      .getAllByRole('option')
      .map((o) => o.textContent),
  ).toEqual(['Tous', 'Retenus', 'Hors Sélection', 'Modifiés']);
  fireEvent.keyDown(list, { key: 'Escape' });
  await chooseOption(filter, 'Retenus');
  expect(screen.getByRole('status').textContent).toBe('2 résultats');
  await chooseOption(filter, 'Modifiés');
  // tool_2 newly kept, tool_1 left out; tool_0 is as saved.
  expect(screen.getByRole('status').textContent).toBe('2 résultats');
});

test('switching modes keeps the tools visible and marks the mode as changed, both ways', () => {
  render(<Harness initial={['coolify_tool_1', 'coolify_tool_2', 'gone_x']} />);
  const coolify = nav().getByRole('button', { name: /coolify/ });
  const mode = () => screen.getByRole('group', { name: /^Mode de coolify/ });
  fireEvent.click(
    within(mode()).getByRole('radio', { name: /Seulement ceux choisis/ }),
  );
  expect(coolify.textContent).toBe('coolify198 / 200 · Sélection');
  expect(mode().textContent).toContain('modifié');
  expect(written().hide).toEqual(['gone_x']);
  expect(written().only.coolify).toHaveLength(198);
  expect(written().only.coolify).not.toContain('coolify_tool_1');
  expect(
    screen
      .getByRole('switch', { name: 'coolify_tool_1' })
      .getAttribute('aria-checked'),
  ).toBe('false');

  fireEvent.click(
    within(mode()).getByRole('radio', { name: /Tout sauf les masqués/ }),
  );
  expect(coolify.textContent).toBe('coolify198 / 200 · Masque');
  expect(mode().textContent).not.toContain('modifié');
  expect(written().only).toEqual({});
  expect(written().hide.toSorted()).toEqual([
    'coolify_tool_1',
    'coolify_tool_2',
    'gone_x',
  ]);
});

test('selected names no Snapshot lists stay shown and leave the Sélection', () => {
  render(<Harness only={{ coolify: ['coolify_tool_0', 'coolify_renamed'] }} />);
  expect(screen.getByText('Retenus sans tool')).toBeDefined();
  fireEvent.click(
    screen.getByRole('button', {
      name: 'Retirer coolify_renamed de la Sélection',
    }),
  );
  expect(screen.queryByText('Retenus sans tool')).toBeNull();
  expect(written().only).toEqual({ coolify: ['coolify_tool_0'] });
});

test('a Sélection switched to Masque and back keeps the names no Snapshot lists', () => {
  const only = { coolify: ['coolify_tool_0', 'coolify_renamed'] };
  render(<Harness only={only} />);
  const mode = () => screen.getByRole('group', { name: /^Mode de coolify/ });
  fireEvent.click(
    within(mode()).getByRole('radio', { name: /Tout sauf les masqués/ }),
  );
  expect(screen.queryByText('Retenus sans tool')).toBeNull();
  fireEvent.click(
    within(mode()).getByRole('radio', { name: /Seulement ceux choisis/ }),
  );
  expect(screen.getByText('Retenus sans tool')).toBeDefined();
  expect(written()).toEqual({ hide: [], only });
});

test('a server without a Snapshot keeps its mode until one is read, and lists its Sélection apart', () => {
  render(<Harness members={['bare']} only={{ bare: ['bare_ping'] }} />);
  const mode = screen.getByRole('group', { name: 'Mode de bare' });
  for (const radio of within(mode).getAllByRole<HTMLInputElement>('radio')) {
    expect(radio.disabled).toBe(true);
  }
  expect(mode.textContent).toContain("une fois l'Instantané lu");
  fireEvent.click(
    screen.getByRole('button', { name: 'Retirer bare_ping de la Sélection' }),
  );
  expect(written().only).toEqual({ bare: [] });
});

test('a server without a Snapshot shows a message in place of the list', () => {
  render(<Harness />);
  fireEvent.click(nav().getByRole('button', { name: /bare/ }));
  expect(screen.getByText(/Pas encore d'Instantané/)).toBeDefined();
  expect(screen.queryByRole('switch')).toBeNull();
});

test('the search reads descriptions without case, announces the count and the bulk buttons name it', () => {
  render(<Harness />);
  fireEvent.change(screen.getByLabelText('Rechercher un tool'), {
    target: { value: 'READS' },
  });
  expect(screen.getByRole('status').textContent).toBe('100 résultats');
  expect(
    screen.getByRole('button', { name: 'Masquer les 100 résultats' }),
  ).toBeDefined();
  expect(
    screen.getByRole('button', { name: 'Afficher les 100 résultats' }),
  ).toBeDefined();
});

test('a bulk action touches only the filtered results, even on other servers', () => {
  render(<Harness initial={['grafana_query']} />);
  fireEvent.change(screen.getByLabelText('Rechercher un tool'), {
    target: { value: 'writes' },
  });
  fireEvent.click(screen.getByRole('button', { name: /^Masquer les 100/ }));
  expect(nav().getByRole('button', { name: /coolify/ }).textContent).toContain(
    '100 / 200',
  );
  expect(nav().getByRole('button', { name: /grafana/ }).textContent).toContain(
    '0 / 1',
  );
  fireEvent.click(screen.getByRole('button', { name: /^Afficher les 100/ }));
  expect(nav().getByRole('button', { name: /coolify/ }).textContent).toContain(
    '200 / 200',
  );
  // The other server's hidden tool stayed hidden.
  expect(nav().getByRole('button', { name: /grafana/ }).textContent).toContain(
    '0 / 1',
  );
});

test('the Modifiés filter keeps what the draft changes against the saved Profile', async () => {
  render(
    <Harness
      initial={['coolify_tool_1', 'coolify_tool_2']}
      saved={['coolify_tool_2', 'coolify_tool_3']}
    />,
  );
  await chooseOption(screen.getByLabelText('Filtre'), 'Modifiés');
  // tool_1 newly hidden, tool_3 shown again; tool_2 is as saved.
  expect(screen.getByRole('status').textContent).toBe('2 résultats');
});

test('a group box touches only the tools of its group in the filtered view', () => {
  render(<Harness />);
  fireEvent.change(screen.getByLabelText('Rechercher un tool'), {
    target: { value: 'writes' },
  });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Autre de coolify' }));
  expect(nav().getByRole('button', { name: /coolify/ }).textContent).toContain(
    '100 / 200',
  );
});

test('a search without result says so and offers to clear it', () => {
  render(<Harness />);
  const search = screen.getByLabelText('Rechercher un tool');
  fireEvent.change(search, { target: { value: 'zzz' } });
  expect(screen.getByText(/Aucun tool ne correspond/)).toBeDefined();
  expect(screen.getByRole('status').textContent).toBe('0 résultat');
  fireEvent.click(screen.getByRole('button', { name: 'Effacer la recherche' }));
  expect((search as HTMLInputElement).value).toBe('');
  expect(screen.getByRole('status').textContent).toBe('200 résultats');
});

test('a description unfolds', () => {
  render(<Harness members={['grafana']} />);
  const toggle = screen.getByRole('button', {
    name: 'Déplier la description de grafana_query',
  });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
});

test('hidden names no Snapshot lists stay shown and leave the mask', () => {
  render(<Harness initial={['gone_tool']} />);
  fireEvent.click(
    screen.getByRole('button', { name: 'Retirer gone_tool du masque' }),
  );
  expect(screen.queryByText('Masqués sans switch')).toBeNull();
});

test('a hide line of a server in Sélection is listed apart and can leave the mask', () => {
  render(
    <Harness
      only={{ coolify: ['coolify_tool_0'] }}
      initial={['coolify_tool_0']}
    />,
  );
  expect(screen.getByText('Masqués sans switch')).toBeDefined();
  expect(nav().getByRole('button', { name: /coolify/ }).textContent).toContain(
    '1 / 200',
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Retirer coolify_tool_0 du masque' }),
  );
  expect(screen.queryByText('Masqués sans switch')).toBeNull();
});

test('a select above the list stands in for the column of servers', async () => {
  render(<Harness />);
  const select = screen.getByLabelText('Serveur');
  fireEvent.pointerDown(select, {
    button: 0,
    ctrlKey: false,
    pointerType: 'mouse',
  });
  expect(
    within(await screen.findByRole('listbox')).getAllByRole('option'),
  ).toHaveLength(4);
  fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
  await chooseOption(select, /grafana/);
  expect(screen.getByRole('switch', { name: /grafana_query/ })).toBeDefined();
});

test('declared natures: a fully declared group says so, a mixed one marks each declared tool', () => {
  const declared: Record<string, StateServer> = {
    full: server('running', [
      { name: 'peek', readOnlyHint: true },
      { name: 'look', readOnlyHint: true },
    ]),
    mix: server('running', [
      { name: 'list_a', readOnlyHint: true },
      { name: 'list_b' },
    ]),
  };
  const view = (name: string) =>
    render(
      <ProfileToolsPanel
        tools={memberTools([name], declared)}
        servers={declared}
        exposure={{ hide: [], only: {} }}
        saved={{ hide: [], only: {} }}
        onChange={() => {}}
      />,
    );
  view('full');
  expect(screen.getAllByText('déclaré par le serveur')).toHaveLength(1);
  expect(screen.getByText('Lecture')).toBeDefined();
  cleanup();
  view('mix');
  expect(screen.getAllByText("d'après le nom")).toHaveLength(1);
  expect(screen.getAllByText('déclaré par le serveur')).toHaveLength(1);
  // The head of a mixed group carries no mention of its own.
  const head = screen.getByRole('checkbox', { name: 'Lecture de mix' });
  expect(
    within(head.closest('label') as HTMLElement).queryByText(/déclaré|d'après/),
  ).toBeNull();
});

const panel = (
  hide: string[],
  tools: Parameters<typeof server>[1],
  onChange: (exposure: ExposureLists) => void = () => {},
  selection: Record<string, string[]> = {},
) => {
  const only: Record<string, StateServer> = {
    coolify: server('running', tools),
  };
  render(
    <ProfileToolsPanel
      tools={memberTools(['coolify'], only)}
      servers={only}
      exposure={{ hide, only: selection }}
      saved={{ hide: [], only: selection }}
      onChange={onChange}
    />,
  );
  return screen.getByRole<HTMLInputElement>('checkbox', {
    name: 'Lecture de coolify',
  });
};
const reads = [{ name: 'list_applications' }, { name: 'get_application' }];
const count = (input: HTMLInputElement) =>
  within(input.closest('label') as HTMLElement).getByText(/^\d+ \/ \d+$/)
    .textContent;

test('a group box is checked, and says the name was read, when all its tools show', () => {
  const input = panel([], reads);
  expect(input.checked).toBe(true);
  expect(input.indeterminate).toBe(false);
  expect(count(input)).toBe('2 / 2');
  expect(screen.getAllByText("d'après le nom")).toHaveLength(1);
});

test('a group box is mixed, read by assistive tech, when some tools are hidden', () => {
  const input = panel(['coolify_get_application'], reads);
  expect(input.checked).toBe(false);
  expect(input.indeterminate).toBe(true);
  expect(count(input)).toBe('1 / 2');
});

test('a group box is unchecked when every tool is hidden, and clicking it shows all', () => {
  const calls: string[][] = [];
  const input = panel(
    ['coolify_list_applications', 'coolify_get_application'],
    reads,
    ({ hide }) => calls.push(hide),
  );
  expect(input.checked).toBe(false);
  expect(input.indeterminate).toBe(false);
  fireEvent.click(input);
  expect(calls).toEqual([[]]);
});

test('clicking a checked group box hides the group', () => {
  const calls: string[][] = [];
  const input = panel([], reads, ({ hide }) => calls.push(hide));
  fireEvent.click(input);
  expect(calls).toHaveLength(1);
  expect([...(calls[0] ?? [])].sort()).toEqual([
    'coolify_get_application',
    'coolify_list_applications',
  ]);
});

test('a group of declared tools says the server declared it on its head only', () => {
  panel(
    [],
    reads.map((tool) => ({ ...tool, readOnlyHint: true })),
  );
  expect(screen.getAllByText('déclaré par le serveur')).toHaveLength(1);
  expect(screen.queryByText("d'après le nom")).toBeNull();
});

test('the box of a server in Sélection shows the Sélection and writes it', () => {
  const calls: ExposureLists[] = [];
  const input = panel([], reads, (next) => calls.push(next), {
    coolify: ['coolify_get_application'],
  });
  expect(input.indeterminate).toBe(true);
  expect(count(input)).toBe('1 / 2');
  fireEvent.click(input);
  expect(calls).toEqual([
    {
      hide: [],
      only: {
        coolify: ['coolify_get_application', 'coolify_list_applications'],
      },
    },
  ]);
});
