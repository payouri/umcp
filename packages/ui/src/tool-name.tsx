/**
 * An exposed name, its server prefix set back so that what tells two tools
 * apart reads first. A long name breaks after an underscore.
 */
export function ToolName({
  server,
  exposed,
}: {
  server: string;
  exposed: string;
}) {
  const prefix = `${server}_`;
  const own = exposed.startsWith(prefix)
    ? exposed.slice(prefix.length)
    : exposed;
  return (
    <span className="mono-inline wrap-anywhere">
      {own !== exposed && (
        <span className="text-(color:--muted-foreground)">{prefix}</span>
      )}
      {own}
    </span>
  );
}
