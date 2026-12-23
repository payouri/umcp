import { useTexts } from './i18n/context.tsx';
import type { ToolCount } from './profiles-model.ts';

/** What a Profile card says of its tools: the mask applied, and the servers it cannot count. */
export function ToolCountLine({
  count,
  showMissing = true,
}: {
  count: ToolCount;
  /** The page names the servers without Snapshot itself, under each one. */
  showMissing?: boolean;
}) {
  const t = useTexts();
  const missing = count.withoutSnapshot;
  return (
    <p className="text-sm">
      <span className="tabular-nums">
        {count.visible} / {count.total}
      </span>{' '}
      {t.profiles.toolsVisible(count.total)}
      {showMissing && missing.length > 0 && (
        <span className="block text-(color:--muted-foreground)">
          {t.profiles.missingSnapshots(
            missing.length,
            <span className="mono-inline break-all">{missing.join(', ')}</span>,
          )}
        </span>
      )}
    </p>
  );
}
