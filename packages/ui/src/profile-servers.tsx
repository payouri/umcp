import type { StateServer } from '@umcp/contracts';
import { useId } from 'react';
import { Checkbox } from './components/ui/checkbox.tsx';
import { Label } from './components/ui/label.tsx';
import { Select, SelectItem } from './components/ui/select.tsx';
import { useTexts } from './i18n/context.tsx';
import type { Texts } from './i18n/fr/index.ts';
import { cn } from './lib/utils.ts';
import type { ProfilePlace } from './profile-composition.tsx';
import {
  type Exposure,
  memberNote,
  memberTools,
  modeOf,
  visibleCount,
} from './profiles-model.ts';

export interface ProfileServersProps {
  /** The servers in the order they show. */
  names: readonly string[];
  members: readonly string[];
  servers: Record<string, StateServer>;
  exposure: Exposure;
  current: ProfilePlace | undefined;
  /** Where the instructions come from, or `blocked` when they are too long to save. */
  instructions: 'assembled' | 'written' | 'blocked';
  onOpen: (place: ProfilePlace) => void;
  onToggle: (server: string, checked: boolean) => void;
}

/** What stands beside a server's name: its count, then its mode and its state. */
function serverSummary(
  server: string,
  { members, servers, exposure }: ProfileServersProps,
  t: Texts,
): { count: string; notes: string[] } {
  const member = members.includes(server);
  const tools = memberTools([server], servers).at(0)?.tools;
  const note = memberNote(servers[server]?.state);
  return {
    count: !member
      ? String(tools?.length ?? '')
      : tools === undefined
        ? t.profiles.noSnapshotCount
        : `${visibleCount(exposure, server, tools)} / ${tools.length}`,
    notes: [
      ...(member ? [t.profiles.modes[modeOf(exposure, server)].name] : []),
      ...(note === undefined ? [] : [t.states.server[note]]),
      ...(servers[server] === undefined ? [t.profiles.absent] : []),
    ],
  };
}

const instructionsNote = (
  t: Texts,
  instructions: ProfileServersProps['instructions'],
) =>
  ({
    assembled: t.profiles.instructionsAssembled,
    written: t.profiles.instructionsWritten,
    blocked: t.profiles.instructionsTooLong,
  })[instructions];

function NoServer() {
  const t = useTexts();
  return (
    <p className="text-sm text-(color:--muted-foreground)">
      {t.profiles.noServer}
    </p>
  );
}

const ENTRY =
  'rounded-(--radius) transition-colors duration-150 hover:bg-(color:--accent)';

/**
 * The servers beside the tools, each once: its box is its place in the Profile,
 * its name opens its tools. The instructions of the Profile close the list.
 */
export function ServerPanel(props: ProfileServersProps) {
  const { names, members, current, instructions, onOpen, onToggle } = props;
  const t = useTexts();
  const onInstructions = current?.kind === 'instructions';
  return (
    <nav
      aria-label={t.profiles.members}
      className="-m-1 flex flex-col gap-3 p-1 roomy:sticky roomy:top-[calc(var(--app-bar)+1rem)] roomy:max-h-[calc(100dvh-var(--app-bar)-var(--sticky-bar,0px)-2rem)] roomy:self-start roomy:overflow-y-auto"
    >
      {names.length === 0 && <NoServer />}
      <ul className="flex flex-col gap-0.5">
        {names.map((server) => {
          const member = members.includes(server);
          const active =
            current?.kind === 'server' && current.server === server;
          const { count, notes } = serverSummary(server, props, t);
          return (
            <li
              key={server}
              className={cn(
                ENTRY,
                'flex items-start gap-1 pl-2.5',
                active && 'bg-(color:--accent)',
              )}
            >
              <Checkbox
                className="mt-2 shrink-0"
                aria-label={t.profiles.memberBox(server)}
                checked={member}
                onChange={(event) =>
                  onToggle(server, event.currentTarget.checked)
                }
              />
              <button
                type="button"
                aria-current={active ? 'true' : undefined}
                className="min-w-0 flex-1 rounded-(--radius) px-2 py-1.5 text-left outline-none focus-ring"
                onClick={() => onOpen({ kind: 'server', server })}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span
                    className={cn(
                      'mono-inline min-w-0 wrap-anywhere',
                      member
                        ? 'font-medium'
                        : 'text-(color:--muted-foreground)',
                    )}
                  >
                    {server}
                  </span>
                  <span className="text-xs whitespace-nowrap text-(color:--muted-foreground) tabular-nums">
                    {count}
                  </span>
                </span>
                {notes.length > 0 && (
                  <span className="block text-xs text-(color:--muted-foreground)">
                    {notes.join(' · ')}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="border-t pt-3">
        <button
          type="button"
          aria-current={onInstructions ? 'true' : undefined}
          className={cn(
            ENTRY,
            'w-full px-2.5 py-1.5 text-left outline-none focus-ring',
            onInstructions && 'bg-(color:--accent)',
          )}
          onClick={() => onOpen({ kind: 'instructions' })}
        >
          <span className="block text-sm font-medium">
            {t.profiles.instructionsEntry}
          </span>
          <span
            className={cn(
              'block text-xs',
              instructions === 'blocked'
                ? 'text-(color:--destructive)'
                : 'text-(color:--muted-foreground)',
            )}
          >
            {instructionsNote(t, instructions)}
          </span>
        </button>
      </div>
    </nav>
  );
}

/** No entry's name: those hold no space. */
const INSTRUCTIONS = 'the instructions';

/** The same on a narrow screen: the boxes, then a list that opens a member or the instructions. */
export function ServerPicker(props: ProfileServersProps) {
  const { names, members, current, instructions, onOpen, onToggle } = props;
  const t = useTexts();
  const id = useId();
  const open = current?.kind === 'server' ? current.server : undefined;
  const offered = names.filter(
    (server) => members.includes(server) || server === open,
  );
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm text-(color:--muted-foreground)">
          {t.profiles.members}
        </legend>
        {names.length === 0 && <NoServer />}
        {names.map((server) => (
          <Label key={server} className="flex items-center gap-2 font-normal">
            <Checkbox
              checked={members.includes(server)}
              onChange={(event) =>
                onToggle(server, event.currentTarget.checked)
              }
            />
            <span className="mono-inline break-all">{server}</span>
            <span className="text-xs text-(color:--muted-foreground)">
              {serverSummary(server, props, t).notes.join(' · ')}
            </span>
          </Label>
        ))}
      </fieldset>
      <div>
        <Label htmlFor={id} className="mb-1">
          {t.profiles.show}
        </Label>
        <Select
          id={id}
          value={current === undefined ? '' : (open ?? INSTRUCTIONS)}
          onValueChange={(value) =>
            onOpen(
              value === INSTRUCTIONS
                ? { kind: 'instructions' }
                : { kind: 'server', server: value },
            )
          }
        >
          {offered.map((server) => {
            const { count, notes } = serverSummary(server, props, t);
            return (
              <SelectItem key={server} value={server}>
                <span className="mono-inline">{server}</span> (
                {[count, ...notes].filter(Boolean).join(', ')})
              </SelectItem>
            );
          })}
          <SelectItem value={INSTRUCTIONS}>
            {t.profiles.instructionsEntry} ({instructionsNote(t, instructions)})
          </SelectItem>
        </Select>
      </div>
    </div>
  );
}
