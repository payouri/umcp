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
  return (
    <p className="text-sm">
      <span className="tabular-nums">
        {count.visible} / {count.total}
      </span>{' '}
      {count.total > 1 ? 'tools visibles' : 'tool visible'}
      {showMissing && count.withoutSnapshot.length > 0 && (
        <span className="block text-(color:--muted-foreground)">
          Pas encore d'Instantané :{' '}
          <span className="mono-inline break-all">
            {count.withoutSnapshot.join(', ')}
          </span>
          . Ses tools ne sont pas comptés.
        </span>
      )}
    </p>
  );
}
