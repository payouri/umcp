import { ChevronDown, ChevronRight } from 'lucide-react';
import { memo, useCallback, useId, useState } from 'react';
import { Label } from './components/ui/label.tsx';
import { Switch } from './components/ui/switch.tsx';
import { useTexts } from './i18n/context.tsx';
import { cn } from './lib/utils.ts';
import { MixedCheckbox } from './mixed-checkbox.tsx';
import {
  type Exposure,
  type ExposureMode,
  groupState,
  groupTools,
  isDeclared,
  isExposed,
  modeOf,
  natureSource,
  type ToolEntry,
  type ToolNature,
  visibleCount,
} from './profiles-model.ts';
import { ToolName } from './tool-name.tsx';

/** What a layout of the tools of one server gets, the list or the matrix. */
export interface ToolsLayoutProps {
  server: string;
  /** Every tool of the server. */
  entries: readonly ToolEntry[];
  /** Those the search and the filter keep. */
  shown: readonly ToolEntry[];
  exposure: Exposure;
  saved: Exposure;
  /** Shows or hides the tools in the draft. The same function at each render. */
  onVisible: (exposed: readonly string[], visible: boolean) => void;
}

interface RowProps {
  server: string;
  entry: ToolEntry;
  hidden: boolean;
  changed: boolean;
  expanded: boolean;
  /** Where this tool's nature comes from, said on the row of a group that mixes both sources. */
  source: 'declared' | 'name' | undefined;
  mode: ExposureMode;
  onVisible: ToolsLayoutProps['onVisible'];
  onExpand: (exposed: string) => void;
}

/** One tool on one line: its switch, its name, its description, which unfolds, and its state. */
const ToolRow = memo(function ToolRow({
  server,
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
  const words = t.profiles.modes[mode];
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 rounded-(--radius) py-1.5 [contain-intrinsic-size:auto_2rem] [content-visibility:auto] hover:bg-(color:--card) lg:grid-cols-[auto_minmax(0,22rem)_minmax(0,1fr)_auto]">
      <Switch
        id={id}
        aria-label={exposed}
        checked={!hidden}
        onCheckedChange={(visible) => onVisible([exposed], visible)}
      />
      <Label htmlFor={id} className="font-normal">
        <ToolName server={server} exposed={exposed} />
        {!exposed.endsWith(tool) && (
          <span className="mono-inline ml-2 wrap-anywhere text-(color:--muted-foreground)">
            {tool}
          </span>
        )}
      </Label>
      <div className="col-start-2 min-w-0 lg:col-start-3">
        {description !== undefined && description !== '' && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={
              expanded
                ? t.profiles.collapse(exposed)
                : t.profiles.expand(exposed)
            }
            className="flex max-w-full items-start gap-1 rounded-(--radius) text-left text-sm text-(color:--muted-foreground) outline-none focus-ring hover:text-(color:--foreground) max-lg:py-0.5"
            onClick={() => onExpand(exposed)}
          >
            <Chevron className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span
              className={
                expanded
                  ? 'max-w-prose min-w-0 wrap-anywhere whitespace-pre-wrap'
                  : 'min-w-0 truncate'
              }
            >
              {description}
            </span>
          </button>
        )}
      </div>
      <p className="col-start-2 text-xs leading-5 text-(color:--muted-foreground) lg:col-start-4 lg:pr-2 lg:text-right">
        <span>
          {hidden ? words.left : words.shown}
          {changed && ` · ${t.profiles.changed}`}
        </span>
        {source !== undefined && (
          <span className="ml-2">
            {source === 'declared' ? t.profiles.declared : t.profiles.fromName}
          </span>
        )}
      </p>
    </li>
  );
});

/**
 * The head of a group of tools: a tri-state box that shows or hides all of
 * them in the draft, the group's name, its « visibles / total » count, and the
 * note that the grouping reads the name.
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
  group: readonly ToolEntry[];
  exposure: Exposure;
  onToggle: (visible: boolean) => void;
}) {
  const t = useTexts();
  const label = t.profiles.natures[nature];
  const source = natureSource(group);
  return (
    <Label className="flex items-center gap-2 font-normal">
      <MixedCheckbox
        state={groupState(exposure, server, group)}
        label={t.profiles.groupBox(label, server)}
        onToggle={onToggle}
      />
      <span className="font-medium">{label}</span>
      {source !== 'mixed' && (
        <span className="text-xs text-(color:--muted-foreground)">
          {source === 'declared' ? t.profiles.declared : t.profiles.fromName}
        </span>
      )}
      <span className="ml-auto text-sm tabular-nums lg:pr-2">
        {visibleCount(exposure, server, group)} / {group.length}
      </span>
    </Label>
  );
}

/** The tools of a server read top to bottom, one line each, under the heads of their natures. */
export function ToolList({
  server,
  shown,
  exposure,
  saved,
  onVisible,
}: ToolsLayoutProps) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const onExpand = useCallback((exposed: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(exposed)) next.add(exposed);
      return next;
    });
  }, []);
  const mode = modeOf(exposure, server);
  const hidden = (exposed: string) => !isExposed(exposure, server, exposed);
  const savedHidden = (exposed: string) => !isExposed(saved, server, exposed);

  return (
    <div className="flex flex-col gap-6">
      {groupTools(server, shown).map(({ nature, entries: group }) => (
        <div key={nature}>
          <div
            className={cn(
              'z-10 border-b bg-(color:--background) py-2',
              'roomy:sticky roomy:top-[calc(var(--app-bar)+var(--tool-bar,0px))]',
            )}
          >
            <ToolGroupBox
              server={server}
              nature={nature}
              group={group}
              exposure={exposure}
              onToggle={(visible) =>
                onVisible(
                  group.map(({ exposed }) => exposed),
                  visible,
                )
              }
            />
          </div>
          <ul>
            {group.map((entry) => (
              <ToolRow
                key={entry.exposed}
                server={server}
                entry={entry}
                hidden={hidden(entry.exposed)}
                changed={hidden(entry.exposed) !== savedHidden(entry.exposed)}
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
      ))}
    </div>
  );
}
