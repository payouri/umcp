import { INSTRUCTIONS_LIMIT } from './api/profiles.ts';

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

/**
 * Whether the exposed name is one of the entry's tools: `<entry>_` is
 * unambiguous, entry names hold no `_`.
 */
export const ownsTool = (entry: string, tool: string): boolean =>
  tool.startsWith(`${entry}_`);

/**
 * The member of the Profile whose Selection holds the exposed name's server,
 * if any: that server is in Selection and its `hide` lines are ignored. A key
 * of `only` that is not a member selects nothing (spec section 7.1).
 */
export function selectingServerOf(
  profile: {
    servers: readonly string[];
    only: Readonly<Record<string, readonly string[]>>;
  },
  tool: string,
): string | undefined {
  return Object.keys(profile.only).find(
    (server) => profile.servers.includes(server) && ownsTool(server, tool),
  );
}

/** The block a server's `instructions` take in a Profile's assembled text (spec 7.4). */
export function instructionsBlock(entry: string, instructions: string): string {
  return `## ${entry} (tools préfixés ${entry}_)\n${instructions}`;
}

/**
 * The text a view gets from its members' blocks: joined, or, past the limit,
 * the last whole blocks fall and a final line says so (spec 7.4). Undefined
 * when there is no block.
 */
export function joinInstructionBlocks(blocks: readonly string[]): {
  text: string | undefined;
  truncated: boolean;
} {
  const join = (parts: readonly string[]) => parts.join('\n\n');
  if (join(blocks).length <= INSTRUCTIONS_LIMIT) {
    return {
      text: blocks.length > 0 ? join(blocks) : undefined,
      truncated: false,
    };
  }
  const notice = `(instructions coupées à ${INSTRUCTIONS_LIMIT} caractères : les derniers serveurs sont omis)`;
  const kept = [...blocks];
  while (
    kept.length > 0 &&
    join([...kept, notice]).length > INSTRUCTIONS_LIMIT
  ) {
    kept.pop();
  }
  return { text: join([...kept, notice]), truncated: true };
}
