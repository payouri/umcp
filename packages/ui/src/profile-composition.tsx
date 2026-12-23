import type { StateServer } from '@umcp/contracts';
import { useRef, useState } from 'react';
import { Button } from './components/ui/button.tsx';
import { useTexts } from './i18n/context.tsx';
import { InstructionsEditor } from './instructions-editor.tsx';
import type { ProfileValue } from './profile-draft.ts';
import { ServerPanel, ServerPicker } from './profile-servers.tsx';
import { ProfileToolsPanel } from './profile-tools-panel.tsx';
import { NO_SEARCH } from './profile-tools.ts';
import {
  assembledInstructions,
  listedServers,
  toggleMember,
} from './profiles-model.ts';
import { useToolsView } from './tools-view.tsx';
import { useMatrixRoom, usePanelRoom } from './use-room.ts';

/** What the page of a Profile has open beside its servers. */
export type ProfilePlace =
  | { kind: 'server'; server: string }
  | { kind: 'instructions' };

/** A server the Profile does not hold: why there is no tool to choose, and the way in. */
function NotMember({
  server,
  tools,
  onAdd,
}: {
  server: string;
  /** Undefined without a Snapshot. */
  tools: number | undefined;
  onAdd: () => void;
}) {
  const t = useTexts();
  return (
    <div className="flex flex-col items-start gap-3">
      <h2 className="font-medium">
        {t.profiles.notMember(
          <span className="font-mono break-all">{server}</span>,
        )}
      </h2>
      {tools !== undefined && tools > 0 && (
        <p className="text-sm text-(color:--muted-foreground)">
          {t.profiles.notMemberTools(tools)}
        </p>
      )}
      <Button variant="outline" onClick={onAdd}>
        {t.profiles.addServer(server)}
      </Button>
    </div>
  );
}

/** How much of the top of the window the header covers: what `styles.css` keeps free there. */
const underHeader = () =>
  Number.parseFloat(
    getComputedStyle(document.documentElement).scrollPaddingTop,
  ) || 0;

/**
 * What a Profile is made of: its servers, each once, and beside them the tools
 * of the open one or the instructions. Everything goes through `onChange`, the
 * draft. The matrix needs room: a narrow screen keeps the list.
 */
export function ProfileComposition({
  value,
  saved,
  blocked,
  servers,
  place,
  onPlace,
  onChange,
}: {
  /** The Profile as the draft has it, or as it is saved when there is no draft. */
  value: ProfileValue;
  /** The saved Profile, to tell the tools the draft changes. */
  saved: ProfileValue;
  /** The instructions are over the limit and not those the Profile holds. */
  blocked: boolean;
  servers: Record<string, StateServer>;
  /** What the operator opened; the first member until then. */
  place: ProfilePlace | undefined;
  onPlace: (place: ProfilePlace) => void;
  onChange: (change: Partial<ProfileValue>) => void;
}) {
  const t = useTexts();
  const panel = usePanelRoom();
  const matrix = useMatrixRoom();
  const { view } = useToolsView();
  const main = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState(NO_SEARCH);
  const members = value.servers;
  const names = listedServers(members, saved.servers, servers);

  const first = names.find((name) => members.includes(name));
  const gone = place?.kind === 'server' && !names.includes(place.server);
  const current: ProfilePlace | undefined =
    place !== undefined && !gone
      ? place
      : first === undefined
        ? undefined
        : { kind: 'server', server: first };

  const open = (next: ProfilePlace) => {
    onPlace(next);
    const top = main.current?.getBoundingClientRect().top ?? 0;
    if (top < underHeader()) main.current?.scrollIntoView();
  };
  const toggle = (server: string, checked: boolean) => {
    // What is open stays open, even once its server is unchecked.
    onPlace(current ?? { kind: 'server', server });
    onChange({ servers: toggleMember(members, server, checked) });
  };
  const add = (server: string) => {
    toggle(server, true);
    // The button that adds the server leaves the page with the focus on it.
    main.current?.focus({ preventScroll: true });
  };
  const list = {
    names,
    members,
    servers,
    exposure: value,
    current,
    instructions: blocked
      ? 'blocked'
      : value.instructions
        ? 'written'
        : 'assembled',
    onOpen: open,
    onToggle: toggle,
  } as const;

  return (
    <div className="grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-[15rem_minmax(0,1fr)]">
      {panel ? <ServerPanel {...list} /> : <ServerPicker {...list} />}
      <div ref={main} tabIndex={-1} className="min-w-0 outline-none">
        {current === undefined ? (
          names.length > 0 && (
            <p className="text-sm text-(color:--muted-foreground)">
              {t.profiles.noMember} {t.profiles.pickServer}
            </p>
          )
        ) : current.kind === 'instructions' ? (
          <div className="max-w-3xl">
            <InstructionsEditor
              text={value.instructions ?? ''}
              blocked={blocked}
              assembled={assembledInstructions(members, servers)}
              onChange={(instructions) => onChange({ instructions })}
            />
          </div>
        ) : members.includes(current.server) ? (
          <ProfileToolsPanel
            server={current.server}
            members={members}
            servers={servers}
            exposure={value}
            saved={saved}
            view={matrix ? view : 'list'}
            search={search}
            onSearch={setSearch}
            onChange={onChange}
          />
        ) : (
          <NotMember
            server={current.server}
            tools={servers[current.server]?.snapshot?.tools.length}
            onAdd={() => add(current.server)}
          />
        )}
      </div>
    </div>
  );
}
