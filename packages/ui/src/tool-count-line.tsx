import type { ToolCount } from './profiles-model.ts';

/** One whole sentence for one server and one for several, so that each translates on its own. */
function MissingSnapshots({ servers }: { servers: readonly string[] }) {
  const names = (
    <span className="mono-inline break-all">{servers.join(', ')}</span>
  );
  return servers.length > 1 ? (
    <>
      Sans Instantané, la liste des tools que le Gateway garde : {names}. Leurs
      tools ne sont pas comptés.
    </>
  ) : (
    <>
      Sans Instantané, la liste des tools que le Gateway garde : {names}. Ses
      tools ne sont pas comptés.
    </>
  );
}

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
          <MissingSnapshots servers={count.withoutSnapshot} />
        </span>
      )}
    </p>
  );
}
