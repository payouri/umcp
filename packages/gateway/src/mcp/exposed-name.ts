/** Claude Code drops a tool whose `mcp__umcp__<name>` passes 128 characters. */
export const MAX_EXPOSED_NAME_LENGTH = 117;

/**
 * The name a Session sees: `<entry>_<tool>`. The prefix is skipped when the
 * original name already starts with `<entry>_` (tested before any character is
 * replaced), and every character of the tool part outside `[A-Za-z0-9_-]`
 * becomes `_`.
 */
export function exposedName(entry: string, tool: string): string {
  const sanitized = tool.replace(/[^A-Za-z0-9_-]/g, '_');
  return tool.startsWith(`${entry}_`) ? sanitized : `${entry}_${sanitized}`;
}
