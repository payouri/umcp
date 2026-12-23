import { Check } from 'lucide-react';
import { useState } from 'react';
import { useTexts } from './i18n/context.tsx';
import { cn } from './lib/utils.ts';
import { MixedCheckbox } from './mixed-checkbox.tsx';
import {
  entryNature,
  groupState,
  isDeclared,
  isExposed,
  modeOf,
  TOOL_NATURES,
  type ToolEntry,
  visibleCount,
} from './profiles-model.ts';
import type { ToolsLayoutProps } from './tool-list.tsx';
import { type MatrixCell, toolMatrix } from './tool-matrix-model.ts';
import { ToolName } from './tool-name.tsx';

const HEAD =
  'z-10 border-b bg-(color:--background) py-2 pr-2 text-xs font-medium whitespace-nowrap text-(color:--muted-foreground) xl:pr-4 roomy:sticky roomy:top-[calc(var(--app-bar)+var(--tool-bar,0px))]';

/** One tool under its action, pressed when a Session sees it. Its width never moves with its state. */
function ToolToggle({
  cell: { entry, action },
  visible,
  changed,
  active,
  onActive,
  onVisible,
}: {
  cell: MatrixCell;
  visible: boolean;
  /** The draft differs from the saved Profile. */
  changed: boolean;
  /** Its description is the one that shows. */
  active: boolean;
  onActive: (exposed: string) => void;
  onVisible: ToolsLayoutProps['onVisible'];
}) {
  const t = useTexts();
  const { exposed } = entry;
  return (
    <button
      type="button"
      aria-pressed={visible}
      aria-label={[
        action,
        exposed,
        ...(changed ? [t.profiles.changed] : []),
      ].join(', ')}
      className={cn(
        'inline-flex min-h-6 items-center gap-1 rounded-(--radius) border border-(color:--input) pr-2 pl-1 text-left text-[13px] leading-tight transition-colors duration-150 outline-none focus-ring hover:border-(color:--foreground)',
        visible
          ? 'bg-(color:--accent) text-(color:--foreground)'
          : 'text-(color:--muted-foreground)',
        changed && 'border-dashed',
        active && 'border-(color:--foreground)',
      )}
      onMouseEnter={() => onActive(exposed)}
      onFocus={() => onActive(exposed)}
      onClick={() => onVisible([exposed], !visible)}
    >
      <Check
        aria-hidden
        strokeWidth={3}
        className={cn(
          'size-3 shrink-0 text-(color:--primary)',
          !visible && 'invisible',
        )}
      />
      {action}
    </button>
  );
}

/** The full name, the state and the description of the tool last pointed at or focused. */
function ToolDetails({
  server,
  entry,
  visible,
  changed,
  mode,
}: {
  server: string;
  entry: ToolEntry;
  visible: boolean;
  changed: boolean;
  mode: ReturnType<typeof modeOf>;
}) {
  const t = useTexts();
  const words = t.profiles.modes[mode];
  return (
    <section
      aria-label={t.profiles.toolDetails}
      className="roomy:sticky roomy:bottom-[calc(var(--sticky-bar,0px)+0.5rem)] z-10 mt-4 flex h-28 flex-col gap-2 overflow-y-auto rounded-(--radius-card) border bg-(color:--card) px-4 py-3 text-sm shadow-[0_0.5rem_0_var(--background)] 2xl:mt-2 2xl:shadow-none 2xl:h-auto 2xl:max-h-[calc(100dvh-var(--app-bar)-var(--tool-bar,0px)-var(--sticky-bar,0px)-1.5rem)] 2xl:roomy:top-[calc(var(--app-bar)+var(--tool-bar,0px)+0.5rem)] 2xl:roomy:bottom-auto"
    >
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 2xl:flex-col">
        <ToolName server={server} exposed={entry.exposed} />
        <span className="text-xs text-(color:--muted-foreground)">
          <span className="text-(color:--foreground)">
            {visible ? words.shown : words.left}
            {changed && ` · ${t.profiles.changed}`}
          </span>
          {' · '}
          {t.profiles.natures[entryNature(server, entry)]},{' '}
          {isDeclared(entry) ? t.profiles.declared : t.profiles.fromName}
        </span>
      </p>
      <p className="max-w-prose wrap-anywhere whitespace-pre-wrap text-(color:--muted-foreground)">
        {entry.description}
      </p>
    </section>
  );
}

/**
 * The tools of a server in a table: a row per object their names speak of, a
 * column per nature, each with its tri-state box. Rows are laid out from every
 * tool, so a search moves none to another row.
 */
export function ToolMatrix({
  server,
  entries,
  shown,
  exposure,
  saved,
  onVisible,
}: ToolsLayoutProps) {
  const t = useTexts();
  const [active, setActive] = useState<string>();
  const kept = new Set(shown.map(({ exposed }) => exposed));
  const isKept = ({ exposed }: ToolEntry) => kept.has(exposed);
  const rows = toolMatrix(server, entries).filter((row) =>
    row.entries.some(isKept),
  );
  const columns = TOOL_NATURES.filter((nature) =>
    entries.some((entry) => entryNature(server, entry) === nature),
  );
  const detailed =
    shown.find(({ exposed }) => exposed === active) ?? shown.at(0);
  const visible = ({ exposed }: ToolEntry) =>
    isExposed(exposure, server, exposed);
  const changed = (entry: ToolEntry) =>
    visible(entry) !== isExposed(saved, server, entry.exposed);
  const toggleAll = (group: readonly ToolEntry[]) => (show: boolean) =>
    onVisible(
      group.map(({ exposed }) => exposed),
      show,
    );

  if (shown.length === 0) return null;

  return (
    <div className="grid grid-cols-1 items-start gap-x-6 2xl:grid-cols-[minmax(0,1fr)_16rem]">
      <table
        aria-label={t.profiles.toolsOf(server)}
        className="w-full border-separate border-spacing-0 text-left"
      >
        <thead>
          <tr>
            <th scope="col" className={cn(HEAD, 'w-44')}>
              <span className="sr-only">{t.profiles.object}</span>
            </th>
            {columns.map((nature) => {
              const group = shown.filter(
                (entry) => entryNature(server, entry) === nature,
              );
              const label = t.profiles.natures[nature];
              return (
                <th
                  key={nature}
                  scope="col"
                  className={cn(
                    HEAD,
                    columns.length > 2 &&
                      (nature === 'read' || nature === 'write') &&
                      'xl:w-[28%]',
                  )}
                >
                  <span className="flex items-center gap-2">
                    {group.length > 0 && (
                      <MixedCheckbox
                        className="shrink-0"
                        state={groupState(exposure, server, group)}
                        label={t.profiles.groupBox(label, server)}
                        onToggle={toggleAll(group)}
                      />
                    )}
                    {label}
                    <span className="hidden font-normal tabular-nums lg:inline">
                      {visibleCount(exposure, server, group)} / {group.length}
                    </span>
                  </span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ object, cells, entries: all }) => {
            const group = all.filter(isKept);
            const label = object ?? t.profiles.otherObjects;
            return (
              <tr
                key={object ?? ''}
                className="align-top hover:bg-(color:--card)"
              >
                <th
                  scope="row"
                  className="min-w-32 border-b py-2 pr-2 text-sm font-medium lg:min-w-44 xl:pr-4"
                >
                  <span className="flex items-start gap-2">
                    <MixedCheckbox
                      className="mt-0.5 shrink-0"
                      state={groupState(exposure, server, group)}
                      label={t.profiles.groupBox(label, server)}
                      onToggle={toggleAll(group)}
                    />
                    {label}
                  </span>
                </th>
                {columns.map((nature) => (
                  <td key={nature} className="border-b py-1.5 pr-2 xl:pr-4">
                    <div className="flex flex-wrap gap-1">
                      {cells[nature]
                        ?.filter(({ entry }) => isKept(entry))
                        .map((cell) => (
                          <ToolToggle
                            key={cell.entry.exposed}
                            cell={cell}
                            visible={visible(cell.entry)}
                            changed={changed(cell.entry)}
                            active={cell.entry === detailed}
                            onActive={setActive}
                            onVisible={onVisible}
                          />
                        ))}
                    </div>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {detailed !== undefined && (
        <ToolDetails
          server={server}
          entry={detailed}
          visible={visible(detailed)}
          changed={changed(detailed)}
          mode={modeOf(exposure, server)}
        />
      )}
    </div>
  );
}
