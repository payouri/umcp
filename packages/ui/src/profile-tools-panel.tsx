import type { StateServer } from '@umcp/contracts';
import { Search } from 'lucide-react';
import {
  type ReactNode,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
} from 'react';
import { Button } from './components/ui/button.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { Radio } from './components/ui/radio.tsx';
import { Select, SelectItem } from './components/ui/select.tsx';
import { useTexts } from './i18n/context.tsx';
import type { Texts } from './i18n/fr/index.ts';
import {
  filterTools,
  NO_SEARCH,
  type ToolFilter,
  type ToolView,
} from './profile-tools.ts';
import {
  type Exposure,
  type ExposureLists,
  type ExposureMode,
  memberTools,
  modeOf,
  setMode,
  setVisible,
  unhide,
  unlistedHidden,
  unlistedSelected,
} from './profiles-model.ts';
import { ToolList } from './tool-list.tsx';
import { ToolMatrix } from './tool-matrix.tsx';
import type { ToolsView } from './tools-view.tsx';
import { usePublishedHeight } from './use-published-height.ts';

const filters = (
  t: Texts,
  mode: ExposureMode,
): { value: ToolFilter; label: string }[] => [
  { value: 'all', label: t.profiles.allTools },
  { value: 'visible', label: t.profiles.modes[mode].filters.visible },
  { value: 'hidden', label: t.profiles.modes[mode].filters.hidden },
  { value: 'changed', label: t.profiles.changedTools },
];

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

/** A member the Config does not hold: there is no tool to choose, only a box to uncheck. */
function AbsentMember({ server }: { server: string }) {
  const t = useTexts();
  return (
    <div className="flex flex-col gap-2">
      <h2 className="font-medium">
        {t.profiles.absentMember(
          <span className="font-mono break-all">{server}</span>,
        )}
      </h2>
      <p className="text-sm text-(color:--muted-foreground)">
        {t.profiles.absentMemberHelp}
      </p>
    </div>
  );
}

/** Names no control of the page shows, each with the button that takes it out of its list. */
function UnlistedNames({
  title,
  help,
  names,
  action,
  actionLabel,
  onRemove,
}: {
  title: string;
  help: ReactNode;
  names: readonly string[];
  action: string;
  /** The action with the name it takes out, for assistive tech. */
  actionLabel: (name: string) => string;
  onRemove: (name: string) => void;
}) {
  if (names.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <h2 className="text-sm font-medium">{title}</h2>
      <p className="max-w-prose text-sm text-(color:--muted-foreground)">
        {help}
      </p>
      <ul className="flex flex-col gap-1">
        {names.map((name) => (
          <li key={name} className="flex items-center gap-2">
            <span className="mono-inline break-all">{name}</span>
            <Button
              variant="outline"
              size="sm"
              aria-label={actionLabel(name)}
              onClick={() => onRemove(name)}
            >
              {action}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The search, the filter and the bulk actions, which stay in sight above the tools. */
function ToolBar({
  mode,
  query,
  filter,
  count,
  onQuery,
  onFilter,
  onBulk,
}: {
  mode: ExposureMode;
  query: string;
  filter: ToolFilter;
  /** How many tools the search and the filter keep. */
  count: number;
  onQuery: (query: string) => void;
  onFilter: (filter: ToolFilter) => void;
  onBulk: (visible: boolean) => void;
}) {
  const t = useTexts();
  const filterId = useId();
  const words = t.profiles.modes[mode];
  return (
    <div
      ref={usePublishedHeight('--tool-bar')}
      className="z-20 flex flex-wrap items-center gap-x-4 gap-y-2 bg-(color:--background) py-3 roomy:sticky roomy:top-(--app-bar)"
    >
      <div className="relative min-w-48 flex-1">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-(color:--muted-foreground)"
          aria-hidden
        />
        <Input
          type="search"
          aria-label={t.profiles.search}
          className="pl-9"
          value={query}
          placeholder={t.profiles.searchPlaceholder}
          onChange={(event) => onQuery(event.currentTarget.value)}
        />
      </div>
      <div className="flex items-center gap-2">
        <Label
          htmlFor={filterId}
          className="font-normal text-(color:--muted-foreground)"
        >
          {t.profiles.filter}
        </Label>
        <div className="w-36">
          <Select
            id={filterId}
            value={filter}
            onValueChange={(next) => onFilter(next as ToolFilter)}
          >
            {filters(t, mode).map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </Select>
        </div>
      </div>
      <output className="sr-only">{t.profiles.results(count)}</output>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={count === 0}
          onClick={() => onBulk(false)}
        >
          {words.hideResults(count)}
        </Button>
        <Button
          variant="outline"
          disabled={count === 0}
          onClick={() => onBulk(true)}
        >
          {words.showResults(count)}
        </Button>
      </div>
    </div>
  );
}

/**
 * The tools of one member of a Profile: its mode, a search, a filter, two bulk
 * actions that touch only the results shown, then the tools in the view chosen
 * in the settings. Everything goes through `onChange`, the draft. On a server
 * in Sélection every control writes its Sélection, never the Masque.
 */
export function ProfileToolsPanel({
  server,
  members,
  servers,
  exposure,
  saved,
  view,
  search,
  onSearch,
  onChange,
}: {
  server: string;
  members: readonly string[];
  servers: Record<string, StateServer>;
  /** The Masque and the Sélection of the draft. */
  exposure: Exposure;
  /** Those of the saved Profile, what « Modifiés » compares with. */
  saved: Exposure;
  view: ToolsView;
  search: ToolView;
  onSearch: (search: ToolView) => void;
  onChange: (exposure: ExposureLists) => void;
}) {
  const t = useTexts();
  // The latest exposure, for rows that memoize their callbacks.
  const latest = useRef({ exposure, server, onChange });
  useLayoutEffect(() => {
    latest.current = { exposure, server, onChange };
  });
  const onVisible = useCallback(
    (exposed: readonly string[], visible: boolean) => {
      const {
        exposure: now,
        server: current,
        onChange: apply,
      } = latest.current;
      apply(setVisible(now, current, exposed, visible));
    },
    [],
  );

  const tools = memberTools(members, servers);
  const entries = tools.find((member) => member.server === server)?.tools;
  const absent = servers[server] === undefined;
  const mode = modeOf(exposure, server);
  const shown = filterTools(server, entries ?? [], search, exposure, saved);
  const Layout = view === 'matrix' ? ToolMatrix : ToolList;

  return (
    <div className="flex flex-col gap-3">
      {absent ? (
        <AbsentMember server={server} />
      ) : (
        <ModeChoice
          server={server}
          mode={mode}
          changed={mode !== modeOf(saved, server)}
          ready={entries !== undefined}
          onMode={(next) =>
            entries !== undefined &&
            onChange(setMode(exposure, server, entries, next, saved))
          }
        />
      )}
      <UnlistedNames
        title={t.profiles.unlistedSelected}
        help={t.profiles.unlistedSelectedHelp(
          <span className="mono-inline">{server}</span>,
        )}
        names={unlistedSelected(exposure, server, entries)}
        action={t.profiles.remove}
        actionLabel={t.profiles.removeFromSelection}
        onRemove={(name) => onVisible([name], false)}
      />
      <UnlistedNames
        title={t.profiles.unlistedHidden}
        help={t.profiles.unlistedHiddenHelp}
        names={unlistedHidden(exposure, tools)}
        action={t.profiles.removeFromMask}
        actionLabel={t.profiles.removeFromMaskName}
        onRemove={(name) => onChange(unhide(exposure, [name]))}
      />
      {absent ? null : entries === undefined || entries.length === 0 ? (
        <p className="text-sm text-(color:--muted-foreground)">
          {entries === undefined
            ? t.profiles.notDiscovered
            : t.profiles.emptySnapshot}
        </p>
      ) : (
        <div data-tools>
          <ToolBar
            mode={mode}
            query={search.query}
            filter={search.filter}
            count={shown.length}
            onQuery={(query) => onSearch({ ...search, query })}
            onFilter={(filter) => onSearch({ ...search, filter })}
            onBulk={(visible) =>
              onVisible(
                shown.map(({ exposed }) => exposed),
                visible,
              )
            }
          />
          {shown.length === 0 && (
            <div className="flex flex-col items-start gap-2 py-3 text-sm">
              <p>{t.profiles.noMatch}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onSearch(NO_SEARCH)}
              >
                {t.profiles.clearSearch}
              </Button>
            </div>
          )}
          <Layout
            server={server}
            entries={entries}
            shown={shown}
            exposure={exposure}
            saved={saved}
            onVisible={onVisible}
          />
        </div>
      )}
    </div>
  );
}
