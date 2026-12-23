import type { StateServer } from '@umcp/contracts';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Button } from './components/ui/button.tsx';
import { Checkbox } from './components/ui/checkbox.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { Radio } from './components/ui/radio.tsx';
import { Select, SelectItem } from './components/ui/select.tsx';
import { Switch } from './components/ui/switch.tsx';
import { useTexts } from './i18n/context.tsx';
import type { Texts } from './i18n/fr/index.ts';
import { filterTools, type ToolFilter } from './profile-tools.ts';
import {
  type Exposure,
  type ExposureLists,
  type ExposureMode,
  groupState,
  groupTools,
  isDeclared,
  isExposed,
  type MemberTools,
  memberNote,
  modeOf,
  natureSource,
  setMode,
  setVisible,
  type ToolEntry,
  type ToolNature,
  unhide,
  unlistedHidden,
  unlistedSelected,
  visibleCount,
} from './profiles-model.ts';

const filters = (
  t: Texts,
  mode: ExposureMode,
): { value: ToolFilter; label: string }[] => [
  { value: 'all', label: t.profiles.allTools },
  { value: 'visible', label: t.profiles.modes[mode].filters.visible },
  { value: 'hidden', label: t.profiles.modes[mode].filters.hidden },
  { value: 'changed', label: t.profiles.changedTools },
];

/** « visibles / total » of a server, or what stands in for it without a Snapshot. */
function countText(
  server: string,
  tools: ToolEntry[] | undefined,
  exposure: Exposure,
  t: Texts,
): string {
  if (tools === undefined) return t.profiles.noSnapshotCount;
  return `${visibleCount(exposure, server, tools)} / ${tools.length}`;
}

/** The notes beside a server in the list: its mode, then its state. */
function serverNotes(
  server: string,
  servers: Record<string, StateServer>,
  exposure: Exposure,
  t: Texts,
): string[] {
  const note = memberNote(servers[server]?.state);
  return [
    t.profiles.modes[modeOf(exposure, server)].name,
    ...(note === undefined ? [] : [t.states.server[note]]),
  ];
}

interface RowProps {
  entry: ToolEntry;
  hidden: boolean;
  changed: boolean;
  expanded: boolean;
  /** Where this tool's nature comes from, said on the row of a group that mixes both sources. */
  source: 'declared' | 'name' | undefined;
  mode: ExposureMode;
  onVisible: (exposed: string, visible: boolean) => void;
  onExpand: (exposed: string) => void;
}

/** One tool: its switch, its names and its description on one line, which unfolds. */
const ToolRow = memo(function ToolRow({
  entry,
  hidden,
  changed,
  expanded,
  source,
  mode,
  onVisible,
  onExpand,
}: RowProps) {
  const { tool, exposed, description } = entry;
  const t = useTexts();
  const id = useId();
  const hasDescription = description !== undefined && description !== '';
  return (
    <li className="flex gap-3 py-2 [contain-intrinsic-size:auto_3rem] [content-visibility:auto]">
      <Switch
        id={id}
        className="mt-0.5"
        checked={!hidden}
        onCheckedChange={(visible) => onVisible(exposed, visible)}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <Label htmlFor={id} className="mono-inline font-normal break-all">
            {exposed}
          </Label>
          {exposed !== tool && (
            <span className="mono-inline text-(color:--muted-foreground) break-all">
              {tool}
            </span>
          )}
          <span className="text-xs text-(color:--muted-foreground)">
            {hidden
              ? t.profiles.modes[mode].left
              : t.profiles.modes[mode].shown}
            {changed && ` · ${t.profiles.changed}`}
          </span>
          {source !== undefined && (
            <span className="text-xs text-(color:--muted-foreground)">
              {source === 'declared'
                ? t.profiles.declared
                : t.profiles.fromName}
            </span>
          )}
        </div>
        {hasDescription && (
          <div className="flex items-start gap-1">
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={
                expanded
                  ? t.profiles.collapse(exposed)
                  : t.profiles.expand(exposed)
              }
              className="mt-0.5 shrink-0 rounded-(--radius) text-(color:--muted-foreground) focus-ring hover:text-(color:--foreground)"
              onClick={() => onExpand(exposed)}
            >
              {expanded ? (
                <ChevronDown className="size-4" aria-hidden />
              ) : (
                <ChevronRight className="size-4" aria-hidden />
              )}
            </button>
            <p
              className={
                expanded
                  ? 'min-w-0 text-sm whitespace-pre-wrap text-(color:--muted-foreground)'
                  : 'min-w-0 truncate text-sm text-(color:--muted-foreground)'
              }
            >
              {description}
            </p>
          </div>
        )}
      </div>
    </li>
  );
});

/**
 * The head of a group of tools: a tri-state box that shows or hides all of
 * them in the draft, the group's name, its « visibles / total » count, and the
 * note that the grouping reads the name. The box is mixed when only some show.
 */
function ToolGroupBox({
  server,
  nature,
  group,
  exposure,
  onToggle,
}: {
  server: string;
  nature: ToolNature;
  group: ToolEntry[];
  exposure: Exposure;
  onToggle: (visible: boolean) => void;
}) {
  const t = useTexts();
  const ref = useRef<HTMLInputElement>(null);
  const state = groupState(exposure, server, group);
  const visible = visibleCount(exposure, server, group);
  const label = t.profiles.natures[nature];
  const source = natureSource(group);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === 'mixed';
  }, [state]);
  return (
    <Label className="flex items-center gap-2 font-normal">
      <Checkbox
        ref={ref}
        aria-label={t.profiles.groupBox(label, server)}
        checked={state === 'all'}
        onChange={() => onToggle(state !== 'all')}
      />
      <span className="font-medium">{label}</span>
      {source !== 'mixed' && (
        <span className="text-xs text-(color:--muted-foreground)">
          {source === 'declared' ? t.profiles.declared : t.profiles.fromName}
        </span>
      )}
      <span className="ml-auto text-sm tabular-nums">
        {visible} / {group.length}
      </span>
    </Label>
  );
}

/**
 * The head of a server's tools: its mode, Masque or Sélection, and what
 * becomes of the tools it adds later in each. Switching keeps the tools
 * visible as they are, which needs the Snapshot: without one, the choice waits.
 */
function ModeChoice({
  server,
  mode,
  changed,
  ready,
  onMode,
}: {
  server: string;
  mode: ExposureMode;
  /** The draft puts the server in another mode than the saved Profile. */
  changed: boolean;
  ready: boolean;
  onMode: (mode: ExposureMode) => void;
}) {
  const t = useTexts();
  const id = useId();
  const noteId = useId();
  return (
    <fieldset
      aria-describedby={noteId}
      className="flex flex-col gap-2 border-b border-(color:--border) pb-3"
    >
      <legend className="mb-2 text-sm font-medium">
        {t.profiles.modeLegend(
          <span className="mono-inline break-all">{server}</span>,
        )}
        {changed && (
          <span className="font-normal text-(color:--muted-foreground)">
            {' '}
            · {t.profiles.changed}
          </span>
        )}
      </legend>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-x-6">
        {(['mask', 'selection'] as const).map((value) => (
          <Label
            key={value}
            htmlFor={`${id}-${value}`}
            className="flex items-center gap-2 font-normal"
          >
            <Radio
              id={`${id}-${value}`}
              name={id}
              checked={mode === value}
              disabled={!ready}
              onChange={() => onMode(value)}
            />
            {t.profiles.modes[value].choice}
            <span className="text-xs text-(color:--muted-foreground)">
              {t.profiles.modes[value].name}
            </span>
          </Label>
        ))}
      </div>
      <p id={noteId} className="text-sm text-(color:--muted-foreground)">
        {ready
          ? t.profiles.laterTools(<span className="mono-inline">{server}</span>)
          : t.profiles.modeWaits}
      </p>
    </fieldset>
  );
}

/** The names of the server's Sélection no switch shows, each of which can leave it. */
function UnlistedSelected({
  server,
  names,
  onRemove,
}: {
  server: string;
  names: string[];
  onRemove: (name: string) => void;
}) {
  const t = useTexts();
  return (
    <div className="flex flex-col gap-1">
      <h2 className="text-sm font-medium">{t.profiles.unlistedSelected}</h2>
      <p className="text-sm text-(color:--muted-foreground)">
        {t.profiles.unlistedSelectedHelp(
          <span className="mono-inline">{server}</span>,
        )}
      </p>
      <ul className="flex flex-col gap-1">
        {names.map((name) => (
          <li key={name} className="flex items-center gap-2">
            <span className="mono-inline break-all">{name}</span>
            <Button
              variant="outline"
              size="sm"
              aria-label={t.profiles.removeFromSelection(name)}
              onClick={() => onRemove(name)}
            >
              {t.profiles.remove}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The tools of a Profile in two columns: the member servers, each with its
 * « visibles / total » and its mode, and the tools of the chosen one under its
 * mode, a search, a filter and two bulk actions that touch only the results
 * shown. Everything goes through `onChange`, the draft. On a server in
 * Sélection the switches, the group boxes and the bulk actions write its
 * Sélection, never the Masque.
 */
export function ProfileToolsPanel({
  tools,
  servers,
  exposure,
  saved,
  onChange,
}: {
  tools: MemberTools[];
  servers: Record<string, StateServer>;
  /** The Masque and the Sélection of the draft. */
  exposure: Exposure;
  /** Those of the saved Profile, what « Modifiés » compares with. */
  saved: Exposure;
  onChange: (exposure: ExposureLists) => void;
}) {
  const t = useTexts();
  const [chosen, setChosen] = useState<string>();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ToolFilter>('all');
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const searchId = useId();
  const filterId = useId();
  const serverId = useId();

  const current = tools.find(({ server }) => server === chosen) ?? tools.at(0);

  // The latest exposure, for rows that memoize their callbacks.
  const latest = useRef({ exposure, server: current?.server, onChange });
  useLayoutEffect(() => {
    latest.current = { exposure, server: current?.server, onChange };
  });
  const onVisible = useCallback((exposed: string, visible: boolean) => {
    const { exposure: now, server, onChange: apply } = latest.current;
    if (server !== undefined) {
      apply(setVisible(now, server, [exposed], visible));
    }
  }, []);
  const onExpand = useCallback((exposed: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(exposed)) next.add(exposed);
      return next;
    });
  }, []);

  const unlisted = unlistedHidden(exposure, tools);
  const entries = current?.tools;
  const shown =
    current === undefined || entries === undefined
      ? []
      : filterTools(
          current.server,
          entries,
          { query, filter },
          exposure,
          saved,
        );
  const searching = query.trim() !== '' || filter !== 'all';
  const clear = () => {
    setQuery('');
    setFilter('all');
  };

  if (current === undefined) {
    return (
      <p className="text-sm text-(color:--muted-foreground)">
        {t.profiles.noMember}
      </p>
    );
  }

  const mode = modeOf(exposure, current.server);
  const words = t.profiles.modes[mode];
  const hidden = (exposed: string) =>
    !isExposed(exposure, current.server, exposed);
  const savedHidden = (exposed: string) =>
    !isExposed(saved, current.server, exposed);
  const write = (names: Iterable<string>, visible: boolean) =>
    onChange(setVisible(exposure, current.server, names, visible));
  const bulk = (visible: boolean) =>
    write(
      shown.map(({ exposed }) => exposed),
      visible,
    );
  const selectedUnlisted = unlistedSelected(exposure, current.server, entries);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-[minmax(11rem,16rem)_1fr]">
        <div className="md:hidden">
          <Label htmlFor={serverId} className="mb-1">
            {t.profiles.server}
          </Label>
          <Select
            id={serverId}
            value={current.server}
            onValueChange={setChosen}
          >
            {tools.map(({ server, tools: list }) => (
              <SelectItem key={server} value={server}>
                {server} (
                {[
                  countText(server, list, exposure, t),
                  ...serverNotes(server, servers, exposure, t),
                ].join(', ')}
                )
              </SelectItem>
            ))}
          </Select>
        </div>
        <nav aria-label={t.profiles.members} className="hidden md:block">
          <ul className="flex flex-col gap-1">
            {tools.map(({ server, tools: list }) => {
              const notes = serverNotes(server, servers, exposure, t);
              const active = server === current.server;
              return (
                <li key={server}>
                  <button
                    type="button"
                    aria-current={active ? 'true' : undefined}
                    className={
                      active
                        ? 'flex w-full flex-col gap-0.5 rounded-(--radius) bg-(color:--accent) px-3 py-2 text-left focus-ring'
                        : 'flex w-full flex-col gap-0.5 rounded-(--radius) px-3 py-2 text-left focus-ring hover:bg-(color:--accent)'
                    }
                    onClick={() => setChosen(server)}
                  >
                    <span className="mono-inline font-medium break-all">
                      {server}
                    </span>
                    <span className="text-xs text-(color:--muted-foreground) tabular-nums">
                      {[countText(server, list, exposure, t), ...notes].join(
                        ' · ',
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="flex min-w-0 flex-col gap-3">
          <ModeChoice
            server={current.server}
            mode={mode}
            changed={mode !== modeOf(saved, current.server)}
            ready={entries !== undefined}
            onMode={(next) =>
              entries !== undefined &&
              onChange(setMode(exposure, current.server, entries, next, saved))
            }
          />
          {selectedUnlisted.length > 0 && (
            <UnlistedSelected
              server={current.server}
              names={selectedUnlisted}
              onRemove={(name) => write([name], false)}
            />
          )}
          {entries === undefined ? (
            <p className="text-sm text-(color:--muted-foreground)">
              {t.profiles.notDiscovered}
            </p>
          ) : entries.length === 0 ? (
            <p className="text-sm text-(color:--muted-foreground)">
              {t.profiles.emptySnapshot}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex min-w-48 flex-1 flex-col gap-1">
                  <Label htmlFor={searchId}>{t.profiles.search}</Label>
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-(color:--muted-foreground)"
                      aria-hidden
                    />
                    <Input
                      id={searchId}
                      type="search"
                      className="pl-9"
                      value={query}
                      placeholder={t.profiles.searchPlaceholder}
                      onChange={(event) => setQuery(event.currentTarget.value)}
                    />
                  </div>
                </div>
                <div className="flex w-40 flex-col gap-1">
                  <Label htmlFor={filterId}>{t.profiles.filter}</Label>
                  <Select
                    id={filterId}
                    value={filter}
                    onValueChange={(next) => setFilter(next as ToolFilter)}
                  >
                    {filters(t, mode).map(({ value, label }) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </Select>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <output className="mr-auto text-sm text-(color:--muted-foreground) tabular-nums">
                  {t.profiles.results(shown.length)}
                </output>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={shown.length === 0}
                  onClick={() => bulk(false)}
                >
                  {words.hideResults(shown.length)}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={shown.length === 0}
                  onClick={() => bulk(true)}
                >
                  {words.showResults(shown.length)}
                </Button>
              </div>
              {shown.length === 0 ? (
                <div className="flex flex-col items-start gap-2 text-sm">
                  <p>{searching ? t.profiles.noMatch : t.profiles.noTool}</p>
                  {searching && (
                    <Button variant="outline" size="sm" onClick={clear}>
                      {t.profiles.clearSearch}
                    </Button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  {groupTools(current.server, shown).map(
                    ({ nature, entries: group }) => (
                      <div key={nature} className="flex flex-col gap-1">
                        <ToolGroupBox
                          server={current.server}
                          nature={nature}
                          group={group}
                          exposure={exposure}
                          onToggle={(visible) =>
                            write(
                              group.map(({ exposed }) => exposed),
                              visible,
                            )
                          }
                        />
                        <ul className="flex flex-col divide-y divide-(color:--border) pl-6">
                          {group.map((entry) => (
                            <ToolRow
                              key={entry.exposed}
                              entry={entry}
                              hidden={hidden(entry.exposed)}
                              changed={
                                hidden(entry.exposed) !==
                                savedHidden(entry.exposed)
                              }
                              expanded={expanded.has(entry.exposed)}
                              source={
                                natureSource(group) !== 'mixed'
                                  ? undefined
                                  : isDeclared(entry)
                                    ? 'declared'
                                    : 'name'
                              }
                              mode={mode}
                              onVisible={onVisible}
                              onExpand={onExpand}
                            />
                          ))}
                        </ul>
                      </div>
                    ),
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {unlisted.length > 0 && (
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-medium">{t.profiles.unlistedHidden}</h2>
          <p className="text-sm text-(color:--muted-foreground)">
            {t.profiles.unlistedHiddenHelp}
          </p>
          <ul className="flex flex-col gap-1">
            {unlisted.map((exposed) => (
              <li key={exposed} className="flex items-center gap-2">
                <span className="mono-inline break-all">{exposed}</span>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={t.profiles.removeFromMaskName(exposed)}
                  onClick={() => onChange(unhide(exposure, [exposed]))}
                >
                  {t.profiles.removeFromMask}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
